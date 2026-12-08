#!/usr/bin/env bash
# One-time deps (needs network): pnpm 11 into the cache, `pnpm install --frozen-lockfile`
# + prisma generate + `pnpm build` in the checkout, MySQL 8.0.36 generic tarball
# (extracted with python: this box has no xz), libaio shim, playwright venv.
set -euo pipefail
source "$(dirname "$0")/env.sh"
node -e 'process.exit(Number(process.versions.node.split(".")[0])>=24?0:1)' || { echo "Node >= 24 required (have $(node --version))" >&2; exit 1; }
for t in curl ss openssl python3 uv unshare; do command -v "$t" >/dev/null || { echo "missing tool: $t" >&2; exit 1; }; done
[[ -x /usr/bin/google-chrome || -n "$(command -v chromium || true)" ]] || { echo "need google-chrome or chromium" >&2; exit 1; }
mkdir -p "$CACHE_DIR" "$LOG_DIR" "$LIB_DIR"
if [[ ! -x "$PNPM_BIN/pnpm" ]]; then
  want="$(node -p 'require(process.argv[1]).packageManager.split("@")[1]' "$REPO_ROOT/package.json")"
  npm i --silent --no-audit --no-fund --prefix "$PNPM_DIR" "pnpm@$want" >"$LOG_DIR/pnpm-install.log" 2>&1 || { echo "pnpm install failed; see $LOG_DIR/pnpm-install.log" >&2; exit 1; }
fi
export PATH="$PNPM_BIN:$PATH"
if [[ ! -d "$REPO_ROOT/node_modules" ]]; then
  (cd "$REPO_ROOT" && pnpm install --frozen-lockfile >"$LOG_DIR/pnpm-ci.log" 2>&1) || { echo "pnpm install failed; see $LOG_DIR/pnpm-ci.log" >&2; exit 1; }
fi
if [[ ! -f "$REPO_ROOT/apps/api/dist/main.js" || ! -f "$REPO_ROOT/apps/web/dist/index.html" || "${VERIFY_REBUILD:-0}" == 1 ]]; then
  (cd "$REPO_ROOT" && pnpm --filter @partneros/database generate >"$LOG_DIR/build.log" 2>&1 && pnpm build >>"$LOG_DIR/build.log" 2>&1) || { echo "build failed; see $LOG_DIR/build.log" >&2; exit 1; }
fi
if [[ ! -x "$MYSQL_BIN/mysqld" ]]; then
  tgz="$CACHE_DIR/mysql-$MYSQL_VERSION.tar.xz"
  curl -fsSL -o "$tgz" "https://cdn.mysql.com/archives/mysql-8.0/mysql-$MYSQL_VERSION-linux-glibc2.28-x86_64.tar.xz" || { echo "mysql download failed" >&2; exit 1; }
  python3 -c 'import tarfile,sys;tarfile.open(sys.argv[1]).extractall(sys.argv[2])' "$tgz" "$CACHE_DIR" && rm -f "$tgz"
fi
if [[ ! -e "$LIB_DIR/libaio.so.1" ]]; then
  if ldconfig -p | grep -q 'libaio.so.1 '; then ln -sf "$(ldconfig -p | awk '/libaio.so.1 /{print $NF; exit}')" "$LIB_DIR/libaio.so.1"
  else
    idx="https://deb.debian.org/debian/pool/main/liba/libaio/"
    deb="$(curl -fsSL "$idx" | grep -o 'libaio1t64_[0-9.+~a-z-]*_amd64\.deb' | sort -uV | tail -1)"
    [[ -n "$deb" ]] || { echo "libaio deb not found" >&2; exit 1; }
    curl -fsSL -o "$CACHE_DIR/libaio.deb" "$idx$deb" && dpkg -x "$CACHE_DIR/libaio.deb" "$CACHE_DIR/libaio-x" \
      && ln -sf "$(ls "$CACHE_DIR"/libaio-x/usr/lib/x86_64-linux-gnu/libaio.so.1t64.* | head -1)" "$LIB_DIR/libaio.so.1" && rm -f "$CACHE_DIR/libaio.deb"
  fi
fi
[[ -e "$LIB_DIR/libncurses.so.6" ]] || { n="$(ldconfig -p | awk '/libncursesw?.so.6 /{print $NF; exit}')"; [[ -n "$n" ]] && ln -sf "$n" "$LIB_DIR/libncurses.so.6"; }
if ! "$PY" -c 'import playwright' 2>/dev/null; then
  [[ -x "$PY" ]] || uv venv -q --python 3.12 "$VERIFY_TOOLS_VENV"
  VIRTUAL_ENV="$VERIFY_TOOLS_VENV" uv pip install -q playwright==1.55.0
fi
if [[ ! -f "$CACHE_DIR/clockshift.so" || "$SKILL_DIR/scripts/clockshift.c" -nt "$CACHE_DIR/clockshift.so" ]]; then
  command -v gcc >/dev/null || { echo "missing tool: gcc (clock shim)" >&2; exit 1; }
  gcc -shared -fPIC -O2 -o "$CACHE_DIR/clockshift.so" "$SKILL_DIR/scripts/clockshift.c" -ldl
fi
# The repo's recovery code spawns `mysql` / `mysqldump` with a scrubbed environment (no LD_LIBRARY_PATH), so give them
# wrappers that carry the shim library path. drive.py points MYSQL_BIN_DIR here.
mkdir -p "$CACHE_DIR/mysql-wrap"
for t in mysql mysqldump mysqladmin; do
  printf '#!/bin/sh\nLD_LIBRARY_PATH="%s${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" exec "%s/%s" "$@"\n' "$LIB_DIR" "$MYSQL_BIN" "$t" > "$CACHE_DIR/mysql-wrap/$t"
  chmod +x "$CACHE_DIR/mysql-wrap/$t"
done
LD_LIBRARY_PATH="$LIB_DIR" "$MYSQL_BIN/mysqld" --version >/dev/null || { echo "mysqld does not start (missing libs?)" >&2; exit 1; }
echo "deps ok: node $(node --version), pnpm $(pnpm --version), $(LD_LIBRARY_PATH="$LIB_DIR" "$MYSQL_BIN/mysqld" --version | awk '{print "mysqld", $3}'), playwright $("$PY" -c 'import importlib.metadata as m;print(m.version("playwright"))')"
