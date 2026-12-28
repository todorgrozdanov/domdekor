// Real Nest HTTP + disposable PostgreSQL database; no mocked database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const connection =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgresql://domdekor@127.0.0.1:54329/domdekor";
const base = "http://localhost:8041";
class Client {
  constructor() {
    this.cookies = {};
    this.csrf = "";
  }
  async call(path, method = "GET", body, token, expected = 200) {
    const r = await fetch(base + "/api/" + path, {
      method,
      headers: {
        cookie: Object.entries(this.cookies)
          .map(([k, v]) => k + "=" + v)
          .join("; "),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.csrf ? { "x-csrf-token": this.csrf } : {}),
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    for (const s of r.headers.getSetCookie()) {
      const [kv] = s.split(";"),
        i = kv.indexOf("=");
      this.cookies[kv.slice(0, i)] = kv.slice(i + 1);
    }
    let d;
    try {
      d = await r.json();
    } catch {
      d = null;
    }
    assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(d)}`);
    if (d?.csrf) this.csrf = d.csrf;
    return d;
  }
}
const info = {
  name: "Тест Купувач",
  phone: "070123456",
  email: "buyer@example.test",
  street: "Демо улица 10",
  city: "Скопје",
  postal: "1000",
};
const payload = (customer = info, total = 1440) => ({
  requestKey: randomUUID(),
  token: randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase(),
  customer,
  country: "MK",
  payment: "COD",
  expectedTotal: total,
});
test("DomDekor: all 17 DFD level-2 processes against PostgreSQL", async (t) => {
  const adminDb = new Pool({ connectionString: connection }),
    name = "dd_test_" + Date.now();
  let server;
  let pool;
  const evidence = [];
  const started = Date.now();
  await adminDb.query(`CREATE DATABASE "${name}"`);
  const url = new URL(connection);
  url.pathname = "/" + name;
  try {
    server = spawn(process.execPath, ["dist/api/main.js"], {
      env: {
        ...process.env,
        DATABASE_URL: url.href,
        PORT: "8041",
        HOST: "0.0.0.0",
        PUBLIC_ORIGIN: base,
        DEMO_ADMIN_EMAIL: "admin@example.test",
        DEMO_ADMIN_PASSWORD: "DomDekor-test-2026!",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let output = "";
    server.stdout.on("data", (d) => (output += d));
    server.stderr.on("data", (d) => (output += d));
    let up = false;
    for (let n = 0; n < 80; n++) {
      try {
        if ((await fetch(base + "/api/health")).ok) {
          up = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(up, output);
    pool = new Pool({ connectionString: url.href });
    const admin = new Client(),
      guest = new Client(),
      buyer = new Client(),
      other = new Client();
    async function check(title, fn) {
      let passed = false;
      await t.test(title, async () => {
        await fn();
        passed = true;
      });
      if (!passed) throw Error("Failed audit scenario: " + title);
      evidence.push(title);
    }
    await check(
      "1.1 Catalog; 8.1 anonymous administration denied",
      async () => {
        const c = await guest.call("catalog");
        assert.equal(c.products.length, 4);
        assert.equal(c.products[3].available, 0);
        await guest.call("admin/products", "GET", undefined, undefined, 401);
      },
    );
    await check("8.1 Admin login, CSRF, roles and session access", async () => {
      await admin.call(
        "auth/login",
        "POST",
        { email: "admin@example.test", password: "wrong" },
        undefined,
        401,
      );
      await admin.call(
        "auth/login",
        "POST",
        { email: "admin@example.test", password: "DomDekor-test-2026!" },
        undefined,
        201,
      );
      const csrf = admin.csrf;
      admin.csrf = "";
      await admin.call(
        "admin/rules",
        "PUT",
        { base_id: 1, related_id: 2, priority: 1, active: true },
        undefined,
        403,
      );
      admin.csrf = csrf;
    });
    await check(
      "2.2 Registration and 2.1 own profile/address; duplicate rejected",
      async () => {
        await buyer.call(
          "auth/register",
          "POST",
          {
            ...info,
            email: "customer@example.test",
            password: "Customer-demo-2026!",
          },
          undefined,
          201,
        );
        await other.call(
          "auth/register",
          "POST",
          {
            ...info,
            email: "other@example.test",
            password: "Customer-demo-2026!",
          },
          undefined,
          201,
        );
        const p = await buyer.call("profile");
        assert.equal(p.city, "Скопје");
        await buyer.call("profile", "PUT", {
          ...info,
          name: "Нов Демо Купувач",
          city: "Битола",
          postal: "7000",
        });
        assert.equal((await buyer.call("profile")).city, "Битола");
        await guest.call(
          "auth/register",
          "POST",
          {
            ...info,
            email: "customer@example.test",
            password: "Customer-demo-2026!",
          },
          undefined,
          400,
        );
        await buyer.call("admin/accounts", "GET", undefined, undefined, 403);
      },
    );
    await check(
      "1.2 Product and variant maintenance; 1.3 receipt, damage, repair, constraints",
      async () => {
        const p = await admin.call(
          "admin/products",
          "POST",
          {
            name: "Последно парче",
            category: "Украси",
            sku: "LAST-01",
            price: 100,
            active: true,
          },
          undefined,
          201,
        );
        assert.equal(p.id, 5);
        await admin.call(
          "admin/inventory/5",
          "POST",
          { kind: "RECEIVE", qty: 2, note: "Тест прием" },
          undefined,
          201,
        );
        await admin.call(
          "admin/inventory/5",
          "POST",
          { kind: "DAMAGE", qty: 1, note: "Тест оштетување" },
          undefined,
          201,
        );
        await admin.call(
          "admin/inventory/5",
          "POST",
          { kind: "REMOVE", qty: 2, note: "Недозволена корекција" },
          undefined,
          400,
        );
        await admin.call(
          "admin/inventory/5",
          "POST",
          { kind: "REPAIR", qty: 1, note: "Проверена исправност" },
          undefined,
          201,
        );
        await admin.call(
          "admin/inventory/5",
          "POST",
          { kind: "REMOVE", qty: 1, note: "Корекција на попис" },
          undefined,
          201,
        );
        const v = await admin.call(
          "admin/products",
          "POST",
          {
            name: "Последно парче",
            category: "Украси",
            sku: "LAST-02",
            price: 110,
            productId: p.product_id,
            color: "бела",
            size: "мала",
          },
          undefined,
          201,
        );
        assert.equal(v.product_id, p.product_id);
      },
    );
    await check(
      "3.1 Persistent account/guest carts isolated; negative/out-of-stock rejected",
      async () => {
        await guest.call("cart");
        await guest.call("cart", "PUT", {
          items: [
            { id: 1, qty: 2 },
            { id: 2, qty: 1, recommendation_base: 1 },
          ],
        });
        assert.equal((await guest.call("cart")).items.length, 2);
        assert.equal((await buyer.call("cart")).items.length, 0);
        await buyer.call(
          "cart",
          "PUT",
          { items: [{ id: 4, qty: 1 }] },
          undefined,
          400,
        );
        await buyer.call(
          "cart",
          "PUT",
          { items: [{ id: 1, qty: -1 }] },
          undefined,
          400,
        );
      },
    );
    await check(
      "6.1 Maintain rules; 6.2 stock-aware recommendations, no auto addition",
      async () => {
        await buyer.call("cart", "PUT", { items: [{ id: 1, qty: 1 }] });
        const recs = await buyer.call("recommendations");
        assert.deepEqual(
          recs.map((p) => p.id),
          [2],
        );
        assert.equal((await buyer.call("cart")).items.length, 1);
        await buyer.call(
          "recommendations/events",
          "POST",
          { kind: "SHOWN", base_id: 1, related_id: 2 },
          undefined,
          201,
        );
        await buyer.call(
          "recommendations/events",
          "POST",
          { kind: "SKIPPED", base_id: 1, related_id: 2 },
          undefined,
          201,
        );
        await admin.call("admin/rules", "PUT", {
          base_id: 1,
          related_id: 2,
          priority: 1,
          active: false,
        });
        assert.equal((await buyer.call("recommendations")).length, 0);
        await admin.call("admin/rules", "PUT", {
          base_id: 1,
          related_id: 2,
          priority: 1,
          active: true,
        });
      },
    );
    let order, request;
    await check(
      "3.2 Atomic checkout + 4.1 due + 5.1 preparing, idempotency, token hash only",
      async () => {
        request = payload(info, 3220);
        order = await guest.call("orders", "POST", request, undefined, 201);
        assert.equal(order.total, 3220);
        assert.match(order.token, /^[A-Z0-9]{6}$/);
        const tracked = await guest.call(
          "tracking",
          "POST",
          { code: order.token.toLowerCase() },
          undefined,
          201,
        );
        assert.equal(tracked.id, order.id);
        await guest.call(
          "tracking",
          "POST",
          { code: "INVALID" },
          undefined,
          404,
        );
        assert.equal(order.shipment_status, "PREPARING");
        assert.equal(order.payment_status, "DUE");
        assert.equal(order.received, 0);
        const again = await guest.call(
          "orders",
          "POST",
          request,
          undefined,
          201,
        );
        assert.equal(again.id, order.id);
        await guest.call(
          "orders",
          "POST",
          { ...request, expectedTotal: 1 },
          undefined,
          400,
        );
        assert.equal((await guest.call("cart")).items.length, 0);
        const inv = (
          await pool.query("SELECT * FROM inventory WHERE variant_id=1")
        ).rows[0];
        assert.equal(inv.reserved, 2);
        const stored = (
          await pool.query("SELECT * FROM shop_order WHERE id=$1", [order.id])
        ).rows[0];
        assert.notEqual(stored.token_hash, request.token);
        assert.ok(!JSON.stringify(stored).includes(request.token));
      },
    );
    await check(
      "5.2 Tracking requires correct token or owner; no foreign account access",
      async () => {
        await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          undefined,
          404,
        );
        await other.call(
          "orders/" + order.id,
          "GET",
          undefined,
          undefined,
          404,
        );
        await guest.call("orders/" + order.id, "GET", undefined, request.token);
      },
    );
    await check(
      "3.2 Cancellation before handover releases stock and obligation once",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        const d = payload(info, 940),
          o = await c.call("orders", "POST", d, undefined, 201);
        await c.call("orders/" + o.id + "/cancel", "POST", {}, "bad", 404);
        await c.call("orders/" + o.id + "/cancel", "POST", {}, d.token, 201);
        const canceled = await c.call(
          "orders/" + o.id,
          "GET",
          undefined,
          d.token,
        );
        assert.equal(canceled.due, 0);
        assert.equal(canceled.shipment_status, "CANCELED");
        await c.call("orders/" + o.id + "/cancel", "POST", {}, d.token, 400);
        assert.equal(
          (
            await pool.query(
              "SELECT reserved FROM inventory WHERE variant_id=3",
            )
          ).rows[0].reserved,
          0,
        );
      },
    );
    await check(
      "5.1 Handover issues physical stock and closes reservation; transitions validated",
      async () => {
        await admin.call(
          `admin/orders/${order.id}/shipment`,
          "POST",
          { status: "DELIVERED", note: "Недозволен скок" },
          undefined,
          400,
        );
        await admin.call(
          `admin/orders/${order.id}/shipment`,
          "POST",
          {
            status: "SHIPPED",
            tracking_no: "DEMO-1001",
            note: "Проверено предавање",
          },
          undefined,
          201,
        );
        const inv = (
          await pool.query("SELECT * FROM inventory WHERE variant_id=1")
        ).rows[0];
        assert.equal(inv.on_hand, 18);
        assert.equal(inv.reserved, 0);
        await guest.call(
          "orders/" + order.id + "/cancel",
          "POST",
          {},
          request.token,
          400,
        );
      },
    );
    await check(
      "5.2 Failed attempt/retry/delivery do not restore stock; 4.2 reported is not received",
      async () => {
        for (const status of [
          "OUT_FOR_DELIVERY",
          "DELIVERY_FAILED",
          "IN_TRANSIT",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
        ])
          await admin.call(
            `admin/orders/${order.id}/shipment`,
            "POST",
            { status, note: "Проверена демо курирска информација" },
            undefined,
            201,
          );
        await admin.call(
          `admin/orders/${order.id}/payment`,
          "POST",
          { kind: "REPORT", amount: 3220, proof: "Курирски извештај TEST-1" },
          undefined,
          201,
        );
        let o = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(o.received, 0);
        assert.equal(o.payment_status, "REPORTED");
        await admin.call(
          `admin/orders/${order.id}/payment`,
          "POST",
          { kind: "RECEIVE", amount: 3220, proof: "Банкарски извод TEST-1" },
          undefined,
          201,
        );
        o = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(o.payment_status, "RECONCILED");
        assert.equal(
          (await pool.query("SELECT on_hand FROM inventory WHERE variant_id=1"))
            .rows[0].on_hand,
          18,
        );
      },
    );
    await check(
      "5.2 Return request, physical inspection, good/damaged accounting; 4.2 refund",
      async () => {
        await guest.call(
          "orders/" + order.id + "/return",
          "POST",
          { note: "Барање за демо враќање" },
          request.token,
          201,
        );
        assert.equal(
          (await pool.query("SELECT on_hand FROM inventory WHERE variant_id=1"))
            .rows[0].on_hand,
          18,
        );
        await admin.call(
          `admin/orders/${order.id}/close`,
          "POST",
          {},
          undefined,
          400,
        );
        await admin.call(
          `admin/orders/${order.id}/receive-return`,
          "POST",
          {
            note: "Погрешна количина",
            items: [{ id: order.items[0].id, good: 9, damaged: 0 }],
          },
          undefined,
          400,
        );
        await admin.call(
          `admin/orders/${order.id}/receive-return`,
          "POST",
          {
            note: "Физички примени и проверени",
            items: [
              { id: order.items[0].id, good: 1, damaged: 1 },
              { id: order.items[1].id, good: 1, damaged: 0 },
            ],
          },
          undefined,
          201,
        );
        const inv = (
          await pool.query("SELECT * FROM inventory WHERE variant_id=1")
        ).rows[0];
        assert.equal(inv.on_hand, 20);
        assert.equal(inv.damaged, 1);
        let o = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(o.due, 0);
        assert.equal(o.payment_status, "REFUND_DUE");
        await admin.call(
          `admin/orders/${order.id}/payment`,
          "POST",
          { kind: "REFUND", amount: 3221, proof: "Недозволен поврат" },
          undefined,
          400,
        );
        await admin.call(
          `admin/orders/${order.id}/payment`,
          "POST",
          {
            kind: "REFUND",
            amount: 3220,
            proof: "Потврда за извршен поврат TEST-1",
          },
          undefined,
          201,
        );
        await admin.call(
          `admin/orders/${order.id}/close`,
          "POST",
          {},
          undefined,
          201,
        );
        o = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(o.refunded, 3220);
        assert.equal(o.closed, true);
      },
    );
    await check(
      "3.2 Last-item concurrency: one reservation and no overselling",
      async () => {
        const c1 = new Client(),
          c2 = new Client();
        for (const c of [c1, c2]) {
          await c.call("cart");
          await c.call("cart", "PUT", { items: [{ id: 5, qty: 1 }] });
        }
        const call = async (c) => {
          const r = await fetch(base + "/api/orders", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              cookie: Object.entries(c.cookies)
                .map(([k, v]) => k + "=" + v)
                .join("; "),
            },
            body: JSON.stringify(payload(info, 250)),
          });
          return r.status;
        };
        const results = await Promise.all([call(c1), call(c2)]);
        assert.deepEqual(results.sort(), [201, 400]);
        assert.equal(
          (
            await pool.query(
              "SELECT reserved FROM inventory WHERE variant_id=5",
            )
          ).rows[0].reserved,
          1,
        );
      },
    );
    await check(
      "3.2 Stale price, invalid address/country/payment roll back; account history",
      async () => {
        const d = payload({ ...info, city: "Битола", postal: "7000" }, 1490);
        await buyer.call(
          "orders",
          "POST",
          { ...d, expectedTotal: 1 },
          undefined,
          400,
        );
        await buyer.call(
          "orders",
          "POST",
          { ...d, country: "BG" },
          undefined,
          400,
        );
        await buyer.call(
          "orders",
          "POST",
          { ...d, customer: { ...info, postal: "7000" } },
          undefined,
          400,
        );
        assert.equal((await buyer.call("cart")).items.length, 1);
        const o = await buyer.call("orders", "POST", d, undefined, 201);
        assert.equal(o.delivery_fee, 200);
        assert.equal((await buyer.call("orders")).length, 1);
        await other.call("orders/" + o.id, "GET", undefined, undefined, 404);
        await buyer.call("orders/" + o.id);
        await admin.call(
          `admin/orders/${o.id}/incidents`,
          "POST",
          { reason: "Проверен пропуст со адресата" },
          undefined,
          201,
        );
      },
    );
    let importId;
    await check(
      "7.1 Invalid/duplicate import staged with errors; no live mutations",
      async () => {
        const before = (await pool.query("SELECT count(*) FROM product"))
          .rows[0].count;
        const bad = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "bad1",
                payload: {
                  name: "Лош",
                  category: "Украси",
                  sku: "BAD",
                  price: -1,
                  onHand: 1,
                },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(bad.status, "INVALID");
        await admin.call(
          "admin/imports/" + bad.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          400,
        );
        assert.equal(
          (await pool.query("SELECT count(*) FROM product")).rows[0].count,
          before,
        );
      },
    );
    await check(
      "7.1/7.2 Products, customers, open/historical orders; approval, dedup, financial reconciliation",
      async () => {
        const data = {
          rows: [
            {
              entity: "product",
              sourceKey: "P1",
              payload: {
                name: "Увозен украс",
                category: "Украси",
                sku: "IMP-01",
                price: 300,
                onHand: 8,
                damaged: 1,
              },
            },
            {
              entity: "customer",
              sourceKey: "C1",
              payload: { ...info, name: "Увозен Купувач" },
            },
            {
              entity: "order",
              sourceKey: "O1",
              payload: {
                customer: info,
                shipment: "PREPARING",
                createdAt: "2026-12-01T12:00:00Z",
                deliveryFee: 150,
                items: [{ sku: "IMP-01", qty: 2, unitPrice: 280 }],
              },
            },
            {
              entity: "order",
              sourceKey: "O2",
              payload: {
                customer: info,
                shipment: "DELIVERED",
                createdAt: "2026-11-01T12:00:00Z",
                deliveryFee: 150,
                items: [{ sku: "IMP-01", qty: 1, unitPrice: 280 }],
                received: 430,
                reported: 430,
                proofRef: "Проверена историска уплата",
                trackingNo: "HIST-01",
              },
            },
          ],
        };
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          data,
          undefined,
          201,
        );
        assert.equal(b.status, "CHECKED");
        importId = b.id;
        const same = await admin.call(
          "admin/imports/check",
          "POST",
          data,
          undefined,
          201,
        );
        assert.equal(same.id, b.id);
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: false },
          undefined,
          400,
        );
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          201,
        );
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          400,
        );
        const inv = (
          await pool.query(
            "SELECT i.* FROM inventory i JOIN variant v ON v.id=i.variant_id WHERE sku='IMP-01'",
          )
        ).rows[0];
        assert.equal(inv.on_hand, 8);
        assert.equal(inv.reserved, 2);
        assert.equal(inv.damaged, 1);
        const backup = await admin.call("admin/imports/" + b.id + "/backup");
        assert.ok(Array.isArray(backup.shop_order));
      },
    );
    await check(
      "7.2 Approval failure rolls back all imported products and orders",
      async () => {
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "R1",
                payload: {
                  name: "Rollback производ",
                  category: "Украси",
                  sku: "ROLL-01",
                  price: 10,
                  onHand: 1,
                },
              },
              {
                entity: "order",
                sourceKey: "R2",
                payload: {
                  customer: info,
                  shipment: "PREPARING",
                  createdAt: "2026-12-01T12:00:00Z",
                  deliveryFee: 150,
                  items: [{ sku: "ROLL-01", qty: 2, unitPrice: 10 }],
                },
              },
            ],
          },
          undefined,
          201,
        );
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          400,
        );
        assert.equal(
          (await pool.query("SELECT count(*) FROM variant WHERE sku='ROLL-01'"))
            .rows[0].count,
          "0",
        );
      },
    );
    await check(
      "8.2 Seven live reports, CSV, baseline and incidents; 8.1 settings/access/audit",
      async () => {
        await admin.call("admin/settings", "PUT", {
          delivery: { skopje: 150, other: 200, days: 4 },
          baseline: {
            aov: 1000,
            incidentShare: 0.2,
            month: "2026-10",
            verified: true,
          },
        });
        for (const kind of [
          "stock",
          "sales",
          "orders",
          "payments",
          "delivery",
          "recommendations",
          "incidents",
        ]) {
          const r = await admin.call(
            "admin/reports/" + kind + "?from=2026-01-01&to=2026-12-31",
          );
          assert.ok(Array.isArray(r.rows));
          assert.ok(r.generatedAt);
        }
        const incident = await admin.call("admin/reports/incidents");
        assert.equal(incident.summary.affected, 1);
        const csv = await fetch(base + "/api/admin/reports/sales?format=csv", {
          headers: {
            cookie: Object.entries(admin.cookies)
              .map(([k, v]) => k + "=" + v)
              .join("; "),
          },
        });
        assert.match(csv.headers.get("content-type"), /text\/csv/);
        assert.match(await csv.text(), /aov/);
        const accounts = await admin.call("admin/accounts");
        const mine = accounts.find((a) => a.email === "admin@example.test");
        await admin.call(
          "admin/accounts/" + mine.id,
          "PUT",
          { role: "CUSTOMER", active: false },
          undefined,
          400,
        );
        assert.ok((await admin.call("admin/audit")).length > 0);
        await buyer.call("auth/logout", "POST", {}, undefined, 201);
        buyer.csrf = "";
        await buyer.call("profile", "GET", undefined, undefined, 401);
        await buyer.call(
          "auth/login",
          "POST",
          { email: "customer@example.test", password: "Customer-demo-2026!" },
          undefined,
          201,
        );
        assert.equal((await buyer.call("orders")).length, 1);
      },
    );
    await check(
      "1.2 Deactivation hides a variant without rewriting order history",
      async () => {
        const p = (await admin.call("admin/products")).find((p) => p.id === 2);
        await admin.call("admin/products/2", "PUT", {
          ...p,
          active: true,
          variantActive: false,
          price: 990,
        });
        assert.ok(
          !(await guest.call("catalog")).products.some((p) => p.id === 2),
        );
        const old = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(old.items.find((i) => i.variant_id === 2).unit_price, 490);
        await admin.call("admin/products/2", "PUT", {
          ...p,
          active: true,
          variantActive: true,
          price: 490,
        });
      },
    );
    await check(
      "5.2 Partial return retains remaining product value and delivery fee",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 2 }] });
        const d = payload(info, 1730),
          o = await c.call("orders", "POST", d, undefined, 201);
        await admin.call(
          `admin/orders/${o.id}/shipment`,
          "POST",
          {
            status: "SHIPPED",
            tracking_no: "PARTIAL-01",
            note: "Тест делумно враќање",
          },
          undefined,
          201,
        );
        await c.call(
          "orders/" + o.id + "/return",
          "POST",
          { note: "Едно парче се враќа" },
          d.token,
          201,
        );
        await admin.call(
          `admin/orders/${o.id}/receive-return`,
          "POST",
          {
            note: "Примено едно исправно парче",
            items: [{ id: o.items[0].id, good: 1, damaged: 0 }],
          },
          undefined,
          201,
        );
        const result = await c.call(
          "orders/" + o.id,
          "GET",
          undefined,
          d.token,
        );
        assert.equal(result.due, 940);
        assert.equal(result.items[0].returned_qty, 1);
      },
    );
    await check(
      "7.1 CSV parsing and stable keys across changed import batches",
      async () => {
        const csv =
          "entity,sourceKey,sku,name,category,price,onHand,damaged\nproduct,CSV-1,CSV-01,CSV украс,Украси,200,4,0";
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          { format: "CSV", content: csv },
          undefined,
          201,
        );
        assert.equal(b.status, "CHECKED");
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          201,
        );
        const duplicate = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "customer",
                sourceKey: "C1",
                payload: { ...info, name: "Друго име" },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(duplicate.status, "INVALID");
        const changedSku = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "CSV-1",
                payload: {
                  name: "Друг",
                  category: "Украси",
                  sku: "OTHER-CSV",
                  price: 300,
                  onHand: 1,
                },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(changedSku.status, "INVALID");
      },
    );
    await check("4.2 Duplicate proof does not double-book funds", async () => {
      const c = new Client();
      await c.call("cart");
      await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
      const d = payload(info, 940),
        o = await c.call("orders", "POST", d, undefined, 201);
      await admin.call(
        `admin/orders/${o.id}/payment`,
        "POST",
        { kind: "RECEIVE", amount: 100, proof: "UNIQUE-PROOF-01" },
        undefined,
        201,
      );
      await admin.call(
        `admin/orders/${o.id}/payment`,
        "POST",
        { kind: "RECEIVE", amount: 100, proof: "UNIQUE-PROOF-01" },
        undefined,
        400,
      );
      assert.equal(
        (await c.call("orders/" + o.id, "GET", undefined, d.token)).received,
        100,
      );
    });
    await check(
      "8.1 Account deactivation revokes existing sessions; cross-origin writes denied",
      async () => {
        const accounts = await admin.call("admin/accounts"),
          target = accounts.find((a) => a.email === "other@example.test");
        await admin.call("admin/accounts/" + target.id, "PUT", {
          role: "CUSTOMER",
          active: false,
        });
        await other.call("profile", "GET", undefined, undefined, 401);
        await other.call(
          "auth/login",
          "POST",
          { email: "other@example.test", password: "Customer-demo-2026!" },
          undefined,
          401,
        );
        const r = await fetch(base + "/api/cart", {
          method: "PUT",
          headers: {
            origin: "https://unrelated.example",
            "content-type": "application/json",
          },
          body: JSON.stringify({ items: [] }),
        });
        assert.equal(r.status, 403);
      },
    );
    await check(
      "8.2 No invented KPI progress when baseline is unverified",
      async () => {
        await admin.call("admin/settings", "PUT", {
          delivery: { skopje: 150, other: 200, days: 4 },
          baseline: {
            aov: 1000,
            incidentShare: 0.2,
            month: "2026-10",
            verified: false,
          },
        });
        assert.equal(
          (await admin.call("admin/reports/sales")).summary.growthPercent,
          null,
        );
        assert.equal(
          (await admin.call("admin/reports/incidents")).summary
            .reductionPercent,
          null,
        );
      },
    );
    await check(
      "Audit: normalized D1-D10 schema, constraints and UTC sessions",
      async () => {
        assert.equal((await guest.call("health")).timezone, "UTC");
        const version = (
          await pool.query("SELECT max(version) AS n FROM schema_migration")
        ).rows[0].n;
        assert.equal(version, 4);
        const numeric = (
          await pool.query(
            "SELECT numeric_precision,numeric_scale FROM information_schema.columns WHERE table_name='variant' AND column_name='price'",
          )
        ).rows[0];
        assert.equal(numeric.numeric_precision, 12);
        assert.equal(numeric.numeric_scale, 2);
      },
    );
    await check(
      "Audit: removing the base keeps the chosen add-on and clears attribution",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", {
          items: [
            { id: 1, qty: 1 },
            { id: 2, qty: 1, recommendation_base: 1 },
          ],
        });
        await c.call("cart", "PUT", {
          items: [{ id: 2, qty: 1, recommendation_base: 1 }],
        });
        const items = (await c.call("cart")).items;
        assert.equal(items.length, 1);
        assert.equal(items[0].recommendation_base, null);
      },
    );
    await check(
      "Audit: stale or unavailable cart lines can be corrected without partial orders",
      async () => {
        const v = await admin.call(
          "admin/products",
          "POST",
          {
            name: "Тест перница",
            category: "Перници",
            sku: "AUDIT-PILLOW",
            price: 600,
            image_url: "/static/pillow.svg",
          },
          undefined,
          201,
        );
        await admin.call(
          "admin/inventory/" + v.id,
          "POST",
          { kind: "RECEIVE", qty: 3, note: "Тест залиха" },
          undefined,
          201,
        );
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: v.id, qty: 3 }] });
        await admin.call(
          "admin/inventory/" + v.id,
          "POST",
          { kind: "DAMAGE", qty: 3, note: "Физички утврдено оштетување" },
          undefined,
          201,
        );
        await c.call("cart", "PUT", {
          items: [
            { id: v.id, qty: 2 },
            { id: 3, qty: 1 },
          ],
        });
        await c.call("orders", "POST", payload(info, 2140), undefined, 400);
        assert.equal((await c.call("cart")).items.length, 2);
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        assert.equal(
          (await c.call("orders", "POST", payload(info, 940), undefined, 201))
            .total,
          940,
        );
      },
    );
    let imageData, imageUrl;
    await check(
      "Audit: own product photo is decoded, resized, stripped and persisted",
      async () => {
        const sharp = require("sharp");
        const bytes = await sharp({
          create: {
            width: 1800,
            height: 1200,
            channels: 3,
            background: "#657d52",
          },
        })
          .withMetadata()
          .png()
          .toBuffer();
        imageData = bytes.toString("base64");
        const uploaded = await admin.call(
          "admin/media",
          "POST",
          { data: imageData },
          undefined,
          201,
        );
        imageUrl = uploaded.image_url;
        const photo = await fetch(base + imageUrl);
        assert.equal(photo.headers.get("content-type"), "image/webp");
        const meta = await sharp(
          Buffer.from(await photo.arrayBuffer()),
        ).metadata();
        assert.equal(meta.width, 1600);
        assert.equal(meta.exif, undefined);
        await admin.call(
          "admin/products",
          "POST",
          {
            name: "Фотографиран производ",
            category: "Украси",
            sku: "PHOTO-01",
            price: 300,
            image_url: imageUrl,
          },
          undefined,
          201,
        );
        assert.ok(
          (await guest.call("catalog")).products.some(
            (p) => p.image_url === imageUrl,
          ),
        );
      },
    );
    await check(
      "Audit: photo upload rejects non-images, SVG and anonymous uploads",
      async () => {
        await guest.call(
          "admin/media",
          "POST",
          { data: imageData },
          undefined,
          401,
        );
        await admin.call(
          "admin/media",
          "POST",
          { data: Buffer.from("<html>not an image</html>").toString("base64") },
          undefined,
          400,
        );
        await admin.call(
          "admin/media",
          "POST",
          {
            data: Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
            ).toString("base64"),
          },
          undefined,
          400,
        );
        await admin.call(
          "admin/media",
          "POST",
          { data: Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64") },
          undefined,
          400,
        );
      },
    );
    await check(
      "Audit: import own photos, all open shipment states and shared customer provenance",
      async () => {
        const states = [
          "IN_TRANSIT",
          "OUT_FOR_DELIVERY",
          "DELIVERY_FAILED",
          "RETURNING",
        ];
        const rows = [
          {
            entity: "product",
            sourceKey: "audit-photo",
            payload: {
              name: "Увозна фотографија",
              category: "Перници",
              sku: "AUDIT-IMAGE",
              price: 100,
              onHand: 10,
              imageData,
            },
          },
          { entity: "customer", sourceKey: "audit-buyer", payload: info },
          ...states.map((state, i) => ({
            entity: "order",
            sourceKey: "audit-state-" + i,
            payload: {
              customer: info,
              customerSourceKey: "audit-buyer",
              shipment: state,
              createdAt: "2026-12-01T12:00:00Z",
              deliveryFee: 150,
              items: [{ sku: "AUDIT-IMAGE", qty: 1, unitPrice: 100 }],
            },
          })),
        ];
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          { rows },
          undefined,
          201,
        );
        assert.equal(b.status, "CHECKED");
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          201,
        );
        const result = (
          await pool.query(
            "SELECT o.customer_id,s.status FROM shop_order o JOIN shipment s ON s.order_id=o.id WHERE o.request_key LIKE $1 ORDER BY o.id",
            ["import-" + b.id + "-%"],
          )
        ).rows;
        assert.equal(new Set(result.map((r) => r.customer_id)).size, 1);
        assert.deepEqual(
          result.map((r) => r.status),
          states,
        );
        const inv = (
          await pool.query(
            "SELECT i.* FROM inventory i JOIN variant v ON v.id=i.variant_id WHERE v.sku='AUDIT-IMAGE'",
          )
        ).rows[0];
        assert.equal(inv.on_hand, 10);
        assert.equal(inv.reserved, 0);
      },
    );
    await check(
      "Audit: preview rejects aggregate open-order overselling and nonexistent customer links",
      async () => {
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "audit-aggregate",
                payload: {
                  name: "Увозна залиха",
                  category: "Украси",
                  sku: "AUDIT-AGG",
                  price: 100,
                  onHand: 2,
                },
              },
              ...[1, 2].map((n) => ({
                entity: "order",
                sourceKey: "audit-agg-" + n,
                payload: {
                  customer: info,
                  shipment: "PREPARING",
                  createdAt: "2026-12-01T12:00:00Z",
                  deliveryFee: 150,
                  items: [{ sku: "AUDIT-AGG", qty: 2, unitPrice: 100 }],
                },
              })),
            ],
          },
          undefined,
          201,
        );
        assert.equal(b.status, "INVALID");
        assert.ok(b.rows.some((r) => r.error));
        const linked = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "order",
                sourceKey: "audit-no-customer",
                payload: {
                  customer: info,
                  customerSourceKey: "missing-source",
                  shipment: "DELIVERY_FAILED",
                  createdAt: "2026-12-01T12:00:00Z",
                  deliveryFee: 150,
                  items: [{ sku: "AUDIT-IMAGE", qty: 1, unitPrice: 100 }],
                },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(linked.status, "INVALID");
      },
    );
    await check(
      "Audit: ETA-only updates never hand over stock twice or rewrite the initial promise",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 1, qty: 1 }] });
        const d = payload(),
          o = await c.call("orders", "POST", d, undefined, 201);
        const originalEta = o.initial_eta;
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          {
            status: "PREPARING",
            eta: "2027-02-10",
            note: "Проверено доцнење пред предавање",
          },
          undefined,
          201,
        );
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          {
            status: "SHIPPED",
            tracking_no: "AUDIT-ETA",
            note: "Физички предадена пратка",
          },
          undefined,
          201,
        );
        const before = (
          await pool.query(
            "SELECT on_hand,reserved FROM inventory WHERE variant_id=1",
          )
        ).rows[0];
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          {
            status: "SHIPPED",
            eta: "2027-02-12",
            note: "Нов проценет рок од курир",
          },
          undefined,
          201,
        );
        assert.deepEqual(
          (
            await pool.query(
              "SELECT on_hand,reserved FROM inventory WHERE variant_id=1",
            )
          ).rows[0],
          before,
        );
        assert.equal(
          (await c.call("orders/" + o.id, "GET", undefined, d.token))
            .initial_eta,
          originalEta,
        );
      },
    );
    await check(
      "Audit: courier export uses the actual locality for other domestic places",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        await c.call(
          "orders",
          "POST",
          payload(
            {
              ...info,
              city: "Друго место во Северна Македонија",
              locality: "Кавадарци",
              postal: "1430",
            },
            990,
          ),
          undefined,
          201,
        );
        const r = await fetch(base + "/api/admin/courier.csv", {
          headers: {
            cookie: Object.entries(admin.cookies)
              .map(([k, v]) => k + "=" + v)
              .join("; "),
          },
        });
        assert.equal(r.status, 200);
        assert.match(await r.text(), /Кавадарци/);
      },
    );
    await check(
      "Audit: six-month goals use a verified launch date and clamp month-end dates",
      async () => {
        await admin.call("admin/settings", "PUT", {
          delivery: { skopje: 150, other: 200, days: 4 },
          baseline: {
            aov: 1000,
            incidentShare: 0.2,
            month: "2025-12",
            launchDate: "2026-01-31",
            verified: true,
          },
        });
        const r = await admin.call("admin/reports/goals");
        assert.equal(r.rows.length, 6);
        assert.equal(r.rows[0].from, "2026-01-31");
        assert.equal(r.rows[1].from, "2026-02-28");
        assert.equal(r.rows[0].to, "2026-02-27");
        assert.equal(r.summary.targetAov, 1100);
        assert.equal(r.summary.targetIncidentShare, 0.06);
      },
    );
    await check(
      "Audit: password change verifies old password and revokes all sessions",
      async () => {
        const c = new Client();
        await c.call(
          "auth/register",
          "POST",
          {
            ...info,
            email: "audit-recovery@example.test",
            password: "Audit-password-2026!",
          },
          undefined,
          201,
        );
        await c.call(
          "auth/change-password",
          "POST",
          { currentPassword: "wrong", newPassword: "Changed-password-2026!" },
          undefined,
          400,
        );
        await c.call(
          "auth/change-password",
          "POST",
          {
            currentPassword: "Audit-password-2026!",
            newPassword: "Changed-password-2026!",
          },
          undefined,
          201,
        );
        await c.call("profile", "GET", undefined, undefined, 401);
        await c.call(
          "auth/login",
          "POST",
          {
            email: "audit-recovery@example.test",
            password: "Changed-password-2026!",
          },
          undefined,
          201,
        );
      },
    );
    await check(
      "Audit: verified recovery is hashed, expiring, one-use and cannot enumerate accounts",
      async () => {
        const c = new Client();
        const result = await c.call(
          "auth/recovery",
          "POST",
          { email: "audit-recovery@example.test" },
          undefined,
          201,
        );
        const unknown = await c.call(
          "auth/recovery",
          "POST",
          { email: "not-an-account@example.test" },
          undefined,
          201,
        );
        assert.equal(result.message, unknown.message);
        const id = (await admin.call("admin/recovery")).find(
          (x) => x.email === "audit-recovery@example.test",
        ).id;
        await admin.call(
          "admin/recovery/" + id,
          "POST",
          { verified: false, proof: "Не е проверен идентитет" },
          undefined,
          400,
        );
        const issued = await admin.call(
          "admin/recovery/" + id,
          "POST",
          { verified: true, proof: "Фиктивна проверка на сопственик" },
          undefined,
          201,
        );
        const stored = (
          await pool.query(
            "SELECT token_hash FROM password_recovery WHERE id=$1",
            [id],
          )
        ).rows[0];
        assert.notEqual(stored.token_hash, issued.token);
        await c.call(
          "auth/reset-password",
          "POST",
          { token: issued.token, newPassword: "Recovered-password-2026!" },
          undefined,
          201,
        );
        await c.call(
          "auth/reset-password",
          "POST",
          { token: issued.token, newPassword: "Another-password-2026!" },
          undefined,
          400,
        );
        await c.call(
          "auth/login",
          "POST",
          {
            email: "audit-recovery@example.test",
            password: "Recovered-password-2026!",
          },
          undefined,
          201,
        );
      },
    );
    await check(
      "Audit: expired-session mutation asks for reauthentication and account cart remains intact",
      async () => {
        const c = new Client();
        await c.call(
          "auth/login",
          "POST",
          {
            email: "audit-recovery@example.test",
            password: "Recovered-password-2026!",
          },
          undefined,
          201,
        );
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        await pool.query(
          "UPDATE session SET expires_at=now()-interval '1 minute' WHERE account_id=(SELECT id FROM account WHERE email='audit-recovery@example.test')",
        );
        await c.call("orders", "POST", payload(info, 940), undefined, 401);
        await c.call(
          "auth/login",
          "POST",
          {
            email: "audit-recovery@example.test",
            password: "Recovered-password-2026!",
          },
          undefined,
          201,
        );
        assert.equal((await c.call("cart")).items.length, 1);
      },
    );
    await check(
      "Audit: Python cleaning normalizes export fields and deduplicates stable source keys",
      async () => {
        const os = require("node:os"),
          path = require("node:path"),
          { spawnSync } = require("node:child_process");
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dd-migration-"));
        try {
          const row = {
            entity: "customer",
            sourceKey: " C-01 ",
            payload: {
              ...info,
              name: " Демо купувач ",
              city: "skopje",
              postal: "",
              phone: "070 123 456",
            },
          };
          fs.writeFileSync(
            path.join(tmp, "raw.json"),
            JSON.stringify({ rows: [row, row] }),
          );
          const r = spawnSync(
            process.env.PYTHON || "python",
            [
              "tools/prepare-import.py",
              path.join(tmp, "raw.json"),
              path.join(tmp, "clean.json"),
            ],
            { windowsHide: true, encoding: "utf8" },
          );
          assert.equal(r.status, 0, r.stderr);
          const cleaned = JSON.parse(
            fs.readFileSync(path.join(tmp, "clean.json")),
          );
          assert.equal(cleaned.rows.length, 1);
          assert.equal(cleaned.rows[0].payload.city, "Скопје");
          assert.equal(cleaned.rows[0].payload.postal, "1000");
        } finally {
          assert.ok(tmp.startsWith(path.join(os.tmpdir(), "dd-migration-")));
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      },
    );
    await check(
      "Audit: canonical delivery states include transport retry and do not bypass it",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        const d = payload(info, 940),
          o = await c.call("orders", "POST", d, undefined, 201);
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          {
            status: "SHIPPED",
            tracking_no: "AUDIT-STATE",
            note: "Предавање на курир",
          },
          undefined,
          201,
        );
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          { status: "DELIVERED", note: "Недозволен скок без транспорт" },
          undefined,
          400,
        );
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          { status: "IN_TRANSIT", note: "Проверен транспорт" },
          undefined,
          201,
        );
        const stock = (
          await pool.query(
            "SELECT on_hand,reserved FROM inventory WHERE variant_id=3",
          )
        ).rows[0];
        await admin.call(
          "admin/orders/" + o.id + "/shipment",
          "POST",
          {
            status: "IN_TRANSIT",
            note: "Нов обид во транспорт, без промена на рок",
          },
          undefined,
          201,
        );
        assert.deepEqual(
          (
            await pool.query(
              "SELECT on_hand,reserved FROM inventory WHERE variant_id=3",
            )
          ).rows[0],
          stock,
        );
        const updated = await c.call(
          "orders/" + o.id,
          "GET",
          undefined,
          d.token,
        );
        assert.equal(
          updated.events.filter((e) => e.status === "IN_TRANSIT").length,
          2,
        );
      },
    );
    await check(
      "Audit: guest tracking does not disclose internal proofs or incident notes",
      async () => {
        await admin.call(
          "admin/orders/" + order.id + "/incidents",
          "POST",
          { reason: "Внатрешна административна белешка" },
          undefined,
          201,
        );
        const own = await guest.call(
          "orders/" + order.id,
          "GET",
          undefined,
          request.token,
        );
        assert.equal(own.incidents.length, 0);
        assert.ok(
          own.payment_events.every((e) => !Object.hasOwn(e, "proof_ref")),
        );
        const full = await admin.call("orders/" + order.id);
        assert.ok(full.incidents.length > 0);
        assert.ok(full.payment_events.some((e) => e.proof_ref));
      },
    );
    await check(
      "Audit: offline administrator recovery requires DB access and revokes sessions",
      async () => {
        const { spawnSync } = require("node:child_process");
        const r = spawnSync(
          process.execPath,
          ["tools/admin-password.cjs", "admin@example.test"],
          {
            env: {
              ...process.env,
              DATABASE_URL: url.href,
              NEW_ADMIN_PASSWORD: "Offline-admin-2026!",
            },
            windowsHide: true,
            encoding: "utf8",
          },
        );
        assert.equal(r.status, 0, r.stderr);
        await admin.call("admin/accounts", "GET", undefined, undefined, 401);
        await admin.call(
          "auth/login",
          "POST",
          { email: "admin@example.test", password: "Offline-admin-2026!" },
          undefined,
          201,
        );
        assert.ok(
          (await admin.call("admin/audit")).some(
            (x) => x.action === "OFFLINE_ADMIN_RECOVERY",
          ),
        );
      },
    );
    await check(
      "Audit: verified linking of migrated history preserves snapshots and blocks foreign access",
      async () => {
        const owner = new Client();
        const account = await owner.call(
          "auth/register",
          "POST",
          {
            ...info,
            email: "history-owner@example.test",
            password: "History-owner-2026!",
          },
          undefined,
          201,
        );
        const row = (
          await pool.query(
            "SELECT target_id FROM import_row WHERE entity_type='customer' AND source_key='audit-buyer' AND target_id IS NOT NULL",
          )
        ).rows[0];
        await admin.call(
          "admin/customers/link",
          "POST",
          {
            customerId: row.target_id,
            accountId: account.id,
            verified: false,
            proof: "Без проверка",
          },
          undefined,
          400,
        );
        await admin.call(
          "admin/customers/link",
          "POST",
          {
            customerId: row.target_id,
            accountId: account.id,
            verified: true,
            proof: "Проверена изворна евиденција и идентитет",
          },
          undefined,
          201,
        );
        const orders = await owner.call("orders");
        assert.equal(orders.length, 4);
        const o = await owner.call("orders/" + orders[0].id);
        assert.equal(o.contact_snapshot.name, info.name);
        await guest.call("orders/" + o.id, "GET", undefined, undefined, 404);
      },
    );
    await check(
      "Audit: CSV preserves descriptions and canonical SKU matching across product/order rows",
      async () => {
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "sku-case",
                payload: {
                  name: "Различни букви",
                  category: "Украси",
                  sku: " mixed-01 ",
                  description: "Опис од сопственикот",
                  price: 50,
                  onHand: 2,
                },
              },
              {
                entity: "order",
                sourceKey: "sku-order",
                payload: {
                  customer: info,
                  shipment: "PREPARING",
                  createdAt: "2026-12-01T12:00:00Z",
                  deliveryFee: 150,
                  items: [{ sku: "mixed-01", qty: 1, unitPrice: 50 }],
                },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(b.status, "CHECKED");
        await admin.call(
          "admin/imports/" + b.id + "/apply",
          "POST",
          { confirm: true },
          undefined,
          201,
        );
        const v = (await admin.call("admin/products")).find(
          (p) => p.sku === "MIXED-01",
        );
        assert.equal(v.description, "Опис од сопственикот");
      },
    );
    await check(
      "Audit: historical snapshots with unknown delivery time cannot invent zero-day performance",
      async () => {
        const old = (
          await pool.query(
            "SELECT o.id,s.id AS shipment FROM shop_order o JOIN shipment s ON s.order_id=o.id WHERE o.request_key LIKE '%-O2' LIMIT 1",
          )
        ).rows[0];
        const events = (
          await pool.query(
            "SELECT at,event_time_known FROM shipment_event WHERE shipment_id=$1",
            [old.shipment],
          )
        ).rows;
        assert.equal(events[0].event_time_known, false);
        const report = await admin.call("admin/reports/delivery");
        assert.equal(
          report.rows.find((o) => o.id === old.id).delivered_at,
          null,
        );
      },
    );
    await check(
      "Audit: expired password recovery tokens are rejected without changing the password",
      async () => {
        const c = new Client();
        await c.call(
          "auth/recovery",
          "POST",
          { email: "audit-recovery@example.test" },
          undefined,
          201,
        );
        const id = (await admin.call("admin/recovery")).find(
          (x) =>
            x.email === "audit-recovery@example.test" &&
            x.status === "REQUESTED",
        ).id;
        const token = (
          await admin.call(
            "admin/recovery/" + id,
            "POST",
            { verified: true, proof: "Проверка за истечен токен" },
            undefined,
            201,
          )
        ).token;
        await pool.query(
          "UPDATE password_recovery SET expires_at=now()-interval '1 minute' WHERE id=$1",
          [id],
        );
        await c.call(
          "auth/reset-password",
          "POST",
          { token, newPassword: "Must-not-change-2026!" },
          undefined,
          400,
        );
        await c.call(
          "auth/login",
          "POST",
          {
            email: "audit-recovery@example.test",
            password: "Recovered-password-2026!",
          },
          undefined,
          201,
        );
      },
    );
    await check(
      "Audit: database failure after checkout writes rolls back order, reservation and cart removal",
      async () => {
        const c = new Client();
        await c.call("cart");
        await c.call("cart", "PUT", { items: [{ id: 3, qty: 1 }] });
        const before = (
            await pool.query(
              "SELECT reserved FROM inventory WHERE variant_id=3",
            )
          ).rows[0].reserved,
          count = (await pool.query("SELECT count(*) FROM shop_order")).rows[0]
            .count;
        await pool.query(
          "CREATE FUNCTION audit_fail_payment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Disposable test failure'; END $$; CREATE TRIGGER audit_fail_payment BEFORE INSERT ON payment FOR EACH ROW EXECUTE FUNCTION audit_fail_payment()",
        );
        try {
          await c.call("orders", "POST", payload(info, 940), undefined, 500);
          assert.equal(
            (await pool.query("SELECT count(*) FROM shop_order")).rows[0].count,
            count,
          );
          assert.equal(
            (
              await pool.query(
                "SELECT reserved FROM inventory WHERE variant_id=3",
              )
            ).rows[0].reserved,
            before,
          );
          assert.equal((await c.call("cart")).items.length, 1);
        } finally {
          await pool.query(
            "DROP TRIGGER audit_fail_payment ON payment; DROP FUNCTION audit_fail_payment()",
          );
        }
      },
    );
    await check(
      "Audit: application-time import failure rolls back already inserted products and buyers",
      async () => {
        const b = await admin.call(
          "admin/imports/check",
          "POST",
          {
            rows: [
              {
                entity: "product",
                sourceKey: "atomic-product",
                payload: {
                  name: "Атомски увоз",
                  category: "Украси",
                  sku: "ATOMIC-IMPORT-01",
                  price: 100,
                  onHand: 2,
                },
              },
              {
                entity: "customer",
                sourceKey: "atomic-customer",
                payload: { ...info, name: "Атомски купувач" },
              },
              {
                entity: "order",
                sourceKey: "atomic-order",
                payload: {
                  customer: info,
                  customerSourceKey: "atomic-customer",
                  shipment: "PREPARING",
                  createdAt: "2026-12-01T12:00:00Z",
                  deliveryFee: 150,
                  items: [{ sku: "ATOMIC-IMPORT-01", qty: 1, unitPrice: 100 }],
                },
              },
            ],
          },
          undefined,
          201,
        );
        assert.equal(b.status, "CHECKED");
        const count = (await pool.query("SELECT count(*) FROM customer"))
          .rows[0].count;
        await pool.query(
          "CREATE FUNCTION audit_fail_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Disposable import failure'; END $$; CREATE TRIGGER audit_fail_order BEFORE INSERT ON shop_order FOR EACH ROW EXECUTE FUNCTION audit_fail_order()",
        );
        try {
          await admin.call(
            "admin/imports/" + b.id + "/apply",
            "POST",
            { confirm: true },
            undefined,
            500,
          );
          assert.equal(
            (
              await pool.query(
                "SELECT count(*) FROM variant WHERE sku='ATOMIC-IMPORT-01'",
              )
            ).rows[0].count,
            "0",
          );
          assert.equal(
            (await pool.query("SELECT count(*) FROM customer")).rows[0].count,
            count,
          );
          assert.equal(
            (await admin.call("admin/imports/" + b.id)).status,
            "CHECKED",
          );
        } finally {
          await pool.query(
            "DROP TRIGGER audit_fail_order ON shop_order; DROP FUNCTION audit_fail_order()",
          );
        }
      },
    );
    await check(
      "Audit: full PostgreSQL backup restores nonempty photo bytes, orders and stock exactly",
      async () => {
        const { spawnSync } = require("node:child_process");
        const r = spawnSync(process.execPath, ["tools/verify-backup.cjs"], {
          env: {
            ...process.env,
            DATABASE_URL: url.href,
            BACKUP_REPORT: "docs/media-backup-results.json",
          },
          encoding: "utf8",
          windowsHide: true,
        });
        assert.equal(r.status, 0, r.stderr);
        const proof = JSON.parse(
          fs.readFileSync("docs/media-backup-results.json"),
        );
        assert.equal(proof.mediaIntegrityVerified, true);
        assert.ok(proof.counts.media > 0);
        let blocked = false;
        for (let attempt = 0; attempt < 31; attempt++) {
          const result = await fetch(base + "/api/tracking", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code: "INVALID" }),
          });
          if (result.status === 429) {
            assert.ok(Number(result.headers.get("retry-after")) > 0);
            blocked = true;
            break;
          }
          assert.equal(result.status, 404);
        }
        assert.equal(
          blocked,
          true,
          "Repeated invalid codes must be rate limited",
        );
      },
    );
    fs.mkdirSync("docs", { recursive: true });
    fs.writeFileSync(
      "docs/integration-results.json",
      JSON.stringify(
        {
          date: new Date().toISOString(),
          stack: "real NestJS HTTP + PostgreSQL",
          database: "disposable isolated test database",
          passed: evidence.length,
          checks: evidence,
          durationMs: Date.now() - started,
        },
        null,
        2,
      ),
    );
  } finally {
    if (server) {
      server.kill();
      await new Promise((r) => server.once("exit", r));
    }
    if (pool) await pool.end();
    await adminDb.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminDb.end();
  }
});
