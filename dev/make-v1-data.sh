#!/usr/bin/env bash
# Makes the data directory of a *first-version* server with some life in it, for the upgrade test:
#   a bundle root and two landed sessions (history), three users with tokens (one name is not an email address),
#   and a session still open with a committed-but-unpushed change, an uncommitted edit and a new file.
# Needs the images lore-v1-server:test and lore-v1-sandbox:test (built from `git archive <the v1 commit>`):
#   mkdir v1 && git archive main | tar -x -C v1 && docker build -f v1/packages/server/Dockerfile -t lore-v1-server:test v1 \
#     && docker build -f v1/sandbox/Dockerfile -t lore-v1-sandbox:test v1
# Usage: dev/make-v1-data.sh <empty output dir>   (writes <dir> and <dir>.fixture.json with the tokens)
set -euo pipefail
out=$(realpath -m "${1:?output directory}")
[ -z "$(ls -A "$out" 2>/dev/null)" ] || { echo "$out is not empty" >&2; exit 1; }
mkdir -p "$out"
name=lore-v1-fixture; net=lore-net-v1; port=${V1_PORT:-8470}
docker rm -f $name >/dev/null 2>&1 || true
docker network inspect $net >/dev/null 2>&1 || docker network create --internal $net >/dev/null
docker run -d --name $name -p $port:8080 \
  -e LORE_DATA_DIR=/srv/lore -e LORE_HOST_DATA_DIR="$out" -e LORE_SANDBOX_IMAGE=lore-v1-sandbox:test \
  -e LORE_SANDBOX_NETWORK=$net -e LORE_SERVER_HOST=$name -e LORE_SANDBOX_RUNTIME="${LORE_SANDBOX_RUNTIME:-runc}" \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$out":/srv/lore lore-v1-server:test >/dev/null
docker network connect $net $name
for i in $(seq 40); do curl -sf localhost:$port/health >/dev/null && break; sleep 1; done
admin() { docker exec $name lore-admin "$@" | tr -d '\r'; }
admin user create ana@example.com --admin >/dev/null; admin user create ben@example.com >/dev/null; admin user create report-bot >/dev/null
tok_ana=$(admin token create ana@example.com laptop); tok_ben=$(admin token create ben@example.com claude-code); tok_bot=$(admin token create report-bot nightly)
call() { # token method path [json]
  curl -s -X "$2" -H "authorization: Bearer $1" -H 'content-type: application/json' ${4:+-d "$4"} "localhost:$port$3"; }
sess() { call "$1" POST /sessions "{\"purpose\":\"$2\"}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])'; }
exec_in() { python3 -c 'import sys,json; print(json.dumps({"command": sys.argv[1]}))' "$3" | call "$1" POST "/sessions/$2/exec" "$(cat)" >/dev/null; }
land() { exec_in "$1" "$2" "git add -A && git commit -qm \"$3\" && git push origin HEAD 2>&1"; }
s1=$(sess "$tok_ana" "Add Acme"); exec_in "$tok_ana" "$s1" "mkdir -p customers && printf -- '---\ntitle: Acme\ntype: Customer\n---\n# Acme\n\nFirst version.\n' > customers/acme.md"; land "$tok_ana" "$s1" "Add Acme"
call "$tok_ana" DELETE "/sessions/$s1" >/dev/null
s2=$(sess "$tok_ben" "Acme grew"); exec_in "$tok_ben" "$s2" "echo 'Second line, by Ben.' >> customers/acme.md"; land "$tok_ben" "$s2" "Acme grew"
call "$tok_ben" DELETE "/sessions/$s2" >/dev/null
s3=$(sess "$tok_ben" "Work in progress")
exec_in "$tok_ben" "$s3" "echo 'committed, never pushed' > local-commit.md && git add -A && git commit -qm 'local only' && echo 'edited after the commit' >> customers/acme.md && echo 'brand new, untracked' > untracked.md"
head=$(docker exec -w /srv/lore lore-v1-fixture git --git-dir=knowledge.git rev-parse main | tr -d '\r')
python3 - "$out.fixture.json" <<PY
import json,sys
json.dump({"tokens":{"ana":"$tok_ana","ben":"$tok_ben","bot":"$tok_bot"},"open_session":"$s3","main":"$head","landed":["$s1","$s2"],"port":$port}, open(sys.argv[1],"w"))
PY
docker rm -f $name >/dev/null
echo "v1 data in $out; tokens in $out.fixture.json"
