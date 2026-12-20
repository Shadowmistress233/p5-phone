#!/usr/bin/env bash
# Called inside a fresh release by deploy-mac.sh, under the dedicated account.
set -euo pipefail
umask 077
release=$PWD
cd ../..
[[ $PWD == /opt/p5-phone-mcp && $release == "$PWD"/releases/release.* ]]
service=p5-phone-mcp
previous=""
if [[ -L current ]]; then previous=$(readlink current); elif [[ -e current ]]; then exit 2; fi
if [[ -n $previous ]]; then
  credentials() { grep -E '^NAVI_(OWNER_KEY|PHONE_KEY|CLIENT_SECRET)=' "$1" | sort; }
  if ! cmp -s <(credentials current/.env) <(credentials "$release/.env"); then
    echo "Credentials differ. Restore the original Mac keys.env before deploying." >&2
    exit 2
  fi
fi
launcher='{"private":true,"scripts":{"start":"cd current && node --env-file=.env experiments/navi-mcp/server.mjs"}}'
if [[ -e package.json && $(cat package.json) != "$launcher" ]]; then
  echo "Existing package.json differs. No changes made." >&2
  exit 2
fi
(cd "$release/experiments/navi-mcp" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
node --env-file="$release/.env" --input-type=module - "$release" <<'JS'
const { start } = await import(process.argv[2] + "/experiments/navi-mcp/server.mjs");
const { NAVI_ORIGIN: origin, NAVI_CALLBACK: redirect, NAVI_OWNER_KEY: owner,
  NAVI_PHONE_KEY: phone, NAVI_CLIENT_SECRET: secret,
  NAVI_AGENT_MCP_TOKEN: agentToken } = process.env;
start(null, 0, {
  origin, redirect, owner, phone, secret,
  agentToken: agentToken || undefined,
  dbFile: ":memory:"
}).on("listening", function () { this.close(); });
JS
if [[ ! -e package.json ]]; then printf '%s\n' "$launcher" > package.json; fi
switch_release() {
  ln -s "$1" "$release/next"
  mv -Tf "$release/next" current
}
rollback() {
  if [[ -n $previous ]]; then
    switch_release "$previous"
    sudo -n systemctl restart "$service"
  elif [[ $(readlink current) == "$release" ]]; then
    unlink current
    echo "Initial activation failed. Inspect p5-phone-mcp service logs." >&2
  fi
}
switch_release "$release"
trap rollback ERR
if systemctl is-active --quiet "$service"; then
  sudo -n systemctl restart "$service"
else
  sudo -n systemctl enable --now "$service"
fi
origin=$(sed -n 's/^NAVI_ORIGIN=//p' "$release/.env")
for attempt in {1..15}; do
  if curl -fs --max-time 2 -H "Host: ${origin#https://}" \
    http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp | grep -Fq "$origin/mcp"; then
    echo "MCP service ready"
    exit 0
  fi
  sleep 1
done
echo "Navi health check failed" >&2
false
