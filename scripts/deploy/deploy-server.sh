#!/usr/bin/env bash
set -euo pipefail

artifact=${1:?Missing staging directory or archive}
release_id=${2:?Missing release ID}
revision=${3:?Missing revision}
deploy_root=${DEPLOY_ROOT:-/home/app}
site_origin=${SITE_ORIGIN:-https://xwtest.com.cn}
target="$deploy_root/xwtest"
backup="$deploy_root/xwtest-backups/$release_id"
stage=''
changed=false
started=$SECONDS
log() { echo "[$(date -u +%H:%M:%S)] $* (elapsed $((SECONDS - started))s)"; }

[[ "$release_id" =~ ^[0-9]+-[0-9]+$ ]]
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]
for executable in rsync tar curl sha256sum; do
  command -v "$executable" >/dev/null || { echo "Missing command: $executable" >&2; exit 1; }
done
test -f "$target/index.html" || { echo "Existing site not found: $target" >&2; exit 1; }
test ! -e "$backup" || { echo "Backup already exists: $backup" >&2; exit 1; }

cleanup() {
  result=$?
  trap - EXIT
  if [[ "$result" -ne 0 && "$changed" == true ]]; then
    echo "Deployment failed; restoring frontend from $backup" >&2
    # Keep runtime data and hashed assets, including files needed by open browser tabs.
    if ! rsync -a --checksum --delay-updates --exclude=/data/ "$backup/" "$target/"; then
      echo "Automatic restore failed. Restore this backup manually: $backup" >&2
    fi
    if [[ ! -f "$backup/deploy-version.txt" ]]; then
      rm -f "$target/deploy-version.txt"
    fi
  fi
  [[ -z "$stage" ]] || rm -rf "$stage"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

log 'Validating uploaded build'
if [[ -d "$artifact" ]]; then
  # Only consume this run's isolated directory; never chmod or clean the live site.
  [[ "$artifact" == "$deploy_root/xwtest-deploy/$release_id/site" ]]
  test ! -L "$artifact"
  test ! -L "$(dirname "$artifact")"
  test ! -L "$deploy_root/xwtest-deploy"
  stage=$artifact
  test -s "$(dirname "$stage")/SHA256SUMS"
  test -z "$(find "$stage" -type l -print -quit)"
  (cd "$stage" && sha256sum --check --quiet ../SHA256SUMS)
  log 'SHA-256 verification passed'
else
  # Retain archive support for previously prepared releases and recovery tooling.
  stage=$(mktemp -d "$deploy_root/.xwtest-stage.XXXXXX")
  tar -xzf "$artifact" -C "$stage"
fi
for page in index.html products/index.html contact/index.html; do
  test -s "$stage/$page" || { echo "Missing built page: $page" >&2; exit 1; }
done
[[ "$(cat "$stage/deploy-version.txt")" == "$revision" ]]
# Build artifacts must never supply runtime data or symlinks into the server filesystem.
test ! -e "$stage/data"
test -z "$(find "$stage" -type l -print -quit)"
find "$stage" -type d -exec chmod 755 {} +
find "$stage" -type f -exec chmod 644 {} +

log 'Backing up current frontend'
mkdir -p "$backup"
rsync -a --exclude=/data/ "$target/" "$backup/"
log 'Publishing verified files'
changed=true
rsync -a --checksum --delay-updates --exclude=/data/ --exclude=/index.html "$stage/" "$target/"
cp "$stage/index.html" "$target/.index.html.deploy"
chmod 644 "$target/.index.html.deploy"
mv -f "$target/.index.html.deploy" "$target/index.html"
# Nginx must be able to read files regardless of the SSH user's umask.
chmod 755 "$target"

log 'Checking public revision and routes'
curl_options=(--noproxy '*' --fail --silent --show-error --location --connect-timeout 10 --max-time 30)
served_revision=$(curl "${curl_options[@]}" "$site_origin/deploy-version.txt?release=$release_id")
[[ "$served_revision" == "$revision" ]] || { echo 'Published revision does not match' >&2; exit 1; }
for route in / /products/ /contact/; do
  log "Checking $route"
  curl "${curl_options[@]}" --output /dev/null "$site_origin$route"
done
changed=false
log "Published $revision. Frontend backup: $backup"
