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
const T3_CONTACTS_FILE = process.env.NAVI_BRIDGE_T3_CONTACTS_FILE || path.join(CONFIG_DIR, "contacts.json");
const T3_HIDDEN_THREADS_FILE = process.env.NAVI_BRIDGE_T3_HIDDEN_FILE || path.join(CONFIG_DIR, "hidden-threads.json");
const T3_DAILY_MISSION_FILE = process.env.NAVI_BRIDGE_DAILY_MISSION_FILE || path.join(CONFIG_DIR, "daily-mission.json");
const T3_BROWSE_ROOTS = resolveBrowseRoots(process.env.NAVI_BRIDGE_T3_BROWSE_ROOTS);
const BRIDGE_ENV_NAME = (process.env.NAVI_BRIDGE_ENV_NAME || os.hostname().replace(/\.local$/i, "") || "Mac").trim();
const MAX_CLI_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_TIMER_MS = 600000;
const T3_TIMEOUT_MS = clampTimeoutMs(process.env.NAVI_BRIDGE_T3_TIMEOUT_MS, 110000);
const T3_POLL_INTERVAL_MS = 400;
const T3_DEFAULT_PROVIDER = (process.env.NAVI_BRIDGE_T3_DEFAULT_PROVIDER || "").trim();
const T3_DEFAULT_MODEL = (process.env.NAVI_BRIDGE_T3_DEFAULT_MODEL || "").trim();
const T3_DEFAULT_OPTIONS = parseT3Options(process.env.NAVI_BRIDGE_T3_DEFAULT_OPTIONS);
const T3_OPTIONS = parseT3Options(process.env.NAVI_BRIDGE_T3_OPTIONS);
const T3_SLIM_PROMPT = process.env.NAVI_BRIDGE_T3_SLIM_PROMPT !== undefined
  ? parseEnvBool(process.env.NAVI_BRIDGE_T3_SLIM_PROMPT)
  : true;
const T3_MAX_SESSIONS = 100;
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
  { id: "t3/antigravity/gemini-helium", owned_by: "t3" },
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

function resolveBrowseRoots(raw) {
  const candidates = raw && String(raw).trim()
    ? String(raw).split(",").map((s) => s.trim()).filter(Boolean)
    : [path.join(os.homedir(), "workspace"), os.homedir()];
  const out = [];
  for (const c of candidates) {
    const expanded = c.startsWith("~/")
      ? path.join(os.homedir(), c.slice(2))
      : (c === "~" ? os.homedir() : c);
    try {
      const real = fs.realpathSync(expanded);
      if (fs.statSync(real).isDirectory() && !out.includes(real)) {
        out.push(real);
      }
    } catch {
      // Skip non-existent browse roots.
    }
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
  const envToken = String(process.env.NAVI_BRIDGE_TOKEN || "").trim();
  if (envToken.length >= 16) return envToken;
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
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-T3-Thread-Id, X-Navi-Session, X-T3-New-Thread, X-T3-Contact-Id, X-Navi-Ephemeral");
  res.setHeader("Access-Control-Expose-Headers", "X-T3-Thread-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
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

function extractP5LiveHeader(systemText) {
  const text = String(systemText || "");
  if (!text.startsWith("你是「Navi」") || !text.includes("=== 此刻真实状态（北京时间） ===")) {
    return null;
  }
  const lines = text.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes("=== 此刻真实状态（北京时间） ==="));
  if (startIdx === -1) return null;
  const picked = [];
  for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 6); i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("时间：") || line.startsWith("长沙天气：") || line.startsWith("天气：")) {
      picked.push(line);
    }
    if (picked.length >= 2) break;
  }
  return picked.length > 0 ? picked.join(" | ") : null;
}

function buildT3Prompt(messages, { isNewThread, lastSystemHash = null, isNaviContact = true } = {}) {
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

  const systemText = systemParts.join("\n\n");
  const systemHash = systemText
    ? crypto.createHash("sha256").update(systemText).digest("hex").slice(0, 16)
    : null;
  const p5LiveHeader = (isNaviContact && T3_SLIM_PROMPT) ? extractP5LiveHeader(systemText) : null;

  if (!isNaviContact && !systemText) {
    if (!isNewThread || dialogue.length <= 1) {
      let latest = null;
      for (let i = dialogue.length - 1; i >= 0; i -= 1) {
        if (dialogue[i].role === "user") {
          latest = dialogue[i];
          break;
        }
      }
      if (!latest && dialogue.length > 0) latest = dialogue[dialogue.length - 1];
      return { prompt: latest ? latest.text : "", systemHash: null };
    }
    const rendered = dialogue.map((d) => `${d.role === "assistant" ? "[Assistant]" : "[User]"}: ${d.text}`);
    return {
      prompt: `<CONVERSATION>\n${rendered.join("\n\n")}\n</CONVERSATION>\n\nReply to the latest [User] message:`,
      systemHash: null
    };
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
    if (p5LiveHeader) {
      return {
        prompt: `[此刻] ${p5LiveHeader}\n\n${userText}`.trim(),
        systemHash
      };
    }
    if (systemText && systemHash && systemHash !== lastSystemHash) {
      return {
        prompt: `<LIVE_SYSTEM_CONTEXT>\n${systemText}\n</LIVE_SYSTEM_CONTEXT>\n\n${userText}`.trim(),
        systemHash
      };
    }
    return { prompt: userText, systemHash };
  }

  if (p5LiveHeader) {
    if (dialogue.length > 1) {
      const rendered = dialogue.map((d) => `${d.role === "assistant" ? "[Navi]" : "[User]"}: ${d.text}`);
      return {
        prompt: `[此刻状态] ${p5LiveHeader}\n\n<CONVERSATION>\n${rendered.join("\n\n")}\n</CONVERSATION>\n\n回复最新 [User] 消息：`,
        systemHash
      };
    }
    const single = dialogue[0]?.text || "";
    return {
      prompt: `[此刻状态] ${p5LiveHeader}\n\n${single}`.trim(),
      systemHash
    };
  }

  if (!systemText && dialogue.length === 1) {
    return { prompt: dialogue[0].text, systemHash };
  }

  const sections = [
    "RUNTIME NOTES:",
    "- You are replying inside P5 Phone Navi SNS.",
    "- Follow workspace AGENTS.md and any <SYSTEM_INSTRUCTIONS> below.",
    "- Output only the direct assistant reply (plus any <proposals> or <memory> blocks requested by <SYSTEM_INSTRUCTIONS>). No bridge preamble."
  ];

  if (systemText) {
    sections.push("\n<SYSTEM_INSTRUCTIONS>\n" + systemText + "\n</SYSTEM_INSTRUCTIONS>");
  }

  if (dialogue.length > 1) {
    const rendered = dialogue.map((d) => `${d.role === "assistant" ? "[Navi]" : "[User]"}: ${d.text}`);
    sections.push("\n<CONVERSATION>\n" + rendered.join("\n\n") + "\n</CONVERSATION>");
    sections.push("\nReply to the latest [User] message:");
  } else if (dialogue.length === 1) {
    sections.push("\n" + dialogue[0].text);
  }

  return { prompt: sections.join("\n"), systemHash };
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
  const safeSlug = /^[A-Za-z0-9._:@/-]+$/;
  if (cleaned.startsWith("codex/")) {
    const model = cleaned.slice("codex/".length) || "gpt-6.2-sol";
    if (model.startsWith("-") || !safeSlug.test(model)) {
      return { backend: "codex", invalid: "Invalid codex model slug." };
    }
    return { backend: "codex", model };
  }
  if (cleaned.startsWith("agy/")) {
    const model = cleaned.slice("agy/".length) || "gemini-4-hydrogen-medium";
    if (model.startsWith("-") || !safeSlug.test(model)) {
      return { backend: "agy", invalid: "Invalid agy model slug." };
    }
    return { backend: "agy", model };
  }
  if (cleaned.startsWith("gpt-")) {
    if (!safeSlug.test(cleaned)) {
      return { backend: "codex", invalid: "Invalid model slug." };
    }
    return { backend: "codex", model: cleaned };
  }
  if (cleaned.startsWith("-") || !safeSlug.test(cleaned)) {
    return { backend: "agy", invalid: "Invalid model slug." };
  }
  return { backend: "agy", model: cleaned };
}

