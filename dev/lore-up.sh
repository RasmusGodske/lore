#!/usr/bin/env bash
# Starts (or rebuilds) the development stack's lore server wired to the stand-ins from dev/up.sh.
#   DEV_HOST / DEX_*_PORT as in dev/up.sh: the addresses *people's browsers* use for the providers (the issuers).
#   Lore itself reaches them over the shared docker network (internal_address).
set -euo pipefail
cd "$(dirname "$0")/.."
host=${DEV_HOST:-localhost}
gp=${DEX_GOOGLE_PORT:-5556}; ap=${DEX_AUTHENTIK_PORT:-5557}
export LORE_SIGNIN_METHODS_DEV=$(cat <<JSON
[{"id":"google","kind":"google","name":"Google","issuer":"http://$host:$gp/dex","internal_address":"http://dex-google:5556/dex","client_id":"lore","client_secret":"lore-dev-client-secret"},
 {"id":"authentik","kind":"authentik","name":"Authentik","issuer":"http://$host:$ap/dex","internal_address":"http://dex-authentik:5556/dex","client_id":"lore","client_secret":"lore-dev-client-secret"}]
JSON
)
docker compose -f docker-compose.yml -f dev/lore.override.yml up -d --build "$@"
