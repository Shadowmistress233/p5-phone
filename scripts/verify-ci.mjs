#!/usr/bin/env node
/**
 * Zero-dependency CI & local verification script for P5 Phone.
 * Checks:
 *  1. JS syntax (`node --check`) for all root ES modules & Service Worker
 *  2. JSON validity for all data/*.json files + 68 landmark PNG integrity
 *  3. DOM ID integrity between app.js getElementById(...) and index.html
 *  4. Guardrails from AGENTS.md (PingFang SC first, no loading="lazy" in sticker picker, no secrets/IPs)
 *  5. Optional (`--screenshots <outDir>`): real headless Chrome/Chromium 402x874 @2x visual capture
 *     + zero uncaught page exceptions across Today, Map, Status, Settings, and SNS!
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const args = process.argv.slice(2);
const shotFlagIdx = args.indexOf("--screenshots");
const shotOutDir = shotFlagIdx !== -1 ? path.resolve(args[shotFlagIdx + 1] || "ci-screenshots") : null;

let failures = 0;
function pass(msg) {
  console.log(`PASS  ${msg}`);
}
function fail(msg) {
  failures += 1;
  console.error(`FAIL  ${msg}`);
}

// 1. JS syntax check
const jsFiles = ["app.js", "map-svg.js", "sns-ai.js", "native-bridge.js", "sw.js", "tools/navi-bridge/server.mjs", "tools/navi-cli/p5-navi.mjs"];
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, file)], { stdio: "pipe" });
    pass(`JS syntax: ${file}`);
  } catch (err) {
    fail(`JS syntax error in ${file}: ${err.stderr?.toString() || err.message}`);
  }
}

// 2. JSON validity & landmark sticker asset integrity
const jsonFiles = ["manifest.webmanifest", "data/schedule.json", "data/locations.json", "data/quests.json", "data/landmarks-catalog.json", "data/avatars-catalog.json"];
for (const file of jsonFiles) {
  try {
    JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
    pass(`JSON valid: ${file}`);
  } catch (err) {
    fail(`Invalid JSON in ${file}: ${err.message}`);
  }
}

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "data/landmarks-catalog.json"), "utf8"));
const missingPngs = (catalog.items || [])
  .map((it) => it.id)
  .filter((id) => !fs.existsSync(path.join(ROOT, "assets/landmarks", `${id}.png`)));
if (missingPngs.length === 0) {
  pass(`Landmark stickers intact: ${(catalog.items || []).length} PNGs`);
} else {
  fail(`Missing landmark PNGs: ${missingPngs.join(", ")}`);
}

const avatarCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, "data/avatars-catalog.json"), "utf8"));
const missingAvatars = (avatarCatalog.items || [])
  .map((it) => it.file)
  .filter((file) => !file || !fs.existsSync(path.join(ROOT, file)));
if (missingAvatars.length === 0 && (avatarCatalog.items || []).length > 0) {
  pass(`SNS avatars intact: ${(avatarCatalog.items || []).length} PNGs`);
} else {
  fail(`Missing SNS avatar PNGs: ${missingAvatars.join(", ")}`);
}

// 3. DOM ID cross-check
const htmlText = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const appText = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const cssText = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

const htmlIds = new Set([...htmlText.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const jsIds = [...new Set([...appText.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]))];
const missingIds = jsIds.filter((id) => !htmlIds.has(id));
if (missingIds.length === 0) {
  pass(`DOM IDs matched: ${jsIds.length} IDs in app.js`);
} else {
  fail(`Missing DOM IDs in index.html: ${missingIds.join(", ")}`);
}

// 3b. Cross-module ES import integrity (catches unimported helper calls that `node --check` misses)
const appImportHead = appText.slice(0, 1600);
const missingImports = [];
for (const modFile of ["sns-ai.js", "native-bridge.js", "map-svg.js"]) {
  const modSrc = fs.readFileSync(path.join(ROOT, modFile), "utf8");
  const exported = [...modSrc.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  for (const name of exported) {
    const used = new RegExp(`\\b${name}\\b`).test(appText);
    const imported = new RegExp(`\\b${name}\\b`).test(appImportHead);
    const localDecl = new RegExp(`(?:function|const|let|var)\\s+${name}\\b`).test(appText);
    if (used && !imported && !localDecl) {
      missingImports.push(`${name} (from ${modFile})`);
    }
  }
}
if (missingImports.length === 0) {
  pass("ES module imports intact in app.js");
} else {
  fail(`Missing ES imports in app.js: ${missingImports.join(", ")}`);
}

// 4. AGENTS.md guardrails (prevent known regressions)
if (/--font-sans:\s*"MiSans",\s*"PingFang SC"/.test(cssText) && !/Noto Sans SC/.test(cssText)) {
  pass("Guardrail: MiSans (real weights) + PingFang SC fallback is active");
} else {
  fail("Guardrail violation: --font-sans must use \"MiSans\", \"PingFang SC\" without Noto Sans SC");
}

if (!/assets\/landmarks\/[^"]+loading="lazy"/.test(appText)) {
  pass("Guardrail: no loading=\"lazy\" on hidden sheet landmark stickers");
} else {
  fail("Guardrail violation: do not put loading=\"lazy\" on landmark sticker images inside hidden sheets");
}

const secretScanFiles = [
  ...jsFiles,
  "index.html",
  "styles.css",
  "deploy.sh",
  "tools/navi-bridge/README.md",
  "tools/navi-bridge/install-launchd.sh",
  "ios/scripts/sync-web.sh",
  "ios/P5Phone/Services/AIChatService.swift",
  "ios/P5Phone/Services/AppBridgeController.swift",
  "docs/decisions-t3-sns-backend.md",
  ...jsonFiles
];
const secretPattern = /(sk-proj-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|p5local-[0-9a-f]{16,}|[A-Za-z0-9-]+\.ts\.net|DEVELOPMENT_TEAM\s*=\s*[A-Z0-9]{10})/;
let secretHit = false;
for (const file of secretScanFiles) {
  const txt = fs.readFileSync(path.join(ROOT, file), "utf8");
  if (secretPattern.test(txt)) {
    fail(`Potential secret leaked in ${file}`);
    secretHit = true;
  }
}
if (!secretHit) pass("Guardrail: zero secrets or Apple Team IDs in tracked files");

// 5. Optional real headless Chrome/Chromium visual smoke test & screenshots
function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable"
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function runBrowserSmoke(outDir) {
  const browserBin = findBrowserBinary();
  if (!browserBin) {
    fail("No Chrome/Chromium binary found for --screenshots");
    return;
  }
  fs.mkdirSync(outDir, { recursive: true });

  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json"
  };

  const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || "/").split("?")[0];
    const filePath = path.join(ROOT, cleanUrl === "/" ? "index.html" : cleanUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/`;
  const userDataDir = `/tmp/p5-ci-chrome-${Date.now()}`;

  const chrome = spawn(browserBin, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--window-size=402,874",
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  let ws = null;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Chrome DevTools startup timeout")), 15000);
      chrome.stderr.on("data", (buf) => {
        const m = buf.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      chrome.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early with code ${code}`));
      });
    });

    const targets = await (await fetch(wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*/, "/json/list"))).json();
    const page = targets.find((t) => t.type === "page");
    if (!page) throw new Error("No page target");

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });

    let msgId = 0;
    const pending = new Map();
    const pageErrors = [];
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method === "Runtime.exceptionThrown") {
        pageErrors.push(JSON.stringify(m.params.exceptionDetails));
      }
    });

    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJS = async (expr) => {
      const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result?.value;
    };
    const waitFor = async (expr, ms = 10000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (await evalJS(`return Boolean(${expr});`)) return;
        await new Promise((r) => setTimeout(r, 80));
      }
      throw new Error(`waitFor timeout: ${expr}`);
    };
    const snap = async (filename) => {
      await new Promise((r) => setTimeout(r, 250));
      const { data } = await cdp("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(outDir, filename), Buffer.from(data, "base64"));
      pass(`Screenshot saved: ${filename}`);
    };

    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 402, height: 874, deviceScaleFactor: 2, mobile: true });
    await cdp("Page.navigate", { url: baseUrl });

    await waitFor(`document.querySelectorAll('#slots-stream .slot-timeline-bar').length > 0`);
    await snap("01-today.png");

    await evalJS(`document.querySelector('.nav-item[data-view="map"]').click();`);
    await waitFor(`document.querySelectorAll('#map-canvas-wrap .map-node').length >= 5`);
    await snap("02-map.png");

    await evalJS(`document.querySelector('.nav-item[data-view="status"]').click();`);
    await waitFor(`document.querySelectorAll('.stat-seg-track').length === 5`);
    await snap("03-status.png");

    await evalJS(`document.getElementById('btn-open-settings').click();`);
    await waitFor(`document.getElementById('view-settings').classList.contains('is-active')`);
    await snap("04-settings.png");

    // Enable SNS Labs switch from Settings and verify SNS tab appears and renders cleanly
    await evalJS(`document.getElementById('btn-sns-lab-toggle').click();`);
    await waitFor(`!document.getElementById('nav-item-sns').classList.contains('is-hidden')`);
    await evalJS(`document.getElementById('nav-item-sns').click();`);
    await waitFor(`document.querySelectorAll('.sns-bubble-ai').length > 0`);
    await snap("05-sns.png");

    if (pageErrors.length === 0) {
      pass("Browser runtime: zero uncaught exceptions across 5 views");
    } else {
      fail(`Uncaught browser exceptions: ${pageErrors.join(" | ")}`);
    }
  } finally {
    if (ws) ws.close();
    chrome.kill("SIGKILL");
    server.close();
    setTimeout(() => {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }, 100);
  }
}

if (shotOutDir) {
  await runBrowserSmoke(shotOutDir);
}

if (failures > 0) {
  console.error(`\nVerification failed with ${failures} error(s).`);
  process.exit(1);
}
console.log("\nAll P5 Phone checks passed.");