function resolveEphemeralRoute(parsed) {
  const canAgy = Boolean(findInPath(AGY_BIN));
  const canCodex = Boolean(findInPath(CODEX_BIN));
  const p = String(parsed?.provider || "").toLowerCase();
  const m = String(parsed?.model || "").trim();

  if (p === "codex" && canCodex) {
    return { backend: "codex", model: m || "gpt-6.2-sol" };
  }
  if (canAgy) {
    if (!m || parsed?.isDefault) {
      return { backend: "agy", model: "gemini-helium-medium" };
    }
    const lower = m.toLowerCase();
    if (lower.includes("helium")) return { backend: "agy", model: "gemini-helium-medium" };
    if (lower.includes("neon")) return { backend: "agy", model: "gemini-4-neon-medium" };
    if (lower.includes("carbon")) return { backend: "agy", model: "gemini-4-carbon-medium" };
    if (lower.includes("hydrogen")) return { backend: "agy", model: "gemini-4-hydrogen-medium" };
    if (lower.includes("sonnet")) return { backend: "agy", model: "claude-sonnet-5-5-medium" };
    if (lower.includes("opus")) return { backend: "agy", model: "claude-opus-5-5-medium" };
    return { backend: "agy", model: "gemini-helium-medium" };
  }
  return null;
}

