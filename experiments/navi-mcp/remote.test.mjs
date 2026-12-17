import { chromium } from "playwright-core";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { start } from "./server.mjs";

test("remote OAuth, paired browser, offline delivery and restart", async t => {
  const dir = mkdtempSync(tmpdir() + "/navi-");
  const key = () => randomBytes(32).toString("hex");
  const host = "navi.example.org";
  const origin = "https://" + host;
  const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
  const remote = { origin, redirect, secret: key(), owner: key(), phone: key(), file: dir + "/queue" };
  let service;
  async function restart() {
    service?.close();
    service = start(null, 0, remote);
    await once(service, "listening");
  }
  t.after(() => {
    service?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  // Simulate the request forwarded by a TLS reverse proxy, retaining the external Host.
  const send = (path, body, headers = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: service.address().port, path,
      method: body ? "POST" : "GET", headers: { host, ...headers } }, res => {
      let text = "";
      res.on("data", chunk => text += chunk);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
  const form = (path, body) => send(path, new URLSearchParams(body).toString(),
    { origin, "content-type": "application/x-www-form-urlencoded" });
  const resource = origin + "/mcp";
  const meta = JSON.parse((await send("/.well-known/oauth-protected-resource/mcp")).text);
  assert.equal(meta.resource, resource);
  assert.equal((await send("/mcp", "{}")).status, 401);
  const verifier = key();
  const query = new URLSearchParams({ client_id: "p5-navi", redirect_uri: redirect, resource,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", response_type: "code", state: "test", scope: "navi" });
  // Drive native browser form submissions without sending test keys to the public network.
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let redirectLocation;
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.fulfill({ body: "callback" });
    const headers = await request.allHeaders();
    const reply = await send(url.pathname + url.search, request.postData(), {
      ...(headers.origin ? { origin: headers.origin } : {}),
      ...(headers["content-type"] ? { "content-type": headers["content-type"] } : {})
    });
    redirectLocation = reply.headers.location;
    const { "content-type": type, "referrer-policy": policy, "content-security-policy": csp } = reply.headers;
    await route.fulfill({ status: reply.status, body: reply.text,
      headers: { "content-type": type, "referrer-policy": policy, ...(csp ? { "content-security-policy": csp } : {}) } });
  });
  async function submit(path, value) {
    await page.goto(origin + path);
    await page.fill("input", value);
    const response = page.waitForResponse(r => r.request().method() === "POST");
    await page.click("button");
    return response;
  }
  const oauth = JSON.parse((await send("/.well-known/oauth-authorization-server")).text);
  assert.equal(oauth.authorization_response_iss_parameter_supported, true);
  assert.equal(oauth.issuer, meta.authorization_servers[0]);
  const invalid = new URLSearchParams(query);
  invalid.set("scope", "other");
  const denied = await send("/authorize?" + invalid);
  assert.equal(new URL(denied.headers.location).searchParams.get("iss"), oauth.issuer);
  const authorization = await submit("/authorize?" + query, remote.owner);
  assert.equal(authorization.status(), 303);
  const callback = new URL(redirectLocation);
  assert.equal((await submit("/navi.html", remote.phone)).status(), 303);
  assert.equal(callback.searchParams.get("state"), "test");
  assert.equal(callback.searchParams.get("iss"), oauth.issuer);
  const credentials = { client_id: "p5-navi", client_secret: remote.secret, resource };
  const grant = { ...credentials, code: callback.searchParams.get("code"),
    grant_type: "authorization_code", code_verifier: verifier, redirect_uri: redirect };
  assert.equal((await form("/token", { ...grant, code_verifier: key() })).status, 400);
  const tokens = JSON.parse((await form("/token", grant)).text);
  assert.ok(tokens.access_token);
  assert.equal((await form("/token", grant)).status, 400);
  const refresh = { ...credentials, grant_type: "refresh_token", refresh_token: tokens.refresh_token };
  const renewed = JSON.parse((await form("/token", refresh)).text);
  assert.ok(renewed.access_token);
  assert.equal((await form("/token", refresh)).status, 400);
  const mcp = token => send("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "send_navi_message", arguments: { message: "下午好" } } }),
    { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" });
  assert.equal((await mcp(remote.phone)).status, 401);
  assert.match((await mcp(renewed.access_token)).text, /queued/);
  await restart();
  assert.equal((await mcp(renewed.access_token)).status, 401);
  const sync = (cookie, ack) => send("/navi-sync", JSON.stringify({ date: "2026-12-14", schedule: "", ack }),
    { origin, cookie, "X-P5-Navi": "1", "content-type": "application/json" });
  assert.equal((await sync("")).status, 401);
  assert.equal((await form("/pair", { key: remote.owner })).status, 403);
  const pair = await form("/pair", { key: remote.phone });
  const cookie = pair.headers["set-cookie"][0].split(";")[0];
  const event = JSON.parse((await sync(cookie)).text).event;
  assert.equal(event.message, "下午好");
  assert.equal(JSON.parse((await sync(cookie, event.id)).text).event, null);
});
