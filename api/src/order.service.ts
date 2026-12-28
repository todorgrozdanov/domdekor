import { Injectable, NotFoundException } from "@nestjs/common";
import { Database, Conn, one, rows } from "./db";
import { Actor, hash } from "./access.service";
import {
  contact,
  text,
  integer,
  amount,
  round,
  fail,
  CITIES,
} from "./validation";
import { PRODUCT_SQL } from "./catalog.service";
export const TRANSITIONS: Record<string, string[]> = {
  PREPARING: ["SHIPPED", "CANCELED"],
  SHIPPED: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERY_FAILED", "RETURNING"],
  IN_TRANSIT: ["OUT_FOR_DELIVERY", "DELIVERY_FAILED", "DELIVERED", "RETURNING"],
  OUT_FOR_DELIVERY: ["DELIVERED", "DELIVERY_FAILED", "RETURNING"],
  DELIVERY_FAILED: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "RETURNING"],
  DELIVERED: ["RETURNING"],
  RETURNING: ["RETURNED"],
  RETURNED: [],
  CANCELED: [],
};
@Injectable()
export class OrderService {
  constructor(private db: Database) {}
  async track(token: string, a: Actor | null) {
    token = String(token || "").trim();
    if (/^[a-z0-9]{6}$/i.test(token)) token = token.toUpperCase();
    const found = (
      await this.db.query("SELECT id FROM shop_order WHERE token_hash=$1", [
        hash(token),
      ])
    )[0];
    if (!found) throw new NotFoundException("Нарачката не е пронајдена.");
    return this.get(found.id, a, token);
  }
  async get(
    id: number,
    a: Actor | null,
    token?: string,
    c?: Conn,
  ): Promise<any> {
    const q = (sql: string, args: any[]) =>
      c ? rows(c, sql, args) : this.db.query(sql, args);
    const o = (
      await q(
        `SELECT o.*,p.id AS payment_id,p.due,p.reported,p.received,p.refunded,p.status AS payment_status,s.id AS shipment_id,s.tracking_no,s.eta,s.initial_eta,s.status AS shipment_status,s.closed FROM shop_order o JOIN payment p ON p.order_id=o.id JOIN shipment s ON s.order_id=o.id WHERE o.id=$1`,
        [id],
      )
    )[0];
    if (
      !o ||
      !(
        a?.role === "ADMIN" ||
        (a && o.account_id === a.id) ||
        (token && hash(token) === o.token_hash)
      )
    )
      throw new NotFoundException("Нарачката не е пронајдена.");
    delete o.token_hash;
    delete o.payload_hash;
    o.items = await q(
      "SELECT * FROM order_item WHERE order_id=$1 ORDER BY id",
      [id],
    );
    o.events = await q(
      "SELECT status,at,note,event_time_known FROM shipment_event WHERE shipment_id=$1 ORDER BY id",
      [o.shipment_id],
    );
    o.payment_events = await q(
      "SELECT kind,amount,at,proof_ref,event_time_known FROM payment_event WHERE payment_id=$1 ORDER BY id",
      [o.payment_id],
    );
    o.incidents = await q(
      "SELECT reason,confirmed,at FROM incident WHERE order_id=$1 ORDER BY id",
      [id],
    );
    if (a?.role !== "ADMIN") {
      o.payment_events = o.payment_events.map(
        ({ proof_ref, ...event }: any) => event,
      );
      o.incidents = [];
    }
    return o;
  }
  async list(a: Actor) {
    return this.db.query(
      `SELECT o.id,o.total,o.status,o.created_at,s.status AS shipment_status,p.status AS payment_status FROM shop_order o JOIN shipment s ON s.order_id=o.id JOIN payment p ON p.order_id=o.id ${a.role === "ADMIN" ? "" : "WHERE o.account_id=$1"} ORDER BY o.id DESC`,
      a.role === "ADMIN" ? [] : [a.id],
    );
  }
  async create(cartId: number, a: Actor | null, d: any) {
    const info = contact(d.customer);
    if (d.payment !== "COD" || d.country !== "MK")
      fail("Само плаќање при достава во Северна Македонија.");
    const key = text(d.requestKey, "клуч на нарачка", 12, 100),
      token = text(d.token, "таен код", 6, 100);
    if (token.length === 6 && !/^[A-Z0-9]{6}$/.test(token))
      fail("Потребни се 6 латинични букви и броеви.");
    const fingerprint = hash(
      JSON.stringify({
        cartId,
        accountId: a?.id || null,
        info,
        total: d.expectedTotal,
        token,
      }),
    );
    return this.db.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
      const old = await one(
        c,
        "SELECT * FROM shop_order WHERE request_key=$1",
        [key],
      );
      if (old) {
        if (old.payload_hash !== fingerprint)
          fail("Клучот веќе е употребен за друга нарачка.");
        return { ...(await this.get(old.id, a, token, c)), token };
      }
      if (!/^[A-Z0-9]{6}$/.test(token))
        fail("Новите кодови мора да имаат 6 латинични букви и броеви.");
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        "tracking:" + token,
      ]);
      if (
        await one(c, "SELECT id FROM shop_order WHERE token_hash=$1", [
          hash(token),
        ])
      )
        fail("Кодот е веќе зафатен. Потврдете повторно за нов код.");
      await c.query("SELECT id FROM cart WHERE id=$1 FOR UPDATE", [cartId]);
      const cart = await rows(
        c,
        "SELECT * FROM cart_item WHERE cart_id=$1 ORDER BY variant_id",
        [cartId],
      );
      if (!cart.length) fail("Кошничката е празна.");
      for (const i of cart)
        await c.query(
          "SELECT * FROM inventory WHERE variant_id=$1 FOR UPDATE",
          [i.variant_id],
        );
      const lines = [];
      for (const i of cart) {
        const p = await one(
          c,
          PRODUCT_SQL + " WHERE v.id=$1 FOR UPDATE OF v,p",
          [i.variant_id],
        );
        if (!p.active || !p.variant_active || p.available < i.qty)
          fail("Недоволна залиха: " + p.name);
        lines.push({ ...i, ...p });
      }
      const settings = (
        await one(c, "SELECT value FROM setting WHERE key='delivery'")
      )?.value || { skopje: 150, other: 200, days: 4 };
      const fee = info.city === "Скопје" ? settings.skopje : settings.other,
        total = round(lines.reduce((n, i) => n + i.price * i.qty, 0) + fee);
      if (amount(d.expectedTotal) !== total)
        fail("Цената е променета. Проверете го износот повторно.");
      let customer;
      if (a?.role === "CUSTOMER")
        customer = await one(
          c,
          "UPDATE customer SET name=$1,phone=$2 WHERE account_id=$3 RETURNING id",
          [info.name, info.phone, a.id],
        );
      else
        customer = await one(
          c,
          "INSERT INTO customer(name,phone,email) VALUES($1,$2,$3) RETURNING id",
          [info.name, info.phone, info.email],
        );
      await c.query(
        "INSERT INTO address(customer_id,city,street,postal_code,locality) VALUES($1,$2,$3,$4,$5)",
        [customer.id, info.city, info.street, info.postal, info.locality],
      );
      const order = await one(
        c,
        "INSERT INTO shop_order(customer_id,account_id,cart_id,request_key,payload_hash,token_hash,contact_snapshot,address_snapshot,delivery_fee,total) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        [
          customer.id,
          a?.role === "CUSTOMER" ? a.id : null,
          cartId,
          key,
          fingerprint,
          hash(token),
          JSON.stringify({
            name: info.name,
            phone: info.phone,
            email: info.email,
          }),
          JSON.stringify(info),
          fee,
          total,
        ],
      );
      for (const i of lines) {
        const oi = await one(
          c,
          "INSERT INTO order_item(order_id,variant_id,name,sku,qty,unit_price,recommendation_base) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
          [
            order.id,
            i.variant_id,
            i.name,
            i.sku,
            i.qty,
            i.price,
            i.recommendation_base,
          ],
        );
        await c.query("INSERT INTO reservation VALUES($1,$2,'ACTIVE')", [
          oi.id,
          i.qty,
        ]);
        await c.query(
          "UPDATE inventory SET reserved=reserved+$1 WHERE variant_id=$2",
          [i.qty, i.variant_id],
        );
        await c.query(
          "INSERT INTO inventory_event(variant_id,kind,qty,note) VALUES($1,'RESERVE',$2,$3)",
          [i.variant_id, i.qty, "Нарачка " + order.id],
        );
      }
      await c.query("INSERT INTO payment(order_id,due) VALUES($1,$2)", [
        order.id,
        total,
      ]);
      const shipment = await one(
        c,
        "INSERT INTO shipment(order_id,eta,initial_eta) VALUES($1,current_date+$2::int,current_date+$2::int) RETURNING id",
        [order.id, settings.days],
      );
      await c.query(
        "INSERT INTO shipment_event(shipment_id,status,note) VALUES($1,'PREPARING','Примена нарачка; подготовка во магацинот во Скопје.')",
        [shipment.id],
      );
      await c.query("DELETE FROM cart_item WHERE cart_id=$1", [cartId]);
      return { ...(await this.get(order.id, a, token, c)), token };
    });
  }
  async cancel(id: number, a: Actor | null, token?: string) {
    await this.get(id, a, token);
    return this.db.tx(async (c) => {
      const s = await one(
        c,
        "SELECT * FROM shipment WHERE order_id=$1 FOR UPDATE",
        [id],
      );
      if (s.status !== "PREPARING" || s.closed)
        fail("Откажување е дозволено само пред предавање на курир.");
      const lines = await rows(
        c,
        "SELECT oi.*,r.state FROM order_item oi JOIN reservation r ON r.order_item_id=oi.id WHERE order_id=$1 ORDER BY variant_id",
        [id],
      );
      for (const i of lines) {
        await c.query(
          "UPDATE inventory SET reserved=reserved-$1 WHERE variant_id=$2",
          [i.qty, i.variant_id],
        );
        await c.query(
          "UPDATE reservation SET state='RELEASED' WHERE order_item_id=$1",
          [i.id],
        );
        await c.query(
          "INSERT INTO inventory_event(variant_id,kind,qty,note,actor_id) VALUES($1,'RELEASE',$2,$3,$4)",
          [i.variant_id, i.qty, "Откажана нарачка " + id, a?.id || null],
        );
      }
      await c.query(
        "UPDATE shipment SET status='CANCELED',closed=true WHERE id=$1",
        [s.id],
      );
      await c.query("UPDATE shop_order SET status='CANCELED' WHERE id=$1", [
        id,
      ]);
      await c.query(
        "UPDATE payment SET due=0,status=CASE WHEN received>refunded THEN 'REFUND_DUE' ELSE 'CANCELED' END WHERE order_id=$1",
        [id],
      );
      await c.query(
        "INSERT INTO shipment_event(shipment_id,status,note,actor_id) VALUES($1,'CANCELED','Откажана пред предавање; резервацијата е ослободена.',$2)",
        [s.id, a?.id || null],
      );
      return { ok: true };
    });
  }
  async requestReturn(
    id: number,
    a: Actor | null,
    token: string | undefined,
    d: any,
  ) {
    await this.get(id, a, token);
    const note = text(d.note, "причина", 3, 200);
    return this.transition(id, { status: "RETURNING", note }, a, true);
  }
  async transition(
    id: number,
    d: any,
    a: Actor | null,
    customerRequest = false,
  ) {
    return this.db.tx(async (c) => {
      const s = await one(
        c,
        "SELECT * FROM shipment WHERE order_id=$1 FOR UPDATE",
        [id],
      );
      if (!s) fail("Нема пратка.");
      if (s.closed) fail("Пратката е затворена.");
      if (
        !(
          TRANSITIONS[s.status]?.includes(d.status) ||
          (d.status === s.status &&
            (s.status === "IN_TRANSIT" || d.eta) &&
            (s.status === "IN_TRANSIT" || d.eta !== s.eta) &&
            !["DELIVERED", "RETURNED", "CANCELED"].includes(s.status))
        ) ||
        ["CANCELED", "RETURNED"].includes(d.status)
      )
        fail("Недозволена промена на статус.");
      if (customerRequest && d.status !== "RETURNING")
        fail("Недозволено барање.");
      const note = text(d.note, "забелешка / курирска информација", 3, 200);
      if (
        s.status === "SHIPPED" &&
        ["OUT_FOR_DELIVERY", "DELIVERY_FAILED", "RETURNING"].includes(d.status)
      )
        await c.query(
          "INSERT INTO shipment_event(shipment_id,status,note,actor_id) VALUES($1,'IN_TRANSIT',$2,$3)",
          [
            s.id,
            "Во транспорт пред следниот внесен статус. " + note,
            a?.id || null,
          ],
        );
      let tracking = s.tracking_no;
      if (d.status === "SHIPPED" && d.status !== s.status) {
        tracking = text(d.tracking_no, "број на пратка", 3, 80);
        const lines = await rows(
          c,
          "SELECT * FROM order_item WHERE order_id=$1 ORDER BY variant_id",
          [id],
        );
        for (const i of lines) {
          await c.query(
            "UPDATE inventory SET on_hand=on_hand-$1,reserved=reserved-$1 WHERE variant_id=$2",
            [i.qty, i.variant_id],
          );
          await c.query(
            "UPDATE reservation SET state='ISSUED' WHERE order_item_id=$1 AND state='ACTIVE'",
            [i.id],
          );
          await c.query(
            "INSERT INTO inventory_event(variant_id,kind,qty,note,actor_id) VALUES($1,'ISSUE',$2,$3,$4)",
            [i.variant_id, i.qty, "Предавање нарачка " + id, a?.id],
          );
        }
      }
      const eta = d.eta ? text(d.eta, "рок", 10, 10) : s.eta;
      if (d.eta && !/^\d{4}-\d{2}-\d{2}$/.test(d.eta)) fail("Невалиден рок.");
      await c.query(
        "UPDATE shipment SET status=$1,tracking_no=$2,eta=$3 WHERE id=$4",
        [d.status, tracking, eta, s.id],
      );
      if (["SHIPPED", "DELIVERED", "RETURNING"].includes(d.status))
        await c.query("UPDATE shop_order SET status=$1 WHERE id=$2", [
          d.status,
          id,
        ]);
      await c.query(
        "INSERT INTO shipment_event(shipment_id,status,note,actor_id) VALUES($1,$2,$3,$4)",
        [s.id, d.status, note, a?.id || null],
      );
      return { ok: true };
    });
  }
  async receiveReturn(id: number, a: Actor, d: any) {
    if (!Array.isArray(d.items) || !d.items.length)
      fail("Изберете примени ставки.");
    text(d.note, "проверка на прием", 3, 200);
    return this.db.tx(async (c) => {
      const s = await one(
        c,
        "SELECT * FROM shipment WHERE order_id=$1 FOR UPDATE",
        [id],
      );
      if (s?.status !== "RETURNING" || s.closed)
        fail("Пратката не е во враќање.");
      const lines = await rows(
        c,
        "SELECT * FROM order_item WHERE order_id=$1 ORDER BY variant_id",
        [id],
      );
      const seen = new Set();
      for (const r of d.items) {
        integer(r.id, "ставка", 1);
        integer(r.good, "исправни", 0);
        integer(r.damaged, "оштетени", 0);
        if (seen.has(r.id)) fail("Дуплирана ставка.");
        seen.add(r.id);
        const line = lines.find((i) => i.id === r.id);
        if (
          !line ||
          r.good + r.damaged < 1 ||
          r.good + r.damaged > line.qty - line.returned_qty
        )
          fail("Невалидна вратена количина.");
        await c.query(
          "UPDATE inventory SET on_hand=on_hand+$1,damaged=damaged+$2 WHERE variant_id=$3",
          [r.good + r.damaged, r.damaged, line.variant_id],
        );
        await c.query(
          "UPDATE order_item SET returned_qty=returned_qty+$1 WHERE id=$2",
          [r.good + r.damaged, line.id],
        );
        await c.query(
          "INSERT INTO inventory_event(variant_id,kind,qty,note,actor_id) VALUES($1,'RETURN_GOOD',$2,$3,$4),($1,'RETURN_DAMAGED',$5,$3,$4)",
          [line.variant_id, r.good, d.note, a.id, r.damaged],
        );
      }
      await c.query("UPDATE shipment SET status='RETURNED' WHERE id=$1", [
        s.id,
      ]);
      await c.query("UPDATE shop_order SET status='RETURNED' WHERE id=$1", [
        id,
      ]);
      const due = await one(
        c,
        "SELECT COALESCE(sum((qty-returned_qty)*unit_price),0) AS remaining FROM order_item WHERE order_id=$1",
        [id],
      );
      const order = await one(
        c,
        "SELECT delivery_fee FROM shop_order WHERE id=$1",
        [id],
      );
      const newDue = round(
        due.remaining + (due.remaining > 0 ? order.delivery_fee : 0),
      );
      await c.query(
        "UPDATE payment SET due=$1,status=CASE WHEN received-refunded>$1 THEN 'REFUND_DUE' WHEN received-refunded=$1 THEN 'RECONCILED' ELSE 'DUE' END WHERE order_id=$2",
        [newDue, id],
      );
      await c.query(
        "INSERT INTO shipment_event(shipment_id,status,note,actor_id) VALUES($1,'RETURNED',$2,$3)",
        [s.id, d.note, a.id],
      );
      return { ok: true };
    });
  }
  async close(id: number, a: Actor) {
    return this.db.tx(async (c) => {
      const s = await one(
        c,
        "SELECT * FROM shipment WHERE order_id=$1 FOR UPDATE",
        [id],
      );
      if (!s || !["DELIVERED", "RETURNED", "CANCELED"].includes(s.status))
        fail("Има отворена достава или враќање.");
      if (s.closed) return { ok: true };
      await c.query("UPDATE shipment SET closed=true WHERE id=$1", [s.id]);
      await c.query(
        "INSERT INTO shipment_event(shipment_id,status,note,actor_id) VALUES($1,$2,$3,$4)",
        [
          s.id,
          s.status,
          "Следењето е затворено; финансиското усогласување е независно.",
          a.id,
        ],
      );
      return { ok: true };
    });
  }
  async payment(id: number, a: Actor, d: any) {
    const value = amount(d.amount, "износ", true),
      proof = text(d.proof, "доказ / референца", 3, 150);
    if (!["REPORT", "RECEIVE", "REFUND"].includes(d.kind))
      fail("Невалиден финансиски настан.");
    return this.db.tx(async (c) => {
      await c.query("SELECT id FROM shipment WHERE order_id=$1 FOR UPDATE", [
        id,
      ]);
      const p = await one(
        c,
        "SELECT * FROM payment WHERE order_id=$1 FOR UPDATE",
        [id],
      );
      if (!p) fail("Нема обврска.");
      const o = await one(
        c,
        "SELECT status,total FROM shop_order WHERE id=$1",
        [id],
      );
      if (d.kind === "REPORT") {
        if (value > o.total) fail("Пријавениот откуп е поголем од нарачката.");
        p.reported = value;
      }
      if (d.kind === "RECEIVE") {
        if (round(p.received + value) > o.total)
          fail("Приливот е поголем од нарачката.");
        p.received = round(p.received + value);
      }
      if (d.kind === "REFUND") {
        if (
          !["RETURNED", "CANCELED"].includes(o.status) ||
          value > round(p.received - p.refunded - p.due)
        )
          fail("Нема толкав износ за поврат по откажување/прием на враќање.");
        p.refunded = round(p.refunded + value);
      }
      const net = round(p.received - p.refunded),
        status =
          net > p.due
            ? "REFUND_DUE"
            : net === p.due
              ? "RECONCILED"
              : p.received
                ? "PARTIAL"
                : p.reported
                  ? "REPORTED"
                  : "DUE";
      await c.query(
        "UPDATE payment SET reported=$1,received=$2,refunded=$3,status=$4,proof_ref=$5 WHERE id=$6",
        [p.reported, p.received, p.refunded, status, proof, p.id],
      );
      await c.query(
        "INSERT INTO payment_event(payment_id,kind,amount,proof_ref,actor_id) VALUES($1,$2,$3,$4,$5)",
        [p.id, d.kind, value, proof, a.id],
      );
      return { ok: true };
    });
  }
  async incident(id: number, a: Actor, d: any) {
    const reason = text(d.reason, "пропуст", 3, 200);
    await this.db.query(
      "INSERT INTO incident(order_id,reason,actor_id,confirmed) VALUES($1,$2,$3,$4)",
      [id, reason, a.id, d.confirmed !== false],
    );
    return { ok: true };
  }
  async courierCsv(a: Actor) {
    const data = await this.db.query(
      "SELECT o.id,o.contact_snapshot->>'name' AS name,o.contact_snapshot->>'phone' AS phone,COALESCE(NULLIF(o.address_snapshot->>'locality',''),o.address_snapshot->>'city') AS city,o.address_snapshot->>'street' AS street,o.address_snapshot->>'postal' AS postal,p.due,s.tracking_no FROM shop_order o JOIN shipment s ON s.order_id=o.id JOIN payment p ON p.order_id=o.id WHERE s.status='PREPARING' ORDER BY o.id",
    );
    const quote = (x: any) =>
      '"' +
      String(x ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replace(/"/g, '""') +
      '"';
    return (
      "\uFEFF" +
      [
        [
          "order",
          "name",
          "phone",
          "city",
          "street",
          "postal",
          "COD_MKD",
          "tracking",
        ],
        ...data.map((r) => Object.values(r)),
      ]
        .map((r) => r.map(quote).join(","))
        .join("\r\n")
    );
  }
}
