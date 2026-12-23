#!/usr/bin/env node
/**
 * Zero-dependency thin CLI wrapper over P5 Phone's remote stateless /mcp endpoint.
 * Keeps agent context tiny (~200 tokens in AGENTS.md vs ~3,800 tokens for eager MCP tools)
 * while reading/writing the exact same SQLite database as ChatGPT Dots and iPhone.
 *
 * Token lookup: NAVI_AGENT_MCP_TOKEN env or ~/.config/p5-navi/agent_token (0600).
 * Origin lookup: NAVI_ORIGIN env or ~/.config/p5-navi/origin or https://navi.shadowmistress.me.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_ORIGIN = "https://navi.shadowmistress.me";
const CONFIG_DIR = path.join(os.homedir(), ".config", "p5-navi");
const TOKEN_FILE = path.join(CONFIG_DIR, "agent_token");
const ORIGIN_FILE = path.join(CONFIG_DIR, "origin");
const TIMEOUT_MS = Math.max(3000, Number(process.env.NAVI_CLI_TIMEOUT_MS || 15000) || 15000);

function usage() {
  return [
    "Usage: p5-navi <command> [args]",
    "",
    "Commands:",
    "  tools [name]                 List compact tool index, or show inputSchema for one tool",
    "  context                      Call get_navi_context (full snapshot)",
    "  today                        Call get_today (Beijing date + schedule + slots)",
    "  mission [flags]              Read or set Today ink-brush mission (--main/--sub/--date/--pin/--clear)",
    "  schedule [YYYY-MM-DD] [days] Call get_schedule (1-14 days)",
    "  quests [--all]               Call list_quests (include archived with --all)",
    "  palaces                      Call list_palaces (exam/DDL countdowns)",
    "  stats [days]                 Call get_stats_and_logs",
    "  reminders                    Call list_reminders",
    "  locations                    Call list_locations",
    "  call <tool> [json | -]       Call any of the 23 tools (use - to read JSON args from stdin)",
    "  help                         Show this help"
  ].join("\n");
}

function readTrimmedFile(filePath) {
  try {
    if (fs.existsSync(filePath)) return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    // Ignore unreadable optional files.
  }
  return "";
}

function loadOrigin() {
  const raw = (process.env.NAVI_ORIGIN || readTrimmedFile(ORIGIN_FILE) || DEFAULT_ORIGIN).trim().replace(/\/+$/, "");
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Invalid NAVI_ORIGIN URL");
  }
  const isLoopbackHttp = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (u.protocol !== "https:" && !isLoopbackHttp) {
    throw new Error("NAVI_ORIGIN must use https:// (or loopback http:// for local tests)");
  }
  return u.origin;
}

function loadToken() {
  const tok = (process.env.NAVI_AGENT_MCP_TOKEN || readTrimmedFile(TOKEN_FILE)).trim();
  if (tok.length < 32) {
    throw new Error(`Missing agent MCP token (set NAVI_AGENT_MCP_TOKEN or write ${TOKEN_FILE})`);
  }
  return tok;
}

function redact(text, token) {
  let out = String(text || "");
  if (token && token.length >= 8) {
    out = out.split(token).join("[REDACTED]");
  }
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
}

async function rpc(origin, token, method, params = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${origin}/mcp`);
    }
    const payload = parseMcpBody(text);
    if (payload.error) {
      throw new Error(`MCP error: ${redact(payload.error.message || JSON.stringify(payload.error), token)}`);
    }
    return payload.result;
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`Request timed out after ${TIMEOUT_MS}ms`);
    }
    throw new Error(redact(err?.message || String(err), token));
  } finally {
    clearTimeout(timer);
  }
}

function parseMcpBody(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) throw new Error("Empty response from /mcp");
  try {
    return JSON.parse(trimmed);
  } catch {
    const line = trimmed.split(/\r?\n/).find((l) => l.startsWith("data:"));
    if (line) return JSON.parse(line.slice(5).trim());
    throw new Error("Invalid JSON response from /mcp");
  }
}

function formatResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textParts = content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text);
  if (textParts.length === 1) {
    try {
      return JSON.stringify(JSON.parse(textParts[0]), null, 2);
    } catch {
      return textParts[0];
    }
  }
  if (textParts.length > 1) return textParts.join("\n");
  return JSON.stringify(result, null, 2);
}

function parseJsonArg(raw) {
  if (raw === undefined || raw === "") return {};
  const src = raw === "-" ? fs.readFileSync(0, "utf8") : raw;
  const trimmed = src.trim();
  if (!trimmed) return {};
  const parsed = JSON.parse(trimmed);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Tool arguments must be a JSON object");
  }
  return parsed;
}

function firstSentence(desc) {
  const clean = String(desc || "").replace(/\s+/g, " ").trim();
  const idx = clean.indexOf(". ");
  const short = idx !== -1 ? clean.slice(0, idx + 1) : clean;
  return short.length > 120 ? short.slice(0, 117) + "..." : short;
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(usage());
    return;
  }

  const origin = loadOrigin();
  const token = loadToken();

  if (cmd === "tools") {
    const result = await rpc(origin, token, "tools/list", {});
    const tools = Array.isArray(result?.tools) ? result.tools : [];
    const targetName = rest[0];
    if (targetName) {
      const found = tools.find((t) => t.name === targetName);
      if (!found) throw new Error(`Unknown tool: ${targetName}`);
      console.log(JSON.stringify({
        name: found.name,
        description: found.description,
        inputSchema: found.inputSchema
      }, null, 2));
      return;
    }
    for (const t of tools) {
      console.log(`${t.name}: ${firstSentence(t.description)}`);
    }
    return;
  }

  let toolName = "";
  let toolArgs = {};

  switch (cmd) {
    case "context":
      toolName = "get_navi_context";
      break;
    case "today":
      toolName = "get_today";
      break;
    case "mission": {
      if (rest.length === 0) {
        toolName = "get_daily_mission";
      } else {
        toolName = "set_daily_mission";
        toolArgs = { source: "cli" };
        for (let i = 0; i < rest.length; i++) {
          const a = rest[i];
          if (a === "--main" && rest[i + 1] !== undefined) toolArgs.main = rest[++i];
          else if (a === "--sub" && rest[i + 1] !== undefined) toolArgs.sub = rest[++i];
          else if (a === "--date" && rest[i + 1] !== undefined) toolArgs.dateKey = rest[++i];
          else if (a === "--ttl" && rest[i + 1] !== undefined) toolArgs.ttlHours = Number(rest[++i]);
          else if (a === "--source" && rest[i + 1] !== undefined) toolArgs.source = rest[++i];
          else if (a === "--pin") toolArgs.pin = true;
          else if (a === "--clear") toolArgs.clear = true;
          else if (a === "--clear-main") toolArgs.clearMain = true;
          else if (a === "--clear-sub") toolArgs.clearSub = true;
          else throw new Error(`Unknown mission flag: ${a}`);
        }
      }
      break;
    }
    case "schedule": {
      toolName = "get_schedule";
      if (rest[0]) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(rest[0])) {
          toolArgs.date = rest[0];
          if (rest[1]) toolArgs.days = Number(rest[1]);
        } else if (/^\d+$/.test(rest[0])) {
          toolArgs.days = Number(rest[0]);
        } else {
          throw new Error("Usage: p5-navi schedule [YYYY-MM-DD] [days]");
        }
      }
      break;
    }
    case "quests":
      toolName = "list_quests";
      if (rest.includes("--all")) toolArgs.includeArchived = true;
      break;
    case "palaces":
      toolName = "list_palaces";
      break;
    case "stats":
      toolName = "get_stats_and_logs";
      if (rest[0]) toolArgs.days = Number(rest[0]);
      break;
    case "reminders":
      toolName = "list_reminders";
      break;
    case "locations":
      toolName = "list_locations";
      break;
    case "call":
      toolName = rest[0] || "";
      if (!toolName || !/^[a-z0-9_]+$/i.test(toolName)) {
        throw new Error("Usage: p5-navi call <tool_name> [json_args | -]");
      }
      toolArgs = parseJsonArg(rest[1]);
      break;
    default:
      throw new Error(`Unknown command: ${cmd}\n\n${usage()}`);
  }

  const result = await rpc(origin, token, "tools/call", { name: toolName, arguments: toolArgs });
  console.log(formatResult(result));
  if (result?.isError) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
