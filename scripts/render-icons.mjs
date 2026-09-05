/**
 * Rasterize clipboard-infinity.svg into tray templates + app icons.
 *
 *   node scripts/render-icons.mjs
 */
import { chromium } from "playwright";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const icons = path.join(root, "src-tauri/icons");

const GLYPH = `<g stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" fill="none">
  <rect x="4.2" y="4.2" width="13.6" height="15.6" rx="2"/>
  <rect x="8.2" y="1.9" width="5.6" height="2.6" rx="1.3"/>
  <path d="M6.6 13 C 6.6 10.7, 8.4 10.7, 11 13 C 13.6 15.3, 15.4 15.3, 15.4 13 C 15.4 10.7, 13.6 10.7, 11 13 C 8.4 15.3, 6.6 15.3, 6.6 13"/>
</g>`;

function pageHtml() {
  return `<!doctype html>
<meta charset="utf-8">
<style>
  html, body { margin: 0; background: transparent; }
  .frame { display: inline-flex; }
</style>
<div id="host" class="frame"></div>
<script>
  window.draw = function ({ size, kind }) {
    const host = document.getElementById("host");
    if (kind === "template") {
      host.innerHTML = \`<svg xmlns="http://www.w3.org/2000/svg" width="\${size}" height="\${size}" viewBox="0 0 22 22" style="color:#000">\${` + JSON.stringify(GLYPH) + `}</svg>\`;
      return;
    }
    const pad = 2.8;
    host.innerHTML = \`
      <svg xmlns="http://www.w3.org/2000/svg" width="\${size}" height="\${size}" viewBox="0 0 22 22">
        <rect x="0.4" y="0.4" width="21.2" height="21.2" rx="5.2" fill="#1F2430"/>
        <g transform="translate(\${pad}, \${pad}) scale(\${(22 - pad * 2) / 22})" style="color:#F5F5F7">
          \${` + JSON.stringify(GLYPH) + `}
        </g>
      </svg>\`;
  };
</script>`;
}

async function shot(page, size, kind) {
  await page.evaluate(({ size, kind }) => window.draw({ size, kind }), { size, kind });
  const el = page.locator("#host svg");
  await el.waitFor();
  return el.screenshot({ omitBackground: true });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1200, height: 1200 },
    deviceScaleFactor: 1,
  });
  await page.setContent(pageHtml());

  const write = async (name, buf) => {
    const dest = path.join(icons, name);
    await writeFile(dest, buf);
    console.log("wrote", dest, buf.length);
  };

  await write("menubarTemplate.png", await shot(page, 22, "template"));
  await write("menubarTemplate@2x.png", await shot(page, 44, "template"));

  const appSizes = {
    "32x32.png": 32,
    "64x64.png": 64,
    "128x128.png": 128,
    "128x128@2x.png": 256,
    "icon.png": 512,
    "Square30x30Logo.png": 30,
    "Square44x44Logo.png": 44,
    "Square71x71Logo.png": 71,
    "Square89x89Logo.png": 89,
    "Square107x107Logo.png": 107,
    "Square142x142Logo.png": 142,
    "Square150x150Logo.png": 150,
    "Square284x284Logo.png": 284,
    "Square310x310Logo.png": 310,
    "StoreLogo.png": 50,
  };
  for (const [name, size] of Object.entries(appSizes)) {
    await write(name, await shot(page, size, "app"));
  }

  const iconset = path.join(icons, "icon.iconset");
  await rm(iconset, { recursive: true, force: true });
  await mkdir(iconset, { recursive: true });
  const icnsMap = {
    "icon_16x16.png": 16,
    "icon_16x16@2x.png": 32,
    "icon_32x32.png": 32,
    "icon_32x32@2x.png": 64,
    "icon_128x128.png": 128,
    "icon_128x128@2x.png": 256,
    "icon_256x256.png": 256,
    "icon_256x256@2x.png": 512,
    "icon_512x512.png": 512,
    "icon_512x512@2x.png": 1024,
  };
  for (const [name, size] of Object.entries(icnsMap)) {
    await writeFile(path.join(iconset, name), await shot(page, size, "app"));
  }
  await exec("iconutil", ["-c", "icns", iconset, "-o", path.join(icons, "icon.icns")]);
  console.log("wrote icon.icns");
  await rm(iconset, { recursive: true, force: true });

  await exec("magick", [
    path.join(icons, "icon.png"),
    "-define",
    "icon:auto-resize=256,128,64,48,32,16",
    path.join(icons, "icon.ico"),
  ]);
  console.log("wrote icon.ico");

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
