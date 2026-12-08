#!/usr/bin/env bash
set -euo pipefail

: "${XWTEST_SSH_CONFIG:?Missing SSH configuration}"
: "${REMOTE_DIR:?Missing remote staging directory}"
: "${RUNNER_TEMP:?Missing runner temporary directory}"
[[ "$REMOTE_DIR" =~ ^/home/app/xwtest-deploy/[0-9]+-[0-9]+$ ]]
test -s "$RUNNER_TEMP/SHA256SUMS"
test -s dist/deploy-version.txt
test ! -e dist/data
test -z "$(find dist -type l -print -quit)"
export RSYNC_RSH="ssh -F '$XWTEST_SSH_CONFIG'"
started=$SECONDS
heartbeat=''
cleanup() {
  if [[ -n "$heartbeat" ]]; then
    kill "$heartbeat" 2>/dev/null || true
    wait "$heartbeat" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# rsync progress uses carriage returns. Convert them for readable Actions logs.
# A heartbeat also makes checksum scans visible when no payload is being sent.
(
  sleeper=''
  trap '[[ -z "$sleeper" ]] || kill "$sleeper" 2>/dev/null || true; exit 0' TERM INT
  while true; do
    sleep 20 &
    sleeper=$!
    wait "$sleeper"
    echo "[$(date -u +%H:%M:%S)] Incremental upload active; elapsed $((SECONDS - started))s"
  done
) &
heartbeat=$!
echo "Uploading changed files; unchanged content is copied locally from the live site."
# --copy-dest makes independent copies, never hard links to live files.
# Checksums ignore fresh checkout timestamps and detect same-size content edits.
# The destination is isolated staging; no --delete or --inplace touches the live site.
rsync -rltz --checksum --no-whole-file --copy-dest=/home/app/xwtest \
  --timeout=120 --info=progress2 --stats --outbuf=L \
  dist/ "xwtest-deploy:$REMOTE_DIR/site/" 2>&1 | stdbuf -oL tr '\r' '\n' | tee "$RUNNER_TEMP/upload-stats.log"
rsync -t --timeout=120 --stats \
  "$RUNNER_TEMP/SHA256SUMS" scripts/deploy/deploy-server.sh "xwtest-deploy:$REMOTE_DIR/"
echo "Incremental upload completed in $((SECONDS - started))s"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo '### Incremental upload'
    echo "Elapsed: $((SECONDS - started))s. Logical file sizes and actual protocol bytes are reported separately below."
    echo '```text'
    tail -n 18 "$RUNNER_TEMP/upload-stats.log"
    echo '```'
  } >> "$GITHUB_STEP_SUMMARY"
fi
