#!/usr/bin/env bash
# Stop only what launch.sh started (gateway + its workers, throwaway MySQL),
# delete $RUN_DIR (data dir, secrets, company config); keep evidence + logs.
set -uo pipefail
source "$(dirname "$0")/env.sh"
stop() { # pid [process-group]
  local pid="$1" grp="${2:-0}"
  kill -0 "$pid" 2>/dev/null || return 0
  if [[ $grp == 1 ]]; then kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid"; else kill -TERM "$pid" 2>/dev/null; fi
  for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.25; done
  if [[ $grp == 1 ]]; then kill -KILL -- "-$pid" 2>/dev/null; else kill -KILL "$pid" 2>/dev/null; fi
}
[[ -f "$RUN_DIR/gateway.pid" ]] && stop "$(cat "$RUN_DIR/gateway.pid")" 1
if [[ -f "$RUN_DIR/children.pid" ]]; then while read -r p; do [[ -n "$p" ]] && stop "$p" 1; done < "$RUN_DIR/children.pid"; fi
[[ -f "$RUN_DIR/mysql.pid" ]] && stop "$(cat "$RUN_DIR/mysql.pid")"
rm -rf "$RUN_DIR"
echo "stopped; evidence kept in $EVIDENCE_ROOT"
ls -1 "$EVIDENCE_ROOT" 2>/dev/null | tail -10
