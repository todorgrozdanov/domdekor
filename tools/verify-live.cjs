// Explicit live smoke check: uses fictional guest orders, cancels them afterward.
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
(async () => {
  const base = new URL(process.env.LIVE_URL || "");
  assert.equal(base.protocol, "https:");
  assert.equal(base.pathname, "/");
  const origin = base.origin,
    checks = [],
    orders = [],
    cookies = {};
  async function call(
    path,
    method = "GET",
    body,
    token,
    status = 200,
    requestOrigin = origin,
  ) {
    const res = await fetch(origin + "/api/" + path, {
      method,
      headers: {
        origin: requestOrigin,
        cookie: Object.entries(cookies)
          .map(([k, v]) => k + "=" + v)
          .join("; "),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(120000),
    });
    for (const line of res.headers.getSetCookie()) {
      if (line.startsWith("dd_cart=")) {
        assert.match(line, /; Secure/i);
        assert.match(line, /; HttpOnly/i);
      }
      const [pair] = line.split(";"),
        i = pair.indexOf("=");
      cookies[pair.slice(0, i)] = pair.slice(i + 1);
    }
    const data = await res.json();
    assert.equal(
      res.status,
      status,
      method +
        " " +
        path +
        ": " +
        JSON.stringify(data.error || "unexpected status"),
    );
    return data;
  }
  assert.equal((await call("health")).ok, true);
  assert.equal((await fetch(origin)).status, 200);
  const catalog = await call("catalog");
  const product = catalog.products.find(
    (p) => p.sku === "DD-VAZ-01" && p.available > 0,
  );
  assert.ok(product);
  checks.push("Public HTTPS storefront, NestJS health and PostgreSQL catalog");
  try {
    for (const accept of [true, false]) {
      await call("cart");
      await call("cart", "PUT", { items: [{ id: product.id, qty: 1 }] });
      const offers = await call("recommendations");
      assert.ok(offers.length && offers.every((p) => p.available > 0));
      const offer = offers[0];
      for (const kind of ["SHOWN", accept ? "ACCEPTED" : "SKIPPED"])
        await call(
          "recommendations/events",
          "POST",
          { kind, base_id: product.id, related_id: offer.id },
          undefined,
          201,
        );
      if (accept)
        await call("cart", "PUT", {
          items: [
            { id: product.id, qty: 1 },
            { id: offer.id, qty: 1, recommendation_base: product.id },
          ],
        });
      const cart = await call("cart");
      assert.equal(cart.items.length, accept ? 2 : 1);
      const payload = {
        requestKey: randomUUID(),
        token: randomBytes(3).toString("hex").toUpperCase(),
        country: "MK",
        payment: "COD",
        expectedTotal:
          cart.items.reduce((n, p) => n + p.price * p.qty, 0) +
          catalog.delivery.skopje,
        customer: {
          name: "Демо Проверка",
          phone: "070123456",
          email: "live-check@example.test",
          street: "Демо улица 10",
          city: "Скопје",
          postal: "1000",
        },
      };
      const order = await call("orders", "POST", payload, undefined, 201);
      orders.push({ id: order.id, token: order.token });
      assert.match(order.token, /^[A-Z0-9]{6}$/);
      assert.equal(order.payment_status, "DUE");
      assert.equal(order.shipment_status, "PREPARING");
      assert.equal(
        (await call("orders", "POST", payload, undefined, 201)).id,
        order.id,
      );
      const tracked = await call(
        "tracking",
        "POST",
        { code: order.token.toLowerCase() },
        undefined,
        201,
      );
      assert.equal(tracked.id, order.id);
      await call("orders/" + order.id, "GET", undefined, undefined, 404);
      assert.equal(
        (await call("orders/" + order.id, "GET", undefined, order.token)).id,
        order.id,
      );
      checks.push(
        (accept ? "Accept" : "Skip") +
          " recommendation, guest COD checkout, idempotency and code-only tracking",
      );
    }
    await call(
      "cart",
      "PUT",
      { items: [] },
      undefined,
      403,
      "https://untrusted.example",
    );
    checks.push(
      "Secure HttpOnly guest cookie, foreign-order denial and cross-origin write denial",
    );
  } finally {
    for (const order of orders)
      await call(
        "orders/" + order.id + "/cancel",
        "POST",
        {},
        order.token,
        201,
      );
  }
  const after = await call("catalog");
  assert.equal(
    after.products.find((p) => p.id === product.id).available,
    product.available,
  );
  checks.push(
    "Smoke orders canceled; stock reservations released without deleting history",
  );
  fs.mkdirSync("docs", { recursive: true });
  fs.writeFileSync(
    "docs/live-results.json",
    JSON.stringify(
      {
        date: new Date().toISOString(),
        url: origin,
        passed: true,
        checks,
        data: "fictional fixtures only; no local database copied",
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "Live HTTPS checks passed: " +
      checks.length +
      "; fictional test orders canceled.",
  );
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
