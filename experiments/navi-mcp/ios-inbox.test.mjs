import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { start } from "./server.mjs";

test("iOS bridge simulation: pair, retry, isolated unread Dot inbox, accept once, disconnect", { timeout: 45000 }, async t => {
  const token = randomBytes(32).toString("hex");
  const http = start(token, 0);
  await once(http, "listening");
  t.after(() => http.close());
  const base = "http://127.0.0.1:" + http.address().port;
  const client = new Client({ name: "ios-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { Authorization: "Bearer " + token } }
  }));
  t.after(() => client.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.route("**/*", route => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  let paired = false, offline = false, replay = true;
  const requests = [];
  await page.exposeFunction("nativeDot", async req => {
    if (req.type === "dot.pair") paired = true;
    if (req.type === "dot.disconnect") paired = false;
    if (req.type !== "dot.sync") return { type: "dotStatus", state: paired ? "paired" : "unpaired" };
    const { date, schedule, requestId, ack } = req;
    requests.push(req);
    const result = { type: "dotResult", requestId };
    if (offline || !paired) return { ...result, state: "offline" };
    // Drop one acknowledgement so the real server delivers the same item twice.
    const response = await fetch(base + "/navi-sync", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: base, "X-P5-Navi": "1" },
      body: JSON.stringify({ date, schedule, ack: replay ? undefined : ack })
    });
    if (ack) replay = false;
    return { ...result, state: "online", ...await response.json() };
  });
  await page.addInitScript(() => {
    window.webkit = { messageHandlers: { p5Bridge: { async postMessage(req) {
      if (req.type.startsWith("dot.")) window.__P5_NATIVE__.onNativeMessage(await window.nativeDot(req));
    } } } };
  });
  const capture = name => process.env.DOT_SHOTS && page.screenshot({ path: process.env.DOT_SHOTS + "/" + name + ".png" });
  await page.goto(base + "/");
  await page.click('.nav-item[data-view="sns"]');
  await page.fill("#sns-input", "保留这条草稿");
  await page.click('.nav-item[data-view="status"]');
  await page.click("#btn-open-settings");
  await capture("system");
  await page.click("#sys-go-dot");
  await capture("pair");
  assert.equal(requests.length, 0);
  await page.evaluate(() => window.__P5_NATIVE__.onNativeMessage({
    type: "calendarEvents", status: "authorized", dateKey: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date()),
    events: [{ title: "私密日历事件", startHHMM: "09:00", endHHMM: "10:00", location: "私密地址" }]
  }));
  await page.click("#dot-pair");
  await page.locator("#dot-status").getByText("已连接").waitFor();
  await capture("paired");
  offline = true;
  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.ok(!(await call("send_navi_message", { message: "今天下午有空，继续 CS61C 吧。" })).isError);
  const title = "完成 Cache 实验";
  assert.ok(!(await call("propose_action", { title, message: "先跑第一个测试，怎么样？", slotId: "afternoon" })).isError);
  await page.locator("#dot-status").getByText(/离线/).waitFor();
  offline = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => document.querySelector(".nav-item .dot-count")?.textContent === "2");
  assert.ok(!requests.some(r => r.schedule.includes(title)));
  assert.ok(!requests.some(r => r.schedule.includes("私密")));
  await page.click('.nav-item[data-view="sns"]');
  await capture("unread");
  assert.equal(await page.inputValue("#sns-input"), "保留这条草稿");
  assert.equal(await page.locator("#sns-messages").getByText(title).count(), 0);
  await page.reload();
  await page.click('.nav-item[data-view="sns"]');
  await page.click("#btn-dot-inbox");
  const chip = page.locator("#dot-messages .sns-chip");
  await chip.waitFor();
  assert.equal(await page.locator("#dot-messages .sns-turn").count(), 2);
  assert.equal(await page.textContent(".nav-item .dot-count"), "");
  await capture("inbox");
  await chip.click();
  await page.locator("#dot-messages .is-accepted").waitFor();
  await page.reload();
  await page.click('.nav-item[data-view="sns"]');
  await page.click("#btn-dot-inbox");
  await page.locator("#dot-messages .is-accepted").waitFor();
  const items = await page.evaluate(() => Object.values(JSON.parse(localStorage["p5-phone-state-v4"]).days)
    .flatMap(day => day.afternoon?.items || []));
  assert.equal(items.filter(i => i.text === title).length, 1);
  await page.setViewportSize({ width: 320, height: 568 });
  assert.ok(await page.locator("#view-dot .sns-topbar").evaluate(e => e.scrollWidth <= e.clientWidth));
  await page.click("#dot-manage");
  await capture("compact");
  assert.ok(await page.locator("#settings-dot").evaluate(e => e.scrollWidth <= e.clientWidth));
  await page.click("#dot-disconnect");
  await page.locator("#dot-status").getByText("未配对").waitFor();
  const before = requests.length;
  await page.reload();
  await page.click('.nav-item[data-view="sns"]');
  await page.click("#btn-dot-inbox");
  await page.locator("#dot-messages .is-accepted").waitFor();
  assert.equal(requests.length, before);
  assert.deepEqual(errors, []);
});
