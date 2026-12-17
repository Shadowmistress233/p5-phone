import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createOAuthMetadata, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { InvalidGrantError, InvalidRequestError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

const nonce = () => randomBytes(32).toString("hex");
const matches = (input, expected) => typeof input === "string" &&
  Buffer.byteLength(input) === Buffer.byteLength(expected) &&
  timingSafeEqual(Buffer.from(input), Buffer.from(expected));

// Single owner, one registered ChatGPT client. Restarting revokes all sessions.
export function configureRemote(app, { origin, redirect, owner, phone, secret }) {
  const issuer = new URL(origin);
  const resource = new URL("/mcp", issuer);
  if (issuer.protocol !== "https:" || issuer.origin !== origin ||
      !/^https:\/\/chatgpt\.com\/connector(\/oauth\/[\w-]+|_platform_oauth_redirect)$/.test(redirect)) {
    throw Error("Expected HTTPS origin and exact ChatGPT OAuth callback URL");
  }
  if (![owner, phone, secret].every(s => typeof s === "string" && s.length >= 32) ||
      new Set([owner, phone, secret]).size !== 3) throw Error("Set three independent random secrets");

  const client = { client_id: "p5-navi", client_secret: secret, redirect_uris: [redirect],
    token_endpoint_auth_method: "client_secret_post" };
  const scope = "navi";
  const pending = new Map();
  const codes = new Map();
  let access, refresh, session;
  function issueTokens() {
    access = { value: nonce(), until: Date.now() + 3600000 };
    refresh = { value: nonce(), until: Date.now() + 30 * 86400000 };
    return { access_token: access.value, token_type: "Bearer", expires_in: 3600,
      refresh_token: refresh.value, scope };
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
    clientsStore: { getClient: id => id === client.client_id ? client : undefined },
    async authorize(_, params, res) {
      if (params.resource?.href !== resource.href || params.scopes.some(s => s !== scope) ||
          !/^[\w-]{43}$/.test(params.codeChallenge)) throw new InvalidRequestError();
      for (const map of [pending, codes]) {
        for (const [key, value] of map) if (value.until <= Date.now()) map.delete(key);
      }
      if (pending.size >= 100) return res.sendStatus(429);
      const id = nonce();
      pending.set(id, { ...params, until: Date.now() + 300000 });
      form(res, "/approve/" + id, "允许 ChatGPT 读取今日安排、发送 SNS 消息和行动提案。请输入管理员授权码");
    },
    async challengeForAuthorizationCode(_, code) { return grant(code).codeChallenge; },
    async exchangeAuthorizationCode(_, code, verifier, callback, audience) {
      grant(code);
      if (callback !== redirect || audience?.href !== resource.href) throw new InvalidGrantError();
      codes.delete(code);
      return issueTokens();
    },
    async exchangeRefreshToken(_, token, scopes, audience) {
      if (!refresh || Date.now() >= refresh.until || !matches(token, refresh.value) ||
          scopes?.some(s => s !== scope) || (audience && audience.href !== resource.href)) {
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
    // The SDK redirects errors after checking the registered return URL.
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
    const entry = pending.get(req.params.id);
    if (!entry || entry.until <= Date.now() || req.get("origin") !== origin ||
        !matches(req.body?.key, owner)) return res.sendStatus(403);
    pending.delete(req.params.id);
    const code = nonce();
    codes.set(code, { codeChallenge: entry.codeChallenge, until: Date.now() + 60000 });
    const url = new URL(redirect);
    url.searchParams.set("code", code);
    url.searchParams.set("iss", issuer.href);
    if (entry.state) url.searchParams.set("state", entry.state);
    res.redirect(303, url.href);
  });

  const paired = req => session && session.until > Date.now() &&
    req.headers.cookie?.split(/; */).includes("__Host-navi=" + session.value);
  app.get("/navi.html", (req, res, next) => paired(req) ? next() :
    form(res, "/pair", "请输入手机配对码，仅限自己的设备"));
  app.post("/pair", formData, (req, res) => {
    if (req.get("origin") !== origin || !matches(req.body?.key, phone)) return res.sendStatus(403);
    session = { value: nonce(), until: Date.now() + 86400000 };
    res.cookie("__Host-navi", session.value, { httpOnly: true, secure: true, sameSite: "strict", path: "/" });
    res.redirect(303, "/navi.html");
  });
  app.post("/navi-sync", (req, res, next) => paired(req) ? next() : res.sendStatus(401));
  return (req, res, next) => {
    if (access && access.until > Date.now() && matches(req.get("authorization"), "Bearer " + access.value)) return next();
    res.set("WWW-Authenticate", 'Bearer resource_metadata="' + origin +
      '/.well-known/oauth-protected-resource/mcp", scope="navi"').sendStatus(401);
  };
}
