const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const fs = require("node:fs");
(async () => {
  const root = path.resolve(__dirname, "..");
  fs.mkdirSync(path.join(root, "output/pdf"), { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, "docs/homework3.html")).href);
    await page.evaluate(() =>
      Promise.all([...document.images].map((i) => i.decode())),
    );
    await page.pdf({
      path: path.join(root, "output/pdf/DomDekor_Homework3.pdf"),
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    console.log("Printed Homework 3 PDF.");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
