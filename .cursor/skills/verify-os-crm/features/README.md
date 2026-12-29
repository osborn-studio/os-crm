# Feature map: os-crm

One row per user-visible feature. `proof` is the `drive.py` feature that exercises it;
`source` is where the behaviour (and the expected number) comes from. A feature that cannot be
proven offline is listed under "Blocked" with its reason - never silently dropped.
Expected numbers are for the repo's fictional Tianyu demo as `launch.sh` installs it
(`demo/tianyu/manifest.json` + `tianyu-ai-workflow` + `tianyu-approval-scenarios` +
`tianyu-opportunity-actions` + `tianyu-business-plans` + `tianyu-trade-classification`).

## Product surface

| feature | proof | source |
|---|---|---|
| Company-code sign-in, sessions, refresh rotation, logout, reuse detection | `api-auth`, `ui-login` | `apps/api/src/modules/auth`, `apps/web/src/pages/login` |
| Multi-company gateway: `/api/companies`, `/__accounts` guard, Host check, SPA serving | `api-gateway` | `deploy/local-accounts.mjs` |
| Role-based navigation (boss 26 entries, manager 28, sales 26, admin 34) | `ui-nav` | `apps/web/src/App.tsx`, layout menu |
| Data scope: all (gm, super_admin) / dept (manager) / self (sales) | `api-scope` | `apps/api/src/modules/workspace/access.ts`, `scope()` in `workspace.service.ts` |
| Customer workspace: list, search, detail drawer, Excel export, claim, return | `ui-customers`, `api-write` | `apps/web/src/pages/workspace/WorkspacePage.tsx`, `POST /workspace/{kind}/{id}/{action}` |
| Create customer (dialog runs `duplicate-check` first) | `ui-customers`, `api-write` | `workspace.service.ts` `duplicateCheck` (10,000-row budget) |
| Idempotent writes (`requestKey`), optimistic concurrency (`expectedUpdatedAt`) | `api-write` | `workspace.service.ts` `save()`, `command-runner.ts` |
| Follow-up records | `api-write` | `/workspace/followups` |
| Opportunity board (stage columns, per-page badges, detail panel) | `ui-board` | `apps/web/src/pages/workspace/BoardPage.tsx` |
| Dashboard cards and reporting period | `ui-dashboard` | `apps/web/src/pages/dashboard`, `GET /analytics/business` |
| Contract / invoice / receipt reconciliation | `api-finance`, `ui-dashboard` | `analytics-policy.ts`, `business-report.service.ts` |
| Approval centre: queue, approve, reject, withdraw, events, counters | `api-approval`, `ui-approval` | `apps/api/src/modules/approval`, `apps/web/src/pages/approval` |
| Admin-only endpoints (403 for others) | `api-scope`, `ui-nav` | `/system/*`, `/business-rules` |
| Repo gate: public-tree audit, typecheck, eslint, 422 jest tests, build | `repo-check` | `scripts/audit-public-tree.mjs`, `pnpm check` |
| 20 CI regression scripts + `smoke.mjs` on real MySQL | `repo-smokes` | `.github/workflows/ci.yml` (one job each) |

## Expected numbers (fresh launch)

- Per kind as the boss (gm): customers 15,000 (3,000 private), contacts 6,000, leads 248, followups 9,034, actions 2,148,
  opportunities 2,406, contracts 361, orders 240, projects 84, tasks 336, products 48, payment plans 960, invoices 660, receipts 182.
- Visible totals per role are in the `matrix` of `f_api_scope` (boss, mgr_east, sales01, finance, channel, pm, engineer).
  Note the demo role names are not their roles: `ty_finance` is `super_admin`, `ty_pm` is a `sales_manager` of a department without customers,
  `ty_channel` and `ty_engineer` are `sales`.
- 2026 report (boss): signed 81,030,000.00 = received 42,596,000.00 + unpaid 38,434,000.00 over 206 contracts;
  invoiced 68,427,500.00 = invoice-received 42,516,000.00 + invoice-unpaid 25,911,500.00.
- Approvals: >= 36 flow definitions; `ty_mgr_east` starts with 50 pending.

## Known limits (reported by the proof, not hidden)

- `ui-customers` / `api-write` "create customer dialog" and "duplicate-check": `POST /workspace/customers/duplicate-check`
  scans the whole tenant and answers 400 "客户查重超过10000条预算" once a company holds more than 10,000 customers. The Tianyu
  demo has 15,000, so the 新建客户 dialog cannot create a customer there (the API `POST /workspace/customers` itself works).
  These checks FAIL honestly; they flip to PASS when the budget is lifted or the check is scoped.
- `apps/web/src/pages/customer/CustomerListPage.tsx` is not routed anywhere (its 新建客户 button targets `/customers/new`,
  which is the 404 page). Dead code today; `ui-nav` proves the live routes.
- `dingtalk-activities-smoke` hard-codes 2026-11-16 fixtures and fails on a later wall clock; the proof re-runs it with the
  clock at 2026-11-19 (last green CI on main) and reports both results.

## Blocked (external credential, service or tool missing)

DingTalk (login, org sync, native approval, activities, real delivery), Feishu, DashScope/Qwen AI answers, Yonyou, OSS, SMTP,
Elasticsearch, docker compose / nginx production install, `pnpm audit`. Covered only at the protocol level by the repo's fixture
smokes. See feature `blocked` in `drive.py`.
