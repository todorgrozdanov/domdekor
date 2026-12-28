import { MediaService } from "./media.service";
import { Injectable } from "@nestjs/common";
import { parse } from "csv-parse/sync";
import { randomBytes } from "node:crypto";
import { Database, Conn, one, rows } from "./db";
import { CatalogService } from "./catalog.service";
import { Actor, hash } from "./access.service";
import { contact, text, integer, amount, fail, round } from "./validation";
@Injectable()
export class ImportService {
  constructor(
    private db: Database,
    private catalog: CatalogService,
    private media: MediaService,
  ) {}
  decode(d: any): any[] {
    let list: any[];
    if (d.format === "CSV") {
      list = parse(text(d.content, "CSV", 1, 500000), {
        columns: true,
        skip_empty_lines: true,
        bom: true,
      }).map((r: any) => ({
        entity: r.entity || "product",
        sourceKey: r.sourceKey,
        payload: r.payload
          ? JSON.parse(r.payload)
          : {
              sku: r.sku,
              name: r.name,
              category: r.category,
              description: r.description || "",
              price: r.price === "" ? NaN : Number(r.price),
              onHand: r.onHand === "" ? NaN : Number(r.onHand),
              damaged: Number(r.damaged || 0),
              color: r.color || "",
              size: r.size || "",
              image_url: r.image_url || r.imageUrl || "/static/vase.svg",
              active: r.active !== "false",
            },
      }));
    } else {
      if (!Array.isArray(d.rows) || !d.rows.length || d.rows.length > 300)
        fail("Очекуван е пакет од 1–300 редови.");
      list = d.rows;
    }
    return list.map((r) => {
      const p = { ...r.payload };
      if (r.entity === "product") {
        if (typeof p.sku === "string") p.sku = p.sku.trim().toUpperCase();
        p.image_url = p.image_url || p.imageUrl || "/static/vase.svg";
      }
      if (r.entity === "order" && Array.isArray(p.items))
        p.items = p.items.map((i: any) => ({
          ...i,
          sku: typeof i.sku === "string" ? i.sku.trim().toUpperCase() : i.sku,
        }));
      return {
        ...r,
        sourceKey:
          typeof r.sourceKey === "string" ? r.sourceKey.trim() : r.sourceKey,
        payload: p,
      };
    });
  }
  validate(r: any) {
    text(r.sourceKey, "изворна шифра", 1, 100);
    if (!["product", "customer", "order"].includes(r.entity))
      fail("Тип: product, customer или order.");
    const p = r.payload;
    if (!p || typeof p !== "object") fail("Недостасува содржина.");
    if (r.entity === "product") {
      this.catalog.validateProduct(p);
      integer(p.onHand, "физичка залиха");
      integer(p.damaged || 0, "оштетени");
      if (p.damaged > p.onHand)
        fail("Оштетените се поголеми од физичката залиха.");
    }
    if (r.entity === "customer") contact(p);
    if (r.entity === "order") {
      contact(p.customer);
      if (
        ![
          "PREPARING",
          "SHIPPED",
          "IN_TRANSIT",
          "OUT_FOR_DELIVERY",
          "DELIVERY_FAILED",
          "DELIVERED",
          "RETURNING",
          "CANCELED",
          "RETURNED",
        ].includes(p.shipment)
      )
        fail("Невалиден увозен статус.");
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > 40)
        fail("Недостасуваат ставки.");
      const skus = new Set();
      for (const i of p.items) {
        text(i.sku, "SKU");
        integer(i.qty, "количина", 1, 99);
        amount(i.unitPrice, "историска цена");
        if (skus.has(i.sku)) fail("Дуплирано SKU во нарачка.");
        skus.add(i.sku);
        integer(i.returnedQty || 0, "вратени", 0, i.qty);
      }
      for (const field of [
        "reportedAt",
        "receivedAt",
        "refundedAt",
        "shipmentAt",
      ])
        if (p[field] && !Number.isFinite(Date.parse(p[field])))
          fail("Невалиден изворен датум: " + field);
      amount(p.deliveryFee, "достава");
      amount(p.received || 0);
      amount(p.refunded || 0);
      amount(p.reported || 0);
      const total = round(
        p.items.reduce((n: number, i: any) => n + i.qty * i.unitPrice, 0) +
          p.deliveryFee,
      );
      if (
        p.received > total ||
        p.refunded > (p.received || 0) ||
        p.reported > total
      )
        fail("Неусогласена историска наплата.");
      if ((p.received || p.reported || p.refunded) && !p.proofRef)
        fail("Потребен е доказ за историска наплата.");
      if (!p.createdAt || !Number.isFinite(Date.parse(p.createdAt)))
        fail("Потребен е датум на изворната нарачка.");
      amount(total, "вкупен износ");
      if (p.shipment !== "RETURNED" && p.items.some((i: any) => i.returnedQty))
        fail(
          "Вратени количества се дозволени само за физички примено враќање.",
        );
      if (
        p.closed === true &&
        !["CANCELED", "DELIVERED", "RETURNED"].includes(p.shipment)
      )
        fail("Отворен обид или враќање не може да биде затворено.");
      if (p.customerSourceKey)
        text(p.customerSourceKey, "изворна шифра на купувач", 1, 100);
    }
  }
  async check(a: Actor, d: any) {
    let list: any[];
    try {
      list = this.decode(d);
    } catch (e: any) {
      fail("Невалиден увоз: " + e.message);
    }
    if (!list!.length || list!.length > 300) fail("Дозволени се 1–300 редови.");
    const sourceHash = hash(JSON.stringify(list!)),
      old = (
        await this.db.query(
          "SELECT id FROM import_batch WHERE source_hash=$1",
          [sourceHash],
        )
      )[0];
    if (old) return this.detail(old.id);
    const seen = new Set(),
      skuSeen = new Set();
    const checked = list!.map((r: any) => {
      let error: null | string = null;
      try {
        this.validate(r);
        const key = r.entity + ":" + r.sourceKey;
        if (seen.has(key)) fail("Дуплирана изворна шифра.");
        seen.add(key);
        if (r.entity === "product") {
          if (skuSeen.has(r.payload.sku)) fail("Дуплирано SKU во пакетот.");
          skuSeen.add(r.payload.sku);
        }
      } catch (e: any) {
        error = e.message;
      }
      return { ...r, error };
    });
    const known = new Set(
      (await this.db.query("SELECT sku FROM variant")).map((r) => r.sku),
    );
    for (const r of checked)
      if (r.entity === "product" && !r.error) known.add(r.payload.sku);
    for (const r of checked)
      if (r.entity === "order" && !r.error) {
        const missing = r.payload.items.find((i: any) => !known.has(i.sku));
        if (missing) r.error = "Непознато SKU: " + missing.sku;
      }
    const applied = await this.db.query(
      "SELECT r.entity_type,r.source_key,r.payload FROM import_row r JOIN import_batch b ON b.id=r.batch_id WHERE b.status='APPLIED'",
    );
    for (const r of checked) {
      const prior = applied.find(
        (x) => x.entity_type === r.entity && x.source_key === r.sourceKey,
      );
      if (prior && !r.error) {
        if (r.entity !== "product")
          r.error = "Изворната шифра веќе е пренесена во претходен пакет.";
        else if (prior.payload.sku !== r.payload.sku)
          r.error = "Изворната шифра е поврзана со друго SKU.";
      }
    }
    const knownCustomers = new Set(
      applied
        .filter((x) => x.entity_type === "customer")
        .map((x) => x.source_key),
    );
    for (const r of checked)
      if (r.entity === "customer" && !r.error) knownCustomers.add(r.sourceKey);
    const available = new Map(
      (
        await this.db.query(
          "SELECT v.sku,i.on_hand,i.reserved,i.damaged FROM variant v JOIN inventory i ON i.variant_id=v.id",
        )
      ).map((i) => [i.sku, i.on_hand - i.reserved - i.damaged]),
    );
    for (const r of checked)
      if (r.entity === "product" && !r.error) {
        try {
          if (r.payload.imageData) await this.media.decode(r.payload.imageData);
          else if (
            r.payload.image_url?.startsWith("/api/media/") &&
            !(
              await this.db.query("SELECT id FROM media WHERE id=$1", [
                r.payload.image_url.split("/").pop(),
              ])
            ).length
          )
            fail("Фотографијата не постои.");
          const current = (
            await this.db.query(
              "SELECT i.reserved FROM variant v JOIN inventory i ON i.variant_id=v.id WHERE v.sku=$1",
              [r.payload.sku],
            )
          )[0];
          available.set(
            r.payload.sku,
            r.payload.onHand -
              (r.payload.damaged || 0) -
              (current?.reserved || 0),
          );
          if (available.get(r.payload.sku)! < 0)
            fail("Недоволна физичка залиха за постојните резервации.");
        } catch (e: any) {
          r.error = e.message;
        }
      }
    for (const r of checked)
      if (r.entity === "order" && !r.error) {
        if (
          r.payload.customerSourceKey &&
          !knownCustomers.has(r.payload.customerSourceKey)
        )
          r.error = "Непозната изворна шифра на купувач.";
        if (r.payload.shipment === "PREPARING")
          for (const i of r.payload.items) {
            const free = available.get(i.sku) || 0;
            if (free < i.qty) {
              r.error = "Недоволна залиха за отворени нарачки: " + i.sku;
              break;
            }
            available.set(i.sku, free - i.qty);
          }
      }
    const errors = checked.filter((r: any) => r.error).length;
    return this.db.tx(async (c) => {
      const b = await one(
        c,
        "INSERT INTO import_batch(source_hash,status,counts) VALUES($1,$2,$3) RETURNING id",
        [
          sourceHash,
          errors ? "INVALID" : "CHECKED",
          JSON.stringify({
            rows: checked.length,
            errors,
            products: checked.filter((r: any) => r.entity === "product").length,
            customers: checked.filter((r: any) => r.entity === "customer")
              .length,
            orders: checked.filter((r: any) => r.entity === "order").length,
            stockUnits: checked
              .filter((r: any) => r.entity === "product" && !r.error)
              .reduce((n: number, r: any) => n + r.payload.onHand, 0),
            orderTotal: round(
              checked
                .filter((r: any) => r.entity === "order" && !r.error)
                .reduce(
                  (n: number, r: any) =>
                    n +
                    r.payload.items.reduce(
                      (s: number, i: any) => s + i.qty * i.unitPrice,
                      0,
                    ) +
                    r.payload.deliveryFee,
                  0,
                ),
            ),
            received: round(
              checked
                .filter((r: any) => r.entity === "order" && !r.error)
                .reduce(
                  (n: number, r: any) => n + (r.payload.received || 0),
                  0,
                ),
            ),
            refunded: round(
              checked
                .filter((r: any) => r.entity === "order" && !r.error)
                .reduce(
                  (n: number, r: any) => n + (r.payload.refunded || 0),
                  0,
                ),
            ),
          }),
        ],
      );
      for (let i = 0; i < checked.length; i++) {
        const r = checked[i];
        await c.query(
          "INSERT INTO import_row(batch_id,source_key,entity_type,payload,error) VALUES($1,$2,$3,$4,$5)",
          [
            b.id,
            (r.sourceKey || "row-" + i) +
              (checked.findIndex(
                (x: any) =>
                  x.sourceKey === r.sourceKey && x.entity === r.entity,
              ) !== i
                ? "#duplicate-" + i
                : ""),
            r.entity || "unknown",
            JSON.stringify(r.payload || {}),
            r.error,
          ],
        );
      }
      return this.detail(b.id, c);
    });
  }
  async detail(id: number, c?: Conn) {
    const q = (s: string, p: any[]) =>
      c ? rows(c, s, p) : this.db.query(s, p);
    const b = (
      await q(
        "SELECT id,source_hash,status,approved_by,counts,created_at,applied_at FROM import_batch WHERE id=$1",
        [id],
      )
    )[0];
    if (!b) fail("Увозниот пакет не постои.");
    b.rows = await q(
      "SELECT id,source_key,entity_type,payload,error,target_id FROM import_row WHERE batch_id=$1 ORDER BY id",
      [id],
    );
    return b;
  }
  async list() {
    return this.db.query(
      "SELECT id,status,counts,created_at,applied_at,approved_by FROM import_batch ORDER BY id DESC",
    );
  }
  async apply(a: Actor, id: number, d: any) {
    if (d.confirm !== true)
      fail("Потребно е изречно одобрување на проверениот пакет.");
    return this.db.tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(71902)");
      const b = await one(
        c,
        "SELECT * FROM import_batch WHERE id=$1 FOR UPDATE",
        [id],
      );
      if (b?.status !== "CHECKED")
        fail("Пакетот е невалиден или веќе применет.");
      const records = await rows(
        c,
        "SELECT * FROM import_row WHERE batch_id=$1 ORDER BY id",
        [id],
      );
      for (const r of records) {
        const prior = await one(
          c,
          "SELECT r.payload FROM import_row r JOIN import_batch b ON b.id=r.batch_id WHERE b.status='APPLIED' AND r.entity_type=$1 AND r.source_key=$2 LIMIT 1",
          [r.entity_type, r.source_key],
        );
        if (
          prior &&
          (r.entity_type !== "product" || prior.payload.sku !== r.payload.sku)
        )
          fail("Изворната шифра е веќе пренесена: " + r.source_key);
      }
      const backup: any = {};
      for (const table of [
        "product",
        "variant",
        "inventory",
        "customer",
        "address",
        "shop_order",
        "order_item",
        "reservation",
        "payment",
        "shipment",
      ])
        backup[table] = await rows(c, `SELECT * FROM ${table}`);
      for (const r of records.filter((r) => r.entity_type === "product")) {
        const p = r.payload;
        this.validate({
          entity: r.entity_type,
          sourceKey: r.source_key,
          payload: p,
        });
        const existing = await one(c, "SELECT id FROM variant WHERE sku=$1", [
          p.sku,
        ]);
        const input = p.imageData
          ? { ...p, ...(await this.media.save(a, p.imageData, c)) }
          : p;
        const v = await this.catalog.saveProduct(c, input, existing?.id);
        const i = await one(
          c,
          "SELECT * FROM inventory WHERE variant_id=$1 FOR UPDATE",
          [v.id],
        );
        if (i.reserved + (p.damaged || 0) > p.onHand)
          fail("Увозот ја нарушува резервираната залиха: " + p.sku);
        await c.query(
          "UPDATE inventory SET on_hand=$1,damaged=$2 WHERE variant_id=$3",
          [p.onHand, p.damaged || 0, v.id],
        );
        await c.query(
          "INSERT INTO inventory_event(variant_id,kind,qty,note,actor_id) VALUES($1,'IMPORT',$2,$3,$4)",
          [v.id, p.onHand, "Проверен увоз " + id, a.id],
        );
        await c.query("UPDATE import_row SET target_id=$1 WHERE id=$2", [
          v.id,
          r.id,
        ]);
      }
      for (const r of records.filter((r) => r.entity_type === "customer")) {
        const p = contact(r.payload),
          customer = await one(
            c,
            "INSERT INTO customer(name,phone,email) VALUES($1,$2,$3) RETURNING id",
            [p.name, p.phone, p.email],
          );
        await c.query(
          "INSERT INTO address(customer_id,city,street,postal_code,locality) VALUES($1,$2,$3,$4,$5)",
          [customer.id, p.city, p.street, p.postal, p.locality],
        );
        await c.query("UPDATE import_row SET target_id=$1 WHERE id=$2", [
          customer.id,
          r.id,
        ]);
      }
      for (const r of records.filter((r) => r.entity_type === "order"))
        await this.importOrder(c, a, id, r);
      await c.query(
        "UPDATE import_batch SET status='APPLIED',approved_by=$1,backup=$2,applied_at=now() WHERE id=$3",
        [a.id, JSON.stringify(backup), id],
      );
      await c.query(
        "INSERT INTO audit(actor_id,action,detail) VALUES($1,'IMPORT_APPROVED',$2)",
        [a.id, JSON.stringify({ id, counts: b.counts })],
      );
      return { ok: true, id };
    });
  }
  private async importOrder(c: Conn, a: Actor, batch: number, r: any) {
    const p = r.payload;
    this.validate({ entity: "order", sourceKey: r.source_key, payload: p });
    const info = contact(p.customer);
    let customer;
    if (p.customerSourceKey)
      customer = await one(
        c,
        "SELECT r.target_id AS id FROM import_row r JOIN import_batch b ON b.id=r.batch_id WHERE r.entity_type='customer' AND r.source_key=$1 AND r.target_id IS NOT NULL AND (b.id=$2 OR b.status='APPLIED') ORDER BY r.id LIMIT 1",
        [p.customerSourceKey, batch],
      );
    if (p.customerSourceKey && !customer) fail("Купувачот не е пренесен.");
    if (!customer)
      customer = await one(
        c,
        "INSERT INTO customer(name,phone,email) VALUES($1,$2,$3) RETURNING id",
        [info.name, info.phone, info.email],
      );
    await c.query(
      "INSERT INTO address(customer_id,city,street,postal_code,locality) VALUES($1,$2,$3,$4,$5)",
      [customer.id, info.city, info.street, info.postal, info.locality],
    );
    const total = round(
        p.items.reduce((n: number, i: any) => n + i.qty * i.unitPrice, 0) +
          p.deliveryFee,
      ),
      status =
        p.shipment === "PREPARING"
          ? "CONFIRMED"
          : ["IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"].includes(
                p.shipment,
              )
            ? "SHIPPED"
            : p.shipment;
    const order = await one(
      c,
      "INSERT INTO shop_order(customer_id,request_key,payload_hash,token_hash,status,contact_snapshot,address_snapshot,delivery_fee,total,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
      [
        customer.id,
        "import-" + batch + "-" + r.source_key,
        hash(JSON.stringify(p)),
        hash(randomBytes(32).toString("hex")),
        status,
        JSON.stringify({
          name: info.name,
          phone: info.phone,
          email: info.email,
        }),
        JSON.stringify(info),
        p.deliveryFee,
        total,
        p.createdAt,
      ],
    );
    for (const line of [...p.items].sort((x: any, y: any) =>
      x.sku.localeCompare(y.sku),
    )) {
      const v = await one(
        c,
        "SELECT v.*,p.name,i.on_hand,i.reserved,i.damaged FROM variant v JOIN product p ON p.id=v.product_id JOIN inventory i ON i.variant_id=v.id WHERE sku=$1 FOR UPDATE OF i",
        [line.sku],
      );
      if (!v) fail("Непознато SKU: " + line.sku);
      if (
        p.shipment === "PREPARING" &&
        v.on_hand - v.reserved - v.damaged < line.qty
      )
        fail("Недоволна залиха за увозна отворена нарачка: " + line.sku);
      const oi = await one(
        c,
        "INSERT INTO order_item(order_id,variant_id,name,sku,qty,unit_price,returned_qty) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [
          order.id,
          v.id,
          v.name,
          v.sku,
          line.qty,
          line.unitPrice,
          line.returnedQty || 0,
        ],
      );
      await c.query("INSERT INTO reservation VALUES($1,$2,$3)", [
        oi.id,
        line.qty,
        p.shipment === "PREPARING"
          ? "ACTIVE"
          : p.shipment === "CANCELED"
            ? "RELEASED"
            : "ISSUED",
      ]);
      if (p.shipment === "PREPARING")
        await c.query(
          "UPDATE inventory SET reserved=reserved+$1 WHERE variant_id=$2",
          [line.qty, v.id],
        );
    }
    const remaining = round(
        p.items.reduce(
          (n: number, i: any) =>
            n + (i.qty - (i.returnedQty || 0)) * i.unitPrice,
          0,
        ),
      ),
      due =
        p.shipment === "CANCELED"
          ? 0
          : p.shipment === "RETURNED"
            ? round(remaining + (remaining ? p.deliveryFee : 0))
            : total,
      net = round((p.received || 0) - (p.refunded || 0));
    const pay = await one(
      c,
      "INSERT INTO payment(order_id,due,reported,received,refunded,status,proof_ref) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [
        order.id,
        due,
        p.reported || 0,
        p.received || 0,
        p.refunded || 0,
        net > due
          ? "REFUND_DUE"
          : net === due
            ? "RECONCILED"
            : p.received
              ? "PARTIAL"
              : p.reported
                ? "REPORTED"
                : "DUE",
        p.proofRef || null,
      ],
    );
    for (const [field, kind] of [
      ["reported", "REPORT"],
      ["received", "RECEIVE"],
      ["refunded", "REFUND"],
    ])
      if (p[field])
        await c.query(
          "INSERT INTO payment_event(payment_id,kind,amount,proof_ref,actor_id,at,event_time_known) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            pay.id,
            kind,
            p[field],
            p.proofRef,
            a.id,
            p[field + "At"] || new Date().toISOString(),
            !!p[field + "At"],
          ],
        );
    const shipment = await one(
      c,
      "INSERT INTO shipment(order_id,status,tracking_no,eta,closed) VALUES($1,$2,$3,$4,$5) RETURNING id",
      [
        order.id,
        p.shipment,
        p.trackingNo || null,
        p.eta || null,
        p.closed === true,
      ],
    );
    await c.query(
      "INSERT INTO shipment_event(shipment_id,status,note,actor_id,at,event_time_known) VALUES($1,$2,$3,$4,$5,$6)",
      [
        shipment.id,
        p.shipment,
        "Проверена историска состојба од увоз " + batch,
        a.id,
        p.shipmentAt || new Date().toISOString(),
        !!p.shipmentAt,
      ],
    );
    await c.query("UPDATE import_row SET target_id=$1 WHERE id=$2", [
      order.id,
      r.id,
    ]);
  }
  async backup(id: number) {
    const b = (
      await this.db.query(
        "SELECT backup FROM import_batch WHERE id=$1 AND status='APPLIED'",
        [id],
      )
    )[0];
    if (!b) fail("Нема резервна снимка.");
    return b.backup;
  }
}
