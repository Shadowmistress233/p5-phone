#!/usr/bin/env bash
set -euo pipefail

# One-command deploy for P5 Phone static PWA to domestic server (port 40085)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REMOTE_HOST="${P5_REMOTE_HOST:-domestic}"
REMOTE_DIR="/opt/p5-phone"
PORT="${P5_PORT:-40085}"

echo "📦 Syncing runtime files to ${REMOTE_HOST}:${REMOTE_DIR}..."
ssh "${REMOTE_HOST}" "mkdir -p ${REMOTE_DIR}/data"
rsync -az --delete \
  "${SCRIPT_DIR}/index.html" \
  "${SCRIPT_DIR}/styles.css" \
  "${SCRIPT_DIR}/app.js" \
  "${SCRIPT_DIR}/map-svg.js" \
  "${SCRIPT_DIR}/manifest.webmanifest" \
  "${SCRIPT_DIR}/icon.svg" \
  "${SCRIPT_DIR}/sw.js" \
  "${REMOTE_HOST}:${REMOTE_DIR}/"
rsync -az --delete --exclude='schedule.local.json' "${SCRIPT_DIR}/data/" "${REMOTE_HOST}:${REMOTE_DIR}/data/"

echo "⚙️ Configuring systemd static server on port ${PORT}..."
ssh "${REMOTE_HOST}" "cat << 'EOF' > ${REMOTE_DIR}/serve.py
import http.server
import socketserver

class P5Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.json': 'application/json; charset=utf-8',
        '.webmanifest': 'application/manifest+json; charset=utf-8',
    }
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True

if __name__ == '__main__':
    with ThreadedServer(('0.0.0.0', ${PORT}), lambda *a, **kw: P5Handler(*a, directory='${REMOTE_DIR}', **kw)) as httpd:
        httpd.serve_forever()
EOF

cat << 'EOF' > /etc/systemd/system/p5-phone.service
[Unit]
Description=P5 Phone Static PWA Server
After=network.target

[Service]
Type=simple
WorkingDirectory=${REMOTE_DIR}
ExecStart=/usr/bin/python3 ${REMOTE_DIR}/serve.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable p5-phone
systemctl restart p5-phone
systemctl is-active p5-phone"

PUBLIC_URL="${P5_PUBLIC_URL:-http://127.0.0.1:${PORT}/}"
echo "✅ Deployed! Set P5_PUBLIC_URL to verify externally (checking ${PUBLIC_URL})"
curl -fsSI --max-time 6 "${PUBLIC_URL}" | head -n 6 || true
