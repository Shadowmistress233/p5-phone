#!/usr/bin/env bash
# Deploy the current git HEAD of P5 Phone Navi MCP to the target server.
# Prefers 1Password (`op://Agent-Secrets/...` via OP_SERVICE_ACCOUNT_TOKEN or
# ~/.config/op/service_account_token), falling back to local keys.env / ~/.ssh.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

op_vault=${NAVI_OP_VAULT:-Agent-Secrets}
op_item_mcp=${NAVI_OP_ITEM_MCP:-P5 Phone - Navi MCP}
op_item_ssh=${NAVI_OP_ITEM_SSH:-SSH - p5deploy}
op_token_file=${OP_SERVICE_ACCOUNT_TOKEN_FILE:-$HOME/.config/op/service_account_token}

use_op=0
if command -v op >/dev/null 2>&1; then
  if [[ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" && -r "$op_token_file" ]]; then
    export OP_SERVICE_ACCOUNT_TOKEN="$(cat "$op_token_file")"
  fi
  if [[ -n "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]]; then
    use_op=1
  fi
fi

keys_file="$tmp_dir/keys.env"
ssh_key_file=""
ssh_user=${NAVI_SSH_USER:-p5deploy}
origin=${NAVI_ORIGIN:-}

local_config="$HOME/.config/p5-navi"
local_agent_token_file="$local_config/agent_token"
agent_token=""

if [[ "$use_op" == "1" ]]; then
  op_owner=$(op read "op://${op_vault}/${op_item_mcp}/NAVI_OWNER_KEY" | tr -d '\r\n')
  op_phone=$(op read "op://${op_vault}/${op_item_mcp}/NAVI_PHONE_KEY" | tr -d '\r\n')
  op_secret=$(op read "op://${op_vault}/${op_item_mcp}/NAVI_CLIENT_SECRET" | tr -d '\r\n')
  if [[ -z "$origin" ]]; then
    origin=$(op read "op://${op_vault}/${op_item_mcp}/NAVI_ORIGIN" | tr -d '\r\n')
  fi
  if op_agent=$(op read "op://${op_vault}/${op_item_mcp}/NAVI_AGENT_MCP_TOKEN" 2>/dev/null | tr -d '\r\n'); then
    if [[ -n "$op_agent" ]]; then
      agent_token="$op_agent"
      mkdir -p "$local_config"
      chmod 700 "$local_config"
      printf '%s\n' "$agent_token" > "$local_agent_token_file"
      chmod 600 "$local_agent_token_file"
    fi
  fi
  printf 'NAVI_OWNER_KEY=%s\nNAVI_PHONE_KEY=%s\nNAVI_CLIENT_SECRET=%s\n' \
    "$op_owner" "$op_phone" "$op_secret" > "$keys_file"
  chmod 600 "$keys_file"

  ssh_key_file="$tmp_dir/id_ed25519_p5deploy"
  op read "op://${op_vault}/${op_item_ssh}/private_key" > "$ssh_key_file"
  chmod 600 "$ssh_key_file"
  if op_ssh_user=$(op read "op://${op_vault}/${op_item_ssh}/user" 2>/dev/null | tr -d '\r\n'); then
    [[ -n "$op_ssh_user" ]] && ssh_user="$op_ssh_user"
  fi
  key_source="1Password (op://${op_vault}/${op_item_mcp})"
else
  mkdir -p "$local_config"
  local_keys="$local_config/keys.env"
  if [[ ! -e "$local_keys" ]]; then
    tmp=$(mktemp "$local_config/keys.XXXXXX")
    for name in NAVI_OWNER_KEY NAVI_PHONE_KEY NAVI_CLIENT_SECRET; do
      secret=$(openssl rand -hex 32)
      printf '%s=%s\n' "$name" "$secret" >> "$tmp"
    done
    ln "$tmp" "$local_keys"
    unlink "$tmp"
  fi
  cp "$local_keys" "$keys_file"
  chmod 600 "$keys_file"
  ssh_key_file="${NAVI_SSH_KEY:-$HOME/.ssh/id_ed25519_p5deploy}"
  key_source="$local_keys"
fi

if [[ -z "$agent_token" ]]; then
  mkdir -p "$local_config"
  chmod 700 "$local_config"
  if [[ -r "$local_agent_token_file" ]]; then
    agent_token=$(tr -d '\r\n' < "$local_agent_token_file")
  else
    agent_token=$(openssl rand -hex 32)
    printf '%s\n' "$agent_token" > "$local_agent_token_file"
    chmod 600 "$local_agent_token_file"
  fi
fi

origin=${origin:-https://navi.shadowmistress.me}
default_host=${origin#https://}
default_host=${default_host%%/*}
host=${NAVI_SSH_HOST:-$default_host}
callback=${NAVI_CALLBACK:-https://chatgpt.com/connector_platform_oauth_redirect}

[[ "$origin" =~ ^https://[a-zA-Z0-9.-]+$ && "$callback" =~ ^https://chatgpt\.com/connector(_platform_oauth_redirect|/oauth/[a-zA-Z0-9_-]+)$ ]] || exit 2
[[ $(grep -Ec '^NAVI_(OWNER_KEY|PHONE_KEY|CLIENT_SECRET)=[a-f0-9]{64}$' "$keys_file") == 3 ]]
[[ "$agent_token" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid NAVI_AGENT_MCP_TOKEN format (expected 64 hex chars)" >&2; exit 2; }
if grep -Fq "=${agent_token}" "$keys_file"; then
  echo "NAVI_AGENT_MCP_TOKEN must differ from owner/phone/client secrets" >&2
  exit 2
fi
[[ -r "$ssh_key_file" ]] || { echo "Missing SSH key for deployment" >&2; exit 2; }

target=/opt/p5-phone-mcp
remote=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o ConnectTimeout=10
  -i "$ssh_key_file" "${ssh_user}@${host}")

revision=$(git rev-parse --verify HEAD)
git cat-file -e "$revision:experiments/navi-mcp/activate.sh"
"${remote[@]}" "cd $target && test -w . && node -e 'process.exit(Number(process.versions.node.split(\".\")[0]) < 24 ? 1 : 0)'"

stage=$("${remote[@]}" "cd $target && umask 077 && mkdir -p releases && mktemp -d releases/release.XXXXXXXX")
[[ "$stage" =~ ^releases/release\.[A-Za-z0-9]+$ ]] || exit 3

git archive "$revision" -- assets data/{schedule,quests,locations,landmarks-catalog,avatars-catalog}.json \
  index.html styles.css app.js map-svg.js native-bridge.js sns-ai.js icon.svg icon-512.png \
  manifest.webmanifest apple-touch-icon.png experiments/navi-mcp | \
  "${remote[@]}" "cd $target/$stage && tar -xf -"

{
  grep -E '^NAVI_(OWNER_KEY|PHONE_KEY|CLIENT_SECRET)=[a-f0-9]{64}$' "$keys_file"
  printf 'NAVI_AGENT_MCP_TOKEN=%s\n' "$agent_token"
  printf 'NAVI_ORIGIN=%s\nNAVI_CALLBACK=%s\nNAVI_QUEUE_FILE=%s/queue.json\nNAVI_DB_FILE=%s/navi.db\n' "$origin" "$callback" "$target" "$target"
} | "${remote[@]}" "cd $target/$stage && umask 077 && cat > .env && bash experiments/navi-mcp/activate.sh"

curl -fsS --max-time 15 "$origin/.well-known/oauth-protected-resource/mcp" | grep -Fq "$origin/mcp"
curl -fsS --max-time 15 "$origin/health" | grep -Fq '"storage":"sqlite"'
[[ $(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST "$origin/mcp") == 401 ]]
[[ $(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $agent_token" -H "Content-Type: application/json" -d '{}' "$origin/api/sync") == 401 ]]
curl -fsS --max-time 15 -X POST \
  -H "Authorization: Bearer $agent_token" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  "$origin/mcp" | grep -Fq '"get_navi_context"'
echo "Navi HTTPS ready: $origin/mcp ($revision). Credentials: $key_source"
