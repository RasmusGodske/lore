#!/usr/bin/env bash
# Starts the demo stack and fills it. Needs dev/up.sh's stand-ins running (the demo backs up to their S3 server).
#   DEMO_URL     where a browser reaches a port, as a pattern with {port}: e.g. https://{port}--agent--workspace--user.example.org
#                (the address a port-forwarding service gives; default http://localhost:{port})
#   DEMO_DATA    the demo's data directory (default ~/.lore-demo/data)
# Ports: lore 8500, sign-in stand-ins 8501 ("Google") and 8502 ("Authentik").
set -euo pipefail
cd "$(dirname "$0")"
pattern=${DEMO_URL:-http://localhost:{port\}}
url() { echo "${pattern//\{port\}/$1}"; }
export DEMO_LORE_PORT=${DEMO_LORE_PORT:-8500} DEMO_GOOGLE_PORT=${DEMO_GOOGLE_PORT:-8501} DEMO_AUTHENTIK_PORT=${DEMO_AUTHENTIK_PORT:-8502}
export DEMO_DATA=${DEMO_DATA:-$HOME/.lore-demo/data}
export DEMO_LORE_URL=$(url "$DEMO_LORE_PORT")
google=$(url "$DEMO_GOOGLE_PORT"); authentik=$(url "$DEMO_AUTHENTIK_PORT")
mkdir -p "$DEMO_DATA" .generated "$HOME/.lore-demo"
pwfile=$HOME/.lore-demo/demo-password
[ -s "$pwfile" ] || { head -c 12 /dev/urandom | base64 | tr -d '/+=' > "$pwfile"; chmod 600 "$pwfile"; }
hash=$(docker run --rm httpd:2.4-alpine htpasswd -nbBC 10 x "$(cat "$pwfile")" | cut -d: -f2 | sed 's/^\$2y/$2a/')
users=""
for u in ana ben chris dana erik frida; do users+="  - { email: $u@example.com, hash: \"$hash\", username: $u, userID: demo-$u }"$'\n'; done
users+="  - { email: maria@gmail.com, hash: \"$hash\", username: maria, userID: demo-maria }"$'\n'
render() { # name issuer
  sed -e "s|@ISSUER@|$2/dex|" -e "s|@REDIRECTS@|\"$DEMO_LORE_URL/auth/callback\"|" ../dex/config.tmpl.yaml \
    | sed -e 's|^  - id: lore|  - id: lore-demo|' \
    | awk -v users="$users" '{ if ($0=="@USERS@") printf "%s", users; else print }' > ".generated/dex-$1.yaml"
}
render google "$google"; render authentik "$authentik"
export DEMO_SIGNIN_METHODS=$(cat <<JSON
[{"id":"google","kind":"google","name":"Google","issuer":"$google/dex","internal_address":"http://dex-google:5556/dex","client_id":"lore-demo","client_secret":"lore-dev-client-secret"},
 {"id":"authentik","kind":"authentik","name":"Authentik","issuer":"$authentik/dex","internal_address":"http://dex-authentik:5556/dex","client_id":"lore-demo","client_secret":"lore-dev-client-secret"}]
JSON
)
docker compose -f docker-compose.demo.yml up -d --build
for i in $(seq 60); do curl -sf "localhost:$DEMO_LORE_PORT/health" >/dev/null && break; sleep 1; done
node seed.mjs "http://localhost:$DEMO_LORE_PORT"
echo
echo "demo: $DEMO_LORE_URL"
echo "sign in as the administrator: ana@example.com (Google or Authentik); as Ben: ben@example.com; others: chris, dana, erik, frida @example.com"
echo "maria@gmail.com can sign in at the provider but is not on the list (shows the refusal)"
echo "the password for every stand-in user is in $pwfile"
