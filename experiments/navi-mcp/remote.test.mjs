import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { start } from "./server.mjs";

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome"
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

test("remote OAuth, SQLite restart persistence, iOS device pairing, and privilege separation", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/navi-");
  const key = () => randomBytes(32).toString("hex");
  const host = "navi.example.org";
  const origin = "https://" + host;
  const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
  const remote = { origin, redirect, secret: key(), owner: key(), phone: key(), agentToken: key(), dbFile: dir + "/navi.db" };
  let service;

  async function restart() {
    if (service) {
      service.close();
      await once(service, "close");
    }
    service = start(null, 0, remote);
    await once(service, "listening");
  }

  t.after(async () => {
    if (service) {
      service.close();
      await once(service, "close");
    }
    rmSync(dir, { recursive: true, force: true });
  });

  await restart();

  const send = (path, body, headers = {}) => new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1",
      port: service.address().port,
      path,
      method: body ? "POST" : "GET",
      headers: { host, ...headers }
    }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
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
  const query = new URLSearchParams({
    client_id: "p5-navi",
    redirect_uri: redirect,
    resource,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    response_type: "code",
    state: "test",
    scope: "navi"
  });

  const browser = await chromium.launch({ executablePath: findBrowser() });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let redirectLocation;
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.fulfill({ body: "callback" });
    const headers = await req.allHeaders();
    const reply = await send(url.pathname + url.search, req.postData(), {
      ...(headers.origin ? { origin: headers.origin } : {}),
      ...(headers["content-type"] ? { "content-type": headers["content-type"] } : {})
    });
    redirectLocation = reply.headers.location;
    const { "content-type": type, "referrer-policy": policy, "content-security-policy": csp } = reply.headers;
    await route.fulfill({
      status: reply.status,
      body: reply.text,
      headers: { "content-type": type, "referrer-policy": policy, ...(csp ? { "content-security-policy": csp } : {}) }
    });
  });

  async function submit(path, value) {
    await page.goto(origin + path);
    await page.fill("input", value);
    const response = page.waitForResponse((r) => r.request().method() === "POST");
    await page.click("button");
    return response;
  }

  const oauth = JSON.parse((await send("/.well-known/oauth-authorization-server")).text);
  assert.equal(oauth.authorization_response_iss_parameter_supported, true);
  assert.equal(oauth.issuer, meta.authorization_servers[0]);

  const authorization = await submit("/authorize?" + query, remote.owner);
  assert.equal(authorization.status(), 303);
  const callback = new URL(redirectLocation);
  assert.equal(callback.searchParams.get("state"), "test");
  assert.equal(callback.searchParams.get("iss"), oauth.issuer);

  const credentials = { client_id: "p5-navi", client_secret: remote.secret, resource };
  const grant = {
    ...credentials,
    code: callback.searchParams.get("code"),
    grant_type: "authorization_code",
    code_verifier: verifier,
    redirect_uri: redirect
  };
  assert.equal((await form("/token", { ...grant, code_verifier: key() })).status, 400);
  const tokens = JSON.parse((await form("/token", grant)).text);
  assert.ok(tokens.access_token);

  const refresh = { ...credentials, grant_type: "refresh_token", refresh_token: tokens.refresh_token };
  const renewed = JSON.parse((await form("/token", refresh)).text);
  assert.ok(renewed.access_token);

  // Pair iOS native device via /api/pair (no Origin header, just like URLSession)
  assert.equal((await send("/api/pair", JSON.stringify({ phoneKey: remote.owner }), { "content-type": "application/json" })).status, 403);
  const pairResp = await send("/api/pair", JSON.stringify({ phoneKey: remote.phone, deviceName: "iPhone 17" }), { "content-type": "application/json" });
  assert.equal(pairResp.status, 200);
  const { deviceToken } = JSON.parse(pairResp.text);
  assert.ok(deviceToken.startsWith("p5dev_"));

  const mcpCall = (bearer, name, args) => send("/mcp", JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args }
  }), {
    authorization: "Bearer " + bearer,
    "content-type": "application/json",
    accept: "application/json, text/event-stream"
  });

  // Privilege separation: deviceToken cannot access /mcp, OAuth token cannot access /api/sync
  assert.equal((await mcpCall(deviceToken, "list_palaces", {})).status, 401);
  assert.equal((await send("/api/sync", JSON.stringify({ clientVersion: 0, dirty: false }), {
    authorization: "Bearer " + renewed.access_token,
    "content-type": "application/json"
  })).status, 401);

  // Static agent MCP token accesses /mcp alongside ChatGPT OAuth without disturbing it,
  // and cannot access /api/sync; invalid bearer tokens remain rejected with 401.
  assert.equal((await mcpCall("invalid-" + key(), "list_palaces", {})).status, 401);
  assert.equal((await mcpCall(remote.agentToken, "list_palaces", {})).status, 200);
  assert.equal((await send("/api/sync", JSON.stringify({ clientVersion: 0, dirty: false }), {
    authorization: "Bearer " + remote.agentToken,
    "content-type": "application/json"
  })).status, 401);

  // Dots writes a DDL palace & sends an SNS message
  assert.equal((await mcpCall(renewed.access_token, "upsert_palace", { title: "OS 期末", targetDate: "2027-01-12" })).status, 200);
  assert.equal((await mcpCall(renewed.access_token, "send_navi_message", { message: "已帮你记下 OS 期末倒计时" })).status, 200);

  // Restart server — OAuth tokens, device token, SQLite state, and inbox MUST ALL SURVIVE!
  await restart();

  const afterRestartMcp = await mcpCall(renewed.access_token, "list_palaces", {});
  assert.equal(afterRestartMcp.status, 200);
  assert.match(afterRestartMcp.text, /OS 期末/);

  const iosSync = await send("/api/sync", JSON.stringify({ clientVersion: 0, dirty: false }), {
    authorization: "Bearer " + deviceToken,
    "content-type": "application/json"
  });
  assert.equal(iosSync.status, 200);
  const syncData = JSON.parse(iosSync.text);
  assert.ok(syncData.state.palaces.some((p) => p.title === "OS 期末"));
  assert.equal(syncData.inbox.length, 1);
  assert.equal(syncData.inbox[0].message, "已帮你记下 OS 期末倒计时");

  // Ack inbox
  const iosAck = await send("/api/sync", JSON.stringify({
    clientVersion: syncData.version,
    dirty: false,
    ackInboxIds: [syncData.inbox[0].id]
  }), {
    authorization: "Bearer " + deviceToken,
    "content-type": "application/json"
  });
  assert.equal(JSON.parse(iosAck.text).inbox.length, 0);

  // Unpair revokes device Bearer token immediately
  assert.equal((await send("/api/unpair", "{}", {
    authorization: "Bearer " + deviceToken,
    "content-type": "application/json"
  })).status, 200);
  assert.equal((await send("/api/sync", JSON.stringify({ clientVersion: syncData.version, dirty: false }), {
    authorization: "Bearer " + deviceToken,
    "content-type": "application/json"
  })).status, 401);
});
