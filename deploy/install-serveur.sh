#!/bin/bash
# Installe NovaOS (interface + novad) sur un serveur Debian/Ubuntu — par exemple un conteneur LXC sur Proxmox.
# Usage : curl -fsSL https://raw.githubusercontent.com/Elronne2/NovaOS-i686/main/deploy/install-serveur.sh | bash
#   NOVA_DEMO=1 (défaut) : maquette accessible sur le réseau, sans SSH ni modification de config (sûr à exposer)
#   NOVA_DEMO=0          : outils réels — n'expose alors le port que derrière un VPN ou un reverse proxy authentifié
set -euo pipefail
REPO="${NOVA_REPO:-https://github.com/Elronne2/NovaOS-i686.git}"
DEMO="${NOVA_DEMO:-1}"
PORT="${NOVAD_PORT:-7070}"
[ "$(id -u)" = 0 ] || { echo "Lance ce script en root."; exit 1; }
apt-get update
apt-get install -y git curl ca-certificates nodejs npm
id novaos >/dev/null 2>&1 || useradd -r -m -d /var/lib/novaos -s /usr/sbin/nologin novaos
if [ -d /opt/novaos/.git ]; then git -C /opt/novaos pull --ff-only; else git clone --depth 1 "$REPO" /opt/novaos; fi
cd /opt/novaos/novad && npm install --omit=dev --no-audit --no-fund
chown -R novaos:novaos /opt/novaos
cat > /etc/systemd/system/novad.service <<UNIT
[Unit]
Description=NovaOS - novad
After=network-online.target
Wants=network-online.target

[Service]
User=novaos
Environment=NOVAD_HOST=0.0.0.0
Environment=NOVAD_PORT=$PORT
Environment=NOVA_DEMO=$DEMO
Environment=NOVA_DATA_DIR=/var/lib/novaos/.novaos
WorkingDirectory=/opt/novaos/novad
ExecStart=/usr/bin/node /opt/novaos/novad/server.js
Restart=always

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now novad
sleep 1
IP=$(hostname -I | awk '{print $1}')
echo "NovaOS est en ligne : http://$IP:$PORT  (mode démo : $DEMO)"
