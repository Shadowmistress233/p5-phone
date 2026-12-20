#!/usr/bin/env bash
# Run from a checkout of the experiment branch. The SSH key stays on this Mac.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
host=${NAVI_SSH_HOST:-domestic.cjysa.top}
origin=${NAVI_ORIGIN:-https://navi.shadowmistress.me}
callback=${NAVI_CALLBACK:-https://chatgpt.com/connector_platform_oauth_redirect}
[[ "$origin" =~ ^https://[a-zA-Z0-9.-]+$ && "$callback" =~ ^https://chatgpt\.com/connector(_platform_oauth_redirect|/oauth/[a-zA-Z0-9_-]+)$ ]] || exit 2
target=/opt/p5-phone-mcp
remote=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o ConnectTimeout=10
  -i "$HOME/.ssh/id_ed25519_p5deploy" "p5deploy@$host")
revision=$(git rev-parse --verify HEAD)
git cat-file -e "$revision:experiments/navi-mcp/activate.sh"
"${remote[@]}" "cd $target && test -w . && node -e 'process.exit(Number(process.versions.node.split(\".\")[0]) < 24 ? 1 : 0)'"
config="$HOME/.config/p5-navi"
mkdir -p "$config"
keys="$config/keys.env"
if [[ ! -e "$keys" ]]; then
  tmp=$(mktemp "$config/keys.XXXXXX")
  for name in NAVI_OWNER_KEY NAVI_PHONE_KEY NAVI_CLIENT_SECRET; do
    secret=$(openssl rand -hex 32)
    printf '%s=%s\n' "$name" "$secret" >> "$tmp"
  done
  ln "$tmp" "$keys"
  unlink "$tmp"
fi
[[ $(grep -Ec '^NAVI_(OWNER_KEY|PHONE_KEY|CLIENT_SECRET)=[a-f0-9]{64}$' "$keys") == 3 ]]
stage=$("${remote[@]}" "cd $target && umask 077 && mkdir -p releases && mktemp -d releases/release.XXXXXXXX")
[[ "$stage" =~ ^releases/release\.[A-Za-z0-9]+$ ]] || exit 3
git archive "$revision" -- assets data/{schedule,quests,locations,landmarks-catalog}.json \
  index.html styles.css app.js map-svg.js native-bridge.js sns-ai.js icon.svg icon-512.png \
  manifest.webmanifest apple-touch-icon.png experiments/navi-mcp | \
  "${remote[@]}" "cd $target/$stage && tar -xf -"
{
  grep -E '^NAVI_(OWNER_KEY|PHONE_KEY|CLIENT_SECRET)=[a-f0-9]{64}$' "$keys"
  printf 'NAVI_ORIGIN=%s\nNAVI_CALLBACK=%s\nNAVI_QUEUE_FILE=%s/queue.json\nNAVI_DB_FILE=%s/navi.db\n' "$origin" "$callback" "$target" "$target"
} | "${remote[@]}" "cd $target/$stage && umask 077 && cat > .env && bash experiments/navi-mcp/activate.sh"
curl -fsS --max-time 15 "$origin/.well-known/oauth-protected-resource/mcp" | grep -Fq "$origin/mcp"
[[ $(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST "$origin/mcp") == 401 ]]
echo "Navi HTTPS ready: $origin/mcp ($revision). Private keys: $keys"
