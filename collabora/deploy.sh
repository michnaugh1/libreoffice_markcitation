#!/usr/bin/env bash
# Deploy the TOA Collabora extension to the NUC. Usage: collabora/deploy.sh
# Order: tests -> v<ver>/ rsync (+touch) -> prune -> write root files incl. version.json/ver.js ->
# restart -> healthy -> verify over HTTPS. Collabora serves extension files from memory as of
# container start, so the root files written here only take effect at the restart (no exposure gap).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # .../collabora

# Server details live in collabora/deploy.env (git-ignored; copy deploy.env.example).
# Values there (or in the environment) override these defaults.
[[ -f "$HERE/deploy.env" ]] && source "$HERE/deploy.env"
HOST="${TOA_DEPLOY_HOST:-}"                     # ssh host running the Collabora container
REMOTE_DIR="${TOA_REMOTE_DIR:-Dev/nextcloud/collabora/extensions/toa/}"   # relative to the ssh home
REMOTE_DIR="${REMOTE_DIR%/}/"
CONTAINER="${TOA_CONTAINER:-nextcloud-collabora}"
URL="${TOA_COLLABORA_URL:-}"                    # https://<collabora-host>/browser/dist/extensions/toa/manifest.json
if [[ -z "$HOST" || -z "$URL" ]]; then
  echo "deploy.sh: set TOA_DEPLOY_HOST and TOA_COLLABORA_URL in collabora/deploy.env (see deploy.env.example)" >&2
  exit 2
fi
if [[ "$URL" != */manifest.json ]]; then
  echo "deploy.sh: TOA_COLLABORA_URL must end with /manifest.json (got: $URL)" >&2
  exit 2
fi
BASE="${URL%manifest.json}"
SSH=(ssh -o BatchMode=yes)
RSH="ssh -o BatchMode=yes"

[[ $# -eq 0 ]] || { echo "usage: deploy.sh (no options; a restart is always required)" >&2; exit 2; }

echo "== tests"
(cd "$HERE" && node --test tests/)

# Version = short HEAD (+ timestamp if collabora/ is dirty). Files live in v<ver>/ because Collabora
# serves extension files with a 128-day cache.
VER="$(git -C "$HERE" rev-parse --short HEAD)"
if [[ -n "$(git -C "$HERE" status --porcelain -- "$HERE")" ]]; then VER="$VER-$(date +%s)"; fi
echo "== version $VER"

TMPV="$(mktemp -d)"
trap 'rm -rf "$TMPV"' EXIT

# Collabora resets the HTTP/2 stream on tiny files (curl exit 92/18) even with a complete body;
# tolerate a non-zero exit and judge by the body / status.
http_code() { curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null || true; }

echo "== rsync"
"${SSH[@]}" "$HOST" "mkdir -p $(printf '%q' "${REMOTE_DIR}v$VER")"
rsync -a --delete -e "$RSH" --exclude=dev.html --exclude=/index.html --exclude=/manifest.json --exclude=/version.json --exclude=/ver.js \
  "$HERE/toa/" "$HOST:${REMOTE_DIR}v$VER/"
# rsync -a copies the source dir's mtime; make the new dir the newest.
"${SSH[@]}" "$HOST" "touch $(printf '%q' "${REMOTE_DIR}v$VER")"
# Prune: never the version just deployed; keep it plus the 2 newest others (3 total) by mtime.
"${SSH[@]}" "$HOST" "cd $(printf '%q' "$REMOTE_DIR") && ls -dt v*/ 2>/dev/null | grep -E '^v[0-9a-f]{4,}(-[0-9]+)?/\$' | grep -vx $(printf '%q' "v$VER/") | tail -n +3 | xargs -r rm -rf --"

echo "== write root files (loader, manifest, icon, version.json, ver.js)"
printf '{"v":"%s"}\n' "$VER" > "$TMPV/version.json"
printf 'window.TOA_VERSION="%s";\n' "$VER" > "$TMPV/ver.js"
rsync -a -e "$RSH" "$HERE/toa/index.html" "$HERE/toa/manifest.json" "$HERE/toa/icon.png" "$TMPV/version.json" "$TMPV/ver.js" "$HOST:$REMOTE_DIR"

echo "== restart $CONTAINER"
"${SSH[@]}" "$HOST" "docker restart $(printf '%q' "$CONTAINER")" >/dev/null
echo "== waiting for healthy (max 90 s)"
ok=0
for _ in $(seq 1 45); do
  st="$("${SSH[@]}" "$HOST" "docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $(printf '%q' "$CONTAINER")" 2>/dev/null || true)"
  if [[ "$st" == "healthy" || "$st" == "running" ]]; then ok=1; break; fi
  sleep 2
done
if [[ $ok -ne 1 ]]; then echo "FAIL: $CONTAINER not healthy within 90 s (last status: ${st:-none})" >&2; exit 1; fi

echo "== check v$VER is served"
code="$(http_code "$URL")"
[[ "$code" == "200" ]] || { echo "FAIL: manifest HTTP $code" >&2; exit 1; }
echo "OK: manifest 200"
for p in index.html "v$VER/panel.html" "v$VER/js/panel.js" "v$VER/dialogs/confirm.html"; do
  code="$(http_code "$BASE$p")"
  echo "$code  $p"
  [[ "$code" == "200" ]] || { echo "FAIL: $p HTTP $code" >&2; exit 1; }
done

# Retry each check up to 3 times, 1 s apart (the server sometimes resets tiny-file responses).
check_version() {
  local i vbody jbody ok_v=0 ok_j=0
  for i in 1 2 3; do
    vbody="$(curl -sS --max-time 15 "$BASE""version.json?t=$(date +%s)" 2>/dev/null || true)"
    if printf '%s' "$vbody" | python3 -c 'import sys,json; sys.exit(0 if json.load(sys.stdin).get("v")==sys.argv[1] else 1)' "$VER" 2>/dev/null; then ok_v=1; break; fi
    sleep 1
  done
  echo "version.json: $vbody"
  for i in 1 2 3; do
    jbody="$(curl -sS --max-time 15 "$BASE""ver.js?t=$(date +%s)" 2>/dev/null || true)"
    if [[ "$jbody" == "window.TOA_VERSION=\"$VER\";" ]]; then ok_j=1; break; fi
    sleep 1
  done
  echo "ver.js: $jbody"
  [[ $ok_v -eq 1 ]] || { echo "FAIL: version.json does not report v=$VER" >&2; return 1; }
  [[ $ok_j -eq 1 ]] || { echo "FAIL: ver.js does not report $VER" >&2; return 1; }
}
check_version
echo "OK: deployed v$VER"
