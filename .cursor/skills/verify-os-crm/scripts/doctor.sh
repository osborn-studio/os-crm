#!/usr/bin/env bash
# Read-only: is the instance launch.sh started worth driving? Exit 0 = yes.
set -uo pipefail
source "$(dirname "$0")/env.sh"
ok=1
say() { printf '%-5s %s\n' "$1" "$2"; if [[ "$1" == FAIL ]]; then ok=0; fi; }
gw="$(cat "$RUN_DIR/gateway.pid" 2>/dev/null || true)"
if [[ -n "$gw" ]] && kill -0 "$gw" 2>/dev/null; then say OK "gateway pid $gw"; else say FAIL "gateway not running (see $LOG_DIR/gateway.log)"; fi
if [[ -n "$gw" ]] && ss -ltnpH "sport = :$VERIFY_PORT" 2>/dev/null | grep -q "pid=$gw,"; then
  say OK "port $VERIFY_PORT is owned by our gateway, bound to $(ss -ltnH "sport = :$VERIFY_PORT" | awk '{print $4}')"
else say FAIL "port $VERIFY_PORT is not owned by our gateway pid"; fi
if [[ -n "$gw" ]] && tr '\0' ' ' < "/proc/$gw/cmdline" 2>/dev/null | grep -q "deploy/local-accounts.mjs" && [[ "$(readlink "/proc/$gw/cwd")" == "$REPO_ROOT" ]]; then
  say OK "process is this checkout's deploy/local-accounts.mjs"; else say FAIL "pid is not this checkout's gateway"; fi
my="$(cat "$RUN_DIR/mysql.pid" 2>/dev/null || true)"
if [[ -n "$my" ]] && kill -0 "$my" 2>/dev/null; then say OK "mysqld pid $my (own datadir)"; else say FAIL "mysqld not running"; fi
if ss -ltnH "sport = :$VERIFY_DB_PORT" 2>/dev/null | grep -q '127.0.0.1:'; then say OK "mysql listens on loopback only"; else say FAIL "mysql port not on loopback"; fi
ready=$(curl -s -m 5 -H "X-Company-Code: $COMPANY_CODE" "$BASE_URL/api/v1/health/ready" || true)
[[ "$ready" == *'"database":"reachable"'* ]] && say OK "company worker /health/ready: database reachable" || say FAIL "/health/ready -> $ready"
comp=$(curl -s -m 5 "$BASE_URL/api/companies" || true)
[[ "$comp" == *"$COMPANY_CODE"* ]] && say OK "/api/companies lists $COMPANY_CODE" || say FAIL "/api/companies -> ${comp:0:120}"
page=$(curl -s -m 5 "$BASE_URL/"); [[ "$page" == *'id="root"'* ]] && say OK "/ serves the built React app" || say FAIL "/ does not serve the SPA (run setup.sh)"
cfg="$RUN_DIR/accounts/$COMPANY_CODE.json"
if [[ -f "$cfg" ]] && grep -q '"ACCOUNT_PURPOSE": "test"' "$cfg" && grep -q '127.0.0.1' "$cfg"; then say OK "company is purpose=test on a loopback database"; else say FAIL "company config missing or not a test company"; fi
for r in base ai-workflow approvals opportunity-actions business-plans trade-classification; do
  [[ -s "$LOG_DIR/demo-$r.log" ]] || say FAIL "demo installer step $r left no log"
done
say INFO "git head $(git -C "$REPO_ROOT" rev-parse --short HEAD), node $(node --version)"
[[ $ok == 1 ]] && echo "doctor: healthy" || { echo "doctor: unhealthy"; exit 1; }
