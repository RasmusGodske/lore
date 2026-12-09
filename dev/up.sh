#!/usr/bin/env bash
# Starts the development stand-ins. Environment:
#   DEV_HOST          address browsers and lore use for the stand-ins (default localhost)
#   DEV_LORE_URLS     comma list of lore's external base URLs, for the Dex redirect list
#   DEV_PASSWORD_FILE where the demo password for the stand-in users is kept (default ~/.lore-dev/demo-password)
set -euo pipefail
cd "$(dirname "$0")"
host=${DEV_HOST:-localhost}
pwfile=${DEV_PASSWORD_FILE:-$HOME/.lore-dev/demo-password}
mkdir -p "$(dirname "$pwfile")" .generated
[ -s "$pwfile" ] || { head -c 12 /dev/urandom | base64 | tr -d '/+=' > "$pwfile"; chmod 600 "$pwfile"; }
hash=$(docker run --rm httpd:2.4-alpine htpasswd -nbBC 10 x "$(cat "$pwfile")" | cut -d: -f2 | sed 's/^\$2y/$2a/')
lore_urls=${DEV_LORE_URLS:-http://localhost:8480,http://localhost:8591,http://localhost:5181,http://localhost:5182,http://localhost:5183,http://localhost:5184}
redirects=$(echo "$lore_urls" | tr ',' '\n' | sed 's|$|/auth/callback|; s|^|"|; s|$|"|' | paste -sd, -)
users=""
for u in admin ana ben chris maria nobody; do
  dom=example.com; [ "$u" = maria ] && dom=gmail.com
  users+="  - { email: $u@$dom, hash: \"$hash\", username: $u, userID: dev-$u }"$'\n'
done
render() { # name port
  sed -e "s|@ISSUER@|http://$host:$2/dex|" -e "s|@REDIRECTS@|$redirects|" dex/config.tmpl.yaml \
    | awk -v users="$users" '{ if ($0=="@USERS@") printf "%s", users; else print }' > ".generated/dex-$1.yaml"
}
render google "${DEX_GOOGLE_PORT:-5556}"
render authentik "${DEX_AUTHENTIK_PORT:-5557}"
docker compose -f docker-compose.dev.yml up -d
# Dex reads its configuration once: restart it so a changed redirect list takes effect.
docker compose -f docker-compose.dev.yml restart dex-google dex-authentik >/dev/null
export AWS_ACCESS_KEY_ID=devaccess AWS_SECRET_ACCESS_KEY=devsecretkey1 AWS_DEFAULT_REGION=us-east-1
aws() { docker run --rm --network host -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION amazon/aws-cli --endpoint-url "http://localhost:${DEV_S3_PORT:-8000}" "$@"; }
for i in $(seq 30); do aws s3api list-buckets >/dev/null 2>&1 && break; sleep 1; done
aws s3api head-bucket --bucket locked 2>/dev/null || {
  aws s3api create-bucket --bucket locked --object-lock-enabled-for-bucket >/dev/null
  aws s3api put-object-lock-configuration --bucket locked --object-lock-configuration \
    '{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"COMPLIANCE","Days":1}}}'; }
aws s3api head-bucket --bucket plain 2>/dev/null || aws s3api create-bucket --bucket plain >/dev/null
echo "dev stand-ins up: dex-google :${DEX_GOOGLE_PORT:-5556}, dex-authentik :${DEX_AUTHENTIK_PORT:-5557}, s3 :${DEV_S3_PORT:-8000} (buckets locked, plain; devaccess/devsecretkey1), gateway :${DEV_GATEWAY_PORT:-8490}"
echo "stand-in users: admin@, ana@, ben@, chris@example.com; password in $pwfile"
