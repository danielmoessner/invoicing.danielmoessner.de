#!/bin/sh
# For Debian/Ubuntu hosts with an existing Nginx installation and Certbot.
set -eu
cd "$(dirname "$0")"
domain=invoicing.danielmoessner.de
site="/etc/nginx/sites-available/$domain"
enabled="/etc/nginx/sites-enabled/$domain"
webroot=/var/www/certbot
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
if ! admin test -d /etc/nginx/sites-available || ! admin test -d /etc/nginx/sites-enabled; then
  fail "Missing Debian Nginx site directories. Use ./deploy.sh app with your own proxy."
fi
if admin test -e "$site" || admin test -L "$site"; then
  admin cmp -s host-nginx.conf "$site" || fail "A different $site exists. It was left untouched."
fi
if admin test -e "$enabled" || admin test -L "$enabled"; then
  [ "$(admin readlink "$enabled")" = "$site" ] || fail "A different $enabled exists. It was left untouched."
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
  # The shared default site serves this path before our HTTPS site is enabled.
  admin test -d "$webroot" || fail "Expected the server's existing Certbot webroot at $webroot."
  admin certbot certonly --webroot -w "$webroot" --cert-name "$domain" -d "$domain" --deploy-hook 'nginx -s reload'
fi

if ! admin test -e "$site"; then
  admin install -m 644 host-nginx.conf "$site"
fi
if ! admin test -L "$enabled"; then
  admin ln -s "$site" "$enabled"
  if ! admin nginx -t; then
    admin unlink "$enabled"
    fail "Nginx rejected the new site. The previous configuration is still active."
  fi
fi
admin nginx -s reload

# During a graceful reload an old worker can still return the default certificate.
status=$(curl --silent --noproxy '*' --retry 4 --retry-all-errors --retry-delay 1 \
  --max-time 10 --resolve "$domain:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' "https://$domain/config.json") ||
  fail "Could not verify HTTPS for $domain. Check the Nginx site and certificate."
[ "$status" = 401 ] || fail "Expected HTTPS authentication on /config.json. Received HTTP $status."
printf 'Ready at https://%s (site user: faktura)\n' "$domain"
