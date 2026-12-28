// Restores only into a newly created disposable database; never overwrites a database.
const { Pool } = require("pg");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const url = new URL(process.env.DATABASE_URL);
  const db = url.pathname.slice(1);
  const temp = "dd_restore_" + Date.now();
  const bin =
    process.env.PG_BIN ||
    (process.platform === "win32" ? "C:/Program Files/PostgreSQL/18/bin" : "");
  const exe = (n) =>
    bin ? path.join(bin, n + (process.platform === "win32" ? ".exe" : "")) : n;
  mkdirSync("data", { recursive: true });
  const file = path.resolve(
    process.env.BACKUP_FILE ||
      "data/domdekor-verified-backup-" + Date.now() + ".dump",
  );
  if (!file.startsWith(path.resolve("data") + path.sep))
    throw Error("Backup must stay under the private data folder.");
  const args = [
    "-h",
    url.hostname,
    "-p",
    url.port || "5432",
    "-U",
    decodeURIComponent(url.username),
  ];
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
  const source = new Pool({ connectionString: url.href });
  let restored;
  let created = false;
  const tables = [
    "media",
    "password_recovery",
    "product",
    "variant",
    "inventory",
    "customer",
    "address",
    "account",
    "cart",
    "cart_item",
    "shop_order",
    "order_item",
    "reservation",
    "payment",
    "payment_event",
    "shipment",
    "shipment_event",
    "recommendation_rule",
    "import_batch",
    "import_row",
    "setting",
    "inventory_event",
    "audit",
    "incident",
  ];
  async function snapshot(pool) {
    const counts = {};
    for (const t of tables)
      counts[t] = Number(
        (await pool.query(`SELECT count(*) FROM ${t}`)).rows[0].count,
      );
    counts.orderTotal = (
      await pool.query("SELECT coalesce(sum(total),0) AS n FROM shop_order")
    ).rows[0].n;
    counts.stock = (
      await pool.query(
        "SELECT sum(on_hand) AS physical,sum(reserved) AS reserved,sum(damaged) AS damaged FROM inventory",
      )
    ).rows[0];
    const photos = (await pool.query("SELECT id,body FROM media ORDER BY id"))
      .rows;
    counts.mediaChecksum = require("node:crypto")
      .createHash("sha256")
      .update(Buffer.concat(photos.flatMap((p) => [Buffer.from(p.id), p.body])))
      .digest("hex");
    return counts;
  }
  try {
    const before = await snapshot(source);
    execFileSync(exe("pg_dump"), [...args, "-d", db, "-Fc", "-f", file], {
      env,
      windowsHide: true,
    });
    await source.query(`CREATE DATABASE "${temp}"`);
    created = true;
    execFileSync(
      exe("pg_restore"),
      [
        ...args,
        "-d",
        temp,
        "--exit-on-error",
        "--no-owner",
        "--no-privileges",
        file,
      ],
      { env, windowsHide: true },
    );
    const restoredUrl = new URL(url.href);
    restoredUrl.pathname = "/" + temp;
    restored = new Pool({ connectionString: restoredUrl.href });
    const after = await snapshot(restored);
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw new Error(
        "Backup verification mismatch; source may have changed concurrently.",
      );
    mkdirSync("docs", { recursive: true });
    const report = path.resolve(
      process.env.BACKUP_REPORT || "docs/backup-results.json",
    );
    if (!report.startsWith(path.resolve("docs") + path.sep))
      throw Error("Report must stay in docs.");
    const { mediaChecksum, ...sanitized } = after;
    writeFileSync(
      report,
      JSON.stringify(
        {
          date: new Date().toISOString(),
          passed: true,
          method: "pg_dump -Fc and pg_restore into a new disposable database",
          counts: sanitized,
          mediaIntegrityVerified: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PostgreSQL backup/restore verified: counts, order totals and stock match.",
    );
  } finally {
    if (restored) await restored.end();
    if (created) await source.query(`DROP DATABASE "${temp}" WITH (FORCE)`);
    await source.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
