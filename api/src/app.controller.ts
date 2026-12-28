import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { Request, Response } from "express";
import { MediaService } from "./media.service";
import { Database } from "./db";
import { AccessService } from "./access.service";
import { CatalogService } from "./catalog.service";
import { OrderService } from "./order.service";
import { ImportService } from "./import.service";
import { ReportService } from "./report.service";
import { CITIES, integer } from "./validation";
const pid = (s: string) => integer(Number(s), "идентификатор", 1);
@Controller("api")
export class AppController {
  constructor(
    private access: AccessService,
    private catalog: CatalogService,
    private orders: OrderService,
    private migration: ImportService,
    private reports: ReportService,
    private db: Database,
    private media: MediaService,
  ) {}
  @Post("admin/media") async uploadImage(@Req() req: Request, @Body() d: any) {
    return this.media.save(await this.access.require(req, true), d.data);
  }
  @Get("media/:id") async image(@Param("id") id: string, @Res() res: Response) {
    const m = await this.media.get(id);
    res.setHeader("Cache-Control", "public,max-age=31536000,immutable");
    res.type(m.mime).send(m.body);
  }
  @Get("health") async health() {
    const zone = (await this.db.query("SHOW timezone"))[0].TimeZone;
    return {
      ok: true,
      stack: "React / NestJS / PostgreSQL",
      demo: true,
      timezone: zone,
    };
  }
  @Get("catalog") async list() {
    const settings = await this.reports.settings();
    return {
      products: await this.catalog.list(),
      cities: CITIES,
      delivery: settings.delivery,
    };
  }
  @Get("auth/me") async me(@Req() req: Request) {
    return { account: await this.access.actor(req) };
  }
  @Post("auth/register") register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() d: any,
  ) {
    return this.access.register(req, res, d);
  }
  @Post("auth/login") login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() d: any,
  ) {
    return this.access.login(req, res, d);
  }
  @Post("auth/logout") logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.access.logout(req, res);
  }
  @Post("auth/change-password") async changePassword(
    @Req() req: Request,
    @Body() d: any,
  ) {
    return this.access.changePassword(await this.access.require(req), d);
  }
  @Post("auth/recovery") recovery(@Req() req: Request, @Body() d: any) {
    return this.access.requestRecovery(req, d);
  }
  @Post("auth/reset-password") resetPassword(@Body() d: any) {
    return this.access.resetPassword(d);
  }
  @Get("admin/recovery") async recoveryRequests(@Req() req: Request) {
    await this.access.require(req, true);
    return this.access.recoveryRequests();
  }
  @Post("admin/recovery/:id") async issueRecovery(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.access.issueRecovery(
      await this.access.require(req, true),
      pid(id),
      d,
    );
  }
  @Get("profile") async profile(@Req() req: Request) {
    return this.access.profile(await this.access.require(req));
  }
  @Put("profile") async saveProfile(@Req() req: Request, @Body() d: any) {
    return this.access.saveProfile(await this.access.require(req), d);
  }
  @Get("cart") async cart(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.catalog.cart(req, res, await this.access.actor(req));
  }
  @Put("cart") async saveCart(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() d: any,
  ) {
    return this.catalog.setCart(req, res, await this.access.actor(req), d);
  }
  @Get("recommendations") async suggestions(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("base") base?: string,
  ) {
    const cart = await this.catalog.cart(
      req,
      res,
      await this.access.actor(req),
    );
    return this.catalog.suggest(cart.id, base ? pid(base) : undefined);
  }
  @Post("recommendations/events") async decision(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() d: any,
  ) {
    const cart = await this.catalog.cart(
      req,
      res,
      await this.access.actor(req),
    );
    return this.catalog.decision(cart.id, d);
  }
  @Post("orders") async createOrder(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() d: any,
  ) {
    const a = await this.access.actor(req),
      cart = await this.catalog.cart(req, res, a);
    return this.orders.create(cart.id, a, d);
  }
  @Get("orders") async myOrders(@Req() req: Request) {
    return this.orders.list(await this.access.require(req));
  }
  @Post("tracking") async trackOrder(@Req() req: Request, @Body() d: any) {
    return this.orders.track(d.code, await this.access.actor(req));
  }
  @Get("orders/:id") async getOrder(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.orders.get(
      pid(id),
      await this.access.actor(req),
      this.token(req),
    );
  }
  @Post("orders/:id/cancel") async cancel(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.orders.cancel(
      pid(id),
      await this.access.actor(req),
      this.token(req),
    );
  }
  @Post("orders/:id/return") async returns(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.orders.requestReturn(
      pid(id),
      await this.access.actor(req),
      this.token(req),
      d,
    );
  }
  @Get("admin/products") async adminProducts(@Req() req: Request) {
    await this.access.require(req, true);
    return this.catalog.list(true);
  }
  @Post("admin/products") async createProduct(
    @Req() req: Request,
    @Body() d: any,
  ) {
    return this.catalog.maintain(await this.access.require(req, true), d);
  }
  @Put("admin/products/:id") async editProduct(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.catalog.maintain(
      await this.access.require(req, true),
      d,
      pid(id),
    );
  }
  @Post("admin/inventory/:id") async stock(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.catalog.adjust(
      await this.access.require(req, true),
      pid(id),
      d,
    );
  }
  @Get("admin/inventory-events") async stockEvents(@Req() req: Request) {
    await this.access.require(req, true);
    return this.db.query(
      "SELECT e.*,v.sku FROM inventory_event e JOIN variant v ON v.id=e.variant_id ORDER BY e.id DESC LIMIT 300",
    );
  }
  @Get("admin/rules") async rules(@Req() req: Request) {
    await this.access.require(req, true);
    return this.catalog.rules();
  }
  @Put("admin/rules") async saveRule(@Req() req: Request, @Body() d: any) {
    return this.catalog.saveRule(await this.access.require(req, true), d);
  }
  @Get("admin/orders") async adminOrders(@Req() req: Request) {
    return this.orders.list(await this.access.require(req, true));
  }
  @Post("admin/orders/:id/shipment") async shipment(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.orders.transition(
      pid(id),
      d,
      await this.access.require(req, true),
    );
  }
  @Post("admin/orders/:id/receive-return") async receiveReturn(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.orders.receiveReturn(
      pid(id),
      await this.access.require(req, true),
      d,
    );
  }
  @Post("admin/orders/:id/close") async close(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.orders.close(pid(id), await this.access.require(req, true));
  }
  @Post("admin/orders/:id/payment") async payment(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.orders.payment(
      pid(id),
      await this.access.require(req, true),
      d,
    );
  }
  @Post("admin/orders/:id/incidents") async incident(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.orders.incident(
      pid(id),
      await this.access.require(req, true),
      d,
    );
  }
  @Get("admin/courier.csv") async courier(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const csv = await this.orders.courierCsv(
      await this.access.require(req, true),
    );
    res.type("text/csv").attachment("domdekor-courier.csv").send(csv);
  }
  @Get("admin/imports") async imports(@Req() req: Request) {
    await this.access.require(req, true);
    return this.migration.list();
  }
  @Post("admin/imports/check") async check(
    @Req() req: Request,
    @Body() d: any,
  ) {
    return this.migration.check(await this.access.require(req, true), d);
  }
  @Get("admin/imports/:id") async importDetail(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    await this.access.require(req, true);
    return this.migration.detail(pid(id));
  }
  @Post("admin/imports/:id/apply") async apply(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.migration.apply(
      await this.access.require(req, true),
      pid(id),
      d,
    );
  }
  @Get("admin/imports/:id/backup") async backup(
    @Req() req: Request,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    await this.access.require(req, true);
    res
      .type("application/json")
      .attachment("domdekor-before-import-" + pid(id) + ".json")
      .send(JSON.stringify(await this.migration.backup(pid(id)), null, 2));
  }
  @Get("admin/reports/:kind") async report(
    @Req() req: Request,
    @Param("kind") kind: string,
    @Query("from") from: string,
    @Query("to") to: string,
    @Query("format") format: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.access.require(req, true);
    const report = await this.reports.report(kind, from, to);
    if (format === "csv") {
      res.type("text/csv").attachment("domdekor-" + kind + ".csv");
      return this.reports.csv(report);
    }
    return report;
  }
  @Get("admin/settings") async settings(@Req() req: Request) {
    await this.access.require(req, true);
    return this.reports.settings();
  }
  @Put("admin/settings") async saveSettings(
    @Req() req: Request,
    @Body() d: any,
  ) {
    return this.reports.saveSettings(await this.access.require(req, true), d);
  }
  @Get("admin/customers") async customers(@Req() req: Request) {
    await this.access.require(req, true);
    return this.access.customers();
  }
  @Post("admin/customers/link") async linkCustomer(
    @Req() req: Request,
    @Body() d: any,
  ) {
    return this.access.linkImportedCustomer(
      await this.access.require(req, true),
      d,
    );
  }
  @Get("admin/accounts") async accounts(@Req() req: Request) {
    await this.access.require(req, true);
    return this.access.accounts();
  }
  @Put("admin/accounts/:id") async account(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() d: any,
  ) {
    return this.access.updateAccount(
      await this.access.require(req, true),
      pid(id),
      d,
    );
  }
  @Get("admin/audit") async audit(@Req() req: Request) {
    await this.access.require(req, true);
    return this.db.query(
      "SELECT id,actor_id,action,detail,at FROM audit ORDER BY id DESC LIMIT 300",
    );
  }
  private token(req: Request) {
    return req.headers.authorization?.replace(/^Bearer /, "");
  }
}
