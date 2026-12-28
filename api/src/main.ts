import "reflect-metadata";
import {
  Module,
  Catch,
  ArgumentsHost,
  ExceptionFilter,
  HttpException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express, { Request, Response, NextFunction } from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { Database, one } from "./db";
import { AccessService, passwordHash } from "./access.service";
import { CatalogService } from "./catalog.service";
import { OrderService } from "./order.service";
import { ImportService } from "./import.service";
import { ReportService } from "./report.service";
import { MediaService } from "./media.service";
import { AppController } from "./app.controller";
@Module({
  controllers: [AppController],
  providers: [
    Database,
    AccessService,
    CatalogService,
    OrderService,
    ImportService,
    ReportService,
    MediaService,
  ],
})
class AppModule {}
@Catch()
class Errors implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status =
      e instanceof HttpException
        ? e.getStatus()
        : ["23505", "23503", "23514", "22007", "22008"].includes(e.code)
          ? 400
          : 500;
    const message =
      e instanceof HttpException
        ? e.message
        : status === 400
          ? "Промената е во конфликт со постојни податоци или ограничувања."
          : "Се појави грешка. Промената не е зачувана.";
    if (status === 500) console.error(e);
    res.status(status).json({ error: message });
  }
}
async function seed(db: Database) {
  await db.tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(11819)");
    if (!(await one(c, "SELECT id FROM product LIMIT 1"))) {
      const catalog = [
        [
          "Керамичка вазна „Линија“",
          "Вазни",
          1290,
          20,
          "vase.svg",
          "DD-VAZ-01",
        ],
        ["Свеќник „Топол дом“", "Свеќници", 490, 30, "lamp.svg", "DD-SVE-01"],
        ["Декоративна саксија", "Украси", 790, 10, "planter.svg", "DD-SAK-01"],
        [
          "Декоративен послужавник",
          "Украси",
          690,
          0,
          "organizer.svg",
          "DD-POS-01",
        ],
      ];
      const ids = [];
      for (const [name, category, price, stock, image, sku] of catalog) {
        const p = await one(
          c,
          "INSERT INTO product(name,category,description,image_url) VALUES($1,$2,$3,$4) RETURNING id",
          [
            name,
            category,
            "Илустративен демо производ · не е реална понуда.",
            "/static/" + image,
          ],
        );
        const v = await one(
          c,
          "INSERT INTO variant(product_id,sku,color,size,price) VALUES($1,$2,'крем','стандардна',$3) RETURNING id",
          [p.id, sku, price],
        );
        await c.query(
          "INSERT INTO inventory(variant_id,on_hand) VALUES($1,$2)",
          [v.id, stock],
        );
        ids.push(v.id);
      }
      await c.query(
        "INSERT INTO recommendation_rule VALUES($1,$2,1,true),($1,$3,2,true),($2,$1,1,true)",
        [ids[0], ids[1], ids[3]],
      );
    }
    await c.query(
      "INSERT INTO setting VALUES('delivery',$1),('baseline',$2) ON CONFLICT DO NOTHING",
      [
        JSON.stringify({ skopje: 150, other: 200, days: 4 }),
        JSON.stringify({
          aov: 0,
          incidentShare: 0,
          month: "",
          verified: false,
        }),
      ],
    );
    if (process.env.DEMO_ADMIN_EMAIL && process.env.DEMO_ADMIN_PASSWORD) {
      if (process.env.DEMO_ADMIN_PASSWORD.length < 12)
        throw new Error("DEMO_ADMIN_PASSWORD requires 12+ characters");
      await c.query(
        "INSERT INTO account(email,password_hash,role) VALUES($1,$2,'ADMIN') ON CONFLICT(email) DO NOTHING",
        [
          process.env.DEMO_ADMIN_EMAIL.toLowerCase(),
          passwordHash(process.env.DEMO_ADMIN_PASSWORD),
        ],
      );
    }
  });
}
async function bootstrap() {
  if (!process.env.DATABASE_URL)
    throw new Error(
      "Set DATABASE_URL for the isolated DomDekor PostgreSQL database.",
    );
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS || "0");
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 2)
    throw new Error("TRUST_PROXY_HOPS must be 0, 1 or 2.");
  if (proxyHops)
    app.getHttpAdapter().getInstance().set("trust proxy", proxyHops);
  app.use("/api/admin/media", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { "upgrade-insecure-requests": null },
      },
    }),
  );
  const db = app.get(Database);
  await db.init();
  await seed(db);
  const access = app.get(AccessService);
  const trackingAttempts = new Map<string, { count: number; until: number }>();
  app.use("/api", async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (
        req.path === "/tracking" ||
        /^\/orders\/\d+(?:\/(?:cancel|return))?$/.test(req.path)
      ) {
        const key = req.ip || "local",
          now = Date.now();
        for (const [ip, item] of trackingAttempts)
          if (item.until <= now) trackingAttempts.delete(ip);
        const entry = trackingAttempts.get(key) || {
          count: 0,
          until: now + 15 * 60_000,
        };
        if (entry.count >= 30) {
          res.setHeader(
            "Retry-After",
            String(Math.ceil((entry.until - now) / 1000)),
          );
          return res.status(429).json({
            error: "Премногу проверки. Обидете се повторно по 15 минути.",
          });
        }
        res.on("finish", () => {
          if (res.statusCode === 404) {
            entry.count++;
            trackingAttempts.set(key, entry);
          }
        });
      }
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        const origin = req.headers.origin,
          allowed =
            process.env.PUBLIC_ORIGIN ||
            process.env.RENDER_EXTERNAL_URL ||
            `http://localhost:${process.env.PORT || 8030}`;
        if (origin && origin !== allowed)
          return res
            .status(403)
            .json({ error: "Недозволено потекло на барањето." });
        if (!req.is("application/json"))
          return res.status(415).json({ error: "Потребен е JSON." });
        if (
          !req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body)
        )
          return res.status(400).json({ error: "Потребен е JSON објект." });
        if (
          req.cookies.dd_session &&
          !(await access.actor(req)) &&
          !req.path.startsWith("/auth/")
        )
          return res.status(401).json({
            error:
              "Сесијата е истечена. Најавете се повторно или продолжете како гостин.",
          });
        await access.csrf(req);
      }
      next();
    } catch (e: any) {
      res.status(e.getStatus?.() || 400).json({ error: e.message });
    }
  });
  const web = resolve("dist/web");
  if (existsSync(web)) {
    app.use(express.static(web));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method === "GET" && !req.path.startsWith("/api/"))
        return res.sendFile(resolve(web, "index.html"));
      next();
    });
  }
  app.useGlobalFilters(new Errors());
  app.enableShutdownHooks();
  await app.listen(
    Number(process.env.PORT || 8030),
    process.env.HOST || "127.0.0.1",
  );
  console.log(
    "DomDekor React / NestJS / PostgreSQL: http://localhost:" +
      (process.env.PORT || 8030),
  );
}
bootstrap().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
