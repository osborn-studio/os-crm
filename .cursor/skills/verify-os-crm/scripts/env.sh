# Sourced by the verify-os-crm helpers. Paths and ports only. No secrets here.
SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
CACHE_DIR="${VERIFY_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/verify-os-crm}"
VERIFY_ROOT="${VERIFY_ROOT:-${TMPDIR:-/tmp}/verify-os-crm}"
VERIFY_PORT="${VERIFY_PORT:-18770}"           # web gateway (serves the SPA, proxies /api to the company worker)
VERIFY_WORKER_PORT="${VERIFY_WORKER_PORT:-18780}"  # company API worker (first company gets the base port)
VERIFY_DB_PORT="${VERIFY_DB_PORT:-18772}"     # throwaway MySQL 8
BASE_URL="http://127.0.0.1:$VERIFY_PORT"
COMPANY_CODE=TIANYU
# Tools outside the repo: pnpm 11 (the box pnpm is older than the repo's engines), MySQL 8.0.36 tarball,
# libaio/libncurses shims, a playwright venv.
MYSQL_VERSION=8.0.36
MYSQL_HOME="$CACHE_DIR/mysql-$MYSQL_VERSION-linux-glibc2.28-x86_64"
MYSQL_BIN="$MYSQL_HOME/bin"
LIB_DIR="$CACHE_DIR/lib"
PNPM_DIR="$CACHE_DIR/pnpm"
PNPM_BIN="$PNPM_DIR/node_modules/.bin"
VERIFY_TOOLS_VENV="${VERIFY_TOOLS_VENV:-$CACHE_DIR/tools}"
PY="$VERIFY_TOOLS_VENV/bin/python"
RUN_DIR="$VERIFY_ROOT/run"
LOG_DIR="$VERIFY_ROOT/logs"
EVIDENCE_ROOT="$VERIFY_ROOT/evidence"
# PATH for children: pnpm 11 first, mysql client (the repo smokes shell out to `mysql`).
CHILD_PATH="$PNPM_BIN:$CACHE_DIR/mysql-wrap:$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin"
