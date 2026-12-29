#!/usr/bin/env bash
# Start the whole product, isolated, on throwaway state (run it inside the no-network
# namespace; session.sh does):
#   1. MySQL 8.0.36 (own datadir under $RUN_DIR, 127.0.0.1:$VERIFY_DB_PORT)
#   2. the repo's multi-company gateway (deploy/local-accounts.mjs serve) on $VERIFY_PORT
#   3. company TIANYU (purpose=test) created through the gateway's management API, so it gets
#      its own database, its own DB user and its own API worker
#   4. the repo's own fictional Tianyu demo installers: base data (15,000 customers, ...),
#      ai-workflow, approval scenarios, opportunity actions, business plans, trade classification
# Secrets are generated per run into $RUN_DIR (0600) and are never printed.
set -euo pipefail
source "$(dirname "$0")/env.sh"
alive() { [[ -f "$RUN_DIR/gateway.pid" ]] && kill -0 "$(cat "$RUN_DIR/gateway.pid")" 2>/dev/null; }
if alive; then echo "already running $BASE_URL"; exit 0; fi
for p in "$VERIFY_PORT" "$VERIFY_WORKER_PORT" "$VERIFY_DB_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "port $p is owned by someone else; set VERIFY_PORT / VERIFY_WORKER_PORT / VERIFY_DB_PORT" >&2; exit 2; fi
done
[[ -x "$MYSQL_BIN/mysqld" && -f "$REPO_ROOT/apps/api/dist/main.js" && -f "$REPO_ROOT/apps/web/dist/index.html" ]] || { echo "run setup.sh first" >&2; exit 1; }
rm -rf "$RUN_DIR"; mkdir -p "$RUN_DIR/accounts" "$LOG_DIR" "$EVIDENCE_ROOT"; chmod 700 "$RUN_DIR"
export LD_LIBRARY_PATH="$LIB_DIR"
( umask 077; openssl rand -hex 16 > "$RUN_DIR/db.pw" )
DBPW="$(cat "$RUN_DIR/db.pw")"
SOCK="$RUN_DIR/mysql.sock"
"$MYSQL_BIN/mysqld" --no-defaults --initialize-insecure --basedir="$MYSQL_HOME" --datadir="$RUN_DIR/mysql" >"$LOG_DIR/mysql-init.log" 2>&1 \
  || { echo "mysqld --initialize failed; see $LOG_DIR/mysql-init.log" >&2; exit 1; }
setsid "$MYSQL_BIN/mysqld" --no-defaults --basedir="$MYSQL_HOME" --datadir="$RUN_DIR/mysql" --socket="$SOCK" --mysqlx=OFF \
  --port="$VERIFY_DB_PORT" --bind-address=127.0.0.1 --skip-name-resolve --pid-file="$RUN_DIR/mysql.pid" --log-error="$LOG_DIR/mysqld.log" \
  --max-connections=400 --innodb-buffer-pool-size=512M --innodb-flush-log-at-trx-commit=0 --skip-log-bin </dev/null >/dev/null 2>&1 &
for _ in $(seq 1 120); do [[ -S "$SOCK" ]] && "$MYSQL_BIN/mysqladmin" --no-defaults -uroot -S "$SOCK" ping >/dev/null 2>&1 && break; sleep 0.5; done
"$MYSQL_BIN/mysql" --no-defaults -uroot -S "$SOCK" <<SQL || { echo "mysql bootstrap failed; see $LOG_DIR/mysqld.log" >&2; exit 1; }
ALTER USER 'root'@'localhost' IDENTIFIED BY '$DBPW';
CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '$DBPW';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;
SQL
echo "mysql up on 127.0.0.1:$VERIFY_DB_PORT (own datadir)"
# Prisma's schema engine panics ("valid PEM is mandatory") against this tarball's self-signed TLS
# unless the URL says to accept it. Loopback only, throwaway server.
ROOT_URL="mysql://root:$DBPW@127.0.0.1:$VERIFY_DB_PORT/?sslaccept=accept_invalid_certs"
cd "$REPO_ROOT"
( umask 077; printf 'ACCOUNT_ROOT_DATABASE_URL=%s\n' "$ROOT_URL" > "$RUN_DIR/gateway.env" )
env -i PATH="$CHILD_PATH" HOME="$HOME" LD_LIBRARY_PATH="$LIB_DIR" ACCOUNT_ROOT_DATABASE_URL="$ROOT_URL" ACCOUNT_DIRECTORY="$RUN_DIR/accounts" \
  ACCOUNT_WEB_PORT="$VERIFY_PORT" ACCOUNT_BASE_PORT="$VERIFY_WORKER_PORT" setsid node deploy/local-accounts.mjs serve </dev/null >>"$LOG_DIR/gateway.log" 2>&1 &
echo $! > "$RUN_DIR/gateway.pid"
for _ in $(seq 1 100); do
  [[ "$(curl -s -o /dev/null -w '%{http_code}' -m 2 "$BASE_URL/api/companies" || true)" == 200 ]] && break
  alive || { echo "gateway exited; see $LOG_DIR/gateway.log" >&2; exit 1; }; sleep 0.3
done
TOKEN="$(cat "$RUN_DIR/accounts/management-token.txt")"
code=$(curl -s -o /dev/null -w '%{http_code}' -m 300 -X POST "$BASE_URL/__accounts/api" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"code\":\"$COMPANY_CODE\",\"name\":\"天雨阀门（验证）\",\"purpose\":\"test\"}")   # body holds the throwaway admin password: not printed, not kept
[[ "$code" == 201 ]] || { echo "company create -> HTTP $code; see $LOG_DIR/gateway.log" >&2; exit 1; }
for _ in $(seq 1 120); do
  [[ "$(curl -s -m 3 -H "X-Company-Code: $COMPANY_CODE" "$BASE_URL/api/v1/health/ready" || true)" == *'"ready"'* ]] && break; sleep 0.5
done
echo "company $COMPANY_CODE up (own database + worker on $VERIFY_WORKER_PORT); installing the fictional Tianyu demo ..."
CFG="$RUN_DIR/accounts/$COMPANY_CODE.json"
step() { # name script [extra args]
  local n="$1" s="$2"; shift 2
  local t0=$SECONDS rc=(); [[ "$n" == base ]] || rc=(--receipt "$RUN_DIR/receipt-$n.json")   # receipts stay in the run dir, not the checkout's .local/
  if env -i PATH="$CHILD_PATH" HOME="$HOME" LD_LIBRARY_PATH="$LIB_DIR" node "scripts/$s" "$@" "${rc[@]}" --company-config "$CFG" --confirm-fictional-tianyu >"$LOG_DIR/demo-$n.log" 2>&1; then
    echo "  $n ok ($((SECONDS-t0))s)"
  else echo "  $n FAILED; tail of $LOG_DIR/demo-$n.log:" >&2; tail -n 5 "$LOG_DIR/demo-$n.log" | cut -c1-300 >&2; exit 1; fi
}
step base tianyu-demo.mjs --apply
step ai-workflow tianyu-ai-workflow.mjs --base-url "$BASE_URL"
step approvals tianyu-approval-scenarios.mjs --base-url "$BASE_URL"
step opportunity-actions tianyu-opportunity-actions.mjs
step business-plans tianyu-business-plans.mjs --base-url "$BASE_URL"
step trade-classification tianyu-trade-classification.mjs --base-url "$BASE_URL"
pgrep -P "$(cat "$RUN_DIR/gateway.pid")" > "$RUN_DIR/children.pid" || true
echo "ready $BASE_URL (login: company TIANYU)"
