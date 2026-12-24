#!/bin/sh
# For Debian/Ubuntu hosts with an existing Nginx installation and Certbot.
set -eu
cd "$(dirname "$0")"
domain=invoicing.danielmoessner.de
site="/etc/nginx/conf.d/$domain.conf"
passwords=/etc/nginx/faktura.htpasswd
cert="/etc/letsencrypt/live/$domain"

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

admin() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

command -v curl >/dev/null || fail "Install curl first."
admin nginx -t
admin test -d /etc/nginx/conf.d || fail "Missing /etc/nginx/conf.d. Use ./deploy.sh app with your own proxy."
if admin test -e "$site" || admin test -L "$site"; then
  admin cmp -s host-nginx.conf "$site" || fail "A different $site exists. It was left untouched."
else
  if admin nginx -T 2>/dev/null | grep -E '^[[:space:]]*server_name[[:space:]]' | grep -Fq "$domain"; then
    fail "Nginx already serves $domain. Use ./deploy.sh app with the existing proxy."
  fi
fi

if ! admin test -s "$passwords"; then
  printf 'Choose the HTTPS site password for the user faktura. Use a new password.\n'
  admin htpasswd -cB -C 10 "$passwords" faktura
  admin chown root:www-data "$passwords"
  admin chmod 640 "$passwords"
fi

if ! admin test -s "$cert/fullchain.pem"; then
  admin certbot certonly --nginx --cert-name "$domain" -d "$domain" --deploy-hook 'nginx -s reload'
fi

if ! admin test -e "$site"; then
  admin install -m 644 host-nginx.conf "$site"
  if ! admin nginx -t; then
    admin unlink "$site"
    fail "Nginx rejected the new site. The previous configuration is still active."
  fi
fi
admin nginx -s reload

# Check the host directly, including certificate validation and the access gate.
status=$(curl --silent --show-error --noproxy '*' --retry 4 --retry-connrefused --retry-delay 1 \
  --max-time 10 --resolve "$domain:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' "https://$domain/config.json")
[ "$status" = 401 ] || fail "Expected HTTPS authentication on /config.json. Received HTTP $status."
printf 'Ready at https://%s (site user: faktura)\n' "$domain"
