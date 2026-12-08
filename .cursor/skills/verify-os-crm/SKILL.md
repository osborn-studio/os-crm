---
name: verify-os-crm
description: Drive os-crm (伴圆 CRM - customer pools, leads, opportunity board, contracts, receivables, approvals, multi-company local gateway) the way sales reps, managers, the boss and the admin do - sign in with a company code, walk every menu, search / claim / return customers, export Excel, approve and reject in the approval centre, read the dashboard - plus the API contract (auth lifecycle, role data scopes, idempotent writes, money reconciliation) and the repo's own 21 real-MySQL regression scripts, on a throwaway MySQL 8 and the repo's fictional Tianyu demo, in a no-network namespace. Use to prove a change under apps/api, apps/web, packages/database, deploy or scripts works end to end, or when asked to "verify os-crm".
---

# verify-os-crm

Product: a pnpm monorepo. `apps/api` (NestJS, `/api/v1`, Swagger JSON at `/api/docs-json`)
and `apps/web` (React + antd, built to `apps/web/dist`) over MySQL 8 (Prisma, `packages/database`).
Real installs run the multi-company gateway `deploy/local-accounts.mjs serve`: one web port,
a management API under `/__accounts` (loopback + Host check + machine token), and per company
its own database, its own DB user and its own API worker. Users sign in with a **company code**,
a username and a password. The repo ships a fictional demo company TIANYU (天雨阀门, a valve
maker: 15,000 customers, 2,406 opportunities, 361 contracts, 36 approval flows, 14 accounts)
with installers under `scripts/tianyu-*.mjs`. This skill launches exactly that, so what you
drive is the real product on real data - no mocks.

## Ground rules

- Changes no product code and never weakens a check to pass. It only reads the repo
  (it builds `node_modules`, `dist` and `.turbo`, all git-ignored).
- Never connects out. `session.sh` runs everything inside `unshare -rn` (loopback only).
  Anything that needs an external credential or a host tool the box lacks is BLOCKED
  (feature `blocked`), never PASS.
- Secrets (MySQL root password, the company's JWT/encryption keys and the gateway
  management token) are generated per run into `$VERIFY_ROOT/run/` (mode 0600), are never
  printed, and `cleanup.sh` deletes them. The demo accounts' password `12345` is public
  (`demo/tianyu/README.md`) and used only through `drive.py`.
- Ports: gateway/web 18770, company API worker 18780, MySQL 18772 (all 127.0.0.1). Not the
  repo's 3000/4000/3306 defaults.
- The repo's AGENTS.md rules apply to anything you add: no direct SQL tools for agents,
  secrets out of Git, never take tenant/actor from a tool body, never claim a planned
  check passed. HTTP fixture tests are not real-database tests; the `repo-smokes` ones are.

## Quick start

```bash
.cursor/skills/verify-os-crm/scripts/session.sh                 # every feature (~15 min: demo install ~3 min, UI ~6 min, smokes ~6 min)
.cursor/skills/verify-os-crm/scripts/session.sh api-scope ui-approval
```

`session.sh` = `setup.sh` (network, once: pnpm 11 in `~/.cache/verify-os-crm`, `pnpm install
--frozen-lockfile`, prisma generate, `pnpm build`, MySQL 8.0.36 generic tarball, libaio shim,
playwright venv) then, in the namespace: `launch.sh` -> `doctor.sh` -> `drive.py <features>`
-> `cleanup.sh` (always, via trap). It is long: run it in the background and poll the log if
your shell has a time limit. Exit 0 only if every check passed and nothing is BLOCKED; while
external-credential paths exist the exit is 1 by design.

Pieces, usable on their own: `setup.sh`, `launch.sh` (idempotent: "already running"),
`doctor.sh` (read-only health), `drive.py` (needs a launched instance), `cleanup.sh`.

## Launch / Doctor

`launch.sh`: throwaway MySQL (own datadir, root password from `openssl rand`) -> gateway on
18770 -> `POST /__accounts/api` creates company TIANYU (`purpose: test`; its response holds the
company admin's initial password and is discarded) -> the repo's installers in the order of
`demo/tianyu/README.md`: `tianyu-demo --apply`, `ai-workflow`, `approval-scenarios`,
`opportunity-actions`, `business-plans`, `trade-classification` (receipts go to the run dir, not
the checkout's `.local/`). Prisma's schema engine panics on this MySQL tarball's self-signed
TLS unless the URL carries `?sslaccept=accept_invalid_certs`; loopback only.

`doctor.sh` checks: gateway pid owns the port and is this checkout's `local-accounts.mjs`;
mysqld alive and loopback-only; company worker `/health/ready` says database reachable;
`/api/companies` lists TIANYU; the SPA is served; the company is `purpose=test` on a loopback DB.

## Drive

`python3 scripts/drive.py [feature ...]` (use the playwright venv python: `$CACHE/tools/bin/python`).
Features (details in `features/README.md`):

| feature | what it does |
|---|---|
| `api-gateway` | companies list, management-API guard (no/wrong token, Host check), SPA deep links, health, Swagger |
| `api-auth` | all 14 demo accounts sign in; wrong password / bad username / missing company; `/me`, sessions, refresh rotation, logout revocation, refresh-reuse detection |
| `api-seed` | demo installer results visible through the API (per-kind totals, flows, pending approvals) |
| `api-scope` | per-role data scopes over 10 resource kinds, cross-owner read denial, admin-only endpoints 403 |
| `api-finance` | signed = received + unpaid, invoiced = received + unpaid, boss >= manager >= sales, report list sums to the headline |
| `api-write` | create customer, idempotent replay, duplicate 409, stale-edit 409, follow-up, claim / return, permission denials |
| `api-approval` | who may decide, approve / reject / withdraw, events, counters, double-decision refused |
| `ui-login` | company select, validation, wrong password, session reload, sign-out, route guard |
| `ui-nav` | every menu entry of boss / manager / sales / admin renders and routes; 404; sales cannot open `/system` |
| `ui-dashboard` | cards render, money adds up, equals the API headline for the shown period |
| `ui-board` | stage columns, badges sum to the cards on the page, detail panel |
| `ui-customers` | search, detail drawer, Excel export (real xlsx), claim and return through the dialogs, create-customer dialog |
| `ui-approval` | queue count = API, approve and reject through the dialogs, audit trail, API status |
| `repo-check` | `pnpm public:audit` and `pnpm check` (typecheck, eslint max-warnings 0, jest, build) |
| `repo-smokes` | the 20 CI regression scripts + `smoke.mjs`, each on its own fresh database |
| `blocked` | everything needing DingTalk / Feishu / DashScope / Yonyou / OSS / SMTP / docker / registry |

## Evidence

`$VERIFY_ROOT/evidence/<stamp>-<feature>/summary.json` (+ screenshots, logs, the exported xlsx).
`$VERIFY_ROOT` defaults to `/tmp/verify-os-crm`; logs in `$VERIFY_ROOT/logs`. A claim of
"verified" must cite a `summary.json` with 0 FAIL; BLOCKED counts are reported next to the passes.

## Cleanup

`cleanup.sh` stops only the pids `launch.sh` recorded (gateway process group, its workers,
mysqld), then deletes `$VERIFY_ROOT/run` (data dir, secrets, company config). Evidence and logs stay.
The tool cache in `~/.cache/verify-os-crm` is kept on purpose.

## Maintain

When a feature changes: update the expected numbers in `drive.py` (`api-seed`, `api-scope`
matrix) from `features/README.md`'s source column, rerun the affected feature, and keep the
map honest: a feature that cannot be proven here stays BLOCKED with the reason.
