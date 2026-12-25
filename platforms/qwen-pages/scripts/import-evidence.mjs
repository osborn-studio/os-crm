// 伴圆 CRM · 证据导入。仅对显式授权的隔离开发库执行。
// node scripts/import-evidence.mjs demo/import-example --write-test-data
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";

const DATA = process.argv[2];
const BATCH = process.env.CRM_IMPORT_BATCH;
const OWNER = Number(process.env.CRM_IMPORT_OWNER);
const endpoint = process.env.CRM_IMPORT_URL;
const key = process.env.CRM_IMPORT_KEY;
if (!DATA || process.argv[3] !== "--write-test-data" || !endpoint || !key ||
    !Number.isSafeInteger(OWNER) || OWNER < 1 || !BATCH?.trim()) {
  throw new Error("请指定隔离开发库、批次、负责人、样例目录与显式写入选项。详见 README。");
}
const target = new URL(endpoint);
if (target.username || target.password || target.search || target.hash ||
    !(target.protocol === "https:" || (target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)))) {
  throw new Error("导入地址须为 HTTPS 或本机回环服务。");
}
const BASE = target.href.replace(/\/$/, "") + "/rest/v1/";
const H = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };
const inputs = new Map();
for (const filename of [
  "customers-all-current.json", "products-catalogue.json", "knowledge-portable.json",
  "history-followups.json", "action-ledger.json", "business-delta-20261116.json", "projects.json",
]) inputs.set(filename, JSON.parse(fs.readFileSync(path.join(DATA, filename), "utf8")));
const load = (f) => inputs.get(f);
const sha = (o) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex");
const cents = (v) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v) * 100));
const day = (v) => (v ? String(v).slice(0, 10) : null);
const lid = (ek) => { const m = /local:(\d+)/.exec(ek || ""); return m ? Number(m[1]) : null; };

