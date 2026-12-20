#!/usr/bin/env node
/**
 * P5 Phone — Local Navi CLI Bridge (agy + codex + optional t3 -> OpenAI-compatible SSE)
 *
 * Exposes your locally authenticated `agy` (Antigravity), `codex` (OpenAI Codex),
 * and optionally official `t3 thread` CLI as a private, token-protected
 * OpenAI-compatible `/v1/models` and `/v1/chat/completions` endpoint for P5 Phone.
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
const T3_BIN = resolveExecutable(process.env.T3_BIN || "", [
  path.join(os.homedir(), ".local", "bin", "t3"),
  "/opt/homebrew/bin/t3",
  "/usr/local/bin/t3",
  "t3"
]);
const T3_PROJECT = (process.env.NAVI_BRIDGE_T3_PROJECT || path.join(os.homedir(), "p5-navi-workspace")).trim();
const T3_BASE_DIR = (process.env.NAVI_BRIDGE_T3_BASE_DIR || "").trim();
const T3_FIXED_THREAD_ID = (process.env.NAVI_BRIDGE_T3_THREAD_ID || "").trim();
const T3_STATE_FILE = process.env.NAVI_BRIDGE_T3_STATE_FILE || path.join(CONFIG_DIR, "t3-threads.json");
const MAX_CLI_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_TIMER_MS = 600000;
const T3_TIMEOUT_MS = clampTimeoutMs(process.env.NAVI_BRIDGE_T3_TIMEOUT_MS, 110000);
const T3_POLL_INTERVAL_MS = 400;
const T3_DEFAULT_PROVIDER = (process.env.NAVI_BRIDGE_T3_DEFAULT_PROVIDER || "").trim();
const T3_DEFAULT_MODEL = (process.env.NAVI_BRIDGE_T3_DEFAULT_MODEL || "").trim();
const T3_OPTIONS = parseT3Options(process.env.NAVI_BRIDGE_T3_OPTIONS);
const T3_ONLY = parseEnvBool(process.env.NAVI_BRIDGE_ONLY_T3);
const DEFAULT_MODEL = (
  process.env.NAVI_BRIDGE_DEFAULT_MODEL ||
  (T3_ONLY ? "t3/default" : "agy/gemini-4-hydrogen-medium")
).trim();
const T3_ENABLED = resolveT3Enabled();

const MODELS = [
  { id: "agy/gemini-4-hydrogen-medium", owned_by: "antigravity" },
  { id: "agy/gemini-4-hydrogen-low", owned_by: "antigravity" },
  { id: "agy/gemini-4-neon-high", owned_by: "antigravity" },
  { id: "agy/gemini-4-carbon-medium", owned_by: "antigravity" },
  { id: "agy/claude-sonnet-5-5-medium", owned_by: "antigravity" },
  { id: "codex/gpt-6.2-sol", owned_by: "codex" }
];

const DEFAULT_T3_MODELS = [
  { id: "t3/default", owned_by: "t3" },
  { id: "t3/antigravity/gemini-4-hydrogen", owned_by: "t3" },
  { id: "t3/antigravity/gemini-4-neon", owned_by: "t3" },
  { id: "t3/codex/gpt-6.2-sol", owned_by: "t3" },
  { id: "t3/claudeAgent/claude-sonnet-5-5", owned_by: "t3" }
];

const T3_MODELS = parseT3Models(process.env.NAVI_BRIDGE_T3_MODELS);

function parseT3Options(raw) {
  if (!raw) return [];
  const out = [];
  for (const part of String(raw).split(",")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || eq === trimmed.length - 1) continue;
    if (trimmed.startsWith("-")) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!key || !val || !/^[A-Za-z0-9._-]+$/.test(key) || !/^[A-Za-z0-9._:@/-]+$/.test(val)) continue;
    out.push(`${key}=${val}`);
  }
  return out;
}

function isExecutableFile(filePath) {
  if (!filePath) return false;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findInPath(cmd) {
  if (!cmd || cmd.includes("/")) return isExecutableFile(cmd) ? cmd : null;
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, cmd);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function resolveExecutable(explicit, candidates) {
  if (explicit && String(explicit).trim()) {
    const trimmed = String(explicit).trim();
    return findInPath(trimmed) || trimmed;
  }
  for (const c of candidates) {
    const resolved = findInPath(c);
    if (resolved) return resolved;
  }
  return candidates[candidates.length - 1];
}

function clampTimeoutMs(raw, fallback) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(MAX_TIMER_MS, Math.max(5000, Math.floor(num)));
}

function parseEnvBool(raw) {
  const mode = String(raw || "").trim().toLowerCase();
  return mode === "1" || mode === "true" || mode === "yes" || mode === "on";
}

function resolveT3Enabled() {
  if (T3_ONLY) return true;
  const mode = String(process.env.NAVI_BRIDGE_T3_ENABLED || "auto").trim().toLowerCase();
  if (mode === "1" || mode === "true" || mode === "yes" || mode === "on") return true;
  if (mode === "0" || mode === "false" || mode === "no" || mode === "off") return false;
  return Boolean(findInPath(T3_BIN)) && fs.existsSync(T3_PROJECT);
}

function parseT3Models(raw) {
  if (!raw || !String(raw).trim()) return DEFAULT_T3_MODELS;
  const out = [];
  for (const part of String(raw).split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const id = trimmed.startsWith("t3/") ? trimmed : `t3/${trimmed}`;
    if (!out.some((m) => m.id === id)) {
      out.push({ id, owned_by: "t3" });
    }
  }
  return out.length > 0 ? out : DEFAULT_T3_MODELS;
}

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
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-T3-Thread-Id, X-Navi-Session, X-T3-New-Thread");
  res.setHeader("Access-Control-Expose-Headers", "X-T3-Thread-Id");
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

function buildT3Prompt(messages, { isNewThread }) {
  const list = Array.isArray(messages) ? messages : [];
  const systemParts = [];
  const dialogue = [];

  for (const m of list) {
    const role = String(m?.role || "user");
    const text = flattenContent(m?.content).trim();
    if (!text) continue;
    if (role === "system") {
      systemParts.push(text);
    } else {
      dialogue.push({ role: role === "assistant" ? "assistant" : "user", text });
    }
  }

  if (!isNewThread) {
    let latest = null;
    for (let i = dialogue.length - 1; i >= 0; i -= 1) {
      if (dialogue[i].role === "user") {
        latest = dialogue[i];
        break;
      }
    }
    if (!latest && dialogue.length > 0) latest = dialogue[dialogue.length - 1];
    const userText = latest ? latest.text : "";
    if (systemParts.length > 0) {
      return `<LIVE_SYSTEM_CONTEXT>\n${systemParts.join("\n\n")}\n</LIVE_SYSTEM_CONTEXT>\n\n${userText}`.trim();
    }
    return userText;
  }

  if (systemParts.length === 0 && dialogue.length === 1) {
    return dialogue[0].text;
  }

  const sections = [
    "RUNTIME NOTES:",
    "- You are replying inside P5 Phone Navi SNS.",
    "- Follow workspace AGENTS.md and any <SYSTEM_INSTRUCTIONS> below.",
    "- Output only the direct assistant reply (plus any <proposals> or <memory> blocks requested by <SYSTEM_INSTRUCTIONS>). No bridge preamble."
  ];

  if (systemParts.length > 0) {
    sections.push("\n<SYSTEM_INSTRUCTIONS>\n" + systemParts.join("\n\n") + "\n</SYSTEM_INSTRUCTIONS>");
  }

  if (dialogue.length > 1) {
    const rendered = dialogue.map((d) => `${d.role === "assistant" ? "[Navi]" : "[User]"}: ${d.text}`);
    sections.push("\n<CONVERSATION>\n" + rendered.join("\n\n") + "\n</CONVERSATION>");
    sections.push("\nReply to the latest [User] message:");
  } else if (dialogue.length === 1) {
    sections.push("\n" + dialogue[0].text);
  }

  return sections.join("\n");
}

function validateSafeId(value, label) {
  const cleaned = String(value || "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("-") || !/^[A-Za-z0-9._:-]{1,128}$/.test(cleaned)) {
    throw new Error(`Invalid ${label}`);
  }
  return cleaned;
}

function sanitizeSessionKey(value) {
  const raw = String(value || "").trim();
  if (!raw) return "default";
  const cleaned = raw.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 64);
  return cleaned || "default";
}

function parseBackendModel(rawModel) {
  const cleaned = String(rawModel || "").trim();
  if (!cleaned) return { backend: "agy", model: "gemini-4-hydrogen-medium" };
  if (cleaned === "t3" || cleaned === "t3/default") {
    return { backend: "t3", provider: null, model: null, isDefault: true, displayModel: "t3/default" };
  }
  if (cleaned.startsWith("t3/")) {
    const rest = cleaned.slice("t3/".length);
    const parts = rest.split("/");
    const provider = parts[0] || "";
    const model = parts.slice(1).join("/");
    const safeSlug = /^[A-Za-z0-9._:@/-]+$/;
    if (
      parts.length < 2 ||
      !provider ||
      !model ||
      provider.startsWith("-") ||
      model.startsWith("-") ||
      !safeSlug.test(provider) ||
      !safeSlug.test(model) ||
      provider.includes("/")
    ) {
      return { backend: "t3", invalid: "Invalid t3 model format. Use t3/default or t3/<provider>/<model>." };
    }
    return { backend: "t3", provider, model, displayModel: cleaned };
  }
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

function makeAbortError(message = "Aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function makeTimeoutError(message) {
  const err = new Error(message);
  err.code = "ETIMEDOUT";
  return err;
}

function parseJsonOutput(stdout) {
  const trimmed = String(stdout || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall back to the last JSON line in case diagnostic lines precede stdout JSON.
  }
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith("{") && !line.startsWith("[")) continue;
    try {
      return JSON.parse(line);
    } catch {
      // Keep scanning backwards.
    }
  }
  return null;
}

function makeHttpError(message, statusCode, code = undefined) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function redactDiagnostic(text) {
  let out = String(text || "");
  if (AUTH_TOKEN && AUTH_TOKEN.length >= 6) {
    out = out.split(AUTH_TOKEN).join("[REDACTED]");
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|p5local)-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[REDACTED]")
    .replace(/\bghp_[0-9A-Za-z]{16,}\b/g, "[REDACTED]")
    .replace(/op:\/\/[^\s"'`]+/g, "op://[REDACTED]")
    .replace(/[\r\n\t\x00-\x1F\x7F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out.slice(0, 160);
}

function logT3Diagnostic(context, res, extra = {}) {
  const detail = redactDiagnostic(extractT3ErrorText(res));
  const payload = {
    context,
    code: res?.code ?? null,
    status: res?.json?.status || res?.json?.thread?.status || null,
    ...extra
  };
  if (detail) payload.detail = detail;
  console.error("[navi-bridge] t3 diagnostic", JSON.stringify(payload));
}

function execT3(subcommand, subArgs, { stdinText = null, signal, timeoutMs = T3_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const safeTimeout = clampTimeoutMs(timeoutMs, T3_TIMEOUT_MS);
    const args = ["thread", subcommand, ...(T3_BASE_DIR ? ["--base-dir", T3_BASE_DIR] : []), ...subArgs];
    const useDetached = process.platform !== "win32";
    const child = spawn(T3_BIN, args, {
      cwd: ISOLATED_CWD,
      stdio: ["pipe", "pipe", "pipe"],
      detached: useDetached,
      env: { ...process.env }
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let aborted = false;
    let timedOut = false;
    let settled = false;
    let killTimer = null;
    let timeoutTimer = null;

    const signalTree = (sig) => {
      if (useDetached && child.pid) {
        try { process.kill(-child.pid, sig); return; } catch {}
      }
      try { child.kill(sig); } catch {}
    };

    const cleanup = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      signal?.removeEventListener("abort", onAbort);
    };

    const finish = (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      resolve({
        code,
        stdout,
        stderr,
        json: parseJsonOutput(stdout),
        aborted,
        timedOut
      });
    };

    const terminateChild = () => {
      signalTree("SIGTERM");
      if (!killTimer) {
        killTimer = setTimeout(() => {
          signalTree("SIGKILL");
          // Ensure inherited pipes from any stray grandchild cannot stall `close`.
          try { child.stdout.destroy(); } catch {}
          try { child.stderr.destroy(); } catch {}
          finish(child.exitCode);
        }, 2000);
        killTimer.unref?.();
      }
    };

    const onAbort = () => {
      if (aborted || timedOut || settled) return;
      aborted = true;
      terminateChild();
    };

    if (signal?.aborted) {
      aborted = true;
      terminateChild();
    } else {
      signal?.addEventListener("abort", onAbort, { once: true });
    }

    if (safeTimeout > 0) {
      timeoutTimer = setTimeout(() => {
        if (aborted || timedOut || settled) return;
        timedOut = true;
        terminateChild();
      }, safeTimeout);
      timeoutTimer.unref?.();
    }

    child.stdin.on("error", () => {});
    if (stdinText !== null && stdinText !== undefined) {
      child.stdin.write(String(stdinText), "utf8");
    }
    child.stdin.end();

    child.stdout.on("data", (buf) => {
      if (stdoutBytes >= MAX_CLI_OUTPUT_BYTES) return;
      const remaining = MAX_CLI_OUTPUT_BYTES - stdoutBytes;
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
    });

    child.stderr.on("data", (buf) => {
      if (stderrBytes >= MAX_CLI_OUTPUT_BYTES) return;
      const remaining = MAX_CLI_OUTPUT_BYTES - stderrBytes;
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Failed to launch t3: ${redactDiagnostic(err.message)}`));
    });

    child.on("close", (code) => {
      finish(code);
    });
  });
}

function loadT3State() {
  try {
    if (!fs.existsSync(T3_STATE_FILE)) return { version: 1, sessions: {} };
    const parsed = JSON.parse(fs.readFileSync(T3_STATE_FILE, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object") {
      return { version: 1, sessions: parsed.sessions };
    }
  } catch {
    // Fall back to empty state when missing or corrupt.
  }
  return { version: 1, sessions: {} };
}

function saveT3State(state) {
  const dir = path.dirname(T3_STATE_FILE);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${T3_STATE_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmpPath, T3_STATE_FILE);
}

function updateT3State(mutator) {
  const current = loadT3State();
  const changed = mutator(current);
  if (changed !== false) {
    saveT3State(current);
  }
  return current;
}

const t3Locks = new Map();

function withT3Lock(lockKey, signal, fn) {
  if (signal?.aborted) {
    return Promise.reject(makeAbortError());
  }
  const previous = t3Locks.get(lockKey) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => {}).then(() => gate);
  t3Locks.set(lockKey, tail);

  return new Promise((resolve, reject) => {
    let started = false;
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      err ? reject(err) : resolve(value);
    };
    const onAbort = () => {
      if (!started) {
        finish(makeAbortError());
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    previous.catch(() => {}).then(async () => {
      if (settled || signal?.aborted) {
        release();
        if (t3Locks.get(lockKey) === tail) t3Locks.delete(lockKey);
        finish(makeAbortError());
        return;
      }
      started = true;
      try {
        const res = await fn();
        finish(null, res);
      } catch (err) {
        finish(err);
      } finally {
        release();
        if (t3Locks.get(lockKey) === tail) t3Locks.delete(lockKey);
      }
    });
  });
}

function extractT3RunInfo(json) {
  if (!json || typeof json !== "object") {
    return { threadId: null, runId: null, status: null, replyText: "", error: null };
  }
  // Verified against `t3 v0.1.17`:
  // - `t3 thread start/send --wait --json` -> { threadId, runId, status, reply, error }
  // - `t3 thread start --json` (no --wait) -> { threadId, projectId, runId }
  return {
    threadId: typeof json.threadId === "string" ? json.threadId : null,
    runId: typeof json.runId === "string" ? json.runId : null,
    status: typeof json.status === "string" ? json.status : null,
    replyText: typeof json.reply === "string" ? json.reply.trim() : "",
    error: json.error ? (typeof json.error === "string" ? json.error : JSON.stringify(json.error)) : null
  };
}

function extractT3ErrorText(res) {
  if (res?.json && res.json.error) {
    return typeof res.json.error === "string" ? res.json.error : JSON.stringify(res.json.error);
  }
  return String(res?.stderr || res?.stdout || "").trim();
}

function isMissingThreadError(res) {
  const combined = `${res.stderr || ""}\n${extractT3ErrorText(res)}`;
  return /(thread.*not found|not found.*thread|unknown thread|no such thread|archived)/i.test(combined);
}

function collectExactRunAssistantText(messages, expectedRunId) {
  if (!expectedRunId || !Array.isArray(messages)) return "";
  const parts = [];
  for (const m of messages) {
    if (m?.role !== "assistant") continue;
    // Require exact runId match so a previous turn or unrelated run is never returned.
    if (m?.runId !== expectedRunId) continue;
    if (typeof m?.text === "string" && m.text.trim()) {
      parts.push(m.text.trim());
    }
  }
  return parts.join("\n\n").trim();
}

async function fetchExactRunViaShow(threadId, expectedRunId, { signal, timeoutMs = 15000 } = {}) {
  if (!expectedRunId) {
    throw new Error("t3 returned no runId for reply lookup");
  }
  const showRes = await execT3("show", ["--messages", "20", "--json", threadId], { signal, timeoutMs });
  if (showRes.aborted) {
    return { aborted: true, text: "", error: null, thread: null };
  }
  if (showRes.timedOut) {
    throw makeTimeoutError("t3 thread show timed out");
  }
  if (showRes.code !== 0 || !showRes.json || typeof showRes.json !== "object") {
    logT3Diagnostic("show", showRes);
    throw new Error(`t3 thread show failed (exit ${showRes.code ?? "unknown"})`);
  }
  const data = showRes.json;
  const thread = data.thread && typeof data.thread === "object" ? data.thread : null;
  const text = collectExactRunAssistantText(data.messages, expectedRunId);
  const errStr = data.error ? (typeof data.error === "string" ? data.error : JSON.stringify(data.error)) : null;
  return { aborted: false, text, error: errStr, thread };
}

function delayWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitForT3Run(threadId, runId, { signal, deadlineMs }) {
  while (true) {
    if (signal?.aborted) {
      return { text: "", threadId, runId, aborted: true };
    }
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) {
      throw makeTimeoutError(`t3 thread timed out after ${T3_TIMEOUT_MS}ms`);
    }
    const showRes = await execT3("show", ["--messages", "20", "--json", threadId], {
      signal,
      timeoutMs: Math.min(15000, Math.max(5000, remaining))
    });
    if (showRes.aborted) {
      return { text: "", threadId, runId, aborted: true };
    }
    if (showRes.timedOut) {
      throw makeTimeoutError(`t3 thread timed out after ${T3_TIMEOUT_MS}ms`);
    }
    if (showRes.code !== 0 || !showRes.json || typeof showRes.json !== "object") {
      logT3Diagnostic("poll-show", showRes);
      throw new Error(`t3 thread show failed (exit ${showRes.code ?? "unknown"})`);
    }

    const data = showRes.json;
    const thread = data.thread && typeof data.thread === "object" ? data.thread : null;
    const status = typeof thread?.status === "string" ? thread.status : "";
    const activeRunId = typeof thread?.activeRunId === "string" ? thread.activeRunId : null;
    const latestRunId = typeof thread?.latestRunId === "string" ? thread.latestRunId : null;
    const pendingCount = Number(thread?.pendingRequestCount || 0);
    const text = collectExactRunAssistantText(data.messages, runId);

    const runStillActive = activeRunId === runId ||
      (latestRunId === runId && (status === "running" || status === "queued" || status === "pending" || !status));

    if (pendingCount > 0 && (activeRunId === runId || latestRunId === runId)) {
      return {
        text: text || "该 T3 线程正在等待你的补充回答；下一条消息将作为回复继续。",
        threadId,
        runId,
        aborted: false
      };
    }

    if (!runStillActive) {
      if ((status === "failed" || status === "error") && latestRunId === runId) {
        logT3Diagnostic("run-failed", showRes);
        throw new Error("t3 thread run failed");
      }
      if (data.error && !text) {
        logT3Diagnostic("run-error", showRes);
        throw new Error("t3 thread run failed");
      }
      if (!text) {
        throw new Error("t3 returned an empty reply");
      }
      return { text, threadId, runId, aborted: false };
    }

    const waitMs = Math.min(T3_POLL_INTERVAL_MS, Math.max(50, deadlineMs - Date.now()));
    try {
      await delayWithAbort(waitMs, signal);
    } catch (err) {
      if (err?.name === "AbortError") {
        return { text: "", threadId, runId, aborted: true };
      }
      throw err;
    }
  }
}

async function verifyThreadInProject(threadId, { signal, timeoutMs = 15000 } = {}) {
  const listRes = await execT3("list", ["--project", T3_PROJECT, "--json"], { signal, timeoutMs });
  if (listRes.aborted) return { aborted: true, ok: false };
  if (listRes.timedOut) {
    throw makeTimeoutError("t3 thread list timed out");
  }
  if (listRes.code !== 0 || !Array.isArray(listRes.json)) {
    logT3Diagnostic("list-verify", listRes);
    throw new Error("t3 project membership check failed");
  }
  return {
    aborted: false,
    ok: listRes.json.some((item) => item && item.threadId === threadId)
  };
}

function getValidT3DefaultFallback() {
  const safeSlug = /^[A-Za-z0-9._:@/-]+$/;
  if (
    T3_DEFAULT_PROVIDER &&
    T3_DEFAULT_MODEL &&
    !T3_DEFAULT_PROVIDER.startsWith("-") &&
    !T3_DEFAULT_MODEL.startsWith("-") &&
    !T3_DEFAULT_PROVIDER.includes("/") &&
    safeSlug.test(T3_DEFAULT_PROVIDER) &&
    safeSlug.test(T3_DEFAULT_MODEL)
  ) {
    return { provider: T3_DEFAULT_PROVIDER, model: T3_DEFAULT_MODEL };
  }
  return null;
}

function isMissingDefaultModelError(res) {
  return /no default model|pass modelSelection/i.test(extractT3ErrorText(res));
}

function buildT3ModelFlags(provider, model) {
  if (!provider || !model) return [];
  const flags = ["--provider", provider, "--model", model];
  for (const opt of T3_OPTIONS) {
    flags.push("--option", opt);
  }
  return flags;
}

// Note: Official `t3 thread` CLI has no `interrupt` subcommand. Killing local `t3` waits stops
// waiting cleanly on the bridge side; any in-flight remote run finishes on T3 Server and a
// subsequent `t3 thread send` queues as its next turn.
async function runT3({
  provider,
  model,
  messages,
  sessionKey,
  explicitThreadId,
  forceNewThread,
  onDelta,
  signal
}) {
  if (T3_FIXED_THREAD_ID && explicitThreadId && explicitThreadId !== T3_FIXED_THREAD_ID) {
    throw makeHttpError("Requested thread id does not match configured fixed thread", 403);
  }

  const isManagedSession = !explicitThreadId && !T3_FIXED_THREAD_ID;
  const startAndPersist = async () => {
    const prompt = buildT3Prompt(messages, { isNewThread: true });
    const title = sessionKey === "default" ? "P5 Navi" : `P5 Navi (${sessionKey})`;
    // Omit --wait so we capture and persist threadId immediately before waiting via `show`.
    const runStart = (useProvider, useModel) => execT3("start", [
      "--title", title,
      ...buildT3ModelFlags(useProvider, useModel),
      "--json",
      T3_PROJECT,
      "-"
    ], { stdinText: prompt, signal, timeoutMs: T3_TIMEOUT_MS });

    let usedProvider = provider || null;
    let usedModel = model || null;
    let startRes = await runStart(usedProvider, usedModel);
    if (
      !startRes.aborted &&
      !startRes.timedOut &&
      startRes.code !== 0 &&
      !usedProvider &&
      !usedModel &&
      isMissingDefaultModelError(startRes)
    ) {
      const fallback = getValidT3DefaultFallback();
      if (fallback) {
        usedProvider = fallback.provider;
        usedModel = fallback.model;
        startRes = await runStart(usedProvider, usedModel);
      }
    }
    if (startRes.aborted) {
      return { started: false, out: { text: "", threadId: null, runId: null, aborted: true } };
    }
    if (startRes.timedOut) {
      throw makeTimeoutError(`t3 thread timed out after ${T3_TIMEOUT_MS}ms`);
    }
    if (startRes.code !== 0) {
      logT3Diagnostic("start", startRes);
      throw new Error(`t3 thread start failed (exit ${startRes.code ?? "unknown"})`);
    }
    const info = extractT3RunInfo(startRes.json);
    if (!info.threadId || !info.runId) {
      logT3Diagnostic("start-invalid-json", startRes);
      throw new Error("t3 thread start returned invalid response");
    }
    if (isManagedSession) {
      updateT3State((state) => {
        state.sessions[sessionKey] = {
          threadId: info.threadId,
          project: T3_PROJECT,
          provider: usedProvider,
          model: usedModel,
          updatedAt: new Date().toISOString()
        };
      });
    }
    return { started: true, threadId: info.threadId, runId: info.runId };
  };

  const finalizeWaitResult = async (subRes, fallbackThreadId) => {
    if (subRes.aborted) {
      return { text: "", threadId: fallbackThreadId || null, runId: null, aborted: true };
    }
    if (subRes.timedOut) {
      throw makeTimeoutError(`t3 thread timed out after ${T3_TIMEOUT_MS}ms`);
    }
    const info = extractT3RunInfo(subRes.json);
    const threadId = info.threadId || fallbackThreadId || null;
    let replyText = info.replyText;

    if (subRes.code === 2) {
      if (!replyText && threadId && info.runId) {
        const shown = await fetchExactRunViaShow(threadId, info.runId, { signal });
        if (shown.aborted) return { text: "", threadId, runId: info.runId, aborted: true };
        replyText = shown.text;
      }
      if (!replyText) {
        replyText = "该 T3 线程正在等待你的补充回答；下一条消息将作为回复继续。";
      }
      onDelta?.(replyText);
      return { text: replyText, threadId, runId: info.runId, aborted: false };
    }

    if (subRes.code !== 0) {
      logT3Diagnostic("send", subRes);
      throw new Error(`t3 thread failed (exit ${subRes.code ?? "unknown"})`);
    }

    if (!subRes.json || typeof subRes.json !== "object") {
      logT3Diagnostic("send-invalid-json", subRes);
      throw new Error("t3 thread returned invalid JSON");
    }
    if (info.status === "failed" || info.status === "error" || info.error) {
      logT3Diagnostic("send-run-failed", subRes);
      throw new Error("t3 thread run failed");
    }

    if (!replyText && threadId) {
      const shown = await fetchExactRunViaShow(threadId, info.runId, { signal });
      if (shown.aborted) return { text: "", threadId, runId: info.runId, aborted: true };
      replyText = shown.text;
      if (!replyText && shown.error) {
        logT3Diagnostic("send-show-error", { json: { error: shown.error } });
        throw new Error("t3 thread run failed");
      }
    }
    if (!replyText) {
      throw new Error("t3 returned an empty reply");
    }
    onDelta?.(replyText);
    return { text: replyText, threadId, runId: info.runId, aborted: false };
  };

  // Phase 1: resolve (or start + persist) target threadId under the session lock only.
  let targetThreadId = "";
  let cached = null;
  let freshRun = null;

  if (explicitThreadId) {
    const check = await verifyThreadInProject(explicitThreadId, { signal });
    if (check.aborted) return { text: "", threadId: explicitThreadId, runId: null, aborted: true };
    if (!check.ok) {
      throw makeHttpError("Requested thread id does not belong to the configured T3 project", 403);
    }
    targetThreadId = explicitThreadId;
  } else if (T3_FIXED_THREAD_ID) {
    targetThreadId = T3_FIXED_THREAD_ID;
  } else {
    const resolved = await withT3Lock(`session:${sessionKey}`, signal, async () => {
      const current = loadT3State();
      const entry = current.sessions[sessionKey] || null;
      if (!forceNewThread && entry?.project === T3_PROJECT && entry?.threadId) {
        return { threadId: entry.threadId, cached: entry, freshRun: null };
      }
      const created = await startAndPersist();
      if (!created.started) return { abortedOut: created.out };
      return {
        threadId: created.threadId,
        cached: {
          threadId: created.threadId,
          project: T3_PROJECT,
          provider: provider || null,
          model: model || null
        },
        freshRun: { threadId: created.threadId, runId: created.runId }
      };
    });
    if (resolved.abortedOut) return resolved.abortedOut;
    targetThreadId = resolved.threadId;
    cached = resolved.cached;
    freshRun = resolved.freshRun;
  }

  // Phase 2: serialize waiting, configure, and send by resolved threadId (never cross-locked).
  return await withT3Lock(`thread:${targetThreadId}`, signal, async () => {
    if (freshRun) {
      const waited = await waitForT3Run(freshRun.threadId, freshRun.runId, {
        signal,
        deadlineMs: Date.now() + T3_TIMEOUT_MS
      });
      if (!waited.aborted && waited.text) {
        onDelta?.(waited.text);
      }
      return waited;
    }

    const latestCached = isManagedSession ? (loadT3State().sessions[sessionKey] || null) : null;
    const needsConfigure = Boolean(
      provider && model && (
        !latestCached ||
        latestCached.threadId !== targetThreadId ||
        latestCached.provider !== provider ||
        latestCached.model !== model
      )
    );

    const restartMissingManagedThread = async () => {
      const created = await withT3Lock(`session:${sessionKey}`, signal, async () => {
        updateT3State((state) => {
          if (state.sessions[sessionKey]?.threadId === targetThreadId) {
            delete state.sessions[sessionKey];
            return true;
          }
          return false;
        });
        return await startAndPersist();
      });
      if (!created.started) return created.out;
      const waited = await waitForT3Run(created.threadId, created.runId, {
        signal,
        deadlineMs: Date.now() + T3_TIMEOUT_MS
      });
      if (!waited.aborted && waited.text) onDelta?.(waited.text);
      return waited;
    };

    if (needsConfigure) {
      const cfgArgs = [...buildT3ModelFlags(provider, model), "--json", targetThreadId];
      const cfgRes = await execT3("configure", cfgArgs, { signal, timeoutMs: 15000 });
      if (cfgRes.aborted) {
        return { text: "", threadId: targetThreadId, runId: null, aborted: true };
      }
      if (cfgRes.timedOut) {
        throw makeTimeoutError("t3 thread configure timed out");
      }
      if (cfgRes.code !== 0) {
        if (isManagedSession && isMissingThreadError(cfgRes)) {
          return await restartMissingManagedThread();
        }
        logT3Diagnostic("configure", cfgRes);
        throw new Error(`t3 thread configure failed (exit ${cfgRes.code ?? "unknown"})`);
      }
    }

    const prompt = buildT3Prompt(messages, { isNewThread: false });
    const sendRes = await execT3("send", ["--wait", "--json", targetThreadId, "-"], {
      stdinText: prompt,
      signal,
      timeoutMs: T3_TIMEOUT_MS
    });
    if (!sendRes.aborted && !sendRes.timedOut && sendRes.code !== 0 && sendRes.code !== 2 && isManagedSession && isMissingThreadError(sendRes)) {
      return await restartMissingManagedThread();
    }

    const out = await finalizeWaitResult(sendRes, targetThreadId);
    if (!out.aborted && isManagedSession && out.threadId) {
      updateT3State((state) => {
        const prev = state.sessions[sessionKey];
        state.sessions[sessionKey] = {
          threadId: out.threadId,
          project: T3_PROJECT,
          provider: provider || prev?.provider || cached?.provider || null,
          model: model || prev?.model || cached?.model || null,
          updatedAt: new Date().toISOString()
        };
      });
    }
    return out;
  });
}

function getHeaderString(req, name) {
  const val = req.headers[name];
  return Array.isArray(val) ? String(val[0] || "") : String(val || "");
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
    const backends = T3_ONLY ? ["t3"] : (T3_ENABLED ? ["agy", "codex", "t3"] : ["agy", "codex"]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, backends }));
    return;
  }

  if (!checkAuth(req)) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Unauthorized", type: "authentication_error" } }));
    return;
  }

  if (req.method === "GET" && (url.pathname === "/v1/models" || url.pathname === "/models")) {
    const visibleModels = T3_ONLY ? T3_MODELS : (T3_ENABLED ? [...MODELS, ...T3_MODELS] : MODELS);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      object: "list",
      data: visibleModels.map((m) => ({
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

    const rawModel = String(body.model || "").trim() || DEFAULT_MODEL;
    const parsed = parseBackendModel(rawModel);
    const { backend, model } = parsed;

    if (T3_ONLY && backend !== "t3") {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Only t3/* models are enabled on this bridge" } }));
      return;
    }

    let t3Options = null;
    if (backend === "t3") {
      if (!T3_ENABLED) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "t3 backend is disabled on this bridge" } }));
        return;
      }
      if (!Array.isArray(body.messages) || body.messages.length === 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "messages must be a non-empty array" } }));
        return;
      }
      if (parsed.invalid) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: parsed.invalid } }));
        return;
      }
      let explicitThreadId = "";
      try {
        explicitThreadId = validateSafeId(body.t3_thread_id || getHeaderString(req, "x-t3-thread-id"), "t3 thread id");
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: err.message } }));
        return;
      }
      const newThreadHeader = getHeaderString(req, "x-t3-new-thread").trim().toLowerCase();
      t3Options = {
        provider: parsed.provider,
        model: parsed.model,
        explicitThreadId,
        sessionKey: sanitizeSessionKey(getHeaderString(req, "x-navi-session") || body.user),
        forceNewThread: body.t3_new_thread === true || newThreadHeader === "1" || newThreadHeader === "true"
      };
    }

    const stream = Boolean(body.stream);
    const prompt = backend === "t3" ? "" : buildCliPrompt(body.messages);
    const completionId = "chatcmpl-" + crypto.randomBytes(10).toString("hex");
    const ac = new AbortController();

    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    const runBackend = ({ onDelta, onThinking }) => {
      if (backend === "t3") {
        return runT3({
          ...t3Options,
          messages: body.messages,
          signal: ac.signal,
          onDelta
        });
      }
      const runner = backend === "codex" ? runCodex : runAgy;
      return runner({
        model,
        prompt,
        signal: ac.signal,
        onThinking,
        onDelta
      });
    };

    const routeLabel = backend === "t3" ? parsed.displayModel : `${backend}/${model}`;
    const msgCount = Array.isArray(body.messages) ? body.messages.length : 0;
    const t0 = Date.now();
    console.log(`[navi-bridge] ${routeLabel} stream=${stream} messages=${msgCount}`);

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
        const out = await runBackend({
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
        console.log(`[navi-bridge] done ${routeLabel} ${Date.now() - t0}ms chars=${out.text.length}${out.aborted ? " aborted=true" : ""}`);
      } catch (err) {
        clearInterval(heartbeat);
        console.error(`[navi-bridge] error ${routeLabel}:`, redactDiagnostic(err.message));
        if (!res.writableEnded) {
          res.write(makeSseChunk(completionId, rawModel, { content: `\n[本地桥接错误: ${err.message}]` }, "stop"));
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }
      return;
    }

    try {
      const out = await runBackend({});
      if (out.aborted || res.writableEnded) return;
      const headers = { "Content-Type": "application/json" };
      if (backend === "t3" && out.threadId) {
        headers["X-T3-Thread-Id"] = out.threadId;
      }
      res.writeHead(200, headers);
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
      console.log(`[navi-bridge] done ${routeLabel} ${Date.now() - t0}ms chars=${out.text.length}`);
    } catch (err) {
      if (res.writableEnded) return;
      console.error(`[navi-bridge] error ${routeLabel}:`, redactDiagnostic(err.message));
      const statusCode = err.statusCode || (err.code === "ETIMEDOUT" ? 504 : 502);
      res.writeHead(statusCode, { "Content-Type": "application/json" });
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
  console.log(`P5 Navi Local Bridge listening on http://${HOST}:${PORT}`);
  if (HOST === "127.0.0.1" || HOST === "::1" || HOST === "localhost") {
    console.log(`  Loopback Base URL: http://${HOST}:${PORT}/v1`);
  } else {
    for (const ip of getLanIps()) {
      console.log(`  LAN Base URL: http://${ip}:${PORT}/v1`);
    }
  }
  console.log(`  Token stored in: ${TOKEN_FILE}`);
  if (T3_ONLY) {
    console.log(`  Mode: t3-only | defaultModel=${DEFAULT_MODEL}`);
    console.log(`  Backends: t3=${T3_BIN} (enabled)`);
    console.log(`  T3 Project: ${T3_PROJECT}`);
  } else {
    console.log(`  Backends: agy=${AGY_BIN} | codex=${CODEX_BIN} | t3=${T3_BIN} (${T3_ENABLED ? "enabled" : "disabled"})`);
    if (T3_ENABLED) {
      console.log(`  T3 Project: ${T3_PROJECT}`);
    }
  }
});
