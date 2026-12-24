#!/bin/sh
set -eu
cd "$(dirname "$0")"

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

case "${1:-}" in
  ""|app) ;;
  *) fail "Usage: ./deploy.sh [app]" ;;
esac

command -v docker >/dev/null 2>&1 || fail "Install Docker Engine and the Docker Compose plugin first."
docker compose version >/dev/null 2>&1 || fail "Install the Docker Compose plugin."
docker info >/dev/null 2>&1 || fail "Start Docker and check permission to use it."

if [ ! -f .env ] && [ -z "${GOOGLE_CLIENT_ID:-}${GOOGLE_API_KEY:-}${GOOGLE_PROJECT_NUMBER:-}" ]; then
  [ -t 0 ] || fail "Provide .env or export the three Google settings before deploying."
  printf 'First run. Use the three browser settings only. Never enter a client secret.\n'
  printf 'Google OAuth web client ID: '
  IFS= read -r client
  case "$client" in
    *[!A-Za-z0-9._-]*) fail "Invalid client ID." ;;
    ?*.apps.googleusercontent.com) ;;
    *) fail "Use your web client ID ending in .apps.googleusercontent.com." ;;
  esac
  printf 'Restricted Google Picker browser API key: '
  IFS= read -r key
  case "$key" in
    ''|*[!A-Za-z0-9_-]*) fail "Invalid API key." ;;
  esac
  printf 'Numeric Google Cloud project number: '
  IFS= read -r project
  case "$project" in
    ''|*[!0-9]*) fail "Invalid project number." ;;
  esac
  (
    umask 077
    set -C
    printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_API_KEY=%s\nGOOGLE_PROJECT_NUMBER=%s\n' "$client" "$key" "$project" > .env
  )
fi

export APP_IMAGE=invoicing:server
docker compose config --quiet
docker build --tag "$APP_IMAGE" .
docker compose up --detach --wait --wait-timeout 90
printf 'Invoicing is healthy at http://%s\n' "$(docker compose port app 8080)"
if [ "${1:-}" != app ]; then
  sh deploy/https.sh
fi
