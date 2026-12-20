#!/usr/bin/env bash
set -euo pipefail

# Install P5 Navi Local Bridge (T3-only loopback mode) as a macOS LaunchAgent.
# Listens ONLY on 127.0.0.1:${NAVI_BRIDGE_PORT:-8790} and defaults to t3/default.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_JS="${SCRIPT_DIR}/server.mjs"
LABEL="com.p5phone.navi-bridge"
PORT="${NAVI_BRIDGE_PORT:-8790}"
T3_PROJECT="${NAVI_BRIDGE_T3_PROJECT:-${HOME}/p5-navi-workspace}"
T3_DEFAULT_PROVIDER="${NAVI_BRIDGE_T3_DEFAULT_PROVIDER-antigravity}"
T3_DEFAULT_MODEL="${NAVI_BRIDGE_T3_DEFAULT_MODEL-gemini-helium}"
T3_DEFAULT_OPTIONS="${NAVI_BRIDGE_T3_DEFAULT_OPTIONS-thought_level=medium}"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
T3_BIN="${T3_BIN:-}"

if [[ -z "${T3_BIN}" ]]; then
  if [[ -x "${HOME}/.local/bin/t3" ]]; then
    T3_BIN="${HOME}/.local/bin/t3"
  else
    T3_BIN="$(command -v t3 || true)"
  fi
fi

if [[ -z "${NODE_BIN}" || ! -x "${NODE_BIN}" ]]; then
  echo "ERROR: node executable not found. Set NODE_BIN or add node to PATH." >&2
  exit 1
fi
if [[ -z "${T3_BIN}" || ! -x "${T3_BIN}" ]]; then
  echo "ERROR: t3 executable not found. Set T3_BIN or install t3 CLI." >&2
  exit 1
fi
if [[ ! -f "${SERVER_JS}" ]]; then
  echo "ERROR: server script not found at ${SERVER_JS}" >&2
  exit 1
fi
if [[ ! -d "${T3_PROJECT}" ]]; then
  echo "ERROR: T3 project directory not found at ${T3_PROJECT}" >&2
  exit 1
fi

if ! [[ "${PORT}" =~ ^[0-9]+$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "ERROR: invalid NAVI_BRIDGE_PORT=${PORT}" >&2
  exit 1
fi

LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
LOGS_DIR="${HOME}/Library/Logs"
PLIST_PATH="${LAUNCH_AGENTS_DIR}/${LABEL}.plist"
OUT_LOG="${LOGS_DIR}/p5-navi-bridge.log"
ERR_LOG="${LOGS_DIR}/p5-navi-bridge.err.log"
NODE_DIR="$(dirname "${NODE_BIN}")"
LAUNCH_PATH="${NODE_DIR}:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

mkdir -p "${LAUNCH_AGENTS_DIR}" "${LOGS_DIR}"

xml_escape() {
  local s="$1"
  s="${s//&/&amp;}"
  s="${s//</&lt;}"
  s="${s//>/&gt;}"
  s="${s//\"/&quot;}"
  printf '%s' "$s"
}

DEFAULT_MODEL_PLIST=""
if [[ -n "${T3_DEFAULT_PROVIDER}" && -n "${T3_DEFAULT_MODEL}" ]]; then
  DEFAULT_MODEL_PLIST="    <key>NAVI_BRIDGE_T3_DEFAULT_PROVIDER</key>
    <string>$(xml_escape "${T3_DEFAULT_PROVIDER}")</string>
    <key>NAVI_BRIDGE_T3_DEFAULT_MODEL</key>
    <string>$(xml_escape "${T3_DEFAULT_MODEL}")</string>"
  if [[ -n "${T3_DEFAULT_OPTIONS}" ]]; then
    DEFAULT_MODEL_PLIST="${DEFAULT_MODEL_PLIST}
    <key>NAVI_BRIDGE_T3_DEFAULT_OPTIONS</key>
    <string>$(xml_escape "${T3_DEFAULT_OPTIONS}")</string>"
  fi
fi

cat > "${PLIST_PATH}" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$(xml_escape "${LABEL}")</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "${NODE_BIN}")</string>
    <string>$(xml_escape "${SERVER_JS}")</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml_escape "${SCRIPT_DIR}")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$(xml_escape "${HOME}")</string>
    <key>PATH</key>
    <string>$(xml_escape "${LAUNCH_PATH}")</string>
    <key>NAVI_BRIDGE_HOST</key>
    <string>127.0.0.1</string>
    <key>NAVI_BRIDGE_PORT</key>
    <string>$(xml_escape "${PORT}")</string>
    <key>NAVI_BRIDGE_ONLY_T3</key>
    <string>1</string>
    <key>NAVI_BRIDGE_T3_ENABLED</key>
    <string>1</string>
    <key>NAVI_BRIDGE_DEFAULT_MODEL</key>
    <string>t3/default</string>
${DEFAULT_MODEL_PLIST}
    <key>NAVI_BRIDGE_T3_PROJECT</key>
    <string>$(xml_escape "${T3_PROJECT}")</string>
    <key>T3_BIN</key>
    <string>$(xml_escape "${T3_BIN}")</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>$(xml_escape "${OUT_LOG}")</string>
  <key>StandardErrorPath</key>
  <string>$(xml_escape "${ERR_LOG}")</string>
</dict>
</plist>
EOF
chmod 600 "${PLIST_PATH}"

DOMAIN="gui/$(id -u)"
launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
for _ in $(seq 1 30); do
  if ! launchctl print "${DOMAIN}/${LABEL}" >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done
launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"

HEALTH_URL="http://127.0.0.1:${PORT}/health"
for _ in $(seq 1 50); do
  INFO="$(launchctl print "${DOMAIN}/${LABEL}" 2>/dev/null || true)"
  if [[ "${INFO}" == *"state = running"* && "${INFO}" =~ pid\ =\ [0-9]+ ]]; then
    if BODY="$(curl -sf --max-time 2 "${HEALTH_URL}" 2>/dev/null)" && [[ "${BODY}" == '{"ok":true,"backends":["t3"]}' ]]; then
      echo "OK: ${LABEL} running on 127.0.0.1:${PORT} -> ${BODY}"
      echo "Logs: ${OUT_LOG} | ${ERR_LOG}"
      exit 0
    fi
  fi
  sleep 0.1
done

echo "ERROR: ${LABEL} did not pass health check at ${HEALTH_URL}" >&2
tail -n 20 "${ERR_LOG}" 2>/dev/null || true
exit 1
