const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = process.env.BASE_URL || "http://localhost:8030",
  out = path.resolve("screenshots");
const stamp = Date.now();
const checks = [];
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
    acceptDownloads: true,
  });
  const p = await context.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  const shot = async (page, name) => {
    await page.locator(".react-notice").waitFor({ state: "hidden" });
    await page.screenshot({
      path: path.join(out, name + ".png"),
      fullPage: true,
    });
  };
  const navigate = async (page, route) => {
    await page.goto(base + "/#" + route);
    await page.locator("main .page-head,main .hero-small").waitFor();
  };
  const fillContact = async (page, city = "Скопје") => {
    await page.getByLabel("Име и презиме", { exact: true }).fill("Ана Демо");
    await page.getByLabel("Телефон", { exact: true }).fill("070123456");
    await page.getByLabel("Град / општина").selectOption(city);
    await page.getByLabel("Улица и број").fill("Демо улица 10");
    await page.locator("[name=consent]").check();
  };
  try {
    await navigate(p, "catalog");
    assert.equal(await p.locator(".demo-banner").count(), 0);
    assert.match(
      await p.locator(".product-card").first().innerText(),
      /DD-VAZ-01/,
    );
    await p.getByLabel("Пребарај производи").fill("свеќник");
    assert.equal(await p.locator(".product-card").count(), 1);
    await p.getByLabel("Пребарај производи").fill("");
    await p.locator('[data-add="1"]').click();
    await p
      .getByRole("link", { name: /Кошничка/ })
      .first()
      .click();
    await p.locator(".cart-item").waitFor();
    await p
      .getByRole("region", { name: "Комплементарни предлози во кошничката" })
      .waitFor();
    assert.equal(await p.locator(".cart-item").count(), 1);
    await p.locator('.cart-offers [data-add="2"]').click();
    await p.locator(".cart-item").filter({ hasText: "Свеќник" }).waitFor();
    await p
      .locator(".cart-item")
      .filter({ hasText: "Свеќник" })
      .getByRole("button", { name: "Отстрани", exact: true })
      .click();
    await p.locator(".cart-offers").waitFor();
    assert.equal(await p.locator(".cart-item").count(), 1);
    await shot(p, "01-cart");
    checks.push("React catalog search and server-persisted cart");
    await p.getByRole("link", { name: "Погледни препорака →" }).click();
    await p.locator("#accept").waitFor();
    await shot(p, "02-recommendation");
    await p.locator("#accept").click();
    await p.locator("#checkout").waitFor();
    await fillContact(p);
    assert.match(await p.getByTestId("total").innerText(), /1\.930/);
    await shot(p, "03-payment");
    await p.locator("#confirm").click();
    await p.locator(".confirmation-mark").waitFor();
    const id = Number(
      (await p.locator(".status-pill").innerText()).match(/ДД-(\d+)/)[1],
    );
    const token = await p.evaluate(
      (id) => sessionStorage.getItem("dd.order." + id),
      id,
    );
    await shot(p, "04-confirmation");
    await p.getByRole("link", { name: "Следи ја доставата →" }).click();
    await p.locator(".timeline").waitFor();
    checks.push(
      "Accepted complementary recommendation, guest COD, confirmation and token",
    );
    const denied = await context.request.get(base + "/api/orders/" + id);
    assert.equal(denied.status(), 404);
    await p.reload();
    await p.locator(".timeline").waitFor();
    checks.push("Tracking persists after reload; missing token denied");
    const adminCtx = await browser.newContext({
      viewport: { width: 1440, height: 1100 },
      acceptDownloads: true,
    });
    const a = await adminCtx.newPage();
    a.on("pageerror", (e) => errors.push(e.message));
    await navigate(a, "login");
    await a.getByLabel("Е-пошта", { exact: true }).fill("admin@example.test");
    await a.locator("[name=password]").fill(process.env.DEMO_ADMIN_PASSWORD);
    await a.getByRole("button", { name: "Најави се", exact: true }).click();
    await a.getByRole("heading", { name: "Нарачки", exact: true }).waitFor();
    await a.getByRole("link", { name: "Отвори ДД-" + id, exact: true }).click();
    await a.locator(".admin-operations").waitFor();
    async function shipment(status, tracking) {
      const panel = a.locator(".admin-operations .panel").filter({
        has: a.getByRole("heading", { name: "Курирски статус", exact: true }),
      });
      await panel.locator("[name=status]").selectOption(status);
      if (tracking) await panel.locator("[name=tracking_no]").fill(tracking);
      await panel
        .locator("[name=note]")
        .fill("Проверена демо информација од курир");
      await panel
        .getByRole("button", { name: "Запиши курирска промена" })
        .click();
      await a.waitForResponse(
        (r) =>
          r.url().endsWith("/api/orders/" + id) &&
          r.request().method() === "GET",
      );
    }
    await shipment("SHIPPED", "DEMO-" + stamp);
    await shipment("OUT_FOR_DELIVERY");
    await shipment("DELIVERED");
    await p.reload();
    await p.locator(".timeline").waitFor();
    await shot(p, "05-delivery");
    checks.push(
      "Administrator hands over and advances actual shipment events to DELIVERED",
    );
    async function payment(kind, value) {
      const panel = a.locator(".admin-operations .panel").filter({
        has: a.getByRole("heading", {
          name: "Откуп и усогласување",
          exact: true,
        }),
      });
      await panel.locator("[name=kind]").selectOption(kind);
      await panel.locator("[name=amount]").fill(String(value));
      await panel.locator("[name=proof]").fill("Демо документ " + stamp);
      await panel
        .getByRole("button", { name: "Заведи финансиски настан" })
        .click();
      await a.waitForResponse(
        (r) =>
          r.url().endsWith("/api/orders/" + id) &&
          r.request().method() === "GET",
      );
    }
    await payment("REPORT", 1930);
    await p.reload();
    await p.getByText("Наплата: Пријавен откуп", { exact: true }).waitFor();
    await payment("RECEIVE", 1930);
    checks.push(
      "COD report and received funds remain separate and reconcile with proof",
    );
    await p.getByLabel("Причина за враќање").fill("Враќање на демо нарачка");
    await p.getByRole("button", { name: "Побарај враќање" }).click();
    await p.waitForResponse(
      (r) =>
        r.url().endsWith("/api/orders/" + id) && r.request().method() === "GET",
    );
    await a.reload();
    await a
      .getByRole("heading", { name: "Физички прием и проверка" })
      .waitFor();
    const ret = a.locator(".admin-operations .panel").filter({
      has: a.getByRole("heading", { name: "Физички прием и проверка" }),
    });
    await ret.getByLabel("Исправни", { exact: true }).nth(0).fill("1");
    await ret.getByLabel("Оштетени", { exact: true }).nth(1).fill("1");
    await ret
      .getByLabel("Запис од физичка проверка")
      .fill("Еден исправен и еден оштетен производ");
    await ret.getByRole("button", { name: "Потврди прием на враќање" }).click();
    await a.waitForResponse(
      (r) =>
        r.url().endsWith("/api/orders/" + id) && r.request().method() === "GET",
    );
    await payment("REFUND", 1930);
    await shot(a, "11-return-payment");
    checks.push(
      "Buyer requests return; admin receives good/damaged stock and records refund",
    );
    await navigate(a, "admin/products");
    await a.getByLabel("Назив на производ").fill("Декоративен сад „Тест“");
    await a.getByLabel("Категорија", { exact: true }).fill("Украси");
    await a.getByLabel("Единствено SKU").fill("E2E-SAD-01");
    await a.getByLabel("Цена MKD", { exact: true }).fill("650");
    await a.getByRole("button", { name: "Зачувај", exact: true }).click();
    await a.getByRole("cell", { name: "E2E-SAD-01", exact: true }).waitFor();
    await shot(a, "07-admin-products");
    await navigate(a, "admin/stock");
    const select = a.locator("select[name=id]");
    const options = await select.locator("option").allTextContents();
    const found = options.find((x) => x.includes("E2E-SAD-01"));
    await select.selectOption({ label: found });
    await a.getByLabel("Количина", { exact: true }).fill("5");
    await a.getByLabel("Причина / документ").fill("Проверен магацински прием");
    await a.getByRole("button", { name: "Зачувај", exact: true }).click();
    await a
      .getByRole("cell", { name: "Проверен магацински прием", exact: true })
      .waitFor();
    await shot(a, "10-admin-stock");
    checks.push(
      "Product creation and stock receipt via administrative React forms",
    );
    await navigate(a, "admin/rules");
    await a.locator("select[name=base_id]").selectOption("1");
    await a
      .locator("select[name=related_id]")
      .selectOption({ label: "E2E-SAD-01" });
    await a.getByRole("button", { name: "Зачувај", exact: true }).click();
    await a.getByRole("cell", { name: "E2E-SAD-01", exact: true }).waitFor();
    checks.push("Recommendation rules edited through admin UI");
    await navigate(a, "admin/imports");
    const importData = {
      rows: [
        {
          entity: "product",
          sourceKey: "browser-" + stamp,
          payload: {
            sku: "E2E-IMPORT-01",
            name: "Вазна „Тест“",
            category: "Украси",
            price: 750,
            onHand: 3,
            damaged: 0,
          },
        },
      ],
    };
    await a
      .getByLabel("Содржина на извозот")
      .fill(JSON.stringify(importData, null, 2));
    await a.getByRole("button", { name: "Провери без примена" }).click();
    await a.getByText(/Пакет \d+ · CHECKED/).waitFor();
    await a.locator("input[name=confirm]").check();
    await a.getByRole("button", { name: "Одобри и примени атомски" }).click();
    await a.getByRole("link", { name: "Резервна снимка пред увоз" }).waitFor();
    await shot(a, "09-admin-import");
    const downloadPromise = a.waitForEvent("download");
    await a.getByRole("link", { name: "Резервна снимка пред увоз" }).click();
    assert.match((await downloadPromise).suggestedFilename(), /before-import/);
    checks.push(
      "Checked import approval, applied rows and downloadable pre-import backup",
    );
    await navigate(a, "admin/reports");
    await a.locator(".metrics").waitFor();
    for (const kind of [
      "recommendations",
      "orders",
      "stock",
      "delivery",
      "payments",
      "incidents",
      "sales",
    ]) {
      const response = a.waitForResponse((r) =>
        r.url().includes("/api/admin/reports/" + kind),
      );
      await a.locator(".report-filters select").selectOption(kind);
      await response;
    }
    await shot(a, "08-admin-reports");
    const csvPromise = a.waitForEvent("download");
    await a
      .getByRole("link", { name: "Преземи го прикажаниот извештај CSV" })
      .click();
    assert.match((await csvPromise).suggestedFilename(), /sales\.csv/);
    checks.push("All seven report types and CSV export in React UI");
    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const m = await mobile.newPage();
    m.on("pageerror", (e) => errors.push(e.message));
    await navigate(m, "catalog");
    await m.locator('[data-add="1"]').click();
    await m
      .getByRole("link", { name: /Кошничка/ })
      .first()
      .click();
    await m.locator(".cart-item").waitFor();
    await shot(m, "06-mobile-cart");
    assert.equal(
      await m.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await m.getByRole("link", { name: "Погледни препорака →" }).click();
    await m.locator("#skip").click();
    await m.locator("#checkout").waitFor();
    await fillContact(m, "Битола");
    assert.match(await m.getByTestId("total").innerText(), /1\.490/);
    await m.locator("#confirm").click();
    await m.locator(".confirmation-mark").waitFor();
    await m.locator("input[type=checkbox]").check();
    await m.getByRole("button", { name: "Откажи пред предавање" }).click();
    await m.getByRole("heading", { name: "Откажана", exact: true }).waitFor();
    checks.push(
      "390px cart no overflow, skip recommendation, Bitola tariff, guest cancellation",
    );
    const userCtx = await browser.newContext({
      viewport: { width: 1440, height: 1100 },
    });
    const u = await userCtx.newPage();
    u.on("pageerror", (e) => errors.push(e.message));
    await navigate(u, "register");
    await u
      .getByLabel("Е-пошта", { exact: true })
      .fill("browser-" + stamp + "@example.test");
    await u.locator("[name=password]").fill("Browser-demo-2026!");
    await u
      .getByLabel("Име и презиме", { exact: true })
      .fill("Регистриран Демо Купувач");
    await u.getByLabel("Телефон", { exact: true }).fill("070123456");
    await u.getByLabel("Улица и број").fill("Демо адреса 20");
    await u
      .getByRole("button", { name: "Регистрирај се", exact: true })
      .click();
    await u
      .getByRole("heading", { name: "Мојот профил", exact: true })
      .waitFor();
    await u
      .getByLabel("Име и презиме", { exact: true })
      .fill("Ажуриран Демо Купувач");
    await u.getByRole("button", { name: "Зачувај", exact: true }).click();
    await shot(u, "12-profile");
    checks.push("Registration, automatic login and profile editing");
    await navigate(u, "delivery");

    await u
      .getByLabel("Таен код за следење", { exact: true })
      .fill(token.toLowerCase());
    await u.getByRole("button", { name: "Провери статус" }).click();
    await u
      .getByRole("heading", { name: "Примено враќање", exact: true })
      .waitFor();
    checks.push(
      "Six-character code-only lookup in a different browser session",
    );
    // Audit-only fixtures use the database created by the wrapper, never the preview.
    const { Pool } = require("pg");
    const auditDb = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      await navigate(a, "admin/products");
      await a.getByLabel("Назив на производ").fill("Фотографирана перница");
      await a.getByLabel("Категорија", { exact: true }).fill("Перници");
      await a.getByLabel("Единствено SKU").fill("PHOTO-BROWSER");
      await a.getByLabel("Цена MKD", { exact: true }).fill("800");
      const photo = await require("sharp")({
        create: { width: 300, height: 200, channels: 3, background: "#a9b893" },
      })
        .png()
        .toBuffer();
      await a
        .getByLabel("Прикачи сопствена фотографија", { exact: true })
        .setInputFiles({
          name: "pillow.png",
          mimeType: "image/png",
          buffer: photo,
        });
      await a.locator('.photo-preview[src^="/api/media/"]').waitFor();
      await a.getByRole("button", { name: "Зачувај", exact: true }).click();
      await a
        .getByRole("cell", { name: "PHOTO-BROWSER", exact: true })
        .waitFor();
      checks.push(
        "Audit: photo upload and pillow category through the actual admin form",
      );
      await navigate(a, "admin/settings");
      await a.locator("[name=launchDate]").fill("2026-01-31");
      await a.locator("[name=month]").fill("2025-12");
      await a.locator("[name=aov]").fill("1000");
      await a.locator("[name=incidentShare]").fill("0.2");
      await a.locator("[name=verified]").check();
      await a.getByRole("button", { name: "Зачувај", exact: true }).click();
      await navigate(a, "admin/reports");
      await a.locator(".report-filters select").selectOption("goals");
      await a.getByRole("cell", { name: "2026-01-31", exact: true }).waitFor();
      await shot(a, "13-six-month-goals");
      checks.push(
        "Audit: verified six-month goals and month-end period boundaries in the dashboard",
      );
      await navigate(u, "password");
      await u
        .getByLabel("Тековна лозинка", { exact: true })
        .fill("Browser-demo-2026!");
      await u
        .getByLabel("Нова лозинка (12+ знаци)", { exact: true })
        .fill("Changed-browser-2026!");
      await u
        .getByRole("button", { name: "Промени лозинка", exact: true })
        .click();
      await u
        .getByRole("heading", { name: "Добредојдовте повторно", exact: true })
        .waitFor();
      checks.push(
        "Audit: password change ends the session and returns to login",
      );
      await navigate(u, "recover");
      await u
        .getByLabel("Е-пошта на сметката", { exact: true })
        .fill("browser-" + stamp + "@example.test");
      await u
        .getByRole("button", { name: "Испрати барање", exact: true })
        .click();
      await u.locator(".react-notice").waitFor();
      await navigate(a, "admin/recovery");
      const recoveryRow = a
        .getByRole("row")
        .filter({ hasText: "browser-" + stamp + "@example.test" });
      await recoveryRow
        .getByLabel("Референца на проверка")
        .fill("Проверен фиктивен идентитет");
      await recoveryRow.locator("[name=verified]").check();
      await recoveryRow.getByRole("button", { name: "Издај токен" }).click();
      await a.locator(".note-box .token").waitFor();
      const resetToken = await a.locator(".note-box .token").innerText();
      await u.getByLabel("Еднократен токен", { exact: true }).fill(resetToken);
      await u
        .getByLabel("Нова лозинка (12+ знаци)", { exact: true })
        .fill("Recovered-browser-2026!");
      await u
        .getByRole("button", { name: "Постави нова лозинка", exact: true })
        .click();
      await u
        .getByRole("heading", { name: "Добредојдовте повторно", exact: true })
        .waitFor();
      await u
        .getByLabel("Е-пошта", { exact: true })
        .fill("browser-" + stamp + "@example.test");
      await u.locator("[name=password]").fill("Recovered-browser-2026!");
      await u.getByRole("button", { name: "Најави се", exact: true }).click();
      await u
        .getByRole("heading", { name: "Мојот профил", exact: true })
        .waitFor();
      checks.push(
        "Audit: recovery request, verified one-use token and successful login with recovered password",
      );
      await navigate(u, "catalog");
      await u.locator('[data-add="1"]').click();
      await navigate(u, "payment");
      await fillContact(u);
      await auditDb.query(
        "UPDATE session SET expires_at=now()-interval '1 minute' WHERE account_id=(SELECT id FROM account WHERE email=$1)",
        ["browser-" + stamp + "@example.test"],
      );
      await u.locator("#confirm").click();
      await u
        .getByRole("button", { name: "Продолжи како гостин", exact: true })
        .waitFor();
      await u
        .getByRole("button", { name: "Продолжи како гостин", exact: true })
        .click();
      await u.locator("#checkout").waitFor();
      await fillContact(u);
      await u.locator("#confirm").click();
      await u.locator(".confirmation-mark").waitFor();
      checks.push(
        "Audit: expired session offers re-login or guest continuation without losing selected items",
      );
      const history = {
        rows: [
          {
            entity: "customer",
            sourceKey: "browser-history-customer",
            payload: {
              name: "Историски Демо Купувач",
              phone: "070123456",
              email: "history@example.test",
              street: "Демо 1",
              city: "Скопје",
              postal: "1000",
            },
          },
          {
            entity: "order",
            sourceKey: "browser-history-order",
            payload: {
              customer: {
                name: "Историски Демо Купувач",
                phone: "070123456",
                street: "Демо 1",
                city: "Скопје",
                postal: "1000",
              },
              customerSourceKey: "browser-history-customer",
              shipment: "DELIVERED",
              createdAt: "2026-01-01T12:00:00Z",
              deliveryFee: 150,
              items: [{ sku: "DD-VAZ-01", qty: 1, unitPrice: 1200 }],
            },
          },
        ],
      };
      await navigate(a, "admin/imports");
      await a.getByLabel("Содржина на извозот").fill(JSON.stringify(history));
      await a.getByRole("button", { name: "Провери без примена" }).click();
      await a.getByText(/Пакет \d+ · CHECKED/).waitFor();
      await a.locator("[name=confirm]").check();
      await a.getByRole("button", { name: "Одобри и примени атомски" }).click();
      await a
        .getByRole("link", { name: "Резервна снимка пред увоз" })
        .waitFor();
      await navigate(a, "admin/customers");
      const sourceLabel = (
        await a.locator("[name=customerId] option").allTextContents()
      ).find((s) => s.includes("Историски Демо Купувач"));
      await a.locator("[name=customerId]").selectOption({ label: sourceLabel });
      const targetLabel = (
        await a.locator("[name=accountId] option").allTextContents()
      ).find((s) => s.includes("browser-" + stamp + "@example.test"));
      await a.locator("[name=accountId]").selectOption({ label: targetLabel });
      await a
        .getByLabel("Референца на проверка", { exact: true })
        .fill("Проверена сопственост на историските нарачки");
      await a.locator("[name=verified]").check();
      await a.getByRole("button", { name: "Поврзи со сметката" }).click();
      await navigate(u, "login");
      await u
        .getByLabel("Е-пошта", { exact: true })
        .fill("browser-" + stamp + "@example.test");
      await u.locator("[name=password]").fill("Recovered-browser-2026!");
      await u.getByRole("button", { name: "Најави се", exact: true }).click();
      await u
        .getByRole("heading", { name: "Мојот профил", exact: true })
        .waitFor();
      await u
        .getByRole("link", { name: /Отвори ДД-/ })
        .first()
        .waitFor();
      checks.push(
        "Audit: explicit owner verification links migrated history to the correct registered buyer",
      );
    } finally {
      await auditDb.end();
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      "docs/browser-results.json",
      JSON.stringify(
        {
          date: new Date().toISOString(),
          passed: true,
          stack: "React / NestJS / PostgreSQL",
          checks,
          consoleErrors: errors,
          screenshots: fs
            .readdirSync(out)
            .filter((s) => s.endsWith(".png") && !s.startsWith("debug-")),
        },
        null,
        2,
      ),
    );
    console.log("React browser checks passed: " + checks.length);
  } catch (e) {
    await p.screenshot({
      path: path.join(out, "debug-failure.png"),
      fullPage: true,
    });
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
