#!/bin/bash
# Publish public_pages/eigenrobot-2027/ and install the 15-minute systemd refresh
# worker onto tpbeta (/srv/fuseki-static/eigenrobot-2027/).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REMOTE_ROOT="${REMOTE_ROOT:-tpbeta-root}"
PAGE_DIR="${REPO_ROOT}/public_pages/eigenrobot-2027"
OPS_DIR="${REPO_ROOT}/ops/eigenrobot_2027"

ssh "$REMOTE_ROOT" 'rm -rf /tmp/eigenrobot-2027.deploy && mkdir -p /tmp/eigenrobot-2027.deploy'
scp -q \
    "${PAGE_DIR}/index.html" \
    "${PAGE_DIR}/about.html" \
    "${PAGE_DIR}/app.css" \
    "${PAGE_DIR}/app.js" \
    "${PAGE_DIR}/preview.png" \
    "${PAGE_DIR}/catalog.json" \
    "${REPO_ROOT}/scripts/refresh_eigenrobot_2027.py" \
    "${OPS_DIR}/fuseki4-ai-eigenrobot-install" \
    "${OPS_DIR}/fuseki4-ai-eigenrobot-refresh.service" \
    "${OPS_DIR}/fuseki4-ai-eigenrobot-refresh.timer" \
    "${REMOTE_ROOT}:/tmp/eigenrobot-2027.deploy/"

ssh "$REMOTE_ROOT" 'set -euo pipefail
STAGE=/tmp/eigenrobot-2027.deploy
DST=/srv/fuseki-static/eigenrobot-2027

install -d -o root -g root -m 755 /usr/local/libexec /etc/fuseki4-ai
install -o root -g root -m 755 "$STAGE/refresh_eigenrobot_2027.py" /usr/local/libexec/fuseki4-ai-eigenrobot-refresh
install -o root -g root -m 755 "$STAGE/fuseki4-ai-eigenrobot-install" /usr/local/libexec/fuseki4-ai-eigenrobot-install
install -o root -g root -m 644 "$STAGE/catalog.json" /etc/fuseki4-ai/eigenrobot-2027-catalog.json
install -o root -g root -m 644 "$STAGE/fuseki4-ai-eigenrobot-refresh.service" /etc/systemd/system/fuseki4-ai-eigenrobot-refresh.service
install -o root -g root -m 644 "$STAGE/fuseki4-ai-eigenrobot-refresh.timer" /etc/systemd/system/fuseki4-ai-eigenrobot-refresh.timer

chmod 755 /srv/fuseki-static
install -d -o root -g root -m 755 "$DST"

# Publish data in the new format first. The current page ignores fields it does not use.
systemctl daemon-reload
systemctl enable --now fuseki4-ai-eigenrobot-refresh.timer
systemctl start fuseki4-ai-eigenrobot-refresh.service

chmod 755 "$DST"
for f in app.css app.js preview.png about.html index.html; do
    install -o root -g root -m 444 "$STAGE/$f" "$DST/$f.tmp"
    mv -f "$DST/$f.tmp" "$DST/$f"
done
chmod 555 "$DST"
chmod 555 /srv/fuseki-static
rm -rf "$STAGE"

systemctl is-active --quiet fuseki4-ai-eigenrobot-refresh.timer
ls -la "$DST"
'
