#!/bin/bash
# Build the web app and install on the server: deploy/push.sh ubuntu@SERVER
set -euo pipefail
cd "$(dirname "$0")/.."
[ "${SKIP_WEB:-}" ] || (cd web && npm run build)
rsync -a --delete --exclude node_modules --exclude .git --exclude __pycache__ --exclude /venv --exclude /bin --rsync-path='sudo rsync' ./ "$1":/opt/sandbox-panel/
ssh "$1" 'sudo chown -R root:root /opt/sandbox-panel && sudo bash /opt/sandbox-panel/deploy/install.sh'
