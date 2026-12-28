// Browser fixtures never modify the user's preview database.
const { Pool } = require("pg");
const { spawn } = require("node:child_process");
const connection =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgresql://domdekor@127.0.0.1:54329/domdekor";
(async () => {
  const control = new Pool({ connectionString: connection });
  const name = "dd_browser_" + Date.now();
  const url = new URL(connection);
  url.pathname = "/" + name;
  let server;
  let created = false;
  try {
    await control.query(`CREATE DATABASE "${name}"`);
    created = true;
    const env = {
      ...process.env,
      DATABASE_URL: url.href,
      HOST: "0.0.0.0",
      PORT: "8042",
      PUBLIC_ORIGIN: "http://localhost:8042",
      BASE_URL: "http://localhost:8042",
      DEMO_ADMIN_EMAIL: "admin@example.test",
      DEMO_ADMIN_PASSWORD: "DomDekor-browser-2026!",
    };
    server = spawn(process.execPath, ["dist/api/main.js"], {
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(env.BASE_URL + "/api/health")).ok) {
          ready = true;
          break;
        }
      } catch {}
      if (server.exitCode !== null) throw new Error(log);
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready)
      throw new Error("Isolated browser test server did not start. " + log);
    const child = spawn(process.execPath, ["tests/react-browser.cjs"], {
      env,
      windowsHide: true,
      stdio: "inherit",
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    if (code !== 0) throw new Error("Browser checks failed.");
    console.log(
      "Browser fixtures were isolated; preview products, carts and orders were untouched.",
    );
  } finally {
    if (server && server.exitCode === null) {
      const exited = new Promise((r) => server.once("exit", r));
      server.kill();
      await exited;
    }
    if (created) await control.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await control.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