async function rest(method, path, body, prefer) {
  const headers = { ...H }; if (prefer) headers.Prefer = prefer;
  const r = await fetch(BASE + path, { method, headers, redirect: "error", body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text();
  if (!r.ok) throw new Error(`${method} ${path.split("?")[0]} -> ${r.status}`);
  return txt ? JSON.parse(txt) : null;
}
const GET = (p) => rest("GET", p);
const POST = (p, b, pref) => rest("POST", p, b, pref);
const PATCH = (p, b) => rest("PATCH", p, b, "return=representation");

const ledger = [];
const rec = (type, key, id, action, fp, detail) => ledger.push({ batch_key: BATCH, entity_type: type, source_key: String(key), entity_id: id ?? null, action, fingerprint: fp ?? null, detail: detail ?? {} });
const stats = {};
const bump = (t, a) => { stats[t] = stats[t] || {}; stats[t][a] = (stats[t][a] || 0) + 1; };
// 按字节自适应分批（会议全文很大，避免 413）
async function chunkInsert(table, rows, type, keyFn, fpFn) {
  let batch = []; let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const ins = await POST(table, batch, "return=representation");
    ins.forEach((row, j) => { const src = batch[j]; rec(type, keyFn(src), row.id, "create", fpFn ? fpFn(src) : null); bump(type, "create"); });
    batch = []; bytes = 0;
  };
  for (const r of rows) {
    const sz = JSON.stringify(r).length;
    if (batch.length && (bytes + sz > 350000 || batch.length >= 100)) await flush();
    batch.push(r); bytes += sz;
  }
  await flush();
}

// phase 1: customers（按名匹配回填 external_key，NOT NULL 列只填非空）
const cloudCust = await GET("customers?select=id,name,external_key,note&limit=2000");
const byName = new Map(cloudCust.map((c) => [c.name, c]));
const ck2id = {};
for (const c of load("customers-all-current.json")) {
  const patch = { external_key: c.externalKey };
  if (c.identityStatus) patch.identity_status = c.identityStatus;
  for (const [k, v] of [["category", c.customerCategory], ["channel_brand", c.channelBrand], ["credit_code", c.creditCode], ["industry", c.industry], ["region", c.region], ["short_name", c.shortName]]) {
    if (v !== null && v !== undefined && v !== "") patch[k] = v;
  }
  const exist = byName.get(c.name);
  if (exist) {
    ck2id[c.externalKey] = exist.id;
    if (exist.external_key !== c.externalKey) { await PATCH(`customers?id=eq.${exist.id}`, patch); rec("customer", c.externalKey, exist.id, "update"); bump("customer", "update"); }
    else { rec("customer", c.externalKey, exist.id, "skip"); bump("customer", "skip"); }
  } else {
    const ins = await POST("customers", [{ ...patch, name: c.name, note: c.remark ?? "", short_name: c.shortName ?? "", owner_id: OWNER, status: "active", pool_type: "private" }], "return=representation");
    ck2id[c.externalKey] = ins[0].id; rec("customer", c.externalKey, ins[0].id, "create"); bump("customer", "create");
  }
}
console.log("customers mapped:", Object.keys(ck2id).length);

// phase 2: products（可空价/税）
const prodByEk = new Map((await GET("products?select=id,external_key&limit=1000")).filter((p) => p.external_key).map((p) => [p.external_key, p]));
for (const p of load("products-catalogue.json")) {
  const row = { external_key: p.externalKey, name: p.name, code: p.code ?? null, category: p.category ?? null, unit: p.unit ?? null, pricing_status: p.pricingStatus ?? null, list_price_cents: cents(p.listPrice), tax_rate: p.taxRate ?? null, description: p.description ?? null, spec: p.specification ?? "", kind: p.category ?? "service", price_cents: cents(p.listPrice), note: p.description ?? "" };
  const exist = prodByEk.get(p.externalKey);
  if (exist) { await PATCH(`products?id=eq.${exist.id}`, row); rec("product", p.externalKey, exist.id, "update"); bump("product", "update"); }
  else { const ins = await POST("products", [row], "return=representation"); rec("product", p.externalKey, ins[0].id, "create"); bump("product", "create"); }
}

// phase 3: knowledge（source_key 唯一去重）
const existingK = new Set((await GET("knowledge_entries?select=source_key&limit=2000")).map((k) => k.source_key));
const entries = load("knowledge-portable.json").entries;
const newK = [];
for (const e of entries) {
  if (existingK.has(e.key)) { rec("knowledge", e.key, null, "skip"); bump("knowledge", "skip"); continue; }
  newK.push({ source_key: e.key, kind: e.kind, title: e.title, summary: e.summary ?? null, customer_id: e.customerKey ? (ck2id[e.customerKey] ?? null) : null, customer_key: e.customerKey ?? null, evidence_status: e.evidenceStatus ?? null, sources: e.sources ?? [], content: e.content ?? {}, content_hash: sha(e.content ?? {}), version: 1, activity_links: [], created_by: OWNER, updated_by: OWNER });
}
await chunkInsert("knowledge_entries", newK, "knowledge", (r) => r.source_key, (r) => r.content_hash);
console.log("knowledge new:", newK.length, "skip:", entries.length - newK.length);

// phase 4: follow-ups（sourceFingerprint + src_id 双重去重；result/next_action NOT NULL 用空串）
const cloudFu = await GET("follow_ups?select=id,src_id,source_fingerprint,external_key&limit=2000");
const fuBySrc = new Map(cloudFu.filter((f) => f.src_id != null).map((f) => [f.src_id, f]));
const fuByFp = new Map(cloudFu.filter((f) => f.source_fingerprint).map((f) => [f.source_fingerprint, f]));
const fuNew = [];
for (const f of load("history-followups.json")) {
  const cid = f.customerKey ? (ck2id[f.customerKey] ?? null) : null;
  const fields = { external_key: f.externalKey, source_fingerprint: f.sourceFingerprint, occurred_at: f.occurredAt ?? null, evidence: f.evidence ?? null, result: f.result ?? "", next_action: f.nextAction ?? "", next_date: day(f.nextFollowAt), kind: f.method ?? "other", content: f.content, target_type: f.targetType ?? "customer" };
  if (cid != null) { fields.customer_id = cid; fields.target_id = cid; }
  const exist = fuByFp.get(f.sourceFingerprint) || fuBySrc.get(lid(f.externalKey));
  if (exist) { await PATCH(`follow_ups?id=eq.${exist.id}`, fields); rec("followup", f.externalKey, exist.id, "update", f.sourceFingerprint); bump("followup", "update"); }
  else fuNew.push({ ...fields, customer_id: cid, target_id: cid, user_id: OWNER });
}
await chunkInsert("follow_ups", fuNew, "followup", (r) => r.external_key, (r) => r.source_fingerprint);
console.log("followups new:", fuNew.length);

// phase 5: actions（externalKey + src_id 去重）
const cloudAct = await GET("action_plans?select=id,src_id,external_key&limit=2000");
const actBySrc = new Map(cloudAct.filter((a) => a.src_id != null).map((a) => [a.src_id, a]));
const actByEk = new Map(cloudAct.filter((a) => a.external_key).map((a) => [a.external_key, a]));
const actNew = [];
const statusMap = { pending: "open", done: "done", completed: "done", cancelled: "cancelled" };
for (const a of load("action-ledger.json")) {
  const cid = a.customerKey ? (ck2id[a.customerKey] ?? null) : null;
  const fields = { external_key: a.externalKey, title: a.title, content: a.content ?? "", priority: a.priority ?? "", plan_date: day(a.plannedDate), status: statusMap[a.status] ?? "open", assignee_name: a.assigneeName ?? null, target_type: a.targetType ?? "customer" };
  if (cid != null) { fields.customer_id = cid; fields.target_id = cid; }
  const exist = actByEk.get(a.externalKey) || actBySrc.get(lid(a.externalKey));
  if (exist) { await PATCH(`action_plans?id=eq.${exist.id}`, fields); rec("action", a.externalKey, exist.id, "update"); bump("action", "update"); }
  else actNew.push({ ...fields, customer_id: cid, target_id: cid, owner_id: OWNER, source: a.source ?? "evidence" });
}
await chunkInsert("action_plans", actNew, "action", (r) => r.external_key);
console.log("actions new:", actNew.length);

// phase 6: new lead
const delta = load("business-delta-20261116.json");
const leadEk = delta.newCaseKey;
const existLead = (await GET(`leads?select=id&external_key=eq.${encodeURIComponent(leadEk)}`))[0];
if (!existLead) {
  const proj = load("projects.json").find((p) => p.case_key === leadEk);
  const ins = await POST("leads", [{ name: `${proj.customer}｜${proj.project}`, external_key: leadEk, customer_id: ck2id[proj.customer_key] ?? null, source: proj.channel ?? "来源待核实", status: "new", owner_id: OWNER, demand: proj.action ?? null, note: proj.notes ?? null, code: leadEk }], "return=representation");
  rec("lead", leadEk, ins[0].id, "create"); bump("lead", "create");
} else { rec("lead", leadEk, existLead.id, "skip"); bump("lead", "skip"); }

// flush ledger（ignore-duplicates 保留首次回执）
for (let i = 0; i < ledger.length; i += 200) {
  await POST("evidence_import_log?on_conflict=batch_key,entity_type,source_key", ledger.slice(i, i + 200), "resolution=ignore-duplicates");
}

// readback
const kb = await GET("knowledge_entries?select=kind");
const kindCount = {}; kb.forEach((k) => kindCount[k.kind] = (kindCount[k.kind] || 0) + 1);
const summary = { batch: BATCH, stats, knowledgeByKind: kindCount, knowledgeTotal: kb.length,
  followupsTotal: (await GET("follow_ups?select=id")).length,
  actionsTotal: (await GET("action_plans?select=id")).length,
  customersMapped: (await GET("customers?select=id&external_key=not.is.null")).length,
  ledgerRows: ledger.length };
// Reconciliation remains opt-in. No business amounts are read by the demo by default.
if (process.argv.includes("--include-financial-totals")) {
  const financial = {};
  for (const [table, field] of [["contracts", "contractCents"], ["invoices", "invoiceCents"], ["receipts", "receiptCents"]]) {
    const rows = await GET(table + "?select=id,amount_cents");
    financial[table] = rows.length;
    financial[field] = rows.reduce((sum, row) => sum + row.amount_cents, 0);
  }
  summary.financial = financial;
}
if (process.env.CRM_IMPORT_RECEIPT) {
  fs.writeFileSync(process.env.CRM_IMPORT_RECEIPT, JSON.stringify(summary, null, 2), { flag: "wx", mode: 0o600 });
}
console.log(JSON.stringify(summary, null, 2));
