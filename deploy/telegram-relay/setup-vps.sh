#!/usr/bin/env bash
# Sets up a Telegram Bot API relay on a fresh Ubuntu 24.04 VPS outside Russia.
# Run as root on the VPS:  bash setup-vps.sh <relay-domain> <moscow-server-ip>
#
# nginx accepts only POST /bot<id>:<token>/<method> from the Moscow server's
# IP and passes it to https://api.telegram.org over TLS. Every other request
# gets 404. Requests are not logged (the URL contains the bot token).
# SSH: keys only. Firewall: 22, 80 (certificate renewal), 443.
set -Eeuo pipefail
umask 022

DOMAIN=${1:-}
MOSCOW_IP=${2:-}
[[ $EUID == 0 ]] || { echo 'Run as root.' >&2; exit 1; }
[[ "$DOMAIN" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo 'Usage: setup-vps.sh <domain> <moscow-ip>' >&2; exit 1; }
[[ "$MOSCOW_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || { echo 'Bad Moscow server IP' >&2; exit 1; }
. /etc/os-release
[[ "$ID" == ubuntu ]] || { echo 'Ubuntu expected' >&2; exit 1; }

echo '== Telegram reachability from this VPS =='
curl -4 -sS -m 15 -o /dev/null -w 'api.telegram.org: %{http_code} in %{time_total}s\n' https://api.telegram.org/

echo '== DNS check =='
my_ip=$(curl -4 -sS -m 10 https://api.ipify.org)
dns_ip=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')
[[ -n "$dns_ip" && "$dns_ip" == "$my_ip" ]] || { echo "DNS: $DOMAIN -> '${dns_ip:-none}', this VPS is $my_ip. Add the A record first." >&2; exit 1; }

echo '== Packages =='
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q nginx certbot python3-certbot-nginx ufw unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades

echo '== SSH: keys only =='
[[ -s /root/.ssh/authorized_keys ]] || { echo 'No SSH key in /root/.ssh/authorized_keys; refusing to disable passwords.' >&2; exit 1; }
cat > /etc/ssh/sshd_config.d/10-keys-only.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
sshd -t
systemctl reload ssh

echo '== Firewall =='
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo '== nginx (HTTP for the certificate) =='
rm -f /etc/nginx/sites-enabled/default
cat > /etc/nginx/sites-available/telegram-relay <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    access_log off;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 404; }
}
EOF
ln -sf /etc/nginx/sites-available/telegram-relay /etc/nginx/sites-enabled/telegram-relay
nginx -t
systemctl reload nginx

echo '== Certificate =='
certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --non-interactive --agree-tos \
  --register-unsafely-without-email --deploy-hook 'systemctl reload nginx'

echo '== nginx relay =='
cat > /etc/nginx/sites-available/telegram-relay <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    access_log off;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 404; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name $DOMAIN;
    ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    # The request line contains the bot token: never log it.
    access_log off;
    error_log /var/log/nginx/telegram-relay.error.log crit;
    server_tokens off;
    client_max_body_size 64k;

    location ~ "^/bot[0-9]{5,15}:[A-Za-z0-9_-]{30,60}/[A-Za-z]{3,40}\$" {
        allow $MOSCOW_IP;
        deny all;
        limit_except POST { deny all; }
        proxy_pass https://api.telegram.org;
        proxy_ssl_server_name on;
        proxy_ssl_name api.telegram.org;
        proxy_ssl_verify on;
        proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
        proxy_set_header Host api.telegram.org;
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Real-IP "";
        proxy_connect_timeout 10s;
        proxy_read_timeout 60s;
        proxy_send_timeout 30s;
        proxy_buffering off;
    }

    location / { return 404; }
}
EOF
nginx -t
systemctl reload nginx

echo '== Self-check =='
code=$(curl -sS -m 10 -o /dev/null -w '%{http_code}' "https://$DOMAIN/")
[[ "$code" == 404 ]] || { echo "Expected 404 on /, got $code" >&2; exit 1; }
echo "RELAY READY: https://$DOMAIN (accepts only $MOSCOW_IP)"
