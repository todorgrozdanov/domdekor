import { Injectable } from "@nestjs/common";
import { Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { Database, Conn, one, rows } from "./db";
import { Actor, hash } from "./access.service";
import { text, integer, amount, fail } from "./validation";
export const PRODUCT_SQL = `SELECT v.id,v.product_id,v.sku,v.color,v.size,v.price,v.active AS variant_active,p.name,p.category,p.description,p.image_url,p.active,i.on_hand,i.reserved,i.damaged,(i.on_hand-i.reserved-i.damaged) AS available FROM variant v JOIN product p ON p.id=v.product_id JOIN inventory i ON i.variant_id=v.id`;
@Injectable()
export class CatalogService {
  constructor(private db: Database) {}
  async list(admin = false) {
    return this.db.query(
      PRODUCT_SQL +
        (admin ? "" : " WHERE p.active AND v.active") +
        " ORDER BY v.id",
    );
  }
  validateProduct(d: any) {
    text(d.name, "производ", 2, 150);
    text(d.category, "категорија", 2, 60);
    text(d.sku, "SKU", 2, 60);
    amount(d.price, "цена");
    if (d.active !== undefined && typeof d.active !== "boolean")
      fail("Невалидна активност.");
    if (d.variantActive !== undefined && typeof d.variantActive !== "boolean")
      fail("Невалидна варијанта.");
    const image = d.image_url || "/static/vase.svg";
    if (
      !/^(?:\/static\/[a-z0-9-]+\.svg|\/api\/media\/[a-f0-9-]{36})$/.test(image)
    )
      fail("Изберете фотографија или локална илустрација.");
  }
  async saveProduct(c: Conn, d: any, id?: number) {
    this.validateProduct(d);
    d = {
      ...d,
      name: d.name.trim(),
      category: d.category.trim(),
      sku: d.sku.trim().toUpperCase(),
      color: String(d.color || "").trim(),
      size: String(d.size || "").trim(),
      description: String(d.description || "").trim(),
    };
    if (
      d.image_url?.startsWith("/api/media/") &&
      !(await one(c, "SELECT id FROM media WHERE id=$1", [
        d.image_url.split("/").pop(),
      ]))
    )
      fail("Фотографијата не постои.");
    let variant;
    if (id) {
      const old = await one(c, "SELECT * FROM variant WHERE id=$1 FOR UPDATE", [
        id,
      ]);
      if (!old) fail("Производот не постои.");
      await c.query(
        "UPDATE product SET name=$1,category=$2,description=$3,image_url=$4,active=$5 WHERE id=$6",
        [
          d.name,
          d.category,
          d.description || "",
          d.image_url || "/static/vase.svg",
          d.active !== false,
          old.product_id,
        ],
      );
      variant = await one(
        c,
        "UPDATE variant SET sku=$1,color=$2,size=$3,price=$4,active=$5 WHERE id=$6 RETURNING *",
        [
          d.sku,
          d.color || "",
          d.size || "",
          d.price,
          d.variantActive !== false,
          id,
        ],
      );
    } else {
      let p;
      if (d.productId) {
        p = await one(c, "SELECT id FROM product WHERE id=$1", [
          integer(d.productId, "производ", 1),
        ]);
        if (!p) fail("Основниот производ не постои.");
      } else
        p = await one(
          c,
          "INSERT INTO product(name,category,description,image_url,active) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [
            d.name,
            d.category,
            d.description || "",
            d.image_url || "/static/vase.svg",
            d.active !== false,
          ],
        );
      variant = await one(
        c,
        "INSERT INTO variant(product_id,sku,color,size,price,active) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [
          p.id,
          d.sku,
          d.color || "",
          d.size || "",
          d.price,
          d.variantActive !== false,
        ],
      );
      await c.query("INSERT INTO inventory(variant_id) VALUES($1)", [
        variant.id,
      ]);
    }
    return variant;
  }
  async maintain(a: Actor, d: any, id?: number) {
    return this.db.tx(async (c) => {
      const result = await this.saveProduct(c, d, id);
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,$2,$3)",
        [a.id, "CATALOG", JSON.stringify({ id: result.id })],
      );
      return result;
    });
  }
  async adjust(a: Actor, id: number, d: any) {
    integer(id, "варијанта", 1);
    const qty = integer(d.qty, "количина", 1),
      note = text(d.note, "причина", 3, 200);
    if (!["RECEIVE", "REMOVE", "DAMAGE", "REPAIR"].includes(d.kind))
      fail("Невалиден тип на движење.");
    return this.db.tx(async (c) => {
      const i = await one(
        c,
        "SELECT * FROM inventory WHERE variant_id=$1 FOR UPDATE",
        [id],
      );
      if (!i) fail("Нема варијанта.");
      const available = i.on_hand - i.reserved - i.damaged;
      if (["REMOVE", "DAMAGE"].includes(d.kind) && qty > available)
        fail("Нема доволна слободна залиха.");
      if (d.kind === "REPAIR" && qty > i.damaged)
        fail("Нема толку оштетени парчиња.");
      const onHand =
          i.on_hand +
          (d.kind === "RECEIVE" ? qty : d.kind === "REMOVE" ? -qty : 0),
        damaged =
          i.damaged +
          (d.kind === "DAMAGE" ? qty : d.kind === "REPAIR" ? -qty : 0);
      await c.query(
        "UPDATE inventory SET on_hand=$1,damaged=$2 WHERE variant_id=$3",
        [onHand, damaged, id],
      );
      await c.query(
        "INSERT INTO inventory_event(variant_id,kind,qty,note,actor_id) VALUES($1,$2,$3,$4,$5)",
        [id, d.kind, qty, note, a.id],
      );
      return { ok: true };
    });
  }
  async cartId(req: Request, res: Response, a: Actor | null, c: Conn) {
    if (a) {
      return (
        await one(
          c,
          "INSERT INTO cart(account_id) VALUES($1) ON CONFLICT(account_id) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING id",
          [a.id],
        )
      ).id;
    }
    let token = req.cookies.dd_cart;
    if (!token || !/^[\w-]{40,60}$/.test(token)) {
      token = randomBytes(32).toString("base64url");
      res.cookie("dd_cart", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: process.env.COOKIE_SECURE === "true",
        maxAge: 30 * 86400000,
        path: "/",
      });
    }
    return (
      await one(
        c,
        "INSERT INTO cart(guest_token_hash) VALUES($1) ON CONFLICT(guest_token_hash) DO UPDATE SET guest_token_hash=EXCLUDED.guest_token_hash RETURNING id",
        [hash(token)],
      )
    ).id;
  }
  async cart(req: Request, res: Response, a: Actor | null) {
    return this.db.tx(async (c) => {
      const id = await this.cartId(req, res, a, c);
      const items = await rows(
        c,
        `SELECT ci.qty,ci.recommendation_base,${PRODUCT_SQL.slice(7)} JOIN cart_item ci ON ci.variant_id=v.id WHERE ci.cart_id=$1 ORDER BY v.id`,
        [id],
      );
      return { id, items };
    });
  }
  async setCart(req: Request, res: Response, a: Actor | null, d: any) {
    if (!Array.isArray(d.items) || d.items.length > 40)
      fail("Невалидна кошничка.");
    return this.db.tx(async (c) => {
      const id = await this.cartId(req, res, a, c);
      await c.query("SELECT id FROM cart WHERE id=$1 FOR UPDATE", [id]);
      const previous = await rows(
        c,
        "SELECT variant_id,qty FROM cart_item WHERE cart_id=$1",
        [id],
      );
      const seen = new Set();
      for (const i of d.items) {
        integer(i.id, "производ", 1);
        integer(i.qty, "количина", 1, 99);
        if (seen.has(i.id)) fail("Дуплирана ставка.");
        seen.add(i.id);
        const p = await one(c, PRODUCT_SQL + " WHERE v.id=$1", [i.id]);
        if (
          (!p?.active || !p.variant_active) &&
          !previous.some((x) => x.variant_id === i.id && i.qty <= x.qty)
        )
          fail("Производот повеќе не е достапен: " + (p?.name || i.id));
        if (
          p.available < i.qty &&
          !previous.some((x) => x.variant_id === i.id && i.qty <= x.qty)
        )
          fail(
            `Недоволна залиха за „${p.name}“. Достапни се ${p.available} парчиња; избрани се ${i.qty}.`,
          );
        if (i.recommendation_base) {
          const r = await one(
            c,
            "SELECT * FROM recommendation_rule WHERE base_id=$1 AND related_id=$2 AND active",
            [integer(i.recommendation_base, "основен производ", 1), i.id],
          );
          if (!r || !d.items.some((b: any) => b.id === i.recommendation_base))
            i.recommendation_base = null;
        }
      }
      await c.query("DELETE FROM cart_item WHERE cart_id=$1", [id]);
      for (const i of d.items)
        await c.query("INSERT INTO cart_item VALUES($1,$2,$3,$4)", [
          id,
          i.id,
          i.qty,
          i.recommendation_base || null,
        ]);
      return { ok: true };
    });
  }
  async rules() {
    return this.db.query(
      "SELECT r.*,b.sku AS base_sku,v.sku AS related_sku FROM recommendation_rule r JOIN variant b ON b.id=r.base_id JOIN variant v ON v.id=r.related_id ORDER BY priority,base_id,related_id",
    );
  }
  async saveRule(a: Actor, d: any) {
    const base = integer(d.base_id, "основен производ", 1),
      related = integer(d.related_id, "додаток", 1),
      priority = integer(d.priority, "приоритет", 1, 100);
    if (base === related || typeof d.active !== "boolean")
      fail("Невалидно правило.");
    return this.db.tx(async (c) => {
      const result = await one(
        c,
        "INSERT INTO recommendation_rule VALUES($1,$2,$3,$4) ON CONFLICT(base_id,related_id) DO UPDATE SET priority=$3,active=$4 RETURNING *",
        [base, related, priority, d.active],
      );
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,$2,$3)",
        [a.id, "RULE", JSON.stringify(result)],
      );
      return result;
    });
  }
  async suggest(cartId: number, base?: number) {
    const selected = await this.db.query(
      "SELECT variant_id FROM cart_item WHERE cart_id=$1",
      [cartId],
    );
    const ids = selected.map((i) => i.variant_id);
    if (base && !ids.includes(base)) ids.push(integer(base, "производ", 1));
    if (!ids.length) return [];
    return this.db
      .query(
        `SELECT DISTINCT ON (v.id) ${PRODUCT_SQL.split(" FROM ")[0].slice(7)},r.base_id,r.priority FROM recommendation_rule r JOIN variant bv ON bv.id=r.base_id JOIN product bp ON bp.id=bv.product_id JOIN variant v ON v.id=r.related_id JOIN product p ON p.id=v.product_id JOIN inventory i ON i.variant_id=v.id WHERE r.active AND bv.active AND bp.active AND r.base_id=ANY($1::int[]) AND NOT (v.id=ANY($2::int[])) AND v.active AND p.active AND i.on_hand-i.reserved-i.damaged>0 ORDER BY v.id,r.priority,r.base_id`,
        [ids, selected.map((i) => i.variant_id)],
      )
      .then((r) => r.sort((a, b) => a.priority - b.priority || a.id - b.id));
  }
  async decision(cartId: number, d: any) {
    if (!["SHOWN", "ACCEPTED", "SKIPPED"].includes(d.kind))
      fail("Невалиден настан.");
    await this.db.query(
      "INSERT INTO recommendation_event(cart_id,base_id,related_id,kind) VALUES($1,$2,$3,$4)",
      [
        cartId,
        integer(d.base_id, "основа", 1),
        integer(d.related_id, "додаток", 1),
        d.kind,
      ],
    );
    return { ok: true };
  }
}
