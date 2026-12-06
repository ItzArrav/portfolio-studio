#!/usr/bin/env bash
# One-time (idempotent-ish) deployment for Portfolio Studio.
# Usage: sudo bash deploy/setup-domain.sh [domain]
#
# Assumes:
#   - the app lives at /home/ubuntu/portfolio and `.env` is filled in
#   - nginx is installed and already serving other sites
#   - the DuckDNS record (or subdomain) resolves to this host
#   - ports 80/443 are reachable from the internet
set -euo pipefail

DOMAIN="${1:-portfolio.myadbloc.duckdns.org}"
APP_DIR="/home/ubuntu/portfolio"
NODE_BIN="$(find /home/ubuntu/.nvm/versions/node -maxdepth 3 -name node -type f | sort -V | tail -1)"
NPM_BIN="$(dirname "${NODE_BIN}")/npm"
WEBROOT="/var/www/certbot"
AVAILABLE="/etc/nginx/sites-available/${DOMAIN}"
ENABLED="/etc/nginx/sites-enabled/${DOMAIN}"

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo." >&2
  exit 1
fi

echo "==> Building the frontend"
cd "${APP_DIR}"
sudo -u ubuntu -H env PATH="$(dirname "${NODE_BIN}"):/usr/local/bin:/usr/bin:/bin" "${NPM_BIN}" run build

echo "==> Installing systemd unit"
install -m 644 deploy/portfolio.service /etc/systemd/system/portfolio.service
systemctl daemon-reload
systemctl enable --now portfolio
sleep 2
systemctl --no-pager --lines=5 status portfolio || true
curl -fsS http://127.0.0.1:3002/api/health >/dev/null && echo "    API healthy"

echo "==> Checking DNS for ${DOMAIN}"
RESOLVED="$(getent hosts "${DOMAIN}" | awk '{print $1}' | head -1 || true)"
if [[ -z "${RESOLVED}" ]]; then
  echo "DNS does not resolve yet. Add the domain in DuckDNS and wait a minute." >&2
  exit 1
fi
echo "    ${DOMAIN} -> ${RESOLVED}"

echo "==> Writing temporary HTTP vhost for ACME"
mkdir -p "${WEBROOT}"
cat > "${AVAILABLE}" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location /.well-known/acme-challenge/ {
        root ${WEBROOT};
    }

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
ln -sf "${AVAILABLE}" "${ENABLED}"
nginx -t
systemctl reload nginx

echo "==> Issuing TLS certificate"
if [[ ! -d "/etc/letsencrypt/live/${DOMAIN}" ]]; then
  certbot certonly --webroot -w "${WEBROOT}" -d "${DOMAIN}" \
    --non-interactive --agree-tos
else
  echo "    certificate already exists, skipping issuance"
fi

echo "==> Installing TLS vhost"
sed "s/portfolio\.myadbloc\.duckdns\.org/${DOMAIN}/g" \
  deploy/nginx-portfolio.conf > "${AVAILABLE}"
ln -sf "${AVAILABLE}" "${ENABLED}"
nginx -t
systemctl reload nginx

echo
echo "==> Done. Verify:"
echo "    https://${DOMAIN}/api/health"
echo "    https://${DOMAIN}/studio"
echo
echo "Logs: journalctl -u portfolio -f"
