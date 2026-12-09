#!/usr/bin/env bash
# Makes the first-version data the upgrade test starts from, once (see make-v1-data.sh), and leaves it in
# ${LORE_V1_FIXTURE:-/tmp/lore-v1-fixture}. Runs BEFORE the stack tests, never beside them: a first-version server
# removes every sandbox it does not know, which are the other tests' sandboxes. Does nothing without the images.
set -euo pipefail
dir=${LORE_V1_FIXTURE:-/tmp/lore-v1-fixture}
docker image inspect lore-v1-server:test lore-v1-sandbox:test >/dev/null 2>&1 || { echo "no first-version images: the upgrade test will be skipped"; exit 0; }
[ -f "$dir.fixture.json" ] && { echo "first-version fixture present: $dir"; exit 0; }
sudo rm -rf "$dir"
"$(dirname "$0")/make-v1-data.sh" "$dir"
