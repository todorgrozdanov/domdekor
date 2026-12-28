// Offline operator recovery. Requires DB credentials and an explicit new secret in the environment.
const { Pool } = require("pg");
const { passwordHash } = require("../dist/api/access.service.js");
(async () => {
  const email = process.argv[2],
    password = process.env.NEW_ADMIN_PASSWORD;
  if (!process.env.DATABASE_URL || !email || !password || password.length < 12)
    throw Error(
      "Usage: set NEW_ADMIN_PASSWORD (12+ chars), then node --env-file=.env tools/admin-password.cjs ADMIN_EMAIL",
    );
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const a = (
      await c.query(
        "UPDATE account SET password_hash=$1 WHERE email=$2 AND role='ADMIN' AND active RETURNING id",
        [passwordHash(password), email.toLowerCase()],
      )
    ).rows[0];
    if (!a) throw Error("No active administrator matched.");
    await c.query("DELETE FROM session WHERE account_id=$1", [a.id]);
    await c.query(
      "INSERT INTO audit(actor_id,action,detail) VALUES($1,'OFFLINE_ADMIN_RECOVERY',$2)",
      [a.id, JSON.stringify({ accountId: a.id })],
    );
    await c.query("COMMIT");
    console.log("Administrator password updated; existing sessions revoked.");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