function makeSseChunk(id, model, delta, finishReason = null, extra = null) {
  const payload = {
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  };
  if (extra && typeof extra === "object") {
    Object.assign(payload, extra);
  }
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function runAgy({ model, prompt, onDelta, onThinking, signal }) {
  return new Promise((resolve, reject) => {
    const args = [
      "--output-format", "stream-json",
      "--mode", "plan",
      "--model", model,
      `-p=${prompt}`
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
        reject(new Error(`agy exited with code ${code}: ${redactDiagnostic(stderrText)}`));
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
        reject(new Error(`codex exited with code ${code}: ${redactDiagnostic(stderrText)}`));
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

function execT3Group(group, subcommand, subArgs, { stdinText = null, signal, timeoutMs = T3_TIMEOUT_MS } = {}) {
  if (signal?.aborted) {
    return Promise.resolve({ code: null, stdout: "", stderr: "", json: null, aborted: true, timedOut: false });
  }
  return new Promise((resolve, reject) => {
    const safeTimeout = clampTimeoutMs(timeoutMs, T3_TIMEOUT_MS);
    const args = [group, subcommand, ...(T3_BASE_DIR ? ["--base-dir", T3_BASE_DIR] : []), ...subArgs];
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

function execT3(subcommand, subArgs, opts) {
  return execT3Group("thread", subcommand, subArgs, opts);
}

function execT3Project(subcommand, subArgs, opts) {
  return execT3Group("project", subcommand, subArgs, opts);
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function buildBuiltinFutaba(override = null) {
  return {
    id: "futaba",
    name: String(override?.name || "双叶").trim().slice(0, 24) || "双叶",
    subtitle: String(override?.subtitle || "生活与学习").trim().slice(0, 40) || "生活与学习",
    avatar: isValidAvatarId(override?.avatar) ? override.avatar : "futaba",
    environmentId: "local",
    projectPath: T3_PROJECT,
    model: normalizeContactModel(override?.model) || "t3/default",
    builtIn: true,
    isNavi: true,
    updatedAt: override?.updatedAt || null
  };
}

function isValidAvatarId(value) {
  return typeof value === "string" && /^[a-z0-9_-]{1,32}$/.test(value);
}

function normalizeContactModel(rawModel) {
  const cleaned = String(rawModel || "").trim();
  if (!cleaned) return "";
  const parsed = parseBackendModel(cleaned);
  if (parsed.backend !== "t3" || parsed.invalid) return "";
  return parsed.displayModel;
}

function loadRawContactsDoc() {
  try {
    if (!fs.existsSync(T3_CONTACTS_FILE)) return { version: 1, futaba: null, contacts: [] };
    const parsed = JSON.parse(fs.readFileSync(T3_CONTACTS_FILE, "utf8"));
    if (parsed && typeof parsed === "object") {
      return {
        version: 1,
        futaba: parsed.futaba && typeof parsed.futaba === "object" ? parsed.futaba : null,
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : []
      };
    }
  } catch {
    // Fall back to defaults when missing or corrupt.
  }
  return { version: 1, futaba: null, contacts: [] };
}

function loadContacts() {
  const doc = loadRawContactsDoc();
  const list = [buildBuiltinFutaba(doc.futaba)];
  for (const c of doc.contacts) {
    if (!c || typeof c !== "object" || !c.id || c.id === "futaba" || !c.projectPath) continue;
    list.push({
      id: String(c.id),
      name: String(c.name || path.basename(c.projectPath)).trim().slice(0, 24) || "好友",
      subtitle: String(c.subtitle || path.basename(c.projectPath)).trim().slice(0, 40),
      avatar: isValidAvatarId(c.avatar) ? c.avatar : "makoto",
      environmentId: "local",
      projectPath: String(c.projectPath),
      model: normalizeContactModel(c.model) || "t3/default",
      builtIn: false,
      isNavi: false,
      updatedAt: c.updatedAt || null
    });
  }
  return list;
}

function updateContactsDoc(mutator) {
  const doc = loadRawContactsDoc();
  const changed = mutator(doc);
  if (changed !== false) {
    atomicWriteJson(T3_CONTACTS_FILE, doc);
  }
  return loadContacts();
}

function getContactById(contactId) {
  const list = loadContacts();
  if (!contactId) return list[0];
  return list.find((c) => c.id === contactId) || null;
}

function isWithinBrowseRoots(realTarget) {
  return T3_BROWSE_ROOTS.some((root) => realTarget === root || realTarget.startsWith(root + path.sep));
}

function resolveSafeBrowsePath(rawPath, { mustExist = true } = {}) {
  const input = String(rawPath || "").trim();
  if (!input) {
    if (T3_BROWSE_ROOTS.length === 0) {
      throw makeHttpError("No browse roots are configured on this bridge", 500);
    }
    return T3_BROWSE_ROOTS[0];
  }
  if (input.includes("\0")) {
    throw makeHttpError("Invalid path", 400);
  }
  const expanded = input.startsWith("~/")
    ? path.join(os.homedir(), input.slice(2))
    : (input === "~" ? os.homedir() : input);
  if (!path.isAbsolute(expanded)) {
    throw makeHttpError("Path must be absolute", 400);
  }
  let real;
  if (mustExist) {
    try {
      real = fs.realpathSync(expanded);
    } catch {
      throw makeHttpError("Directory does not exist", 404);
    }
    if (!fs.statSync(real).isDirectory()) {
      throw makeHttpError("Path is not a directory", 400);
    }
  } else {
    const parent = path.dirname(expanded);
    let realParent;
    try {
      realParent = fs.realpathSync(parent);
    } catch {
      throw makeHttpError("Parent directory does not exist", 404);
    }
    if (!isWithinBrowseRoots(realParent)) {
      throw makeHttpError("Path is outside allowed browse roots", 403);
    }
    real = path.join(realParent, path.basename(expanded));
  }
  if (!isWithinBrowseRoots(real)) {
    throw makeHttpError("Path is outside allowed browse roots", 403);
  }
  return real;
}

function listDirectorySafe(rawPath) {
  if (T3_BROWSE_ROOTS.length === 0) {
    throw makeHttpError("No browse roots are configured on this bridge", 500);
  }
  const currentPath = resolveSafeBrowsePath(rawPath, { mustExist: true });
  const dirents = fs.readdirSync(currentPath, { withFileTypes: true });
  const entries = [];
  for (const d of dirents) {
    if (!d.name || d.name.startsWith(".") || d.name === "node_modules") continue;
    const full = path.join(currentPath, d.name);
    let isDir = d.isDirectory();
    if (!isDir && d.isSymbolicLink()) {
      try {
        const real = fs.realpathSync(full);
        isDir = isWithinBrowseRoots(real) && fs.statSync(real).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;
    let isGitRepo = false;
    try {
      isGitRepo = fs.existsSync(path.join(full, ".git"));
    } catch {}
    entries.push({ name: d.name, path: full, isGitRepo });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  const parent = path.dirname(currentPath);
  const parentPath = parent !== currentPath && isWithinBrowseRoots(parent) ? parent : null;
  return { roots: T3_BROWSE_ROOTS, currentPath, parentPath, entries };
}

function mkdirSafe(parentPathRaw, folderNameRaw) {
  const realParent = resolveSafeBrowsePath(parentPathRaw, { mustExist: true });
  const name = String(folderNameRaw || "").trim();
  if (
    !name ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.startsWith(".") ||
    !/^[A-Za-z0-9._\u4e00-\u9fff -]{1,64}$/.test(name)
  ) {
    throw makeHttpError("Invalid folder name", 400);
  }
  const target = path.join(realParent, name);
  if (fs.existsSync(target)) {
    const realTarget = fs.realpathSync(target);
    if (!isWithinBrowseRoots(realTarget) || !fs.statSync(realTarget).isDirectory()) {
      throw makeHttpError("A non-directory entry with that name already exists", 409);
    }
    return realTarget;
  }
  fs.mkdirSync(target, { recursive: false });
  return fs.realpathSync(target);
}

async function ensureT3ProjectRegistered(projectPath, title, { signal } = {}) {
  const checkRes = await execT3("list", ["--project", projectPath, "--json"], { signal, timeoutMs: 12000 });
  if (checkRes.aborted) return { aborted: true };
  if (checkRes.timedOut) throw makeTimeoutError("t3 project lookup timed out");
  if (checkRes.code === 0) return { aborted: false, existed: true };

  const safeTitle = String(title || path.basename(projectPath) || "Project")
    .replace(/[\r\n\t\x00-\x1F\x7F]+/g, " ")
    .trim()
    .replace(/^-+/, "")
    .trim()
    .slice(0, 48) || "Project";
  const addArgs = ["--title", safeTitle, projectPath];
  const addRes = await execT3Project("add", addArgs, { signal, timeoutMs: 15000 });
  if (addRes.aborted) return { aborted: true };
  if (addRes.timedOut) throw makeTimeoutError("t3 project add timed out");
  if (addRes.code !== 0) {
    const errText = extractT3ErrorText(addRes);
    if (/already.*(registered|exists)|duplicate/i.test(errText)) {
      return { aborted: false, existed: true };
    }
    logT3Diagnostic("project-add", addRes);
    throw new Error(`t3 project add failed (exit ${addRes.code ?? "unknown"})`);
  }
  return { aborted: false, existed: false };
}

function parseSkillFrontmatter(rawText, fallbackName) {
  const src = String(rawText || "");
  const fmMatch = src.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
  let name = fallbackName;
  let description = "";
  if (fmMatch) {
    const fm = fmMatch[1];
    const nameMatch = fm.match(/^name:\s*(.+)$/m);
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
    }
    const descMatch = fm.match(/^description:\s*(.+)$/m);
    if (descMatch) {
      description = descMatch[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  return {
    name: String(name || fallbackName).trim().slice(0, 48),
    description: String(description || "").replace(/\s+/g, " ").trim().slice(0, 140)
  };
}

function listSkillsForProject(projectPath) {
  const home = os.homedir();
  const dirs = [];
  if (projectPath) {
    dirs.push({ dir: path.join(projectPath, ".agents", "skills"), scope: "project" });
    dirs.push({ dir: path.join(projectPath, ".claude", "skills"), scope: "project" });
  }
  dirs.push({ dir: path.join(home, ".gemini", "config", "skills"), scope: "global" });
  dirs.push({ dir: path.join(home, ".agents", "skills"), scope: "global" });
  dirs.push({ dir: path.join(home, ".codex", "skills"), scope: "global" });

  const byName = new Map();
  for (const { dir, scope } of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith(".")) continue;
      const skillDir = path.join(dir, entry.name);
      const skillFile = path.join(skillDir, "SKILL.md");
      try {
        if (!fs.statSync(skillDir).isDirectory()) continue;
        if (!fs.statSync(skillFile).isFile()) continue;
        const fd = fs.openSync(skillFile, "r");
        let head = "";
        try {
          const buf = Buffer.alloc(2048);
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          head = buf.subarray(0, n).toString("utf8");
        } finally {
          fs.closeSync(fd);
        }
        const parsed = parseSkillFrontmatter(head, entry.name);
        if (!parsed.name || byName.has(parsed.name)) continue;
        byName.set(parsed.name, {
          name: parsed.name,
          description: parsed.description,
          scope
        });
      } catch {
        // Skip unreadable or broken symlink skill entries.
      }
    }
  }

  return [...byName.values()].sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === "project" ? -1 : 1;
    return a.name.localeCompare(b.name, "en");
  });
}

function loadHiddenThreadIds() {
  try {
    if (!fs.existsSync(T3_HIDDEN_THREADS_FILE)) return new Set();
    const parsed = JSON.parse(fs.readFileSync(T3_HIDDEN_THREADS_FILE, "utf8"));
    const list = Array.isArray(parsed?.hiddenThreadIds) ? parsed.hiddenThreadIds : [];
    return new Set(list.map((id) => String(id || "").trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function hideT3ThreadId(threadId) {
  const clean = String(threadId || "").trim();
  if (!clean) return;
  const set = loadHiddenThreadIds();
  if (!set.has(clean)) {
    set.add(clean);
    atomicWriteJson(T3_HIDDEN_THREADS_FILE, {
      version: 1,
      hiddenThreadIds: [...set].slice(-500),
      updatedAt: new Date().toISOString()
    });
  }
  updateT3State((state) => {
    let changed = false;
    for (const [k, entry] of Object.entries(state.sessions || {})) {
      if (entry?.threadId === clean) {
        delete state.sessions[k];
        changed = true;
      }
    }
    return changed;
  });
}

function loadDailyMission() {
  try {
    if (!fs.existsSync(T3_DAILY_MISSION_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(T3_DAILY_MISSION_FILE, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const dateKey = String(parsed.dateKey || "").trim();
    const main = String(parsed.main || "").replace(/\s+/g, " ").trim().slice(0, 48);
    const sub = String(parsed.sub || "").replace(/\s+/g, " ").trim().slice(0, 64);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !main) return null;
    return {
      dateKey,
      main,
      sub,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null
    };
  } catch {
    return null;
  }
}

function saveDailyMission(input) {
  const dateKey = String(input?.dateKey || "").trim();
  const main = String(input?.main || "").replace(/\s+/g, " ").trim().slice(0, 48);
  const sub = String(input?.sub || "").replace(/\s+/g, " ").trim().slice(0, 64);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw makeHttpError("Invalid dateKey (expected YYYY-MM-DD)", 400);
  }
  if (!main) {
    throw makeHttpError("main text is required", 400);
  }
  const doc = {
    version: 1,
    dateKey,
    main,
    sub,
    updatedAt: new Date().toISOString()
  };
  atomicWriteJson(T3_DAILY_MISSION_FILE, doc);
  return { dateKey: doc.dateKey, main: doc.main, sub: doc.sub, updatedAt: doc.updatedAt };
}

function normalizeThreadSummary(t) {
  return {
    threadId: String(t?.threadId || ""),
    projectId: typeof t?.projectId === "string" ? t.projectId : null,
    title: String(t?.title || "新对话"),
    status: String(t?.status || "idle"),
    latestRunId: typeof t?.latestRunId === "string" ? t.latestRunId : null,
    activeRunId: typeof t?.activeRunId === "string" ? t.activeRunId : null,
    pendingRequestCount: Number(t?.pendingRequestCount || 0),
    providerInstanceId: typeof t?.providerInstanceId === "string" ? t.providerInstanceId : null,
    model: typeof t?.model === "string" ? t.model : null,
    waitingForInput: Boolean(t?.waitingForInput) || Number(t?.pendingRequestCount || 0) > 0,
    itemCount: Number(t?.itemCount || 0),
    createdAt: t?.createdAt || null,
    updatedAt: t?.updatedAt || null
  };
}

function deriveNewThreadTitle(messages, fallbackTitle) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.role === "user") {
      const clean = flattenContent(list[i]?.content).replace(/\s+/g, " ").trim();
      if (clean) return clean.length > 28 ? `${clean.slice(0, 28)}…` : clean;
    }
  }
  return String(fallbackTitle || "P5 Navi").trim().slice(0, 32) || "P5 Navi";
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

function pruneT3Sessions(sessions) {
  const entries = Object.entries(sessions || {});
  if (entries.length <= T3_MAX_SESSIONS) return sessions;
  entries.sort((a, b) => Date.parse(b[1]?.updatedAt || 0) - Date.parse(a[1]?.updatedAt || 0));
  return Object.fromEntries(entries.slice(0, T3_MAX_SESSIONS));
}

function updateT3State(mutator) {
  const current = loadT3State();
  const changed = mutator(current);
  if (changed !== false) {
    current.sessions = pruneT3Sessions(current.sessions);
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

const TERMINAL_T3_STATUSES = new Set([
  "completed", "done", "idle", "failed", "error", "cancelled", "canceled", "interrupted", "stopped"
]);

function remainingTimeout(deadlineMs, capMs = T3_TIMEOUT_MS) {
  const rem = deadlineMs - Date.now();
  if (rem <= 0) {
    throw makeTimeoutError(`t3 thread timed out after ${T3_TIMEOUT_MS}ms`);
  }
  return Math.min(capMs, rem);
}

function isWaitingForInputResult(res, info) {
  return Boolean(
    res &&
    res.code === 2 &&
    res.json &&
    typeof res.json === "object" &&
    !info?.error &&
    (info?.runId || /input|pending|wait/i.test(info?.status || ""))
  );
}

async function fetchExactRunViaShow(threadId, expectedRunId, { signal, timeoutMs = 15000 } = {}) {
  if (!expectedRunId) {
    throw new Error("t3 returned no runId for reply lookup");
  }
  const showRes = await execT3("show", ["--messages", "50", "--json", threadId], { signal, timeoutMs });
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
  let sawRun = false;
  let polls = 0;
  const startupGraceUntil = Date.now() + 4000;
  let emptyFlushGraceUntil = 0;

  while (true) {
    if (signal?.aborted) {
      return { text: "", threadId, runId, aborted: true };
    }
    const showTimeout = remainingTimeout(deadlineMs, 15000);
    const showRes = await execT3("show", ["--messages", "50", "--json", threadId], {
      signal,
      timeoutMs: Math.max(5000, showTimeout)
    });
    polls += 1;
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
    const status = typeof thread?.status === "string" ? thread.status.toLowerCase() : "";
    const activeRunId = typeof thread?.activeRunId === "string" ? thread.activeRunId : null;
    const latestRunId = typeof thread?.latestRunId === "string" ? thread.latestRunId : null;
    const pendingCount = Number(thread?.pendingRequestCount || 0);
    const text = collectExactRunAssistantText(data.messages, runId);

    if (activeRunId === runId || latestRunId === runId || Boolean(text)) {
      sawRun = true;
    }

    if (pendingCount > 0 && (activeRunId === runId || latestRunId === runId)) {
      return {
        text: text || "该 T3 线程正在等待你的补充回答；下一条消息将作为回复继续。",
        threadId,
        runId,
        aborted: false
      };
    }

    const isTerminal = activeRunId !== runId && (
      TERMINAL_T3_STATUSES.has(status) ||
      (latestRunId && latestRunId !== runId)
    );

    if (sawRun && isTerminal) {
      if ((status === "failed" || status === "error") && latestRunId === runId) {
        logT3Diagnostic("run-failed", showRes);
        throw new Error("t3 thread run failed");
      }
      if (data.error && !text && latestRunId === runId) {
        logT3Diagnostic("run-error", showRes);
        throw new Error("t3 thread run failed");
      }
      if (text) {
        return { text, threadId, runId, aborted: false };
      }
      if (!emptyFlushGraceUntil) {
        emptyFlushGraceUntil = Date.now() + 3000;
      }
      if (Date.now() >= emptyFlushGraceUntil) {
        throw new Error("t3 returned an empty reply");
      }
    } else if (!sawRun && polls >= 3 && Date.now() >= startupGraceUntil) {
      throw new Error("t3 returned an empty reply");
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

const projectIdCache = new Map();
const threadProjectCache = new Map();
const threadConfigCache = new Map();

function rememberProjectIdFromThreads(projectPath, threads) {
  if (!projectPath || !Array.isArray(threads)) return;
  let savedProjectId = false;
  for (const item of threads) {
    if (!item || typeof item !== "object") continue;
    if (!savedProjectId && typeof item.projectId === "string" && item.projectId.trim()) {
      projectIdCache.set(projectPath, item.projectId.trim());
      savedProjectId = true;
    }
    if (typeof item.threadId === "string" && item.threadId.trim()) {
      threadProjectCache.set(item.threadId.trim(), projectPath);
    }
  }
}

async function verifyThreadInProject(threadId, projectPath = T3_PROJECT, { signal, timeoutMs = 15000 } = {}) {
  const listRes = await execT3("list", ["--project", projectPath, "--json"], { signal, timeoutMs });
  if (listRes.aborted) return { aborted: true, ok: false };
  if (listRes.timedOut) {
    throw makeTimeoutError("t3 thread list timed out");
  }
  if (listRes.code !== 0 || !Array.isArray(listRes.json)) {
    logT3Diagnostic("list-verify", listRes);
    throw new Error("t3 project membership check failed");
  }
  rememberProjectIdFromThreads(projectPath, listRes.json);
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

function buildT3ModelFlags(provider, model, options = T3_OPTIONS) {
  if (!provider || !model) return [];
  const flags = ["--provider", provider, "--model", model];
  for (const opt of options || []) {
    flags.push("--option", opt);
  }
  return flags;
}

async function preflightT3(t3Options, signal, deadlineMs) {
  const projectPath = t3Options.projectPath || T3_PROJECT;
  const isNaviContact = t3Options.isNaviContact !== false;
  if (isNaviContact && T3_FIXED_THREAD_ID && t3Options.explicitThreadId && t3Options.explicitThreadId !== T3_FIXED_THREAD_ID) {
    throw makeHttpError("Requested thread id does not match configured fixed thread", 403);
  }
  if (t3Options.explicitThreadId) {
    const check = await verifyThreadInProject(t3Options.explicitThreadId, projectPath, {
      signal,
      timeoutMs: remainingTimeout(deadlineMs, 15000)
    });
    if (check.aborted) return { aborted: true };
    if (!check.ok) {
      throw makeHttpError("Requested thread id does not belong to the configured T3 project", 403);
    }
  }
  return { aborted: false };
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
  projectPath = T3_PROJECT,
  isNaviContact = true,
  contactName = "P5 Navi",
  deadlineMs = Date.now() + T3_TIMEOUT_MS,
  skipPreflight = false,
  onDelta,
  onThreadId,
  signal
}) {
  if (!skipPreflight) {
    const pf = await preflightT3({ explicitThreadId, projectPath, isNaviContact }, signal, deadlineMs);
    if (pf.aborted) return { text: "", threadId: explicitThreadId || null, runId: null, aborted: true };
  }

  const fixedId = isNaviContact ? T3_FIXED_THREAD_ID : "";
  const isManagedSession = !explicitThreadId && !fixedId;
  const stateSessionKey = isNaviContact ? sessionKey : `${projectPath}::${sessionKey}`;

  const startAndPersist = async () => {
    const { prompt, systemHash } = buildT3Prompt(messages, { isNewThread: true, isNaviContact });
    const title = deriveNewThreadTitle(messages, contactName);
    // Omit --wait so we capture and persist threadId immediately before waiting via `show`.
    const runStart = (useProvider, useModel, useOptions) => execT3("start", [
      "--title", title,
      "--generate-title",
      ...buildT3ModelFlags(useProvider, useModel, useOptions),
      "--json",
      projectPath,
      "-"
    ], { stdinText: prompt, signal, timeoutMs: remainingTimeout(deadlineMs, T3_TIMEOUT_MS) });

    let usedProvider = provider || null;
    let usedModel = model || null;
    let usedOptions = usedProvider && usedModel ? T3_OPTIONS : [];
    let startRes = await runStart(usedProvider, usedModel, usedOptions);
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
        usedOptions = T3_DEFAULT_OPTIONS;
        startRes = await runStart(usedProvider, usedModel, usedOptions);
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
    threadProjectCache.set(info.threadId, projectPath);
    threadConfigCache.set(info.threadId, {
      provider: usedProvider,
      model: usedModel,
      optionsKey: usedOptions.join(","),
      lastSystemHash: systemHash
    });
    if (isManagedSession) {
      updateT3State((state) => {
        state.sessions[stateSessionKey] = {
          threadId: info.threadId,
          project: projectPath,
          provider: usedProvider,
          model: usedModel,
          optionsKey: usedOptions.join(","),
          lastSystemHash: systemHash,
          updatedAt: new Date().toISOString()
        };
      });
    }
    onThreadId?.(info.threadId);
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

    if (isWaitingForInputResult(subRes, info)) {
      if (!replyText && threadId && info.runId) {
        const shown = await fetchExactRunViaShow(threadId, info.runId, {
          signal,
          timeoutMs: remainingTimeout(deadlineMs, 15000)
        });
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
      const shown = await fetchExactRunViaShow(threadId, info.runId, {
        signal,
        timeoutMs: remainingTimeout(deadlineMs, 15000)
      });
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
    targetThreadId = explicitThreadId;
    onThreadId?.(targetThreadId);
  } else if (fixedId) {
    targetThreadId = fixedId;
    onThreadId?.(targetThreadId);
  } else {
    const resolved = await withT3Lock(`session:${stateSessionKey}`, signal, async () => {
      const current = loadT3State();
      const entry = current.sessions[stateSessionKey] || null;
      if (!forceNewThread && entry?.project === projectPath && entry?.threadId) {
        onThreadId?.(entry.threadId);
        return { threadId: entry.threadId, cached: entry, freshRun: null };
      }
      const created = await startAndPersist();
      if (!created.started) return { abortedOut: created.out };
      return {
        threadId: created.threadId,
        cached: {
          threadId: created.threadId,
          project: projectPath,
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

  // Phase 2: serialize waiting, configure, and send by resolved threadId (release old lock before retrying).
  const explicitOptionsKey = T3_OPTIONS.join(",");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await withT3Lock(`thread:${targetThreadId}`, signal, async () => {
      if (freshRun) {
        const waited = await waitForT3Run(freshRun.threadId, freshRun.runId, {
          signal,
          deadlineMs
        });
        if (!waited.aborted && waited.text) {
          onDelta?.(waited.text);
        }
        return { done: waited };
      }

      const latestCached = isManagedSession ? (loadT3State().sessions[stateSessionKey] || null) : null;
      const needsConfigure = Boolean(
        provider && model && (
          !latestCached ||
          latestCached.threadId !== targetThreadId ||
          latestCached.provider !== provider ||
          latestCached.model !== model ||
          (latestCached.optionsKey ?? "") !== explicitOptionsKey
        )
      );

      if (needsConfigure) {
        const cfgArgs = [...buildT3ModelFlags(provider, model, T3_OPTIONS), "--json", targetThreadId];
        const cfgRes = await execT3("configure", cfgArgs, {
          signal,
          timeoutMs: remainingTimeout(deadlineMs, 15000)
        });
        if (cfgRes.aborted) {
          return { done: { text: "", threadId: targetThreadId, runId: null, aborted: true } };
        }
        if (cfgRes.timedOut) {
          throw makeTimeoutError("t3 thread configure timed out");
        }
        if (cfgRes.code !== 0) {
          if (attempt === 0 && isManagedSession && isMissingThreadError(cfgRes)) {
            return { retryMissing: targetThreadId };
          }
          logT3Diagnostic("configure", cfgRes);
          throw new Error(`t3 thread configure failed (exit ${cfgRes.code ?? "unknown"})`);
        }
      }

      const lastSystemHash = isManagedSession && latestCached?.threadId === targetThreadId
        ? latestCached.lastSystemHash || null
        : null;
      const { prompt, systemHash } = buildT3Prompt(messages, { isNewThread: false, lastSystemHash, isNaviContact });
      const sendRes = await execT3("send", ["--wait", "--json", targetThreadId, "-"], {
        stdinText: prompt,
        signal,
        timeoutMs: remainingTimeout(deadlineMs, T3_TIMEOUT_MS)
      });
      const sendInfo = extractT3RunInfo(sendRes.json);
      if (
        attempt === 0 &&
        !sendRes.aborted &&
        !sendRes.timedOut &&
        sendRes.code !== 0 &&
        !isWaitingForInputResult(sendRes, sendInfo) &&
        isManagedSession &&
        isMissingThreadError(sendRes)
      ) {
        return { retryMissing: targetThreadId };
      }

      const out = await finalizeWaitResult(sendRes, targetThreadId);
      if (!out.aborted && isManagedSession && out.threadId) {
        updateT3State((state) => {
          const prev = state.sessions[stateSessionKey];
          // Never clobber a newer thread created concurrently via X-T3-New-Thread.
          if (prev?.threadId && prev.threadId !== out.threadId) {
            return false;
          }
          state.sessions[stateSessionKey] = {
            threadId: out.threadId,
            project: projectPath,
            provider: provider || prev?.provider || cached?.provider || null,
            model: model || prev?.model || cached?.model || null,
            optionsKey: provider && model ? explicitOptionsKey : (prev?.optionsKey ?? ""),
            lastSystemHash: systemHash ?? prev?.lastSystemHash ?? null,
            updatedAt: new Date().toISOString()
          };
        });
      }
      return { done: out };
    });

    if (outcome.done) return outcome.done;

    if (outcome.retryMissing) {
      const recovered = await withT3Lock(`session:${stateSessionKey}`, signal, async () => {
        const current = loadT3State();
        const entry = current.sessions[stateSessionKey] || null;
        if (entry?.project === projectPath && entry?.threadId && entry.threadId !== outcome.retryMissing) {
          onThreadId?.(entry.threadId);
          return { threadId: entry.threadId, cached: entry, freshRun: null };
        }
        updateT3State((state) => {
          if (state.sessions[stateSessionKey]?.threadId === outcome.retryMissing) {
            delete state.sessions[stateSessionKey];
            return true;
          }
          return false;
        });
        const created = await startAndPersist();
        if (!created.started) return { abortedOut: created.out };
        return {
          threadId: created.threadId,
          cached: { threadId: created.threadId, project: projectPath, provider: provider || null, model: model || null },
          freshRun: { threadId: created.threadId, runId: created.runId }
        };
      });
      if (recovered.abortedOut) return recovered.abortedOut;
      targetThreadId = recovered.threadId;
      cached = recovered.cached;
      freshRun = recovered.freshRun;
    }
  }

  throw new Error("t3 thread retry exhausted");
}

async function dispatchT3Async({
  provider,
  model,
  messages,
  sessionKey,
  explicitThreadId,
  forceNewThread,
  projectPath = T3_PROJECT,
  isNaviContact = true,
  contactName = "P5 Navi",
  signal
}) {
  const fixedId = isNaviContact ? T3_FIXED_THREAD_ID : "";
  if (fixedId && explicitThreadId && explicitThreadId !== fixedId) {
    throw makeHttpError("Requested thread id does not match configured fixed thread", 403);
  }
  if (explicitThreadId && threadProjectCache.get(explicitThreadId) !== projectPath) {
    const check = await verifyThreadInProject(explicitThreadId, projectPath, { signal, timeoutMs: 15000 });
    if (check.aborted) return { aborted: true, threadId: explicitThreadId, runId: null };
    if (!check.ok) {
      throw makeHttpError("Requested thread id does not belong to this contact project", 403);
    }
  }

  const isManagedSession = !explicitThreadId && !fixedId;
  const stateSessionKey = isNaviContact ? sessionKey : `${projectPath}::${sessionKey}`;
  const explicitOptionsKey = T3_OPTIONS.join(",");

  const startAsync = async () => {
    const { prompt, systemHash } = buildT3Prompt(messages, { isNewThread: true, isNaviContact });
    const title = deriveNewThreadTitle(messages, contactName);
    const runStart = (useProvider, useModel, useOptions) => execT3("start", [
      "--title", title,
      "--generate-title",
      ...buildT3ModelFlags(useProvider, useModel, useOptions),
      "--json",
      projectPath,
      "-"
    ], { stdinText: prompt, signal, timeoutMs: 25000 });

    let usedProvider = provider || null;
    let usedModel = model || null;
    let usedOptions = usedProvider && usedModel ? T3_OPTIONS : [];
    let startRes = await runStart(usedProvider, usedModel, usedOptions);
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
        usedOptions = T3_DEFAULT_OPTIONS;
        startRes = await runStart(usedProvider, usedModel, usedOptions);
      }
    }
    if (startRes.aborted) return { aborted: true, threadId: null, runId: null };
    if (startRes.timedOut) throw makeTimeoutError("t3 thread start timed out");
    if (startRes.code !== 0) {
      logT3Diagnostic("async-start", startRes);
      throw new Error(`t3 thread start failed (exit ${startRes.code ?? "unknown"})`);
    }
    const info = extractT3RunInfo(startRes.json);
    if (!info.threadId) {
      logT3Diagnostic("async-start-invalid-json", startRes);
      throw new Error("t3 thread start returned invalid response");
    }
    threadProjectCache.set(info.threadId, projectPath);
    threadConfigCache.set(info.threadId, {
      provider: usedProvider,
      model: usedModel,
      optionsKey: usedOptions.join(","),
      lastSystemHash: systemHash
    });
    if (isManagedSession) {
      updateT3State((state) => {
        state.sessions[stateSessionKey] = {
          threadId: info.threadId,
          project: projectPath,
          provider: usedProvider,
          model: usedModel,
          optionsKey: usedOptions.join(","),
          lastSystemHash: systemHash,
          updatedAt: new Date().toISOString()
        };
      });
    }
    return { aborted: false, threadId: info.threadId, runId: info.runId || null };
  };

  let targetThreadId = "";
  let cachedEntry = null;
  if (explicitThreadId) {
    targetThreadId = explicitThreadId;
  } else if (fixedId) {
    targetThreadId = fixedId;
  } else {
    const resolved = await withT3Lock(`session:${stateSessionKey}`, signal, async () => {
      const current = loadT3State();
      const entry = current.sessions[stateSessionKey] || null;
      if (!forceNewThread && entry?.project === projectPath && entry?.threadId) {
        return { threadId: entry.threadId, cached: entry, started: null };
      }
      const created = await startAsync();
      return { threadId: created.threadId, cached: null, started: created };
    });
    if (resolved.started) return resolved.started;
    targetThreadId = resolved.threadId;
    cachedEntry = resolved.cached;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await withT3Lock(`thread:${targetThreadId}`, signal, async () => {
      const memCfg = threadConfigCache.get(targetThreadId) || null;
      const latestCached = memCfg || (isManagedSession ? (loadT3State().sessions[stateSessionKey] || null) : null);
      const needsConfigure = Boolean(
        provider && model && (
          !latestCached ||
          latestCached.provider !== provider ||
          latestCached.model !== model ||
          (latestCached.optionsKey ?? "") !== explicitOptionsKey
        )
      );
      if (needsConfigure) {
        const cfgArgs = [...buildT3ModelFlags(provider, model, T3_OPTIONS), "--json", targetThreadId];
        const cfgRes = await execT3("configure", cfgArgs, { signal, timeoutMs: 15000 });
        if (cfgRes.aborted) return { done: { aborted: true, threadId: targetThreadId, runId: null } };
        if (cfgRes.timedOut) throw makeTimeoutError("t3 thread configure timed out");
        if (cfgRes.code !== 0) {
          if (attempt === 0 && isManagedSession && isMissingThreadError(cfgRes)) {
            return { retryMissing: targetThreadId };
          }
          logT3Diagnostic("async-configure", cfgRes);
          throw new Error(`t3 thread configure failed (exit ${cfgRes.code ?? "unknown"})`);
        }
      }

      const lastSystemHash = latestCached?.lastSystemHash || null;
      const { prompt, systemHash } = buildT3Prompt(messages, { isNewThread: false, lastSystemHash, isNaviContact });
      const sendRes = await execT3("send", ["--json", targetThreadId, "-"], {
        stdinText: prompt,
        signal,
        timeoutMs: 25000
      });
      if (sendRes.aborted) return { done: { aborted: true, threadId: targetThreadId, runId: null } };
      if (sendRes.timedOut) throw makeTimeoutError("t3 thread send timed out");
      if (sendRes.code !== 0) {
        if (attempt === 0 && isManagedSession && isMissingThreadError(sendRes)) {
          return { retryMissing: targetThreadId };
        }
        logT3Diagnostic("async-send", sendRes);
        throw new Error(`t3 thread send failed (exit ${sendRes.code ?? "unknown"})`);
      }

      const info = extractT3RunInfo(sendRes.json);
      const resolvedId = info.threadId || targetThreadId;
      const nextCfg = {
        provider: provider || latestCached?.provider || cachedEntry?.provider || null,
        model: model || latestCached?.model || cachedEntry?.model || null,
        optionsKey: provider && model ? explicitOptionsKey : (latestCached?.optionsKey ?? ""),
        lastSystemHash: systemHash ?? lastSystemHash ?? null
      };
      threadProjectCache.set(resolvedId, projectPath);
      threadConfigCache.set(resolvedId, nextCfg);
      if (isManagedSession) {
        updateT3State((state) => {
          const prev = state.sessions[stateSessionKey];
          if (prev?.threadId && prev.threadId !== resolvedId) return false;
          state.sessions[stateSessionKey] = {
            threadId: resolvedId,
            project: projectPath,
            ...nextCfg,
            updatedAt: new Date().toISOString()
          };
        });
      }
      return { done: { aborted: false, threadId: resolvedId, runId: info.runId || null } };
    });

    if (outcome.done) return outcome.done;
    if (outcome.retryMissing) {
      const recovered = await withT3Lock(`session:${stateSessionKey}`, signal, async () => {
        const current = loadT3State();
        const entry = current.sessions[stateSessionKey] || null;
        if (entry?.project === projectPath && entry?.threadId && entry.threadId !== outcome.retryMissing) {
          return { threadId: entry.threadId, cached: entry, started: null };
        }
        updateT3State((state) => {
          if (state.sessions[stateSessionKey]?.threadId === outcome.retryMissing) {
            delete state.sessions[stateSessionKey];
            return true;
          }
          return false;
        });
        const created = await startAsync();
        return { threadId: created.threadId, cached: null, started: created };
      });
      if (recovered.started) return recovered.started;
      targetThreadId = recovered.threadId;
      cachedEntry = recovered.cached;
      continue;
    }
  }
  throw new Error("t3 async dispatch retry exhausted");
}

function canWrite(res) {
  return !res.writableEnded && !res.destroyed;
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

  const sendJson = (statusCode, payload) => {
    if (!canWrite(res)) return;
    res.writeHead(statusCode, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  };

  const t3Route = url.pathname.replace(/^\/v1(?=\/t3(?:\/|$))/, "");
  if (t3Route === "/t3" || t3Route.startsWith("/t3/")) {
    if (!T3_ENABLED) {
      sendJson(400, { error: { message: "t3 backend is disabled on this bridge" } });
      return;
    }
    const ac = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    try {
      // 1. Contacts CRUD
      if (req.method === "GET" && t3Route === "/t3/contacts") {
        sendJson(200, {
          environment: { id: "local", name: BRIDGE_ENV_NAME, platform: process.platform },
          models: T3_MODELS.map((m) => m.id),
          browseRoots: T3_BROWSE_ROOTS,
          contacts: loadContacts()
        });
        return;
      }

      if (req.method === "POST" && t3Route === "/t3/contacts") {
        const body = await readJsonBody(req);
        const name = String(body?.name || "").trim().slice(0, 24);
        if (!name) {
          sendJson(400, { error: { message: "请填写好友昵称" } });
          return;
        }
        const avatar = isValidAvatarId(body?.avatar) ? body.avatar : "makoto";
        const model = normalizeContactModel(body?.model || "t3/default");
        if (!model) {
          sendJson(400, { error: { message: "Invalid t3 model" } });
          return;
        }
        const rawProjectPath = String(body?.projectPath || "").trim();
        if (!rawProjectPath) {
          sendJson(400, { error: { message: "请选择或填写项目目录" } });
          return;
        }
        const projectPath = resolveSafeBrowsePath(rawProjectPath, { mustExist: true });
        const subtitle = String(body?.subtitle || path.basename(projectPath)).trim().slice(0, 40);
        const reg = await ensureT3ProjectRegistered(projectPath, name, { signal: ac.signal });
        if (reg.aborted) return;

        const created = {
          id: `ct-${crypto.randomBytes(6).toString("hex")}`,
          name,
          subtitle,
          avatar,
          environmentId: "local",
          projectPath,
          model,
          updatedAt: new Date().toISOString()
        };
        const contacts = updateContactsDoc((doc) => {
          doc.contacts.push(created);
        });
        sendJson(201, {
          ok: true,
          contact: contacts.find((c) => c.id === created.id) || created,
          contacts
        });
        return;
      }

      const contactMatch = t3Route.match(/^\/t3\/contacts\/([^/]+)$/);
      if (contactMatch) {
        let cid;
        try {
          cid = validateSafeId(decodeURIComponent(contactMatch[1]), "contact id");
        } catch (err) {
          sendJson(400, { error: { message: err.message } });
          return;
        }
        if (req.method === "DELETE") {
          if (cid === "futaba") {
            sendJson(400, { error: { message: "Built-in Futaba contact cannot be deleted" } });
            return;
          }
          let found = false;
          const contacts = updateContactsDoc((doc) => {
            const next = doc.contacts.filter((c) => c?.id !== cid);
            found = next.length !== doc.contacts.length;
            if (!found) return false;
            doc.contacts = next;
          });
          if (!found) {
            sendJson(404, { error: { message: "Contact not found" } });
            return;
          }
          sendJson(200, { ok: true, contacts });
          return;
        }
        if (req.method === "PATCH") {
          const body = await readJsonBody(req);
          const patch = {};
          if (body?.name !== undefined) {
            const n = String(body.name || "").trim().slice(0, 24);
            if (!n) {
              sendJson(400, { error: { message: "请填写好友昵称" } });
              return;
            }
            patch.name = n;
          }
          if (body?.subtitle !== undefined) {
            patch.subtitle = String(body.subtitle || "").trim().slice(0, 40);
          }
          if (body?.avatar !== undefined) {
            if (!isValidAvatarId(body.avatar)) {
              sendJson(400, { error: { message: "Invalid avatar id" } });
              return;
            }
            patch.avatar = body.avatar;
          }
          if (body?.model !== undefined) {
            const m = normalizeContactModel(body.model);
            if (!m) {
              sendJson(400, { error: { message: "Invalid t3 model" } });
              return;
            }
            patch.model = m;
          }
          if (cid !== "futaba" && body?.projectPath !== undefined) {
            const rawProjectPath = String(body.projectPath || "").trim();
            if (!rawProjectPath) {
              sendJson(400, { error: { message: "请选择或填写项目目录" } });
              return;
            }
            const p = resolveSafeBrowsePath(rawProjectPath, { mustExist: true });
            const reg = await ensureT3ProjectRegistered(p, patch.name || path.basename(p), { signal: ac.signal });
            if (reg.aborted) return;
            patch.projectPath = p;
          }
          patch.updatedAt = new Date().toISOString();

          let found = cid === "futaba";
          const contacts = updateContactsDoc((doc) => {
            if (cid === "futaba") {
              doc.futaba = { ...(doc.futaba || {}), ...patch };
              return true;
            }
            const idx = doc.contacts.findIndex((c) => c?.id === cid);
            if (idx === -1) return false;
            found = true;
            doc.contacts[idx] = { ...doc.contacts[idx], ...patch };
            return true;
          });
          if (!found) {
            sendJson(404, { error: { message: "Contact not found" } });
            return;
          }
          sendJson(200, {
            ok: true,
            contact: contacts.find((c) => c.id === cid),
            contacts
          });
          return;
        }
      }

      // 2. Safe Directory Browser
      if (req.method === "GET" && t3Route === "/t3/fs") {
        sendJson(200, listDirectorySafe(url.searchParams.get("path") || ""));
        return;
      }
      if (req.method === "POST" && t3Route === "/t3/fs/mkdir") {
        const body = await readJsonBody(req);
        const createdPath = mkdirSafe(body?.parentPath, body?.name);
        sendJson(201, { ok: true, path: createdPath });
        return;
      }

      // 3. Real T3 Threads Sync
      if (req.method === "GET" && t3Route === "/t3/threads") {
        const rawCid = url.searchParams.get("contactId") || "";
        const cid = rawCid ? validateSafeId(rawCid, "contact id") : "";
        const contact = getContactById(cid);
        if (!contact) {
          sendJson(404, { error: { message: "Contact not found" } });
          return;
        }
        const listRes = await execT3("list", ["--project", contact.projectPath, "--json"], {
          signal: ac.signal,
          timeoutMs: 15000
        });
        if (listRes.aborted) return;
        if (listRes.timedOut) throw makeTimeoutError("t3 thread list timed out");
        if (listRes.code !== 0 || !Array.isArray(listRes.json)) {
          logT3Diagnostic("threads-list", listRes);
          throw new Error("t3 thread list failed");
        }
        rememberProjectIdFromThreads(contact.projectPath, listRes.json);
        const hiddenIds = loadHiddenThreadIds();
        const visibleThreads = listRes.json.filter((t) => {
          if (!t || typeof t !== "object") return false;
          if (t.settled === true) return false;
          const tid = String(t.threadId || "").trim();
          return Boolean(tid) && !hiddenIds.has(tid);
        });
        sendJson(200, {
          contactId: contact.id,
          projectPath: contact.projectPath,
          threads: visibleThreads.map(normalizeThreadSummary)
        });
        return;
      }

      const threadMatch = t3Route.match(/^\/t3\/threads\/([^/]+)$/);
      if (req.method === "DELETE" && threadMatch) {
        let threadId;
        try {
          threadId = validateSafeId(decodeURIComponent(threadMatch[1]), "t3 thread id");
        } catch {
          sendJson(400, { error: { message: "Invalid t3 thread id" } });
          return;
        }
        const rawCid = url.searchParams.get("contactId") || "";
        const cid = rawCid ? validateSafeId(rawCid, "contact id") : "";
        const contact = getContactById(cid);
        if (!contact) {
          sendJson(404, { error: { message: "Contact not found" } });
          return;
        }
        const knownProject = threadProjectCache.get(threadId);
        let verified = knownProject === contact.projectPath;
        if (!verified) {
          const check = await verifyThreadInProject(threadId, contact.projectPath, {
            signal: ac.signal,
            timeoutMs: 15000
          });
          if (check.aborted) return;
          verified = check.ok;
        }
        if (!verified) {
          sendJson(403, { error: { message: "Requested thread id does not belong to this contact project" } });
          return;
        }
        hideT3ThreadId(threadId);
        sendJson(200, { ok: true, contactId: contact.id, threadId, hidden: true });
        return;
      }

      if (req.method === "GET" && threadMatch) {
        let threadId;
        try {
          threadId = validateSafeId(decodeURIComponent(threadMatch[1]), "t3 thread id");
        } catch {
          sendJson(400, { error: { message: "Invalid t3 thread id" } });
          return;
        }
        const rawCid = url.searchParams.get("contactId") || "";
        const cid = rawCid ? validateSafeId(rawCid, "contact id") : "";
        const contact = getContactById(cid);
        if (!contact) {
          sendJson(404, { error: { message: "Contact not found" } });
          return;
        }
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("messages") || 50) || 50));
        const cachedProjectId = projectIdCache.get(contact.projectPath) || null;
        let showRes;
        let verified = false;

        if (cachedProjectId) {
          showRes = await execT3("show", ["--messages", String(limit), "--json", threadId], {
            signal: ac.signal,
            timeoutMs: 15000
          });
          if (showRes.aborted) return;
          if (showRes.timedOut) throw makeTimeoutError("t3 thread show timed out");
          if (showRes.code !== 0 || !showRes.json || typeof showRes.json !== "object") {
            logT3Diagnostic("threads-show", showRes);
            throw new Error("t3 thread show failed");
          }
          if (showRes.json?.thread?.projectId === cachedProjectId) {
            verified = true;
          } else {
            const check = await verifyThreadInProject(threadId, contact.projectPath, {
              signal: ac.signal,
              timeoutMs: 15000
            });
            if (check.aborted) return;
            verified = check.ok;
          }
        } else {
          const [check, fetched] = await Promise.all([
            verifyThreadInProject(threadId, contact.projectPath, { signal: ac.signal, timeoutMs: 15000 }),
            execT3("show", ["--messages", String(limit), "--json", threadId], { signal: ac.signal, timeoutMs: 15000 })
          ]);
          if (check.aborted || fetched.aborted) return;
          verified = check.ok;
          showRes = fetched;
        }

        if (!verified) {
          sendJson(403, { error: { message: "Requested thread id does not belong to this contact project" } });
          return;
        }
        if (showRes.timedOut) throw makeTimeoutError("t3 thread show timed out");
        if (showRes.code !== 0 || !showRes.json || typeof showRes.json !== "object") {
          logT3Diagnostic("threads-show", showRes);
          throw new Error("t3 thread show failed");
        }
        const data = showRes.json;
        sendJson(200, {
          contactId: contact.id,
          thread: data.thread ? normalizeThreadSummary(data.thread) : null,
          messages: Array.isArray(data.messages) ? data.messages : [],
          error: data.error ? redactDiagnostic(String(data.error)) : null
        });
        return;
      }

      // 4. Async Fire-and-Return Dispatch (zero HTTP wait timeout for long runs)
      if (req.method === "POST" && t3Route === "/t3/send") {
        const body = await readJsonBody(req);
        const cid = body?.contactId ? validateSafeId(body.contactId, "contact id") : "";
        const contact = getContactById(cid);
        if (!contact) {
          sendJson(404, { error: { message: "Contact not found" } });
          return;
        }
        const explicitThreadId = body?.threadId ? validateSafeId(body.threadId, "t3 thread id") : "";
        const rawModel = String(body?.model || contact.model || DEFAULT_MODEL).trim();
        const parsed = parseBackendModel(rawModel);
        if (parsed.backend !== "t3" || parsed.invalid) {
          sendJson(400, { error: { message: "Invalid t3 model" } });
          return;
        }
        const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
        if (rawMessages.length === 0) {
          sendJson(400, { error: { message: "messages must be a non-empty array" } });
          return;
        }
        const sysPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";
        const fullMessages = sysPrompt && rawMessages[0]?.role !== "system"
          ? [{ role: "system", content: sysPrompt }, ...rawMessages]
          : rawMessages;
        const sessionKey = sanitizeSessionKey(body?.sessionId || getHeaderString(req, "x-navi-session"));
        const forceNewThread = body?.newThread === true;

        const t0 = Date.now();
        console.log(`[navi-bridge] async t3/send contact=${contact.id} model=${parsed.displayModel} thread=${explicitThreadId || "auto"} messages=${fullMessages.length}`);
        const dispatched = await dispatchT3Async({
          provider: parsed.provider,
          model: parsed.model,
          messages: fullMessages,
          sessionKey,
          explicitThreadId,
          forceNewThread,
          projectPath: contact.projectPath,
          isNaviContact: contact.isNavi,
          contactName: contact.name,
          signal: ac.signal
        });
        if (dispatched.aborted) return;
        console.log(`[navi-bridge] async queued ${Date.now() - t0}ms thread=${dispatched.threadId} run=${dispatched.runId || "none"}`);
        sendJson(200, {
          ok: true,
          contactId: contact.id,
          threadId: dispatched.threadId,
          runId: dispatched.runId,
          status: "running",
          model: parsed.displayModel
        });
        return;
      }

      // 5. Project & Global Skills Discovery (for SNS `/` skill picker)
      if (req.method === "GET" && t3Route === "/t3/skills") {
        const rawCid = url.searchParams.get("contactId") || "";
        const cid = rawCid ? validateSafeId(rawCid, "contact id") : "";
        const contact = getContactById(cid);
        if (!contact) {
          sendJson(404, { error: { message: "Contact not found" } });
          return;
        }
        sendJson(200, {
          contactId: contact.id,
          skills: listSkillsForProject(contact.projectPath)
        });
        return;
      }

      // 6. Futaba Daily Mission Brush Banner (shown on Today tab)
      if (req.method === "GET" && t3Route === "/t3/daily-mission") {
        sendJson(200, { ok: true, mission: loadDailyMission() });
        return;
      }
      if (req.method === "PUT" && t3Route === "/t3/daily-mission") {
        const body = await readJsonBody(req);
        const saved = saveDailyMission(body);
        sendJson(200, { ok: true, mission: saved });
        return;
      }

      sendJson(404, { error: { message: "Not found" } });
      return;
    } catch (err) {
      if (err?.name === "AbortError" || !canWrite(res)) return;
      const safeMsg = redactDiagnostic(err.message) || "t3 request failed";
      const statusCode = err.statusCode || (err.code === "ETIMEDOUT" ? 504 : (err.message?.startsWith("Invalid ") ? 400 : 502));
      console.error(`[navi-bridge] t3 api error ${t3Route}:`, safeMsg);
      sendJson(statusCode, { error: { message: safeMsg } });
      return;
    }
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
    const ephemeralHeader = getHeaderString(req, "x-navi-ephemeral").trim().toLowerCase();
    const isEphemeral = body.ephemeral === true || ephemeralHeader === "1" || ephemeralHeader === "true";
    let { backend, model } = parsed;

    if (parsed.invalid) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: parsed.invalid } }));
      return;
    }

    if (isEphemeral && backend === "t3") {
      const fastRoute = resolveEphemeralRoute(parsed);
      if (fastRoute) {
        backend = fastRoute.backend;
        model = fastRoute.model;
      }
    } else if (T3_ONLY && backend !== "t3") {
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
      let explicitThreadId = "";
      let contactId = "";
      try {
        explicitThreadId = validateSafeId(body.t3_thread_id || getHeaderString(req, "x-t3-thread-id"), "t3 thread id");
        contactId = validateSafeId(body.t3_contact_id || getHeaderString(req, "x-t3-contact-id"), "t3 contact id");
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: err.message } }));
        return;
      }
      const contact = getContactById(contactId);
      if (!contact) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Contact not found" } }));
        return;
      }
      const newThreadHeader = getHeaderString(req, "x-t3-new-thread").trim().toLowerCase();
      t3Options = {
        provider: parsed.provider,
        model: parsed.model,
        explicitThreadId,
        projectPath: contact.projectPath,
        isNaviContact: contact.isNavi,
        contactName: contact.name,
        sessionKey: sanitizeSessionKey(getHeaderString(req, "x-navi-session") || body.user),
        forceNewThread: body.t3_new_thread === true || newThreadHeader === "1" || newThreadHeader === "true"
      };
    }

    const stream = Boolean(body.stream);
    const prompt = backend === "t3" ? "" : buildCliPrompt(body.messages);
    const completionId = "chatcmpl-" + crypto.randomBytes(10).toString("hex");
    const ac = new AbortController();
    let heartbeat = null;
    const stopHeartbeat = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
    };

    res.on("close", () => {
      stopHeartbeat();
      if (!res.writableEnded) ac.abort();
    });

    const deadlineMs = Date.now() + T3_TIMEOUT_MS;
    if (backend === "t3") {
      try {
        const pf = await preflightT3(t3Options, ac.signal, deadlineMs);
        if (pf.aborted || !canWrite(res)) return;
      } catch (err) {
        if (err?.name === "AbortError" || !canWrite(res)) return;
        const safeMsg = redactDiagnostic(err.message) || "t3 preflight failed";
        console.error(`[navi-bridge] preflight error ${parsed.displayModel}:`, safeMsg);
        const statusCode = err.statusCode || (err.code === "ETIMEDOUT" ? 504 : 502);
        res.writeHead(statusCode, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: safeMsg } }));
        return;
      }
    }

    const runBackend = ({ onDelta, onThinking, onThreadId }) => {
      if (backend === "t3") {
        return runT3({
          ...t3Options,
          messages: body.messages,
          deadlineMs,
          skipPreflight: true,
          signal: ac.signal,
          onDelta,
          onThreadId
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

      heartbeat = setInterval(() => {
        if (canWrite(res)) {
          res.write(": keepalive\n\n");
        } else {
          stopHeartbeat();
        }
      }, 5000);

      try {
        let emittedTid = null;
        const out = await runBackend({
          onThreadId: (tid) => {
            if (isEphemeral && tid) {
              hideT3ThreadId(tid);
              return;
            }
            if (tid && tid !== emittedTid && canWrite(res)) {
              emittedTid = tid;
              res.write(makeSseChunk(completionId, rawModel, {}, null, { t3_thread_id: tid }));
            }
          },
          onThinking: (chunk) => {
            if (canWrite(res)) {
              res.write(makeSseChunk(completionId, rawModel, { reasoning_content: chunk }));
            }
          },
          onDelta: (chunk) => {
            if (canWrite(res)) {
              res.write(makeSseChunk(completionId, rawModel, { content: chunk }));
            }
          }
        });
        if (canWrite(res) && !out.aborted) {
          const stopExtra = backend === "t3" && out.threadId ? { t3_thread_id: out.threadId } : null;
          res.write(makeSseChunk(completionId, rawModel, {}, "stop", stopExtra));
          res.write("data: [DONE]\n\n");
          res.end();
        }
        console.log(`[navi-bridge] done ${routeLabel} ${Date.now() - t0}ms chars=${out.text.length}${out.aborted ? " aborted=true" : ""}`);
      } catch (err) {
        if (err?.name === "AbortError" || !canWrite(res)) return;
        const safeMsg = redactDiagnostic(err.message) || "Local bridge error";
        console.error(`[navi-bridge] error ${routeLabel}:`, safeMsg);
        res.write(`data: ${JSON.stringify({ error: { message: safeMsg } })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      } finally {
        stopHeartbeat();
      }
      return;
    }

    try {
      const out = await runBackend({});
      if (out.aborted || !canWrite(res)) return;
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
      if (err?.name === "AbortError" || !canWrite(res)) return;
      const safeMsg = redactDiagnostic(err.message) || "Local bridge error";
      console.error(`[navi-bridge] error ${routeLabel}:`, safeMsg);
      const statusCode = err.statusCode || (err.code === "ETIMEDOUT" ? 504 : 502);
      res.writeHead(statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: safeMsg } }));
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

server.requestTimeout = MAX_TIMER_MS + 30000;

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
