import express from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createOAuthMetadata, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { InvalidGrantError, InvalidRequestError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

const nonce = () => randomBytes(32).toString("hex");
const sha256 = (val) => createHash("sha256").update(String(val)).digest("hex");
const matches = (input, expected) => typeof input === "string" && typeof expected === "string" &&
  Buffer.byteLength(input) === Buffer.byteLength(expected) &&
  timingSafeEqual(Buffer.from(input), Buffer.from(expected));

const OAUTH_KV_KEY = "oauth_tokens";
const WEB_SESSION_KV_KEY = "web_session";
const DEVICE_TOKENS_KV_KEY = "device_tokens";
const MAX_DEVICE_TOKENS = 4;
const DEVICE_TTL_MS = 90 * 86400000;
const WEB_SESSION_TTL_MS = 30 * 86400000;

// Single owner, one registered ChatGPT client, plus optional static agent Bearer token for /mcp.
// Tokens & device pairings persist in SQLite.
export function configureRemote(app, { origin, redirect, owner, phone, secret, agentToken }, store) {
  // Trust the single loopback TLS reverse proxy (Caddy/Nginx) for express-rate-limit inside mcpAuthRouter.
  app.set("trust proxy", 1);
  const issuer = new URL(origin);
  const resource = new URL("/mcp", issuer);
  if (issuer.protocol !== "https:" || issuer.origin !== origin ||
      !/^https:\/\/chatgpt\.com\/connector(\/oauth\/[\w-]+|_platform_oauth_redirect)$/.test(redirect)) {
    throw Error("Expected HTTPS origin and exact ChatGPT OAuth callback URL");
  }
  const hasAgentToken = typeof agentToken === "string" && agentToken.length > 0;
  if (![owner, phone, secret].every((s) => typeof s === "string" && s.length >= 32) ||
      new Set([owner, phone, secret]).size !== 3) {
    throw Error("Set three independent random secrets");
  }
  if (hasAgentToken && (agentToken.length < 32 || new Set([owner, phone, secret, agentToken]).size !== 4)) {
    throw Error("NAVI_AGENT_MCP_TOKEN must be an independent random secret (32+ characters)");
  }

  const client = {
    client_id: "p5-navi",
    client_secret: secret,
    redirect_uris: [redirect],
    token_endpoint_auth_method: "client_secret_post"
  };
  const scope = "navi";
  const pending = new Map();
  const codes = new Map();

  // Simple in-memory rate limiter for key-submission endpoints
  let authAttempts = [];
  function checkRateLimit() {
    const cutoff = Date.now() - 60000;
    authAttempts = authAttempts.filter((t) => t > cutoff);
    if (authAttempts.length >= 20) return false;
    authAttempts.push(Date.now());
    return true;
  }

  function loadOAuthTokens() {
    return store?.getKv(OAUTH_KV_KEY)?.value || { access: null, refresh: null };
  }
  function saveOAuthTokens(tokens) {
    store?.setKv(OAUTH_KV_KEY, tokens, 1);
  }

  function loadWebSession() {
    return store?.getKv(WEB_SESSION_KV_KEY)?.value || null;
  }
  function saveWebSession(sess) {
    store?.setKv(WEB_SESSION_KV_KEY, sess, 1);
  }

  function loadDeviceTokens() {
    const list = store?.getKv(DEVICE_TOKENS_KV_KEY)?.value;
    if (!Array.isArray(list)) return [];
    const now = Date.now();
    return list.filter((d) => d && typeof d.hash === "string" && Number(d.until) > now);
  }
  function saveDeviceTokens(list) {
    store?.setKv(DEVICE_TOKENS_KV_KEY, list.slice(-MAX_DEVICE_TOKENS), 1);
  }

  function issueTokens() {
    const access = { value: nonce(), until: Date.now() + 3600000 };
    const refresh = { value: nonce(), until: Date.now() + 30 * 86400000 };
    saveOAuthTokens({ access, refresh });
    return {
      access_token: access.value,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refresh.value,
      scope
    };
  }

  function grant(code) {
    const entry = codes.get(code);
    if (!entry || Date.now() >= entry.until) throw new InvalidGrantError();
    return entry;
  }

  function form(res, action, label) {
    res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.type("html").send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <title>P5 Phone · Navi</title><h1>P5 Phone · Navi</h1>
      <form action="${action}" method="post"><label>${label}<br>
      <input type="password" name="key" autocomplete="off" required></label>
      <button>确认授权</button></form>`);
  }

  const provider = {
    clientsStore: { getClient: (id) => (id === client.client_id ? client : undefined) },
    async authorize(_, params, res) {
      if (params.resource?.href !== resource.href || params.scopes.some((s) => s !== scope) ||
          !/^[\w-]{43}$/.test(params.codeChallenge)) {
        throw new InvalidRequestError();
      }
      for (const map of [pending, codes]) {
        for (const [key, value] of map) if (value.until <= Date.now()) map.delete(key);
      }
      if (pending.size >= 100) return res.sendStatus(429);
      const id = nonce();
      pending.set(id, { ...params, until: Date.now() + 300000 });
      form(res, "/approve/" + id, "允许 ChatGPT 读取并更新 P5 Phone 数据、倒计时与提醒事项。请输入管理员授权码");
    },
    async challengeForAuthorizationCode(_, code) { return grant(code).codeChallenge; },
    async exchangeAuthorizationCode(_, code, verifier, callback, audience) {
      grant(code);
      if (callback !== redirect || audience?.href !== resource.href) throw new InvalidGrantError();
      codes.delete(code);
      return issueTokens();
    },
    async exchangeRefreshToken(_, token, scopes, audience) {
      const { refresh } = loadOAuthTokens();
      if (!refresh || Date.now() >= refresh.until || !matches(token, refresh.value) ||
          scopes?.some((s) => s !== scope) || (audience && audience.href !== resource.href)) {
        throw new InvalidGrantError();
      }
      return issueTokens();
    }
  };

  const options = { provider, issuerUrl: issuer, resourceServerUrl: resource, scopesSupported: [scope] };
  // RFC 9207 lets ChatGPT use a stable callback before a connection ID exists.
  app.get("/.well-known/oauth-authorization-server", (_, res) => {
    res.set("Access-Control-Allow-Origin", "*").json({
      ...createOAuthMetadata(options),
      token_endpoint_auth_methods_supported: ["client_secret_post"],
      authorization_response_iss_parameter_supported: true
    });
  });
  app.use("/authorize", (_, res, next) => {
    const sendRedirect = res.redirect.bind(res);
    res.redirect = (status, target) => {
      const url = new URL(target);
      url.searchParams.set("iss", issuer.href);
      return sendRedirect(status, url.href);
    };
    next();
  });
  app.use(mcpAuthRouter(options));

  const formData = express.urlencoded({ extended: false, limit: "2kb" });
  app.post("/approve/:id", formData, (req, res) => {
    if (!checkRateLimit()) return res.sendStatus(429);
    const entry = pending.get(req.params.id);
    if (!entry || entry.until <= Date.now() || req.get("origin") !== origin ||
        !matches(req.body?.key, owner)) {
      return res.sendStatus(403);
    }
    pending.delete(req.params.id);
    const code = nonce();
    codes.set(code, { codeChallenge: entry.codeChallenge, until: Date.now() + 60000 });
    const url = new URL(redirect);
    url.searchParams.set("code", code);
    url.searchParams.set("iss", issuer.href);
    if (entry.state) url.searchParams.set("state", entry.state);
    res.redirect(303, url.href);
  });

  const isWebPaired = (req) => {
    const session = loadWebSession();
    return Boolean(session && Number(session.until) > Date.now() &&
      req.headers.cookie?.split(/; */).includes("__Host-navi=" + session.value));
  };

  const isDevicePaired = (req) => {
    const auth = String(req.get("authorization") || "");
    if (!auth.startsWith("Bearer ")) return false;
    const rawToken = auth.slice(7).trim();
    if (rawToken.length < 32) return false;
    const hashed = sha256(rawToken);
    return loadDeviceTokens().some((d) => matches(hashed, d.hash));
  };

  app.get("/navi.html", (req, res, next) => (isWebPaired(req)
    ? next()
    : form(res, "/pair", "请输入手机配对码，仅限自己的设备")));

  app.post("/pair", formData, (req, res) => {
    if (!checkRateLimit()) return res.sendStatus(429);
    if (req.get("origin") !== origin || !matches(req.body?.key, phone)) return res.sendStatus(403);
    const session = { value: nonce(), until: Date.now() + WEB_SESSION_TTL_MS };
    saveWebSession(session);
    res.cookie("__Host-navi", session.value, {
      httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: WEB_SESSION_TTL_MS
    });
    res.redirect(303, "/navi.html");
  });

  // Native iOS shell (and programmatic client) pairing -> issues persistent Bearer device token
  app.post("/api/pair", express.json({ limit: "4kb" }), (req, res) => {
    if (!checkRateLimit()) return res.status(429).json({ ok: false, error: "尝试过于频繁，请稍后再试" });
    const key = String(req.body?.phoneKey || req.body?.key || "");
    if (!matches(key, phone)) return res.status(403).json({ ok: false, error: "配对码不正确" });
    const token = "p5dev_" + nonce();
    const list = loadDeviceTokens();
    list.push({
      id: nonce().slice(0, 12),
      label: String(req.body?.deviceName || "iPhone").slice(0, 40),
      hash: sha256(token),
      createdAt: Date.now(),
      until: Date.now() + DEVICE_TTL_MS
    });
    saveDeviceTokens(list);
    res.json({ ok: true, deviceToken: token, expiresInSec: Math.floor(DEVICE_TTL_MS / 1000) });
  });

  // Revoke the calling device Bearer token immediately
  app.post("/api/unpair", (req, res) => {
    const auth = String(req.get("authorization") || "");
    if (auth.startsWith("Bearer ")) {
      const hashed = sha256(auth.slice(7).trim());
      const next = loadDeviceTokens().filter((d) => !matches(hashed, d.hash));
      saveDeviceTokens(next);
    }
    res.json({ ok: true });
  });

  const authenticateSync = (req, res, next) => {
    if (isDevicePaired(req) || isWebPaired(req)) return next();
    res.status(401).json({ ok: false, error: "未配对或会话已过期" });
  };

  const authenticateMcp = (req, res, next) => {
    const authHeader = req.get("authorization");
    if (hasAgentToken && matches(authHeader, "Bearer " + agentToken)) {
      return next();
    }
    const { access } = loadOAuthTokens();
    if (access && Number(access.until) > Date.now() &&
        matches(authHeader, "Bearer " + access.value)) {
      return next();
    }
    res.set("WWW-Authenticate", 'Bearer resource_metadata="' + origin +
      '/.well-known/oauth-protected-resource/mcp", scope="navi"').sendStatus(401);
  };

  return { authenticateMcp, authenticateSync };
}
