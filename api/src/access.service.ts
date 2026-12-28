import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from "@nestjs/common";
import { Request, Response } from "express";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { Database, one } from "./db";
import { contact, text, fail, integer } from "./validation";
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const passwordHash = (p: string) => {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(p, salt, 64).toString("hex");
};
const verify = (p: string, h: string) => {
  const [s, k] = h.split(":");
  return !!k && timingSafeEqual(Buffer.from(k, "hex"), scryptSync(p, s, 64));
};
export type Actor = {
  id: number;
  email: string;
  role: "ADMIN" | "CUSTOMER";
  csrf: string;
};
@Injectable()
export class AccessService {
  constructor(private db: Database) {}
  private attempts = new Map<string, { n: number; until: number }>();
  async actor(req: Request): Promise<Actor | null> {
    const token = req.cookies?.dd_session;
    if (!token) return null;
    const a = (
      await this.db.query(
        "SELECT a.id,a.email,a.role,s.csrf FROM session s JOIN account a ON a.id=s.account_id WHERE s.id_hash=$1 AND s.expires_at>now() AND a.active",
        [hash(token)],
      )
    )[0];
    return a || null;
  }
  async require(req: Request, admin = false) {
    const a = await this.actor(req);
    if (!a) throw new UnauthorizedException("Потребна е најава.");
    if (admin && a.role !== "ADMIN")
      throw new ForbiddenException("Потребна е управителска улога.");
    return a;
  }
  async csrf(req: Request) {
    const a = await this.actor(req);
    if (a && req.headers["x-csrf-token"] !== a.csrf)
      throw new ForbiddenException("Освежете ја страницата пред промена.");
  }
  async createSession(req: Request, res: Response, a: any) {
    if (req.cookies.dd_session)
      await this.db.query("DELETE FROM session WHERE id_hash=$1", [
        hash(req.cookies.dd_session),
      ]);
    const token = randomBytes(32).toString("base64url"),
      csrf = randomBytes(24).toString("base64url");
    await this.db.query(
      "INSERT INTO session VALUES($1,$2,now()+interval '12 hours',$3)",
      [hash(token), a.id, csrf],
    );
    res.cookie("dd_session", token, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.COOKIE_SECURE === "true",
      maxAge: 43200000,
      path: "/",
    });
    return { id: a.id, email: a.email, role: a.role, csrf };
  }
  async register(req: Request, res: Response, d: any) {
    const email = text(d.email, "е-пошта", 5, 150).toLowerCase(),
      pw = text(d.password, "лозинка", 12, 150);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Невалидна е-пошта.");
    const profile = contact(d);
    const a = await this.db.tx(async (c) => {
      if (await one(c, "SELECT id FROM account WHERE email=$1", [email]))
        fail("Е-поштата е веќе регистрирана.");
      const a = await one(
        c,
        "INSERT INTO account(email,password_hash,role) VALUES($1,$2,'CUSTOMER') RETURNING *",
        [email, passwordHash(pw)],
      );
      const customer = await one(
        c,
        "INSERT INTO customer(account_id,name,phone,email) VALUES($1,$2,$3,$4) RETURNING id",
        [a.id, profile.name, profile.phone, email],
      );
      await c.query(
        "INSERT INTO address(customer_id,city,street,postal_code,locality) VALUES($1,$2,$3,$4,$5)",
        [
          customer.id,
          profile.city,
          profile.street,
          profile.postal,
          profile.locality,
        ],
      );
      return a;
    });
    return this.createSession(req, res, a);
  }
  async login(req: Request, res: Response, d: any) {
    const key = req.ip || "local",
      now = Date.now(),
      v = this.attempts.get(key);
    if (v && v.until > now && v.n >= 20)
      throw new UnauthorizedException(
        "Премногу обиди. Обидете се по 15 минути.",
      );
    const email = text(d.email, "е-пошта", 3, 150).toLowerCase(),
      pw = text(d.password, "лозинка", 1, 150);
    const a = (
      await this.db.query("SELECT * FROM account WHERE email=$1 AND active", [
        email,
      ])
    )[0];
    if (!a || !verify(pw, a.password_hash)) {
      this.attempts.set(key, {
        n: v && v.until > now ? v.n + 1 : 1,
        until: now + 900000,
      });
      throw new UnauthorizedException("Неточни податоци за најава.");
    }
    this.attempts.delete(key);
    return this.createSession(req, res, a);
  }
  async logout(req: Request, res: Response) {
    if (req.cookies.dd_session)
      await this.db.query("DELETE FROM session WHERE id_hash=$1", [
        hash(req.cookies.dd_session),
      ]);
    res.clearCookie("dd_session", { path: "/" });
    return { ok: true };
  }
  async profile(a: Actor) {
    return (
      (
        await this.db.query(
          "SELECT c.id,c.name,c.phone,c.email,a.city,a.street,a.postal_code AS postal,a.locality FROM customer c LEFT JOIN address a ON a.customer_id=c.id WHERE c.account_id=$1 ORDER BY a.id DESC LIMIT 1",
          [a.id],
        )
      )[0] || null
    );
  }
  async saveProfile(a: Actor, d: any) {
    const p = contact(d);
    return this.db.tx(async (c) => {
      const customer = await one(
        c,
        "UPDATE customer SET name=$1,phone=$2 WHERE account_id=$3 RETURNING id",
        [p.name, p.phone, a.id],
      );
      if (!customer) fail("Нема купувачки профил.");
      await c.query(
        "INSERT INTO address(customer_id,city,street,postal_code,locality) VALUES($1,$2,$3,$4,$5)",
        [customer.id, p.city, p.street, p.postal, p.locality],
      );
      return p;
    });
  }
  async changePassword(a: Actor, d: any) {
    const current = text(d.currentPassword, "тековна лозинка", 1, 150),
      next = text(d.newPassword, "нова лозинка", 12, 150);
    await this.db.tx(async (c) => {
      const row = await one(
        c,
        "SELECT password_hash FROM account WHERE id=$1 FOR UPDATE",
        [a.id],
      );
      if (!row || !verify(current, row.password_hash))
        fail("Тековната лозинка е неточна.");
      await c.query("UPDATE account SET password_hash=$1 WHERE id=$2", [
        passwordHash(next),
        a.id,
      ]);
      await c.query("DELETE FROM session WHERE account_id=$1", [a.id]);
    });
    return { ok: true };
  }
  async requestRecovery(req: Request, d: any) {
    const email = text(d.email, "е-пошта", 5, 150).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Невалидна е-пошта.");
    const key = "recovery:" + req.ip,
      entry = this.attempts.get(key),
      now = Date.now();
    if (entry && entry.until > now && entry.n >= 10)
      fail("Обидете се повторно по 15 минути.");
    this.attempts.set(key, {
      n: entry && entry.until > now ? entry.n + 1 : 1,
      until: now + 900000,
    });
    await this.db.query(
      "INSERT INTO password_recovery(email,account_id) VALUES($1,(SELECT id FROM account WHERE email=$1 AND active))",
      [email],
    );
    return {
      ok: true,
      message:
        "Барањето е примено. Контактирајте го управителот за проверка на идентитет и еднократен токен.",
    };
  }
  async recoveryRequests() {
    return this.db.query(
      "SELECT id,email,status,created_at,expires_at FROM password_recovery ORDER BY id DESC LIMIT 200",
    );
  }
  async issueRecovery(a: Actor, id: number, d: any) {
    if (d.verified !== true)
      fail("Прво потврдете дека идентитетот е проверен.");
    const proof = text(d.proof, "референца на проверката", 3, 200),
      token = randomBytes(32).toString("base64url");
    await this.db.tx(async (c) => {
      const r = await one(
        c,
        "SELECT r.*,a.active FROM password_recovery r LEFT JOIN account a ON a.id=r.account_id WHERE r.id=$1 FOR UPDATE OF r",
        [id],
      );
      if (!r?.account_id || !r.active || r.status === "USED")
        fail("Нема активно барање за оваа сметка.");
      await c.query(
        "UPDATE password_recovery SET status='ISSUED',token_hash=$1,expires_at=now()+interval '30 minutes',issued_by=$2,proof=$3 WHERE id=$4",
        [hash(token), a.id, proof, id],
      );
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,'PASSWORD_RECOVERY_ISSUED',$2)",
        [a.id, JSON.stringify({ requestId: id, accountId: r.account_id })],
      );
    });
    return { token, expiresInMinutes: 30 };
  }
  async resetPassword(d: any) {
    const token = text(d.token, "еднократен токен", 32, 100),
      pw = text(d.newPassword, "нова лозинка", 12, 150);
    await this.db.tx(async (c) => {
      const r = await one(
        c,
        "SELECT r.id,r.account_id FROM password_recovery r JOIN account a ON a.id=r.account_id WHERE r.token_hash=$1 AND r.status='ISSUED' AND r.expires_at>now() AND a.active FOR UPDATE OF r,a",
        [hash(token)],
      );
      if (!r) fail("Токенот е невалиден, истечен или веќе употребен.");
      await c.query("UPDATE account SET password_hash=$1 WHERE id=$2", [
        passwordHash(pw),
        r.account_id,
      ]);
      await c.query(
        "UPDATE password_recovery SET status='USED',token_hash=NULL WHERE account_id=$1 AND status='ISSUED'",
        [r.account_id],
      );
      await c.query("DELETE FROM session WHERE account_id=$1", [r.account_id]);
    });
    return { ok: true };
  }
  async customers() {
    return this.db.query(
      "SELECT c.id,c.name,c.phone,c.email,c.account_id,count(o.id)::int AS orders FROM customer c LEFT JOIN shop_order o ON o.customer_id=c.id GROUP BY c.id ORDER BY c.id",
    );
  }
  async linkImportedCustomer(a: Actor, d: any) {
    integer(d.customerId, "купувач", 1);
    integer(d.accountId, "сметка", 1);
    if (d.verified !== true) fail("Потребна е проверка на идентитетот.");
    const proof = text(d.proof, "референца на проверката", 3, 200);
    return this.db.tx(async (c) => {
      const account = await one(
        c,
        "SELECT * FROM account WHERE id=$1 AND active AND role='CUSTOMER' FOR UPDATE",
        [d.accountId],
      );
      if (!account) fail("Изберете активна купувачка сметка.");
      const source = await one(
        c,
        "SELECT * FROM customer WHERE id=$1 FOR UPDATE",
        [d.customerId],
      );
      if (!source || source.account_id)
        fail("Изберете пренесен купувач без сметка.");
      let target = await one(
        c,
        "SELECT id FROM customer WHERE account_id=$1 FOR UPDATE",
        [account.id],
      );
      if (!target) {
        await c.query("UPDATE customer SET account_id=$1 WHERE id=$2", [
          account.id,
          source.id,
        ]);
        target = source;
      } else {
        await c.query(
          "UPDATE shop_order SET customer_id=$1,account_id=$2 WHERE customer_id=$3",
          [target.id, account.id, source.id],
        );
        await c.query(
          "UPDATE address SET customer_id=$1 WHERE customer_id=$2",
          [target.id, source.id],
        );
        await c.query(
          "UPDATE import_row SET target_id=$1 WHERE entity_type='customer' AND target_id=$2",
          [target.id, source.id],
        );
        await c.query("DELETE FROM customer WHERE id=$1", [source.id]);
      }
      await c.query(
        "UPDATE shop_order SET account_id=$1 WHERE customer_id=$2 AND account_id IS NULL",
        [account.id, target.id],
      );
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,'CUSTOMER_LINK',$2)",
        [
          a.id,
          JSON.stringify({
            sourceId: source.id,
            targetId: target.id,
            accountId: account.id,
            proof,
          }),
        ],
      );
      return { ok: true };
    });
  }
  async accounts() {
    return this.db.query(
      "SELECT id,email,role,active FROM account ORDER BY id",
    );
  }
  async updateAccount(a: Actor, id: number, d: any) {
    if (
      !["CUSTOMER", "ADMIN"].includes(d.role) ||
      typeof d.active !== "boolean"
    )
      fail("Невалидна улога.");
    return this.db.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(81901)");
      const acting = await one(
        c,
        "SELECT id FROM account WHERE id=$1 AND role='ADMIN' AND active",
        [a.id],
      );
      if (!acting)
        throw new ForbiddenException(
          "Управителскиот пристап е променет. Најавете се повторно.",
        );
      if (d.role === "CUSTOMER")
        await c.query(
          "INSERT INTO customer(account_id,name,phone,email) SELECT id,'Купувач','',email FROM account WHERE id=$1 ON CONFLICT(account_id) DO NOTHING",
          [id],
        );
      if (a.id === id && (!d.active || d.role !== "ADMIN"))
        fail("Не може да си го одземете управителскиот пристап.");
      const changed = await one(
        c,
        "UPDATE account SET role=$1,active=$2 WHERE id=$3 RETURNING id,email,role,active",
        [d.role, d.active, id],
      );
      if (!changed) fail("Сметката не постои.");
      await c.query("DELETE FROM session WHERE account_id=$1", [id]);
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,$2,$3)",
        [a.id, "ACCOUNT", JSON.stringify(changed)],
      );
      return changed;
    });
  }
}
