#!/bin/sh
# For Debian/Ubuntu hosts with an existing Nginx installation and Certbot.
set -eu
cd "$(dirname "$0")"
domain=invoicing.danielmoessner.de
site="/etc/nginx/sites-available/$domain"
enabled="/etc/nginx/sites-enabled/$domain"
webroot=/var/www/certbot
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
# Older installations used conf.d. Keep their location to avoid a second vhost.
legacy="/etc/nginx/conf.d/$domain.conf"
if admin test -e "$legacy"; then
  if admin test -e "$site" || admin test -L "$enabled" || admin test -e "$enabled"; then
    fail "Multiple Nginx sites exist for $domain. They were left untouched."
  fi
  site=$legacy
fi

# Only upgrade the exact password-protected configs shipped in 574444a and 66ef557.
upgrade=no
if admin test -L "$site"; then
  fail "Refusing to overwrite the symlink $site."
elif admin test -e "$site" && ! admin cmp -s host-nginx.conf "$site"; then
  case "$(admin sha256sum "$site" | cut -d ' ' -f 1)" in
    d38d28ebdc7fb33e52a17250597bce66a92d1a6308893ba8fb27ff035cab4451|\
    5067c2dfb7bf43c29f074da9d05636c91f6c32d175020a038f9bf1bd10f19e3d) upgrade=yes ;;
    *) fail "A different $site exists. It was left untouched." ;;
  esac
fi

if admin test -e "$enabled" || admin test -L "$enabled"; then
  [ "$(admin readlink "$enabled")" = "$site" ] || fail "A different $enabled exists. It was left untouched."
elif [ "$site" != "$legacy" ]; then
  if admin nginx -T 2>/dev/null | grep -E '^[[:space:]]*server_name[[:space:]]' | grep -Fq "$domain"; then
    fail "Nginx already serves $domain. Use ./deploy.sh app with the existing proxy."
  fi
fi

if ! admin test -s "$cert/fullchain.pem"; then
  # The shared default site serves this path before our HTTPS site is enabled.
  admin test -d "$webroot" || fail "Expected the server's existing Certbot webroot at $webroot."
  admin certbot certonly --webroot -w "$webroot" --cert-name "$domain" -d "$domain" --deploy-hook 'nginx -s reload'
fi

if [ "$upgrade" = yes ]; then
  backup=$(admin mktemp)
  admin cp "$site" "$backup"
fi
if [ "$upgrade" = yes ] || ! admin test -e "$site"; then
  admin install -m 644 host-nginx.conf "$site"
fi
linked=no
if [ "$site" != "$legacy" ] && ! admin test -L "$enabled"; then
  admin ln -s "$site" "$enabled"
  linked=yes
fi
if [ "$linked" = yes ] || [ "$upgrade" = yes ]; then
  if ! admin nginx -t || ! admin nginx -s reload; then
    if [ "$linked" = yes ]; then admin unlink "$enabled"; fi
    if [ "$upgrade" = yes ]; then
      admin install -m 644 "$backup" "$site"
      admin unlink "$backup"
    fi
    fail "Nginx rejected the new site. The previous configuration is still active."
  fi
fi
if [ "$upgrade" = yes ]; then admin unlink "$backup"; fi

# Old workers can still request a password briefly during a graceful reload.
for path in / /config.json; do
  status=$(curl --fail --silent --noproxy '*' --retry 4 --retry-all-errors --retry-delay 1 \
    --max-time 10 --resolve "$domain:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' "https://$domain$path") ||
    fail "Could not load https://$domain$path (HTTP $status). Check Nginx and the app container."
  [ "$status" = 200 ] || fail "Expected HTTP 200 on $path. Received HTTP $status."
done
printf 'Ready at https://%s\n' "$domain"
