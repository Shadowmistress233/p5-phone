#!/usr/bin/env node
/**
 * P5 Phone — Local Navi CLI Bridge (agy + codex -> OpenAI-compatible SSE)
 *
 * Exposes your locally authenticated `agy` (Antigravity) and `codex` (OpenAI Codex)
 * CLIs as a private, token-protected OpenAI-compatible `/v1/models` and
 * `/v1/chat/completions` endpoint for P5 Phone's existing Navi client.
 *
 * Zero third-party npm dependencies (Node.js 20+ built-ins only).
 * Personal single-user use only. Do not expose publicly without HTTPS + auth.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const PORT = Number(process.env.NAVI_BRIDGE_PORT || 8790);
const HOST = process.env.NAVI_BRIDGE_HOST || "0.0.0.0";
const CONFIG_DIR = path.join(os.homedir(), ".config", "p5-navi-bridge");
const TOKEN_FILE = path.join(CONFIG_DIR, "token");
const ISOLATED_CWD = path.join(os.tmpdir(), "p5-navi-bridge-cwd");
const AGY_BIN = process.env.AGY_BIN || findBin(["/Users/jiangyuelin/.local/bin/agy", "agy"]);
const CODEX_BIN = process.env.CODEX_BIN || findBin(["/opt/homebrew/bin/codex", "/usr/local/bin/codex", "codex"]);

const MODELS = [
  { id: "agy/gemini-4-hydrogen-medium", owned_by: "antigravity" },
  { id: "agy/gemini-4-hydrogen-low", owned_by: "antigravity" },
  { id: "agy/gemini-4-neon-high", owned_by: "antigravity" },
  { id: "agy/gemini-4-carbon-medium", owned_by: "antigravity" },
  { id: "agy/claude-sonnet-5-5-medium", owned_by: "antigravity" },
  { id: "codex/gpt-6.2-sol", owned_by: "codex" }
];

function findBin(candidates) {
  for (const c of candidates) {
    if (c.includes("/") && fs.existsSync(c)) return c;
  }
  return candidates[candidates.length - 1];
}

function ensureToken() {
  if (process.env.NAVI_BRIDGE_TOKEN) return process.env.NAVI_BRIDGE_TOKEN.trim();
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  if (fs.existsSync(TOKEN_FILE)) {
    const existing = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (existing.length >= 16) return existing;
  }
  const generated = "p5local-" + crypto.randomBytes(18).toString("hex");
  fs.writeFileSync(TOKEN_FILE, generated + "\n", { mode: 0o600 });
  return generated;
}

fs.mkdirSync(ISOLATED_CWD, { recursive: true });
const AUTH_TOKEN = ensureToken();

function safeCompare(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function checkAuth(req) {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) return false;
  return safeCompare(header.slice(7).trim(), AUTH_TOKEN);
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function flattenContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .filter(Boolean)
      .join("\n");
  }
  return String(content || "");
}

function buildCliPrompt(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const systemParts = [];
  const dialogueParts = [];

  for (const m of list) {
    const role = String(m?.role || "user");
    const text = flattenContent(m?.content).trim();
    if (!text) continue;
    if (role === "system") {
      systemParts.push(text);
    } else if (role === "assistant") {
      dialogueParts.push(`[Navi]: ${text}`);
    } else {
      dialogueParts.push(`[User]: ${text}`);
    }
  }

  const sections = [
    "IMPORTANT RUNTIME RULES:",
    "- You are replying directly inside a chat app (P5 Phone Navi).",
    "- Do NOT call any tools, do NOT run shell commands, do NOT read or write files, do NOT search the web unless strictly necessary.",
    "- Output ONLY the direct assistant reply text (and any structured blocks requested by the system prompt below). No preamble."
  ];

  if (systemParts.length > 0) {
    sections.push("\n<SYSTEM_INSTRUCTIONS>\n" + systemParts.join("\n\n") + "\n</SYSTEM_INSTRUCTIONS>");
  }

  if (dialogueParts.length > 0) {
    sections.push("\n<CONVERSATION>\n" + dialogueParts.join("\n\n") + "\n</CONVERSATION>");
  }

  sections.push("\nNow reply as Navi to the latest [User] message:");
  return sections.join("\n");
}

function parseBackendModel(rawModel) {
  const cleaned = String(rawModel || "").trim();
  if (!cleaned) return { backend: "agy", model: "gemini-4-hydrogen-medium" };
  if (cleaned.startsWith("codex/")) {
    return { backend: "codex", model: cleaned.slice("codex/".length) || "gpt-6.2-sol" };
  }
  if (cleaned.startsWith("agy/")) {
    return { backend: "agy", model: cleaned.slice("agy/".length) || "gemini-4-hydrogen-medium" };
  }
  if (cleaned.startsWith("gpt-")) {
    return { backend: "codex", model: cleaned };
  }
  return { backend: "agy", model: cleaned };
}

function makeSseChunk(id, model, delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`;
}

function runAgy({ model, prompt, onDelta, onThinking, signal }) {
  return new Promise((resolve, reject) => {
    const args = [
      "--output-format", "stream-json",
      "--mode", "plan",
      "--model", model,
      "-p", prompt
    ];
    const child = spawn(AGY_BIN, args, {
      cwd: ISOLATED_CWD,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env }
    });

    let stdoutBuf = "";
    let stderrText = "";
    let streamedText = "";
    let finalResponse = "";
    let killedByAbort = false;

    const onAbort = () => {
      killedByAbort = true;
      child.kill("SIGTERM");
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let ev;
      try { ev = JSON.parse(trimmed); } catch { return; }

      if (ev.event === "step_update" && ev.step_update) {
        const su = ev.step_update;
        const tDelta = su.thought_delta || su.thinking_delta || su.reasoning_delta;
        if (typeof tDelta === "string" && tDelta.length > 0) {
          onThinking?.(tDelta);
        }
        if (typeof su.text_delta === "string" && su.text_delta.length > 0) {
          streamedText += su.text_delta;
          onDelta?.(su.text_delta);
        }
      } else if (ev.event === "result" && ev.result) {
        if (typeof ev.result.response === "string") {
          finalResponse = ev.result.response;
        }
        if (ev.result.status && ev.result.status !== "SUCCESS" && !finalResponse) {
          stderrText += `agy status=${ev.result.status} ${ev.result.error || ""}\n`;
        }
      }
    };

    child.stdout.on("data", (buf) => {
      stdoutBuf += buf.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        processLine(line);
      }
    });

    child.stderr.on("data", (buf) => {
      stderrText += buf.toString("utf8");
    });

    child.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(`Failed to launch agy: ${err.message}`));
    });

    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (stdoutBuf.trim()) processLine(stdoutBuf);
      if (killedByAbort) {
        resolve({ text: streamedText, aborted: true });
        return;
      }
      if (code !== 0 && !streamedText && !finalResponse) {
        reject(new Error(`agy exited with code ${code}: ${stderrText.trim().slice(0, 280)}`));
        return;
      }
      if (!streamedText && finalResponse) {
        onDelta?.(finalResponse);
        streamedText = finalResponse;
      }
      resolve({ text: streamedText.trim(), aborted: false });
    });
  });
}

function runCodex({ model, prompt, onDelta, onThinking, signal }) {
  return new Promise((resolve, reject) => {
    const args = [
      "exec",
      "--json",
      "-s", "read-only",
      "--skip-git-repo-check",
      "--ephemeral",
      "-c", 'approval_policy="never"',
      "-m", model,
      prompt
    ];
    const child = spawn(CODEX_BIN, args, {
      cwd: ISOLATED_CWD,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env }
    });

    let stdoutBuf = "";
    let stderrText = "";
    let fullText = "";
    let killedByAbort = false;

    const onAbort = () => {
      killedByAbort = true;
      child.kill("SIGTERM");
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let ev;
      try { ev = JSON.parse(trimmed); } catch { return; }

      if (ev.type === "item.completed" && ev.item) {
        if (ev.item.type === "reasoning" && ev.item.text) {
          onThinking?.(ev.item.text + "\n");
        } else if (ev.item.type === "agent_message" && typeof ev.item.text === "string") {
          fullText += (fullText ? "\n" : "") + ev.item.text;
          onDelta?.(ev.item.text);
        }
      } else if (ev.type === "item.delta" && ev.delta) {
        if (typeof ev.delta.text === "string") {
          fullText += ev.delta.text;
          onDelta?.(ev.delta.text);
        }
      } else if (ev.type === "error" && ev.message) {
        stderrText += ev.message + "\n";
      }
    };

    child.stdout.on("data", (buf) => {
      stdoutBuf += buf.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        processLine(line);
      }
    });

    child.stderr.on("data", (buf) => {
      stderrText += buf.toString("utf8");
    });

    child.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(`Failed to launch codex: ${err.message}`));
    });

    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (stdoutBuf.trim()) processLine(stdoutBuf);
      if (killedByAbort) {
        resolve({ text: fullText, aborted: true });
        return;
      }
      if (code !== 0 && !fullText) {
        reject(new Error(`codex exited with code ${code}: ${stderrText.trim().slice(0, 280)}`));
        return;
      }
      resolve({ text: fullText.trim(), aborted: false });
    });
  });
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, backends: ["agy", "codex"] }));
    return;
  }

  if (!checkAuth(req)) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Unauthorized", type: "authentication_error" } }));
    return;
  }

  if (req.method === "GET" && (url.pathname === "/v1/models" || url.pathname === "/models")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      object: "list",
      data: MODELS.map((m) => ({
        id: m.id,
        object: "model",
        created: 1766000000,
        owned_by: m.owned_by
      }))
    }));
    return;
  }

  if (req.method === "POST" && (url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions")) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: err.message } }));
      return;
    }

    const rawModel = String(body.model || "agy/gemini-4-hydrogen-medium");
    const { backend, model } = parseBackendModel(rawModel);
    const stream = Boolean(body.stream);
    const prompt = buildCliPrompt(body.messages);
    const completionId = "chatcmpl-" + crypto.randomBytes(10).toString("hex");
    const ac = new AbortController();

    req.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    const runner = backend === "codex" ? runCodex : runAgy;
    const t0 = Date.now();
    console.log(`[navi-bridge] ${backend}/${model} stream=${stream} promptChars=${prompt.length}`);

    if (stream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive"
      });
      res.write(makeSseChunk(completionId, rawModel, { role: "assistant" }));

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(": keepalive\n\n");
      }, 5000);

      try {
        const out = await runner({
          model,
          prompt,
          signal: ac.signal,
          onThinking: (chunk) => {
            if (!res.writableEnded) {
              res.write(makeSseChunk(completionId, rawModel, { reasoning_content: chunk }));
            }
          },
          onDelta: (chunk) => {
            if (!res.writableEnded) {
              res.write(makeSseChunk(completionId, rawModel, { content: chunk }));
            }
          }
        });
        clearInterval(heartbeat);
        if (!res.writableEnded) {
          res.write(makeSseChunk(completionId, rawModel, {}, "stop"));
          res.write("data: [DONE]\n\n");
          res.end();
        }
        console.log(`[navi-bridge] done ${backend}/${model} ${Date.now() - t0}ms chars=${out.text.length}`);
      } catch (err) {
        clearInterval(heartbeat);
        console.error(`[navi-bridge] error ${backend}/${model}:`, err.message);
        if (!res.writableEnded) {
          res.write(makeSseChunk(completionId, rawModel, { content: `\n[本地桥接错误: ${err.message}]` }, "stop"));
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }
      return;
    }

    try {
      const out = await runner({ model, prompt, signal: ac.signal });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: completionId,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: rawModel,
        choices: [{
          index: 0,
          message: { role: "assistant", content: out.text },
          finish_reason: "stop"
        }]
      }));
      console.log(`[navi-bridge] done ${backend}/${model} ${Date.now() - t0}ms chars=${out.text.length}`);
    } catch (err) {
      console.error(`[navi-bridge] error ${backend}/${model}:`, err.message);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { message: "Not found" } }));
});

function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (item.family === "IPv4" && !item.internal) ips.push(item.address);
    }
  }
  return ips;
}

server.listen(PORT, HOST, () => {
  const ips = getLanIps();
  console.log(`P5 Navi Local Bridge listening on http://${HOST}:${PORT}`);
  for (const ip of ips) {
    console.log(`  LAN Base URL: http://${ip}:${PORT}/v1`);
  }
  console.log(`  Token stored in: ${TOKEN_FILE}`);
  console.log(`  Backends: agy=${AGY_BIN} | codex=${CODEX_BIN}`);
});
