import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import { archiveLogicalPath, unwrapStorageEnvelope, StorageApiError, sanitizeArchiveFilename } from "./server/storage.mjs";
import {
  parseAllocationInput, recipientEligible, validateAllocationPlan, allocationStamp, shapeAllocationHistory,
  ALLOCATION_PEOPLE_BUDGET, ALLOCATION_OWNERS_BUDGET,
} from "./server/allocation.mjs";
import {
  parseHandoverInput, handoverDigest, handoverCounts, validateHandoverPlan, handoverAlreadyOwner,
  HANDOVER_OPTIONS_BUDGET,
} from "./server/handover.mjs";
import {
  CHANGE_TYPE_NAMES, parseChangeInput, contractSnapshot, proposedSnapshot, changeEligible,
  changeApplyPlan, customerContractTotals, flowFormFields, validateChangeFlow, validateChangeForm,
  changeImpact, shapeChangeHistory,
} from "./server/contract-change.mjs";
import {
  parseTransferInput, requireTransferState, transferSlot, transferTargetEligible,
  validateTransferPlan, applyTransfer, transferStamp, transferNotification,
  shapeTransferPeople, nodeParticipantIds, TRANSFER_PEOPLE_BUDGET,
} from "./server/approval-transfer.mjs";

const host = process.env.HOST;
const port = Number(process.env.PORT);
if (!host) throw new Error("HOST is required");
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const SESSION_DAYS = 7;
const MAX_BODY = 2 * 1024 * 1024;
const IMPORT_MAX_ROWS = 2000;

// ---------- database (lazy, dual-mode: Broker v2 / legacy external) ----------
class DatabaseUnavailableError extends Error {
  constructor() { super("Database service is unavailable"); this.code = "DATABASE_UNAVAILABLE"; }
}
let supabaseClient;
function sb() {
  if (supabaseClient) return supabaseClient;
  const legacy = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_ANON_KEY,
    instanceId: process.env.SUPABASE_INSTANCE_ID,
  };
  const count = Object.values(legacy).filter(Boolean).length;
  if (count !== 0 && count !== 3) throw new DatabaseUnavailableError();
  const useLegacy = count === 3;
  supabaseClient = createClient(
    useLegacy ? legacy.url : "http://127.0.0.1:9001",
    useLegacy ? legacy.key : "qwenwork-runtime-broker",
    {
      global: { headers: useLegacy ? { "X-Instance-ID": legacy.instanceId } : {} },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  return supabaseClient;
}
async function db(run) {
  let result;
  try { result = await run(sb()); } catch (e) {
    if (e instanceof DatabaseUnavailableError) throw e;
    throw new DatabaseUnavailableError();
  }
  const { data, error } = result;
  if (error) {
    const err = new Error("Database operation failed");
    err.dbCode = String(error.code ?? "UNKNOWN").slice(0, 32);
    throw err;
  }
  return data;
}

// ---------- small helpers ----------
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const nowIso = () => new Date().toISOString();
function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split("$");
    if (scheme !== "scrypt" || !salt || !hash) return false;
    const candidate = scryptSync(password, salt, 64);
    return timingSafeEqual(candidate, Buffer.from(hash, "hex"));
  } catch { return false; }
}
function yuanToCents(text) {
  const s = String(text ?? "").trim().replace(/[,，¥￥\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [int, dec = ""] = s.split(".");
  return Number(int) * 100 + Number((dec + "00").slice(0, 2));
}
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const clean = (s, max = 500) => String(s ?? "").trim().slice(0, max);
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

// ---------- DingTalk OAuth + MCP config (lazy env reads) ----------
// Deployment-specific origin for DingTalk links. Never send a tenant URL in the source package.
const approvalUrl = new URL("/#/approvals", process.env.CRM_PUBLIC_ORIGIN || "https://crm.example.invalid").href;
const DINGTALK_API = "https://api.dingtalk.com";
const DINGTALK_AUTHORIZE = "https://login.dingtalk.com/oauth2/auth";
const STATE_TTL_MS = 8 * 60 * 1000;
const dtConfig = () => ({
  clientId: process.env.DINGTALK_CLIENT_ID ?? "",
  clientSecret: process.env.DINGTALK_CLIENT_SECRET ?? "",
  corpId: process.env.DINGTALK_CORP_ID ?? "",
  sessionKey: process.env.SESSION_SIGNING_KEY ?? "",
});
const dtConfigured = () => { const c = dtConfig(); return Boolean(c.clientId && c.clientSecret && c.corpId && c.sessionKey); };
function signPayload(payload, key) {
  return createHmac("sha256", key).update(payload).digest("base64url");
}
function sealValue(value, key) {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${signPayload(payload, key)}`;
}
function unsealValue(token, key) {
  if (typeof token !== "string") return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const expected = Buffer.from(signPayload(payload, key));
  const actual = Buffer.from(token.slice(dot + 1));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return value && typeof value === "object" && value.exp > Date.now() ? value : null;
  } catch { return null; }
}
function safeNext(candidate) {
  if (typeof candidate !== "string") return "/";
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return "/";
  if (candidate.startsWith("/auth/")) return "/";
  return candidate;
}
function publicOrigin(request) {
  const host = request.headers["x-forwarded-host"] || request.headers.host;
  return `https://${host}`; // public Page domain is always HTTPS; proxy proto header is unreliable
}

// ---------- platform object storage (lazy env reads; archive binary intake) ----------
// QW_STORAGE_KEY is a server-only secret: never log it or send it to the browser.
const storageConfig = () => ({
  base: process.env.QW_STORAGE_API_BASE ?? "",
  spaceId: process.env.QW_STORAGE_SPACE_ID ?? "",
  key: process.env.QW_STORAGE_KEY ?? "",
});
const storageReady = () => { const c = storageConfig(); return Boolean(c.base && c.spaceId && c.key); };
const storageHeaders = (c) => ({ "content-type": "application/json", "X-Storage-Space-Id": c.spaceId, "X-Storage-Key": c.key });
function storageFail(response, e) {
  const known = e instanceof StorageApiError;
  const code = known ? e.code : "storage_api_failed";
  const status = known && [403, 404, 429, 503].includes(e.status) ? e.status : 502;
  const map = {
    "storage-upload-forbidden": "storage_forbidden",
    "storage-download-forbidden": "storage_forbidden",
    "storage-file-not-found": "storage_file_not_found",
    "rate-limited": "storage_rate_limited",
    "storage-disabled": "storage_disabled",
  };
  json(response, status, { error: map[code] ?? "storage_api_failed" });
}
// Authorize a download and return the short-lived signed URL (302 location).
async function storageDownloadUrl(c, logicalPath) {
  const r = await fetch(`${c.base}/api/page-storage/downloads`, {
    method: "POST", redirect: "manual", headers: storageHeaders(c),
    body: JSON.stringify({ logical_path: logicalPath }), signal: AbortSignal.timeout(30_000),
  });
  return r.headers.get("location");
}
async function postJSON(url, body) {
  const resp = await fetch(url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  const text = await resp.text();
  let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { /* status only */ }
  return { ok: resp.ok, status: resp.status, body: parsed };
}
function mcpAuthorized(request) {
  const token = process.env.CRM_MCP_TOKEN ?? "";
  if (!token) return false;
  const header = String(request.headers.authorization ?? "");
  if (!header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice(7).trim());
  const expected = Buffer.from(token);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

// ---------- http helpers ----------
function send(response, status, body, contentType = "application/json; charset=utf-8") {
  response.writeHead(status, { "content-type": contentType, "x-content-type-options": "nosniff" });
  response.end(body);
}
const json = (response, status, obj) => send(response, status, JSON.stringify(obj));
function readBody(request) {
  return new Promise((resolvePromise, reject) => {
    let size = 0; const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("body too large"), { status: 413 })); request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
async function readJson(request) {
  if (request._parsedBody !== undefined) return request._parsedBody;
  const raw = await readBody(request);
  const parsed = raw ? (() => { try { return JSON.parse(raw); } catch { throw Object.assign(new Error("invalid json"), { status: 400 }); } })() : {};
  request._parsedBody = parsed;
  return parsed;
}
function parseCookies(request) {
  const out = {};
  for (const part of String(request.headers.cookie ?? "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function setSessionCookie(response, token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("set-cookie",
    `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

// ---------- auth ----------
const loginFailures = new Map();
function loginBlocked(key) {
  const rec = loginFailures.get(key);
  if (!rec) return false;
  if (Date.now() - rec.first > 15 * 60 * 1000) { loginFailures.delete(key); return false; }
  return rec.count >= 10;
}
function recordFailure(key) {
  const rec = loginFailures.get(key) ?? { first: Date.now(), count: 0 };
  rec.count += 1; loginFailures.set(key, rec);
}
async function currentUser(request) {
  const token = parseCookies(request).sid;
  if (!token || token.length !== 64) return null;
  const sessions = await db((s) => s.from("app_sessions").select("id,user_id,expires_at").eq("id", sha256(token)).limit(1));
  const session = sessions?.[0];
  if (!session || new Date(session.expires_at) < new Date()) return null;
  const users = await db((s) => s.from("app_users").select("id,username,name,role,status,dept_id,default_scope").eq("id", session.user_id).limit(1));
  const user = users?.[0];
  if (!user || user.status !== "active") return null;
  // B06 数据范围：admin/boss全公司；manager本部门及下属；sales/member本人
  if (user.role === "admin" || user.role === "boss") {
    user._scopeIds = null;
  } else if (user.role === "manager" && user.dept_id) {
    const deptUsers = await db((s) => s.from("app_users").select("id").eq("dept_id", user.dept_id).eq("status", "active"));
    user._scopeIds = deptUsers.map((u) => u.id);
    if (!user._scopeIds.includes(user.id)) user._scopeIds.push(user.id);
  } else {
    user._scopeIds = [user.id];
  }
  return user;
}
async function audit(user, action, target, detail) {
  try {
    await db((s) => s.from("audit_logs").insert({ user_id: user?.id ?? null, action, target: clean(target, 200), detail: detail ?? {} }));
  } catch (e) { console.error("audit failed", action, e.dbCode ?? e.code); }
}
const isAdmin = (u) => u.role === "admin" || u.role === "boss";
const owns = (u, row, field = "owner_id") => isAdmin(u) || row[field] === u.id || (Array.isArray(u._scopeIds) && u._scopeIds.includes(row[field]));
async function itemSum(orderId, excludeId) {
  const rows = await db((s) => s.from("order_items").select("id,amount_cents").eq("order_id", orderId));
  return rows.filter((r) => r.id !== excludeId).reduce((sum, r) => sum + (r.amount_cents ?? 0), 0);
}
// 附件对象级鉴权：解析父对象负责人，校验当前用户可否访问（防越权 IDOR）。
async function objectOwnerId(objectType, objectId) {
  const id = Number(objectId);
  const one = async (table, field = "owner_id") => (await db((s) => s.from(table).select(field).eq("id", id).limit(1)))?.[0]?.[field];
  const viaCustomer = async (table) => (await db((s) => s.from(table).select("customer:customers(owner_id)").eq("id", id).limit(1)))?.[0]?.customer?.owner_id;
  const viaContract = async (table) => (await db((s) => s.from(table).select("contract:contracts(owner_id)").eq("id", id).limit(1)))?.[0]?.contract?.owner_id;
  switch (objectType) {
    case "customer": return one("customers");
    case "contract": return one("contracts");
    case "order": return one("orders");
    case "opportunity": return one("opportunities");
    case "lead": return one("leads");
    case "action": return one("action_plans");
    case "project": return one("projects", "manager_id");
    case "follow_up": { const r = (await db((s) => s.from("follow_ups").select("user_id,customer:customers(owner_id)").eq("id", id).limit(1)))?.[0]; return r?.customer?.owner_id ?? r?.user_id; }
    case "contact": return viaCustomer("contacts");
    case "ticket": return viaCustomer("service_tickets");
    case "payment_plan": return viaContract("payment_plans");
    case "invoice": return viaContract("invoices");
    case "receipt": return viaContract("receipts");
    default: return undefined;
  }
}
async function canAccessObject(user, objectType, objectId) {
  if (isAdmin(user)) return true;
  const oid = await objectOwnerId(objectType, objectId);
  return oid != null && owns(user, { owner_id: oid });
}

// ---------- static client (template) ----------
const clientRoot = fileURLToPath(new URL("./dist/", import.meta.url));
const clientRootPrefix = clientRoot.endsWith(sep) ? clientRoot : `${clientRoot}${sep}`;
const indexPath = resolve(clientRoot, "index.html");
const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"], [".gif", "image/gif"], [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"], [".jpeg", "image/jpeg"], [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".png", "image/png"], [".svg", "image/svg+xml"], [".webp", "image/webp"],
  [".woff", "font/woff"], [".woff2", "font/woff2"],
]);
function isInsideClientRoot(path) { return path === clientRoot || path.startsWith(clientRootPrefix); }
async function existingFile(path) {
  try { const d = await stat(path); return d.isFile() ? path : null; }
  catch (e) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null; throw e; }
}
async function resolveClientFile(pathname) {
  let decoded; try { decoded = decodeURIComponent(pathname); } catch { return null; }
  const rel = decoded.replace(/^\/+/, "") || "index.html";
  const candidate = resolve(clientRoot, rel);
  if (!isInsideClientRoot(candidate)) return null;
  const file = await existingFile(candidate);
  if (file) return file;
  return extname(decoded) ? null : existingFile(indexPath);
}

// ---------- CSV ----------
function parseCsv(text) {
  const rows = []; let row = []; let field = ""; let inQuotes = false;
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false; }
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}
const IMPORT_HEADERS = ["客户名称", "合同编号", "金额(元)", "收款日期", "收款方式", "银行流水号", "备注"];
const METHOD_MAP = { "银行转账": "bank", "银行": "bank", "现金": "cash", "承兑": "accept", "其他": "other" };
const OPP_STAGES = ["lead", "quote", "negotiation", "won", "lost"];
const CONTRACT_STATUS = ["draft", "signed", "completed"];
// terminated 只能经「合同变更/终止」审批产生，列表过滤可见但不在直接新建/编辑白名单内
const CONTRACT_STATUS_FILTER = [...CONTRACT_STATUS, "terminated"];

// ---------- API router ----------
async function handleApi(request, response, url) {
  const method = request.method;
  const seg = url.pathname.split("/").filter(Boolean); // ["api", ...]
  if (seg[1] === "mcp") { await handleMcp(request, response); return true; }
  const mutation = method !== "GET" && method !== "HEAD";
  if (mutation && String(request.headers["x-requested-with"] ?? "").toLowerCase() !== "xmlhttprequest") {
    json(response, 403, { error: "csrf_header_required" }); return true;
  }
  const resource = seg[1]; const id = seg[2]; const sub = seg[3];

  // ----- public: login -----
  if (resource === "auth" && id === "login" && method === "POST") {
    const body = await readJson(request);
    const username = clean(body.username, 60); const password = String(body.password ?? "");
    const key = `${username}|${request.socket.remoteAddress}`;
    if (!username || !password) { json(response, 400, { error: "missing_credentials" }); return true; }
    if (loginBlocked(key)) { json(response, 429, { error: "too_many_attempts" }); return true; }
    const users = await db((s) => s.from("app_users").select("*").eq("username", username).limit(1));
    const user = users?.[0];
    if (!user || user.status !== "active" || !verifyPassword(password, user.password_hash)) {
      recordFailure(key); json(response, 401, { error: "invalid_credentials" }); return true;
    }
    loginFailures.delete(key);
    const token = randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
    await db((s) => s.from("app_sessions").insert({ id: sha256(token), user_id: user.id, expires_at: expires }));
    setSessionCookie(response, token, SESSION_DAYS * 86400);
    await audit(user, "login", username);
    json(response, 200, { user: pick(user, ["id", "username", "name", "role", "default_scope"]) }); return true;
  }

  // ----- everything below requires a session -----
  const user = await currentUser(request);
  if (!user) { json(response, 401, { error: "unauthorized" }); return true; }

  if (resource === "auth") {
    if (id === "me" && method === "GET") { json(response, 200, { user }); return true; }
    if (id === "logout" && method === "POST") {
      const token = parseCookies(request).sid;
      if (token) await db((s) => s.from("app_sessions").delete().eq("id", sha256(token)));
      setSessionCookie(response, "", 0);
      json(response, 200, { ok: true }); return true;
    }
    if (id === "password" && method === "POST") {
      const body = await readJson(request);
      const rows = await db((s) => s.from("app_users").select("password_hash").eq("id", user.id).limit(1));
      if (!verifyPassword(String(body.oldPassword ?? ""), rows?.[0]?.password_hash)) {
        json(response, 400, { error: "wrong_old_password" }); return true;
      }
      const next = String(body.newPassword ?? "");
      if (next.length < 8) { json(response, 400, { error: "password_too_short" }); return true; }
      await db((s) => s.from("app_users").update({ password_hash: hashPassword(next) }).eq("id", user.id));
      await audit(user, "change_password", user.username);
      json(response, 200, { ok: true }); return true;
    }
  }

  // ----- users (admin) -----
  if (resource === "users") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (method === "GET" && !id) {
      const rows = await db((s) => s.from("app_users").select("id,username,name,role,status,created_at,dept_id,employee_no,dept_name,position,default_scope").order("id"));
      json(response, 200, { users: rows }); return true;
    }
    if (method === "POST" && !id) {
      const body = await readJson(request);
      const username = clean(body.username, 60); const name = clean(body.name, 60);
      const role = ["admin","boss","manager","sales","member"].includes(body.role) ? body.role : "sales";
      const password = String(body.password ?? "");
      if (!/^[A-Za-z0-9_@.\-]{3,60}$/.test(username) || !name || password.length < 8) {
        json(response, 400, { error: "invalid_user_fields" }); return true;
      }
      const existing = await db((s) => s.from("app_users").select("id").eq("username", username).limit(1));
      if (existing?.length) { json(response, 409, { error: "username_taken" }); return true; }
      const rows = await db((s) => s.from("app_users").insert({ username, name, role, password_hash: hashPassword(password), status: "active" }).select("id,username,name,role,status"));
      await audit(user, "create_user", username, { role });
      json(response, 200, { user: rows[0] }); return true;
    }
    if (method === "POST" && id && sub === "reset-password") {
      const body = await readJson(request); const password = String(body.password ?? "");
      if (password.length < 8) { json(response, 400, { error: "password_too_short" }); return true; }
      await db((s) => s.from("app_users").update({ password_hash: hashPassword(password) }).eq("id", Number(id)));
      await db((s) => s.from("app_sessions").delete().eq("user_id", Number(id)));
      await audit(user, "reset_password", id);
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "status") {
      const body = await readJson(request);
      const status = body.status === "active" ? "active" : "disabled";
      const targetId = Number(id);
      if (targetId === user.id && status === "disabled") { json(response, 400, { error: "cannot_disable_self" }); return true; }
      const admins = await db((s) => s.from("app_users").select("id").eq("role", "admin").eq("status", "active"));
      if (status === "disabled" && admins.length <= 1 && admins[0]?.id === targetId) {
        json(response, 400, { error: "last_admin" }); return true;
      }
      await db((s) => s.from("app_users").update({ status }).eq("id", targetId));
      if (status === "disabled") await db((s) => s.from("app_sessions").delete().eq("user_id", targetId));
      await audit(user, "user_status", id, { status });
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "role") {
      const body = await readJson(request);
      const role = ["admin","boss","manager","sales","member"].includes(body.role) ? body.role : "sales";
      const targetId = Number(id);
      if (role !== "admin" && role !== "boss") {
        const admins = await db((s) => s.from("app_users").select("id").eq("role", "admin").eq("status", "active"));
        if (admins.length <= 1 && admins[0]?.id === targetId) { json(response, 400, { error: "last_admin" }); return true; }
      }
      await db((s) => s.from("app_users").update({ role }).eq("id", targetId));
      await audit(user, "user_role", id, { role });
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "dept") {
      const body = await readJson(request);
      const deptId = body.deptId ? Number(body.deptId) : null;
      let deptName = "";
      if (deptId) { const d = await db((s) => s.from("departments").select("name").eq("id", deptId).limit(1)); deptName = d?.[0]?.name ?? ""; }
      await db((s) => s.from("app_users").update({ dept_id: deptId, dept_name: deptName }).eq("id", Number(id)));
      await audit(user, "user_dept", id, { deptId });
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "default-scope") {
      const body = await readJson(request);
      const scope = body.scope === "company" ? "company" : "self";
      const targets = await db((s) => s.from("app_users").select("id,role").eq("id", Number(id)).limit(1));
      const target = targets?.[0];
      if (!target) { json(response, 404, { error: "not_found" }); return true; }
      if (scope === "company" && !isAdmin(target)) { json(response, 400, { error: "scope_requires_admin" }); return true; }
      await db((s) => s.from("app_users").update({ default_scope: scope }).eq("id", target.id));
      await audit(user, "user_default_scope", id, { scope });
      json(response, 200, { ok: true }); return true;
    }
  }

  // ----- customers -----
  if (resource === "customers") {
    if (method === "GET" && !id) {
      json(response, 200, { customers: await dataCustomers(user, clean(url.searchParams.get("q"), 80), optsFrom(url)) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const detail = await dataCustomerDetail(user, id);
      if (!detail) { json(response, 404, { error: "not_found" }); return true; }
      json(response, 200, detail); return true;
    }
    if (method === "POST" && !id) {
      const body = await readJson(request);
      const name = clean(body.name, 120);
      if (!name) { json(response, 400, { error: "name_required" }); return true; }
      const ownerId = isAdmin(user) && body.ownerId ? Number(body.ownerId) : user.id;
      const rows = await db((s) => s.from("customers").insert({ name, source: clean(body.source, 60), note: clean(body.note, 1000), owner_id: ownerId }).select("*"));
      await audit(user, "create_customer", name);
      json(response, 200, { customer: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("customers").select("*").eq("id", Number(id)).limit(1));
      const customer = rows?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "not_found" }); return true; }
      const body = await readJson(request);
      const patch = pick(body, ["name", "source", "note"]);
      if (patch.name !== undefined) patch.name = clean(patch.name, 120);
      if (patch.source !== undefined) patch.source = clean(patch.source, 60);
      if (patch.note !== undefined) patch.note = clean(patch.note, 1000);
      if (isAdmin(user) && body.ownerId) patch.owner_id = Number(body.ownerId);
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("customers").update(patch).eq("id", customer.id).select("*"));
      await audit(user, "update_customer", customer.name, patch);
      json(response, 200, { customer: updated[0] }); return true;
    }
    if (method === "POST" && id && sub === "contacts") {
      const rows = await db((s) => s.from("customers").select("*").eq("id", Number(id)).limit(1));
      const customer = rows?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "not_found" }); return true; }
      const body = await readJson(request);
      const name = clean(body.name, 60);
      if (!name) { json(response, 400, { error: "name_required" }); return true; }
      const contact = await db((s) => s.from("contacts").insert({ customer_id: customer.id, name, phone: clean(body.phone, 40), title: clean(body.title, 60), note: clean(body.note, 500) }).select("*"));
      json(response, 200, { contact: contact[0] }); return true;
    }
  }
  if (resource === "contacts" && method === "DELETE" && id) {
    const rows = await db((s) => s.from("contacts").select("*, customer:customers(id,owner_id)").eq("id", Number(id)).limit(1));
    const contact = rows?.[0];
    if (!contact || !owns(user, contact.customer)) { json(response, 404, { error: "not_found" }); return true; }
    await db((s) => s.from("contacts").delete().eq("id", contact.id));
    json(response, 200, { ok: true }); return true;
  }

  // ----- follow-ups -----
  if (resource === "follow-ups" && method === "GET" && !id) {
    let q = sb().from("follow_ups").select("*, customer:customers!inner(id,name,owner_id), author:app_users!follow_ups_user_id_fkey(id,name)").limit(500);
    q = applyScope(q, "customer.owner_id", user, optsFrom(url));
    const customerId = url.searchParams.get("customerId");
    if (customerId) q = q.eq("customer_id", Number(customerId));
    const kw = clean(url.searchParams.get("q"), 80);
    if (kw) q = q.ilike("customer.name", `%${kw}%`);
    q = applyListOpts(q, user, optsFrom(url), "created_at", ["created_at"], "created_at");
    json(response, 200, { followUps: await db(() => q) }); return true;
  }
  if (resource === "follow-ups" && method === "GET" && id && !sub) {
    const rows = await db((s) => s.from("follow_ups").select("*, customer:customers(id,name,owner_id), author:app_users!follow_ups_user_id_fkey(id,name), opportunity:opportunities(id,title)").eq("id", Number(id)).limit(1));
    const followUp = rows?.[0];
    if (!followUp || !owns(user, { owner_id: followUp.customer?.owner_id }) && followUp.user_id !== user.id) { json(response, 404, { error: "not_found" }); return true; }
    json(response, 200, { followUp }); return true;
  }
  if (resource === "follow-ups" && method === "PATCH" && id) {
    const body = await readJson(request);
    const rows = await db((s) => s.from("follow_ups").select("*, customer:customers(id,owner_id)").eq("id", Number(id)).limit(1));
    const fu = rows?.[0];
    if (!fu || !owns(user, { owner_id: fu.customer?.owner_id }) && fu.user_id !== user.id) { json(response, 404, { error: "not_found" }); return true; }
    const patch = {};
    if (body.content !== undefined) { const c = clean(body.content, 2000); if (!c) { json(response, 400, { error: "content_required" }); return true; } patch.content = c; }
    if (body.kind !== undefined) patch.kind = clean(body.kind, 20) || "other";
    if (body.result !== undefined) patch.result = clean(body.result, 1000);
    if (body.next_action !== undefined) patch.next_action = clean(body.next_action, 1000);
    if (body.next_date !== undefined) { if (body.next_date && !isDate(body.next_date)) { json(response, 400, { error: "invalid_date" }); return true; } patch.next_date = body.next_date || null; }
    const updated = await db((s) => s.from("follow_ups").update(patch).eq("id", fu.id).select("*"));
    await audit(user, "follow_up.edit", String(fu.id));
    json(response, 200, { followUp: updated[0] }); return true;
  }
  if (resource === "contacts" && method === "GET" && !id) {
    let q = sb().from("contacts").select("*, customer:customers!inner(id,name,owner_id)").order("id").limit(300);
    q = applyScope(q, "customer.owner_id", user, optsFrom(url));
    json(response, 200, { contacts: await db(() => q) }); return true;
  }
  if (resource === "follow-ups" && method === "POST") {
    const body = await readJson(request);
    const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
    const customer = customers?.[0];
    if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
    const content = clean(body.content, 2000);
    if (!content) { json(response, 400, { error: "content_required" }); return true; }
    if (body.nextDate && !isDate(body.nextDate)) { json(response, 400, { error: "invalid_date" }); return true; }
    const rows = await db((s) => s.from("follow_ups").insert({
      customer_id: customer.id, opportunity_id: body.opportunityId ? Number(body.opportunityId) : null,
      user_id: user.id, kind: clean(body.kind, 20) || "other", content, next_date: body.nextDate || null,
    }).select("*"));
    await db((s) => s.from("customers").update({ updated_at: nowIso() }).eq("id", customer.id));
    await audit(user, "follow_up", customer.name);
    json(response, 200, { followUp: rows[0] }); return true;
  }

  // ----- opportunities -----
  if (resource === "opportunities") {
    if (method === "GET" && !id) {
      json(response, 200, { opportunities: await dataOpportunities(user, url.searchParams.get("stage"), clean(url.searchParams.get("q"), 80), optsFrom(url)) }); return true;
    }
    if (method === "POST" && !id) {
      const body = await readJson(request);
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const title = clean(body.title, 120);
      const cents = yuanToCents(body.amount);
      const stage = OPP_STAGES.includes(body.stage) ? body.stage : "lead";
      if (!title || cents === null || cents < 0) { json(response, 400, { error: "invalid_fields" }); return true; }
      if (body.expectedDate && !isDate(body.expectedDate)) { json(response, 400, { error: "invalid_date" }); return true; }
      const rows = await db((s) => s.from("opportunities").insert({
        customer_id: customer.id, title, amount_cents: cents, stage,
        expected_date: body.expectedDate || null, owner_id: customer.owner_id,
      }).select("*"));
      await audit(user, "create_opportunity", title, { cents });
      json(response, 200, { opportunity: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("opportunities").select("*").eq("id", Number(id)).limit(1));
      const opp = rows?.[0];
      if (!opp || !owns(user, opp)) { json(response, 404, { error: "not_found" }); return true; }
      const body = await readJson(request);
      const patch = {};
      if (body.title !== undefined) patch.title = clean(body.title, 120);
      if (body.amount !== undefined) { const c = yuanToCents(body.amount); if (c === null || c < 0) { json(response, 400, { error: "invalid_amount" }); return true; } patch.amount_cents = c; }
      if (body.stage !== undefined) { if (!OPP_STAGES.includes(body.stage)) { json(response, 400, { error: "invalid_stage" }); return true; } patch.stage = body.stage; }
      if (body.expectedDate !== undefined) { if (body.expectedDate && !isDate(body.expectedDate)) { json(response, 400, { error: "invalid_date" }); return true; } patch.expected_date = body.expectedDate || null; }
      if (body.lostReason !== undefined) patch.lost_reason = clean(body.lostReason, 500);
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("opportunities").update(patch).eq("id", opp.id).select("*"));
      await audit(user, "update_opportunity", opp.title, patch);
      json(response, 200, { opportunity: updated[0] }); return true;
    }
  }

  // ----- contracts -----
  if (resource === "contracts") {
    if (method === "GET" && !id) {
      json(response, 200, { contracts: await dataContracts(user, url.searchParams.get("status"), clean(url.searchParams.get("q"), 80), optsFrom(url)) }); return true;
    }
    if (method === "POST" && !id) {
      const body = await readJson(request);
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const code = clean(body.code, 60); const title = clean(body.title, 120);
      const cents = yuanToCents(body.amount);
      const status = CONTRACT_STATUS.includes(body.status) ? body.status : "draft";
      if (!code || !title || cents === null || cents < 0) { json(response, 400, { error: "invalid_fields" }); return true; }
      if (body.signDate && !isDate(body.signDate)) { json(response, 400, { error: "invalid_date" }); return true; }
      const dup = await db((s) => s.from("contracts").select("id").eq("code", code).limit(1));
      if (dup?.length) { json(response, 409, { error: "contract_code_taken" }); return true; }
      const rows = await db((s) => s.from("contracts").insert({
        customer_id: customer.id, opportunity_id: body.opportunityId ? Number(body.opportunityId) : null,
        code, title, amount_cents: cents, sign_date: body.signDate || null, status, owner_id: customer.owner_id,
      }).select("*"));
      await audit(user, "create_contract", code, { cents });
      json(response, 200, { contract: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("contracts").select("*").eq("id", Number(id)).limit(1));
      const contract = rows?.[0];
      if (!contract || !owns(user, contract)) { json(response, 404, { error: "not_found" }); return true; }
      if (contract.status === "terminated") { json(response, 409, { error: "contract_terminated" }); return true; }
      const body = await readJson(request);
      const patch = {};
      if (body.title !== undefined) patch.title = clean(body.title, 120);
      if (body.amount !== undefined) { const c = yuanToCents(body.amount); if (c === null || c < 0) { json(response, 400, { error: "invalid_amount" }); return true; } patch.amount_cents = c; }
      if (body.status !== undefined) { if (!CONTRACT_STATUS.includes(body.status)) { json(response, 400, { error: "invalid_status" }); return true; } patch.status = body.status; }
      if (body.signDate !== undefined) { if (body.signDate && !isDate(body.signDate)) { json(response, 400, { error: "invalid_date" }); return true; } patch.sign_date = body.signDate || null; }
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("contracts").update(patch).eq("id", contract.id).select("*"));
      await audit(user, "update_contract", contract.code, patch);
      json(response, 200, { contract: updated[0] }); return true;
    }
  }

  // ----- contract changes (对齐原版 contract.change.list/preview/request；仅负责人或admin发起) -----
  if (resource === "contract-changes") {
    if (method === "GET" && !id) {
      const contractId = Number(url.searchParams.get("contractId"));
      if (!Number.isSafeInteger(contractId) || contractId < 1) { json(response, 400, { error: "invalid_change_fields" }); return true; }
      const rows = await db((s) => s.from("contracts").select("*").eq("id", contractId).limit(1));
      const contract = rows?.[0];
      if (!contract || !owns(user, contract)) { json(response, 404, { error: "not_found" }); return true; }
      const [changes, users] = await Promise.all([
        db((s) => s.from("contract_changes").select("*").eq("contract_id", contractId).order("created_at", { ascending: false }).limit(200)),
        db((s) => s.from("app_users").select("id,name").limit(1000)),
      ]);
      json(response, 200, { changes: shapeChangeHistory(changes, new Map(users.map((u) => [Number(u.id), u.name]))) }); return true;
    }
    if (method === "POST" && (id === "preview" || id === undefined)) {
      const write = id === undefined;
      const body = await readJson(request);
      let input;
      try { input = parseChangeInput(body, write); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_change_fields" }); return true; }
      if (write) {
        const prior = await db((s) => s.from("contract_changes").select("*").eq("request_key", input.requestKey).limit(1));
        if (prior?.length) {
          const c = prior[0];
          if (Number(c.requested_by) !== user.id) { json(response, 409, { error: "change_request_key_taken" }); return true; }
          json(response, 200, { id: c.id, contractId: c.contract_id, approvalId: c.approval_id, status: c.status, replayed: true }); return true;
        }
      }
      let ctx;
      try { ctx = await changeContext(input.contractId); }
      catch (e) { json(response, e.status ?? 503, { error: e.error ?? "database_unavailable" }); return true; }
      if (!ctx.contract || !owns(user, ctx.contract)) { json(response, 404, { error: "not_found" }); return true; }
      try {
        changeEligible(ctx);
        validateChangeFlow({ flow: ctx.flow, applicantId: user.id });
      } catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_change_fields" }); return true; }
      const before = contractSnapshot(ctx.contract);
      const proposed = proposedSnapshot(before, input.patch);
      if (!write) {
        json(response, 200, {
          contractId: input.contractId, expectedUpdatedAt: ctx.contract.updated_at,
          before, proposed, formFields: ctx.fields, flowName: ctx.flow.name, impact: changeImpact(input.changeType),
        }); return true;
      }
      if (ctx.contract.updated_at !== input.expectedUpdatedAt) { json(response, 409, { error: "change_version_conflict" }); return true; }
      let form;
      try { form = validateChangeForm(input.form, ctx.fields); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "change_form_invalid" }); return true; }
      const pending = await db((s) => s.from("contract_changes").select("id").eq("contract_id", input.contractId).eq("status", "pending").limit(1));
      if (pending?.length) { json(response, 409, { error: "change_pending_exists" }); return true; }
      // 无跨表事务：审批单→节点→变更单顺序写入，失败补偿删除本次新建的审批单/节点。
      const title = `合同变更 · ${ctx.contract.code} · ${CHANGE_TYPE_NAMES[input.changeType]}`;
      let approval = null; let nodesCreated = false; let change = null;
      try {
        const approvalRows = await db((s) => s.from("approvals").insert({
          flow_id: ctx.flow.id, biz_type: "contract_change", biz_id: ctx.contract.id, title, applicant_id: user.id,
          form: { ...form, changeType: input.changeType, reason: input.reason, before, proposed },
        }).select("*"));
        approval = approvalRows[0];
        const nodeRows = ctx.flow.nodes.map((n, idx) => ({ approval_id: approval.id, idx, name: n.name, mode: n.mode === "all" ? "all" : "any", approver_ids: n.approverIds, status: "pending" }));
        await db((s) => s.from("approval_nodes").insert(nodeRows));
        nodesCreated = true;
        const changeRows = await db((s) => s.from("contract_changes").insert({
          contract_id: ctx.contract.id, change_type: input.changeType, status: "pending",
          before_value: before, after_value: input.data, reason: input.reason, form,
          approval_id: approval.id, requested_by: user.id, request_key: input.requestKey,
        }).select("*"));
        change = changeRows[0];
      } catch (e) {
        if (nodesCreated) { try { await db((s) => s.from("approval_nodes").delete().eq("approval_id", approval.id)); } catch (re) { console.error("change cleanup nodes failed", re.dbCode ?? re.code); } }
        if (approval) { try { await db((s) => s.from("approvals").delete().eq("id", approval.id)); } catch (re) { console.error("change cleanup approval failed", re.dbCode ?? re.code); } }
        if (e.dbCode === "23505") { json(response, 409, { error: "change_pending_exists" }); return true; }
        json(response, 503, { error: "change_request_failed" }); return true;
      }
      for (const uid of ctx.flow.nodes[0].approverIds) await notify(uid, "待审批", title, "approval", "approval", approval.id);
      await audit(user, "contract.change.request", ctx.contract.code, { requestKey: input.requestKey, changeId: change.id, approvalId: approval.id, changeType: input.changeType });
      json(response, 200, { id: change.id, contractId: ctx.contract.id, approvalId: approval.id, status: "pending" }); return true;
    }
  }

  // ----- receipts (manual ledger + CSV import; no bank/tax/accounting integration) -----
  if (resource === "receipts") {
    if (method === "GET" && !id) {
      json(response, 200, { receipts: await dataReceipts(user, {
        customerId: url.searchParams.get("customerId"),
        ...optsFrom(url),
      }) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("receipts").select("*, customer:customers(id,name,owner_id), contract:contracts(id,code,title), creator:app_users!receipts_created_by_fkey(id,name)").eq("id", Number(id)).limit(1));
      const receipt = rows?.[0];
      if (!receipt || !owns(user, { owner_id: receipt.customer?.owner_id })) { json(response, 404, { error: "not_found" }); return true; }
      const allocations = await db((s) => s.from("receipt_allocations").select("id,amount_cents,active,allocated_at,remark,plan:payment_plans(id,period_no,planned_date,planned_amount_cents)").eq("receipt_id", receipt.id).order("id"));
      json(response, 200, { receipt, allocations }); return true;
    }
    if (method === "POST" && !id) {
      const body = await readJson(request);
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const cents = yuanToCents(body.amount);
      if (cents === null || cents <= 0 || !isDate(body.receiptDate)) { json(response, 400, { error: "invalid_fields" }); return true; }
      let contractId = null;
      if (body.contractId) {
        const contracts = await db((s) => s.from("contracts").select("*").eq("id", Number(body.contractId)).limit(1));
        const contract = contracts?.[0];
        if (!contract || contract.customer_id !== customer.id) { json(response, 400, { error: "contract_mismatch" }); return true; }
        contractId = contract.id;
      }
      const reference = clean(body.reference, 80);
      const fingerprint = sha256(`${customer.id}|${contractId ?? 0}|${cents}|${body.receiptDate}|${reference}`);
      const rows = await db((s) => s.from("receipts").insert({
        customer_id: customer.id, contract_id: contractId, amount_cents: cents,
        receipt_date: body.receiptDate, method: clean(body.method, 20) || "bank",
        reference, note: clean(body.note, 500), source: "manual", fingerprint, created_by: user.id,
      }).select("*"));
      await audit(user, "create_receipt", customer.name, { cents });
      json(response, 200, { receipt: rows[0] }); return true;
    }
    if (id === "import" && sub === "template" && method === "GET") {
      const sample = "客户名称,合同编号,金额(元),收款日期,收款方式,银行流水号,备注\n示例客户有限公司,HT-2026-001,10000.00,2026-11-01,银行转账,202611010001,首付款\n";
      send(response, 200, "\uFEFF" + sample, "text/csv; charset=utf-8"); return true;
    }
    if (id === "import" && sub === "preview" && method === "POST") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      const body = await readJson(request);
      const rows = parseCsv(body.csv);
      if (rows.length < 2) { json(response, 400, { error: "empty_csv" }); return true; }
      if (rows.length - 1 > IMPORT_MAX_ROWS) { json(response, 400, { error: "too_many_rows" }); return true; }
      const header = rows[0].map((h) => h.trim());
      const idx = {};
      IMPORT_HEADERS.forEach((h, i) => { idx[h] = header.indexOf(h); });
      if (idx["客户名称"] < 0 || idx["金额(元)"] < 0 || idx["收款日期"] < 0) {
        json(response, 400, { error: "missing_headers", expected: IMPORT_HEADERS }); return true;
      }
      const [customers, contracts] = await Promise.all([
        db((s) => s.from("customers").select("id,name,owner_id").limit(10000)),
        db((s) => s.from("contracts").select("id,code,customer_id").limit(10000)),
      ]);
      const customerByName = new Map(customers.map((c) => [c.name, c]));
      const contractByCode = new Map(contracts.map((c) => [c.code, c]));
      const parsed = [];
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i]; const cell = (name) => idx[name] >= 0 ? String(r[idx[name]] ?? "").trim() : "";
        const errors = [];
        const customer = customerByName.get(cell("客户名称"));
        if (!customer) errors.push("客户不存在");
        const cents = yuanToCents(cell("金额(元)"));
        if (cents === null || cents <= 0) errors.push("金额无效");
        const date = cell("收款日期");
        if (!isDate(date)) errors.push("日期无效(需YYYY-MM-DD)");
        let contract = null;
        const code = cell("合同编号");
        if (code) {
          contract = contractByCode.get(code);
          if (!contract) errors.push("合同编号不存在");
          else if (customer && contract.customer_id !== customer.id) errors.push("合同与客户不匹配");
        }
        const reference = cell("银行流水号");
        const fingerprint = customer && cents !== null && isDate(date)
          ? sha256(`${customer.id}|${contract?.id ?? 0}|${cents}|${date}|${reference}`) : null;
        parsed.push({
          line: i + 1, ok: errors.length === 0, errors,
          data: errors.length ? null : {
            customer_id: customer.id, contract_id: contract?.id ?? null, amount_cents: cents,
            receipt_date: date, method: METHOD_MAP[cell("收款方式")] ?? "other",
            reference: reference.slice(0, 80), note: cell("备注").slice(0, 500),
            source: "import", fingerprint, created_by: user.id,
          },
          preview: { customer: cell("客户名称"), code, amount: cell("金额(元)"), date, method: cell("收款方式"), reference },
        });
      }
      const validFps = parsed.filter((p) => p.ok).map((p) => p.data.fingerprint);
      const dupSet = new Set();
      for (let i = 0; i < validFps.length; i += 200) {
        const chunk = validFps.slice(i, i + 200);
        const existing = await db((s) => s.from("receipts").select("fingerprint").in("fingerprint", chunk));
        existing.forEach((e) => dupSet.add(e.fingerprint));
      }
      const seen = new Set();
      for (const p of parsed) {
        if (!p.ok) continue;
        if (dupSet.has(p.data.fingerprint) || seen.has(p.data.fingerprint)) { p.ok = false; p.errors = ["重复记录(已存在或批内重复)"]; p.data = null; }
        else seen.add(p.data.fingerprint);
      }
      const batchId = randomBytes(12).toString("hex");
      const valid = parsed.filter((p) => p.ok);
      await db((s) => s.from("import_batches").insert({
        id: batchId, status: "preview", filename: clean(body.filename, 120),
        row_count: parsed.length, valid_count: valid.length, payload: parsed,
        created_by: user.id, expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      }));
      json(response, 200, { batchId, total: parsed.length, valid: valid.length, rows: parsed }); return true;
    }
    if (id === "import" && sub === "commit" && method === "POST") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      const body = await readJson(request);
      const batches = await db((s) => s.from("import_batches").select("*").eq("id", clean(body.batchId, 40)).limit(1));
      const batch = batches?.[0];
      if (!batch || batch.status !== "preview" || batch.created_by !== user.id) { json(response, 404, { error: "batch_not_found" }); return true; }
      if (new Date(batch.expires_at) < new Date()) { json(response, 410, { error: "batch_expired" }); return true; }
      const validRows = batch.payload.filter((p) => p.ok).map((p) => p.data);
      let inserted = 0;
      for (let i = 0; i < validRows.length; i += 200) {
        const chunk = validRows.slice(i, i + 200);
        const result = await sb().from("receipts").upsert(chunk, { onConflict: "fingerprint", ignoreDuplicates: true }).select("id");
        if (result.error) { const e = new Error("Database operation failed"); e.dbCode = String(result.error.code ?? "UNKNOWN"); throw e; }
        inserted += result.data?.length ?? 0;
      }
      await db((s) => s.from("import_batches").update({ status: "committed", inserted_count: inserted }).eq("id", batch.id));
      await audit(user, "import_receipts", batch.filename, { inserted });
      json(response, 200, { inserted, skipped: validRows.length - inserted }); return true;
    }
  }

  // ----- dashboard -----
  if (resource === "dashboard" && method === "GET") {
    json(response, 200, await dataDashboard(user, optsFrom(url))); return true;
  }

  return await handleModules(request, response, url, user, method, seg);
}

// ---------- DingTalk open API (enterprise token, server-side only) ----------
let dtAppToken = { token: "", expires: 0 };
async function getAppToken() {
  if (dtAppToken.token && Date.now() < dtAppToken.expires - 60_000) return dtAppToken.token;
  const cfg = dtConfig();
  if (!cfg.clientId || !cfg.clientSecret) throw Object.assign(new Error("dingtalk_not_configured"), { status: 503 });
  const r = await postJSON(`${DINGTALK_API}/v1.0/oauth2/accessToken`, { appKey: cfg.clientId, appSecret: cfg.clientSecret });
  if (!r.ok || !r.body?.accessToken) throw Object.assign(new Error("dingtalk_token_failed"), { status: 502 });
  dtAppToken = { token: r.body.accessToken, expires: Date.now() + (r.body.expireIn ?? 7200) * 1000 };
  return dtAppToken.token;
}
async function dtApi(method, path, body) {
  const token = await getAppToken();
  const resp = await fetch(`${DINGTALK_API}${path}`, {
    method, headers: { "x-acs-dingtalk-access-token": token, "content-type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await resp.text();
  let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { /* status only */ }
  if (!resp.ok) {
    const e = new Error("dingtalk_api_error");
    e.status = 502; e.dtCode = String(parsed?.code ?? resp.status).slice(0, 60);
    throw e;
  }
  return parsed ?? {};
}
async function runDingTalkSync(user) {
  const full = await db((s) => s.from("app_users").select("*").eq("id", user.id).limit(1));
  const u = full?.[0];
  if (!u?.dingtalk_union_id) throw Object.assign(new Error("need_dingtalk_login"), { status: 400 });
  const settings = (await db((s) => s.from("dingtalk_sync_settings").select("*").eq("user_id", user.id).limit(1)))[0]
    ?? { calendar_pull: false, calendar_push: false, todo_push: false };
  if (settings.last_sync_at && Date.now() - new Date(settings.last_sync_at).getTime() < 60_000) {
    throw Object.assign(new Error("sync_too_frequent"), { status: 429 });
  }
  const uid = u.dingtalk_union_id;
  const result = { pulled: 0, pushed: 0, todos: 0, errors: [] };
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const calendars = await dtApi("GET", `/v1.0/calendar/users/${uid}/calendars`);
  const calList = calendars.calendars ?? [];
  const calId = calList.find((c) => c.type === "primary")?.id ?? calList[0]?.id ?? "primary";
  if (settings.calendar_pull) {
    const timeMin = todayStart.toISOString(); // 只同步今天起（用户规则）
    const timeMax = new Date(Date.now() + 60 * 86400_000).toISOString();
    const ev = await dtApi("GET", `/v1.0/calendar/users/${uid}/calendars/${calId}/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&maxResults=200`);
    for (const e of ev.events ?? []) {
      if (!e.id) continue;
      const existing = await db((s) => s.from("calendar_entries").select("id").eq("user_id", user.id).eq("external_id", e.id).limit(1));
      const row = {
        user_id: user.id, title: clean(e.summary, 120) || "(无标题)",
        start_at: e.start?.dateTime ?? null, end_at: e.end?.dateTime ?? null,
        source: "dingtalk", external_id: e.id, sync_state: "synced",
        note: clean(e.description, 400), status: e.status === "cancelled" ? "cancelled" : "confirmed",
      };
      if (existing?.[0]) await db((s) => s.from("calendar_entries").update(row).eq("id", existing[0].id));
      else { await db((s) => s.from("calendar_entries").insert(row)); result.pulled += 1; }
    }
  }
  if (settings.calendar_push) {
    const locals = await db((s) => s.from("calendar_entries").select("*").eq("user_id", user.id).eq("source", "crm").is("external_id", null).eq("status", "confirmed").gte("start_at", todayStart.toISOString()).limit(50));
    for (const l of locals) {
      if (!l.start_at) continue;
      try {
        const created = await dtApi("POST", `/v1.0/calendar/users/${uid}/calendars/${calId}/events`, {
          summary: l.title, description: l.note || undefined,
          start: { dateTime: new Date(l.start_at).toISOString(), timeZone: "Asia/Shanghai" },
          end: { dateTime: new Date(l.end_at ?? new Date(new Date(l.start_at).getTime() + 3600_000)).toISOString(), timeZone: "Asia/Shanghai" },
        });
        await db((s) => s.from("calendar_entries").update({ external_id: created.id, sync_state: "synced" }).eq("id", l.id));
        result.pushed += 1;
      } catch (e) { result.errors.push(`日程推送:${e.dtCode ?? "失败"}`); }
    }
  }
  if (settings.todo_push) {
    const nodes = await db((s) => s.from("approval_nodes").select("*, approval:approvals(id,title,status)").contains("approver_ids", JSON.stringify([user.id])).is("dingtalk_todo_id", null).eq("status", "pending"));
    for (const n of nodes) {
      if (n.approval?.status !== "pending") continue;
      try {
        const t = await dtApi("POST", `/v1.0/todo/users/${uid}/tasks`, {
          subject: `【审批】${n.approval.title}`,
          description: `节点：${n.name}。请到CRM审批中心处理；钉钉待办完成不代表审批通过。`,
          executorIds: [uid], participantIds: [uid], priority: 20,
          detailUrl: { appUrl: approvalUrl, pcUrl: approvalUrl },
        });
        await db((s) => s.from("approval_nodes").update({ dingtalk_todo_id: t.id }).eq("id", n.id));
        result.todos += 1;
      } catch (e) { result.errors.push(`待办推送:${e.dtCode ?? "失败"}`); }
    }
  }
  await db((s) => s.from("dingtalk_sync_settings").upsert({
    user_id: user.id, calendar_pull: settings.calendar_pull, calendar_push: settings.calendar_push,
    todo_push: settings.todo_push, last_sync_at: nowIso(),
    last_error: result.errors.join("；").slice(0, 500), updated_at: nowIso(),
  }, { onConflict: "user_id" }));
  return result;
}

// ---------- extended business modules ----------
async function notify(userId, title, content, kind, bizType, bizId) {
  try {
    await db((s) => s.from("notifications").insert({ user_id: userId, title: clean(title, 120), content: clean(content, 1000), kind: kind || "info", biz_type: bizType || "", biz_id: bizId ?? null }));
  } catch (e) { console.error("notify failed", e.dbCode ?? e.code); }
}
// ---------- contract change context & approval callback (对齐原版 contract-change-policy) ----------
// 变更资格上下文：合同 + 下游计数（订单/项目/发票/有效核销）+ 未取消回款计划 + 已发布变更审批流。
async function changeContext(contractId) {
  const rows = await db((s) => s.from("contracts").select("*").eq("id", contractId).limit(1));
  const contract = rows?.[0] ?? null;
  if (!contract) return { contract: null, downstream: { orders: 0, projects: 0, invoices: 0, allocations: 0 }, plans: [], flow: null, fields: [] };
  const [orders, projects, invoices, planRows, flows] = await Promise.all([
    db((s) => s.from("orders").select("id").eq("contract_id", contractId)),
    db((s) => s.from("projects").select("id").eq("contract_id", contractId)),
    db((s) => s.from("invoices").select("id").eq("contract_id", contractId)),
    db((s) => s.from("payment_plans").select("*").eq("contract_id", contractId).order("id")),
    db((s) => s.from("approval_flows").select("*").eq("biz_type", "contract_change").eq("status", "active").order("id", { ascending: false }).limit(1)),
  ]);
  const planIds = planRows.map((p) => p.id);
  const allocations = planIds.length
    ? await db((s) => s.from("receipt_allocations").select("id").in("payment_plan_id", planIds).eq("active", true).is("reversed_at", null))
    : [];
  const flow = flows?.[0] ?? null;
  const fields = flow ? flowFormFields(flow) : [];
  return {
    contract,
    downstream: { orders: orders.length, projects: projects.length, invoices: invoices.length, allocations: allocations.length },
    plans: planRows.filter((p) => p.status !== "cancelled"),
    flow, fields,
  };
}

// 批准回调：先业务写入（版本守卫+逐行补偿），成功后才落审批通过；失败时审批节点保持待处理。
// 返回 { error: {status, error} } 或 { rollback }。
async function applyContractChangeApproval(approval, user) {
  const changeRows = await db((s) => s.from("contract_changes").select("*").eq("approval_id", approval.id).eq("status", "pending").limit(1));
  const change = changeRows?.[0];
  if (!change) return { error: { status: 409, error: "change_already_processed" } };
  let ctx;
  try { ctx = await changeContext(Number(change.contract_id)); }
  catch (e) { return { error: { status: e.status ?? 503, error: e.error ?? "database_unavailable" } }; }
  if (!ctx.contract) return { error: { status: 409, error: "change_contract_missing" } };
  const before = change.before_value ?? {};
  if (ctx.contract.updated_at !== before.updatedAt) return { error: { status: 409, error: "change_version_conflict" } };
  let plan;
  try {
    changeEligible(ctx);
    plan = ctx.plans[0];
  } catch (e) { return { error: { status: e.status ?? 400, error: e.error ?? "invalid_change_fields" } }; }
  let contractPatch, planPatch, totals, customer;
  try {
    const patch = changeApplyPlan(ctx.contract, parseChangeInput({ contractId: ctx.contract.id, changeType: change.change_type, data: change.after_value ?? {} }, false).patch);
    contractPatch = patch.contractPatch; planPatch = patch.planPatch;
    const customerRows = await db((s) => s.from("customers").select("*").eq("id", ctx.contract.customer_id).limit(1));
    customer = customerRows?.[0];
    if (!customer) return { error: { status: 409, error: "change_contract_missing" } };
    const customerContracts = await db((s) => s.from("contracts").select("id,amount_cents,status").eq("customer_id", customer.id));
    const projected = customerContracts.map((c) => Number(c.id) === Number(ctx.contract.id) ? { ...c, ...contractPatch } : c);
    totals = customerContractTotals(projected);
  } catch (e) { return { error: { status: e.status ?? 400, error: e.error ?? "invalid_change_fields" } }; }

  const stamp = nowIso();
  const applied = [];
  const rollback = async () => {
    for (const a of applied.reverse()) {
      try {
        if (a.table === "contracts") {
          await db((s) => s.from("contracts").update(a.before).eq("id", a.id).eq("updated_at", stamp));
        } else if (a.table === "customers") {
          await db((s) => s.from("customers").update(a.before).eq("id", a.id));
        } else if (a.table === "payment_plans") {
          await db((s) => s.from("payment_plans").update(a.before).eq("id", a.id));
        } else if (a.table === "contract_changes") {
          await db((s) => s.from("contract_changes").update(a.before).eq("id", a.id).eq("status", "approved"));
        }
      } catch (e) { console.error("contract change rollback failed", a.table, a.id, e.dbCode ?? e.code); }
    }
  };
  try {
    const guarded = await db((s) => s.from("contracts").update({ ...contractPatch, updated_at: stamp }).eq("id", ctx.contract.id).eq("updated_at", before.updatedAt).select("id"));
    if (!guarded?.length) return { error: { status: 409, error: "change_version_conflict" } };
    applied.push({ table: "contracts", id: ctx.contract.id, before: {
      amount_cents: ctx.contract.amount_cents, tax_rate: ctx.contract.tax_rate,
      amount_excl_tax_cents: ctx.contract.amount_excl_tax_cents, tax_amount_cents: ctx.contract.tax_amount_cents,
      total_outstanding_cents: ctx.contract.total_outstanding_cents, payment_terms: ctx.contract.payment_terms,
      start_date: ctx.contract.start_date, end_date: ctx.contract.end_date, status: ctx.contract.status, updated_at: ctx.contract.updated_at,
    } });
    await db((s) => s.from("payment_plans").update(planPatch).eq("id", plan.id));
    applied.push({ table: "payment_plans", id: plan.id, before: {
      planned_amount_cents: plan.planned_amount_cents, outstanding_amount_cents: plan.outstanding_amount_cents, status: plan.status,
    } });
    const customerPatch = {
      contract_amount_cents: totals.amountCents, contract_count: totals.count, is_trading: totals.isTrading,
      ...(totals.count > 0 ? { is_prospect: false } : {}), updated_at: nowIso(),
    };
    await db((s) => s.from("customers").update(customerPatch).eq("id", customer.id));
    applied.push({ table: "customers", id: customer.id, before: {
      contract_amount_cents: customer.contract_amount_cents, contract_count: customer.contract_count,
      is_trading: customer.is_trading, is_prospect: customer.is_prospect, updated_at: customer.updated_at,
    } });
    const decidedAt = nowIso();
    await db((s) => s.from("contract_changes").update({ status: "approved", approved_by: user.id, approved_at: decidedAt, updated_at: decidedAt }).eq("id", change.id).eq("status", "pending"));
    applied.push({ table: "contract_changes", id: change.id, before: { status: "pending", approved_by: null, approved_at: null, updated_at: change.updated_at } });
  } catch (e) {
    await rollback();
    return { error: { status: 503, error: "change_apply_failed" } };
  }
  await audit(user, "contract.change.approved", ctx.contract.code, { changeId: change.id, approvalId: approval.id, changeType: change.change_type });
  return { rollback };
}

async function handleModules(request, response, url, user, method, seg) {
  const resource = seg[1]; const id = seg[2]; const sub = seg[3];
  const body = method === "POST" || method === "PATCH" ? await readJson(request) : {};
  const scopeOwn = (query, field = "owner_id") => applyScope(query, field, user, optsFrom(url));

  // ----- leads -----
  if (resource === "leads") {
    if (method === "GET" && !id) {
      let q = sb().from("leads").select("*, owner:app_users!leads_owner_id_fkey(id,name)").limit(500);
      q = scopeOwn(q);
      const st = url.searchParams.get("status"); if (st) q = q.eq("status", st);
      q = applyListOpts(q, user, optsFrom(url), "created_at", ["created_at", "updated_at", "name"], "updated_at");
      json(response, 200, { leads: await db(() => q) }); return true;
    }
    if (method === "POST" && !id) {
      const name = clean(body.name, 120);
      if (!name) { json(response, 400, { error: "name_required" }); return true; }
      const rows = await db((s) => s.from("leads").insert({ name, contact_name: clean(body.contactName, 60), phone: clean(body.phone, 40), source: clean(body.source, 60), note: clean(body.note, 1000), owner_id: user.id }).select("*"));
      await audit(user, "create_lead", name);
      json(response, 200, { lead: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("leads").select("*").eq("id", Number(id)).limit(1));
      const lead = rows?.[0];
      if (!lead || !owns(user, lead)) { json(response, 404, { error: "not_found" }); return true; }
      const patch = pick(body, ["name", "contact_name", "phone", "source", "note"]);
      if (body.contactName !== undefined) patch.contact_name = clean(body.contactName, 60);
      if (body.demand !== undefined) patch.demand = clean(body.demand, 2000);
      if (body.sourceDetail !== undefined) patch.source_detail = clean(body.sourceDetail, 200);
      if (body.status && ["new", "assigned", "contacted", "converted", "invalid"].includes(body.status)) patch.status = body.status;
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("leads").update(patch).eq("id", lead.id).select("*"));
      json(response, 200, { lead: updated[0] }); return true;
    }
    if (method === "POST" && id && sub === "convert") {
      const rows = await db((s) => s.from("leads").select("*").eq("id", Number(id)).limit(1));
      const lead = rows?.[0];
      if (!lead || !owns(user, lead)) { json(response, 404, { error: "not_found" }); return true; }
      if (lead.status === "converted") { json(response, 409, { error: "already_converted" }); return true; }
      const existing = await db((s) => s.from("customers").select("id").eq("name", lead.name).limit(1));
      let customerId = existing?.[0]?.id;
      if (!customerId) {
        const c = await db((s) => s.from("customers").insert({ name: lead.name, source: lead.source || "线索转化", note: `由线索转化（原线索ID ${lead.id}）`, owner_id: lead.owner_id }).select("id"));
        customerId = c[0].id;
      }
      const o = await db((s) => s.from("opportunities").insert({ customer_id: customerId, title: body.title ? clean(body.title, 120) : `${lead.name}合作商机`, amount_cents: yuanToCents(body.amount) ?? 0, stage: "lead", owner_id: lead.owner_id }).select("id"));
      await db((s) => s.from("leads").update({ status: "converted", customer_id: customerId, updated_at: nowIso() }).eq("id", lead.id));
      await audit(user, "convert_lead", lead.name, { customerId });
      json(response, 200, { customerId, opportunityId: o[0].id }); return true;
    }
  }

  // ----- public/private pool -----
  if (resource === "pool" && method === "GET") {
    const poolType = id === "public" ? "public" : "private";
    let q = sb().from("customers").select("*, owner:app_users!customers_owner_id_fkey(id,name)").eq("pool_type", poolType).order("updated_at", { ascending: false }).limit(200);
    if (poolType === "private" && !isAdmin(user)) q = q.eq("owner_id", user.id);
    json(response, 200, { customers: await db(() => q) }); return true;
  }
  if (resource === "customers" && id && (sub === "claim" || sub === "release") && method === "POST") {
    const rows = await db((s) => s.from("customers").select("*").eq("id", Number(id)).limit(1));
    const customer = rows?.[0];
    if (!customer) { json(response, 404, { error: "not_found" }); return true; }
    if (sub === "claim") {
      if (customer.pool_type !== "public") { json(response, 409, { error: "not_in_public_pool" }); return true; }
      const updated = await db((s) => s.from("customers").update({ pool_type: "private", owner_id: user.id, updated_at: nowIso() }).eq("id", customer.id).select("*"));
      await audit(user, "claim_customer", customer.name);
      json(response, 200, { customer: updated[0] }); return true;
    }
    if (!owns(user, customer)) { json(response, 403, { error: "not_owner" }); return true; }
    const updated = await db((s) => s.from("customers").update({ pool_type: "public", updated_at: nowIso() }).eq("id", customer.id).select("*"));
    await audit(user, "release_customer", customer.name);
    json(response, 200, { customer: updated[0] }); return true;
  }

  // ----- customer allocation workbench (客户分配工作台, admin; 对齐原版 customer-allocation 契约) -----
  if (resource === "customer-allocation") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (method === "GET" && id === "people") {
      const [users, depts] = await Promise.all([
        db((s) => s.from("app_users").select("id,name,role,status,dept_id").order("id").limit(ALLOCATION_PEOPLE_BUDGET + 1)),
        db((s) => s.from("departments").select("id")),
      ]);
      if (users.length > ALLOCATION_PEOPLE_BUDGET) { json(response, 400, { error: "allocation_people_budget" }); return true; }
      const validDeptIds = new Set(depts.map((d) => Number(d.id)));
      const people = users.filter((u) => recipientEligible(u, validDeptIds)).map((u) => ({ id: u.id, name: u.name, deptId: u.dept_id }));
      json(response, 200, { people }); return true;
    }
    if (method === "GET" && id === "owners") {
      const rows = await db((s) => s.from("app_users").select("id,name,status").order("id").limit(ALLOCATION_OWNERS_BUDGET + 1));
      if (rows.length > ALLOCATION_OWNERS_BUDGET) { json(response, 400, { error: "allocation_owners_budget" }); return true; }
      json(response, 200, { owners: rows }); return true;
    }
    if (method === "GET" && id === "history") {
      const rows = await db((s) => s.from("audit_logs").select("id,user_id,detail,created_at").eq("action", "customer.allocation.batch").order("id", { ascending: false }).limit(50));
      const ids = [...new Set(rows.flatMap((r) => (Array.isArray(r.detail?.items) ? r.detail.items : []).map((i) => Number(i?.id)).filter(Number.isSafeInteger)))];
      let visible = new Set();
      if (ids.length) {
        const cs = await db((s) => s.from("customers").select("id").in("id", ids));
        visible = new Set(cs.map((c) => Number(c.id)));
      }
      json(response, 200, { history: shapeAllocationHistory(rows, visible) }); return true;
    }
    if (method === "POST" && (id === "preview" || id === "commit")) {
      const write = id === "commit";
      let input;
      try { input = parseAllocationInput(body, write); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_allocation_fields" }); return true; }
      if (write) {
        const prior = await db((s) => s.from("audit_logs").select("detail").eq("action", "customer.allocation.batch").eq("detail->>requestKey", input.requestKey).limit(1));
        if (prior?.length) {
          const d = prior[0].detail ?? {};
          json(response, 200, { items: d.items ?? [], count: d.count ?? 0, reason: d.reason ?? "", replayed: true }); return true;
        }
      }
      const ids = input.records.map((r) => r.id);
      const [customerRows, targetRows, opps, cons, ords, pros, lds, depts] = await Promise.all([
        db((s) => s.from("customers").select("*").in("id", ids)),
        db((s) => s.from("app_users").select("id,name,role,status,dept_id").eq("id", input.target).limit(1)),
        db((s) => s.from("opportunities").select("customer_id").in("customer_id", ids)),
        db((s) => s.from("contracts").select("customer_id").in("customer_id", ids)),
        db((s) => s.from("orders").select("customer_id").in("customer_id", ids)),
        db((s) => s.from("projects").select("customer_id").in("customer_id", ids)),
        db((s) => s.from("leads").select("customer_id").in("customer_id", ids)),
        db((s) => s.from("departments").select("id")),
      ]);
      const customers = new Map(customerRows.map((c) => [Number(c.id), c]));
      const related = new Map(ids.map((cid) => [cid, { opportunities: 0, contracts: 0, orders: 0, projects: 0, leads: 0 }]));
      for (const [rows, key] of [[opps, "opportunities"], [cons, "contracts"], [ords, "orders"], [pros, "projects"], [lds, "leads"]]) {
        for (const r of rows) { const m = related.get(Number(r.customer_id)); if (m) m[key] += 1; }
      }
      const target = targetRows?.[0] ?? null;
      const targetEligible = recipientEligible(target, new Set(depts.map((d) => Number(d.id))));
      let items;
      try { items = validateAllocationPlan({ records: input.records, customers, related, target, targetEligible }); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_allocation_fields" }); return true; }
      if (!write) { json(response, 200, { items, count: items.length, reason: input.reason }); return true; }

      // commit：无跨表事务，用「版本守卫逐条更新 + 失败补偿回滚 + 幂等键审计」保证整批一致。
      const oldHoldings = await db((s) => s.from("private_holdings").select("*").in("customer_id", ids));
      const applied = [];
      const rollback = async () => {
        for (const a of applied) {
          try {
            await db((s) => s.from("customers").update({
              pool_type: a.before.pool_type, owner_id: a.before.owner_id,
              protect_until: a.before.protect_until, updated_at: a.before.updated_at,
            }).eq("id", a.id).eq("updated_at", a.stamp));
          } catch (e) { console.error("allocation rollback failed", a.id, e.dbCode ?? e.code); }
        }
        const appliedIds = applied.map((a) => a.id);
        if (appliedIds.length) {
          try {
            await db((s) => s.from("private_holdings").delete().in("customer_id", appliedIds));
            const restore = oldHoldings.filter((h) => appliedIds.includes(Number(h.customer_id)));
            if (restore.length) await db((s) => s.from("private_holdings").insert(restore));
          } catch (e) { console.error("allocation holdings rollback failed", e.dbCode ?? e.code); }
        }
      };
      try {
        for (const r of input.records) {
          const row = customers.get(r.id);
          const { protectUntil, stamp } = allocationStamp(row, Date.now());
          const updated = await db((s) => s.from("customers").update({
            pool_type: "private", owner_id: input.target, protect_until: protectUntil, updated_at: stamp,
          }).eq("id", r.id).eq("updated_at", r.expectedUpdatedAt).select("id"));
          if (!updated?.length) { await rollback(); json(response, 409, { error: "allocation_version_conflict" }); return true; }
          applied.push({ id: r.id, before: row, stamp, protectUntil });
        }
        for (const a of applied) {
          await db((s) => s.from("private_holdings").delete().eq("customer_id", a.id));
          await db((s) => s.from("private_holdings").insert({
            user_id: input.target, customer_id: a.id, claimed_at: nowIso(), protect_until: a.protectUntil,
          }));
        }
      } catch (e) {
        await rollback();
        json(response, 503, { error: "allocation_commit_failed" }); return true;
      }
      const result = { items, count: items.length, reason: input.reason };
      await audit(user, "customer.allocation.batch", input.reason.slice(0, 200), { requestKey: input.requestKey, ...result });
      json(response, 200, result); return true;
    }
  }

  // ----- customer handover (客户整体交接, admin; 对齐原版 customer.sales.handover 契约) -----
  if (resource === "customer-handover") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (method === "GET" && id === "options") {
      const keyword = clean(url.searchParams.get("keyword"), 100);
      let q = sb().from("customers").select("id,name,owner_id,pool_type,updated_at").order("updated_at", { ascending: false }).limit(HANDOVER_OPTIONS_BUDGET);
      if (keyword) q = q.ilike("name", `%${keyword.replace(/[%_]/g, "")}%`);
      const [customers, users, depts] = await Promise.all([
        db(() => q),
        db((s) => s.from("app_users").select("id,name,role,status,dept_id").order("id").limit(ALLOCATION_PEOPLE_BUDGET + 1)),
        db((s) => s.from("departments").select("id")),
      ]);
      if (users.length > ALLOCATION_PEOPLE_BUDGET) { json(response, 400, { error: "allocation_people_budget" }); return true; }
      const validDeptIds = new Set(depts.map((d) => Number(d.id)));
      const nameById = new Map(users.map((u) => [Number(u.id), u.name]));
      json(response, 200, {
        customers: customers.map((c) => ({
          id: c.id, name: c.name, ownerId: c.owner_id ?? null, poolType: c.pool_type,
          ownerName: nameById.get(Number(c.owner_id)) ?? "公海或历史负责人",
        })),
        recipients: users.filter((u) => recipientEligible(u, validDeptIds)).map((u) => ({ id: u.id, name: u.name })),
      }); return true;
    }
    const customerId = Number(id);
    if (method === "POST" && Number.isSafeInteger(customerId) && customerId >= 1 && (sub === "preview" || sub === undefined)) {
      const write = sub === undefined;
      let input;
      try { input = parseHandoverInput(body, write); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_handover_fields" }); return true; }
      if (write) {
        const prior = await db((s) => s.from("audit_logs").select("detail").eq("action", "customer.handover").eq("detail->>requestKey", input.requestKey).limit(1));
        if (prior?.length) {
          const d = prior[0].detail ?? {};
          json(response, 200, {
            customerId: d.customerId ?? customerId, fromUserId: d.fromUserId ?? null, toUserId: d.toUserId ?? null,
            toName: d.toName ?? "", counts: d.counts ?? {}, reason: d.reason ?? "", replayed: true,
          }); return true;
        }
      }
      // 客户与关联图谱（preview/commit 共用；commit 全量重查）。projects 无销售归属列，项目经理保持原记录。
      const customerRows = await db((s) => s.from("customers").select("*").eq("id", customerId).limit(1));
      const customer = customerRows?.[0] ?? null;
      const [targetRows, depts, opps, cons, ords, pros, lds, actions] = await Promise.all([
        db((s) => s.from("app_users").select("id,name,role,status,dept_id").eq("id", input.target).limit(1)),
        db((s) => s.from("departments").select("id")),
        db((s) => s.from("opportunities").select("id,owner_id,updated_at").eq("customer_id", customerId)),
        db((s) => s.from("contracts").select("id,owner_id,status,updated_at").eq("customer_id", customerId)),
        db((s) => s.from("orders").select("id,owner_id,status,updated_at").eq("customer_id", customerId)),
        db((s) => s.from("projects").select("id,manager_id,status,updated_at").eq("customer_id", customerId)),
        db((s) => s.from("leads").select("id,owner_id,updated_at").eq("customer_id", customerId).eq("status", "converted")),
        customer ? db((s) => s.from("action_plans").select("id,updated_at").eq("customer_id", customerId).eq("owner_id", customer.owner_id).eq("status", "open")) : Promise.resolve([]),
      ]);
      const target = targetRows?.[0] ?? null;
      const graph = { opportunities: opps, contracts: cons, orders: ords, projects: pros, leads: lds, actions };
      const contractIds = cons.map((c) => Number(c.id));
      const pending = contractIds.length
        ? await db((s) => s.from("approvals").select("id").eq("biz_type", "contract").eq("status", "pending").in("biz_id", contractIds))
        : [];
      try {
        validateHandoverPlan({
          customer, target,
          targetEligible: recipientEligible(target, new Set(depts.map((d) => Number(d.id)))),
          pendingApprovalCount: pending.length,
        });
      } catch (e) { json(response, e.status ?? 400, { error: e.error ?? "invalid_handover_fields" }); return true; }
      const counts = handoverCounts(graph);
      const digest = handoverDigest({ customer, target, graph });
      if (!write) {
        json(response, 200, {
          customerId, expectedUpdatedAt: customer.updated_at, digest,
          fromUserId: customer.owner_id ?? null, toUserId: target.id, toName: target.name, counts,
          deliveryNotice: "交接销售归属；项目经理、项目任务、历史跟进创建人和审批申请人保持原记录",
        }); return true;
      }
      if (!allocationVersionOk(customer, input.expectedUpdatedAt)) { json(response, 409, { error: "handover_version_conflict" }); return true; }
      if (digest !== input.digest) { json(response, 409, { error: "handover_digest_conflict" }); return true; }
      if (handoverAlreadyOwner(customer, target)) { json(response, 400, { error: "handover_already_owner" }); return true; }

      // commit：无跨表事务 → 版本守卫客户更新 + 关联逐行更新 + 失败补偿回滚 + 幂等键审计。
      const oldHoldings = await db((s) => s.from("private_holdings").select("*").eq("customer_id", customerId));
      const { protectUntil, stamp } = allocationStamp(customer, Date.now());
      const guarded = await db((s) => s.from("customers").update({
        pool_type: "private", owner_id: target.id, protect_until: protectUntil, updated_at: stamp,
      }).eq("id", customerId).eq("updated_at", input.expectedUpdatedAt).select("id"));
      if (!guarded?.length) { json(response, 409, { error: "handover_version_conflict" }); return true; }
      const relatedUpdates = [
        ...opps.map((r) => ({ table: "opportunities", row: r })),
        ...cons.map((r) => ({ table: "contracts", row: r })),
        ...ords.map((r) => ({ table: "orders", row: r })),
        ...lds.map((r) => ({ table: "leads", row: r })),
        ...actions.map((r) => ({ table: "action_plans", row: r })),
      ];
      const applied = [];
      const rollback = async () => {
        for (const a of applied) {
          try {
            await db((s) => s.from(a.table).update({ owner_id: a.row.owner_id, updated_at: a.row.updated_at }).eq("id", a.row.id));
          } catch (e) { console.error("handover rollback failed", a.table, a.row.id, e.dbCode ?? e.code); }
        }
        try {
          await db((s) => s.from("customers").update({
            pool_type: customer.pool_type, owner_id: customer.owner_id, protect_until: customer.protect_until, updated_at: customer.updated_at,
          }).eq("id", customerId).eq("updated_at", stamp));
        } catch (e) { console.error("handover customer rollback failed", customerId, e.dbCode ?? e.code); }
        try {
          await db((s) => s.from("private_holdings").delete().eq("customer_id", customerId));
          if (oldHoldings.length) await db((s) => s.from("private_holdings").insert(oldHoldings));
        } catch (e) { console.error("handover holdings rollback failed", e.dbCode ?? e.code); }
      };
      try {
        const relStamp = nowIso();
        for (const r of relatedUpdates) {
          await db((s) => s.from(r.table).update({ owner_id: target.id, updated_at: relStamp }).eq("id", r.row.id));
          applied.push(r);
        }
        await db((s) => s.from("private_holdings").delete().eq("customer_id", customerId));
        await db((s) => s.from("private_holdings").insert({ user_id: target.id, customer_id: customerId, claimed_at: nowIso(), protect_until: protectUntil }));
      } catch (e) {
        await rollback();
        json(response, 503, { error: "handover_commit_failed" }); return true;
      }
      const result = { customerId, fromUserId: customer.owner_id ?? null, toUserId: target.id, toName: target.name, counts, reason: input.reason };
      await audit(user, "customer.handover", customer.name, { requestKey: input.requestKey, ...result });
      json(response, 200, result); return true;
    }
  }

  // ----- quotes (versioned) -----
  if (resource === "opportunities" && id && sub === "quotes") {
    const opps = await db((s) => s.from("opportunities").select("*").eq("id", Number(id)).limit(1));
    const opp = opps?.[0];
    if (!opp || !owns(user, opp)) { json(response, 404, { error: "not_found" }); return true; }
    if (method === "GET") {
      json(response, 200, { quotes: await db((s) => s.from("opportunity_quotes").select("*, author:app_users!opportunity_quotes_created_by_fkey(id,name)").eq("opportunity_id", opp.id).order("version", { ascending: false })) }); return true;
    }
    if (method === "POST") {
      const cents = yuanToCents(body.amount);
      if (cents === null || cents < 0) { json(response, 400, { error: "invalid_amount" }); return true; }
      const prev = await db((s) => s.from("opportunity_quotes").select("version").eq("opportunity_id", opp.id).order("version", { ascending: false }).limit(1));
      const version = (prev?.[0]?.version ?? 0) + 1;
      const rows = await db((s) => s.from("opportunity_quotes").insert({ opportunity_id: opp.id, version, amount_cents: cents, note: clean(body.note, 1000), created_by: user.id }).select("*"));
      await db((s) => s.from("opportunities").update({ amount_cents: cents, updated_at: nowIso() }).eq("id", opp.id));
      await audit(user, "quote_version", opp.title, { version, cents });
      json(response, 200, { quote: rows[0] }); return true;
    }
  }

  // ----- orders -----
  if (resource === "orders") {
    if (method === "GET" && !id) {
      let q = sb().from("orders").select("*, customer:customers(id,name), contract:contracts(id,code), project:projects(id,name), owner:app_users!orders_owner_id_fkey(id,name)").limit(500);
      q = scopeOwn(q);
      const kw = clean(url.searchParams.get("q"), 80);
      if (kw) q = q.or(`title.ilike.%${kw}%,code.ilike.%${kw}%`);
      q = applyListOpts(q, user, optsFrom(url), "order_date", ["created_at", "amount_cents", "order_date"], "created_at");
      json(response, 200, { orders: await db(() => q) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("orders").select("*, customer:customers(id,name), contract:contracts(id,code,title,amount_cents,sign_date,contract_type), project:projects(id,name,stage,status), owner:app_users!orders_owner_id_fkey(id,name)").eq("id", Number(id)).limit(1));
      const order = rows?.[0];
      if (!order || !owns(user, order)) { json(response, 404, { error: "not_found" }); return true; }
      const items = await db((s) => s.from("order_items").select("*, project:projects(id,name)").eq("order_id", order.id).order("id"));
      const projects = await db((s) => s.from("projects").select("id,name,stage,status").eq("customer_id", order.customer_id).order("id"));
      json(response, 200, { order, items, projects }); return true;
    }
    if (id === "generate" && method === "POST") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      const contracts = await db((s) => s.from("contracts").select("*").eq("status", "signed").order("id"));
      const existing = await db((s) => s.from("orders").select("contract_id"));
      const have = new Set(existing.map((o) => o.contract_id).filter(Boolean));
      const projRows = await db((s) => s.from("projects").select("id,contract_id,status"));
      const projByContract = new Map(projRows.filter((p) => p.contract_id).map((p) => [p.contract_id, p]));
      let created = 0; let skipped = 0;
      for (const c of contracts) {
        if (have.has(c.id)) { skipped += 1; continue; }
        const proj = projByContract.get(c.id);
        const status = proj && proj.status === "delivered" ? "completed" : (c.contract_type === "maintenance" || c.contract_type === "saas_sub") ? "delivering" : "confirmed";
        const orderRows = await db((s) => s.from("orders").insert({ contract_id: c.id, customer_id: c.customer_id, code: `${c.code}-DD`, title: c.title, amount_cents: c.amount_cents, owner_id: c.owner_id, order_date: c.sign_date, status, project_id: proj?.id ?? null, note: "由合同自动生成（金额=合同额）" }).select("*"));
        const order = orderRows[0];
        const citems = await db((s) => s.from("contract_items").select("*").eq("contract_id", c.id).order("id"));
        let items = [];
        if (citems.length) {
          items = citems.map((it, i) => ({ kind: /实施|开发|运维|服务/.test(it.name) ? "implementation" : "product", name: it.name || `合同明细 ${i + 1}`, spec: it.spec || null, quantity: Number(it.quantity) || 1, unit_price_cents: it.unit_price_cents, amount_cents: it.amount_cents, project_id: proj?.id ?? null, note: it.note || "来自合同明细" }));
        } else if (c.contract_type === "maintenance") {
          items = [{ kind: "service", name: "运维服务", quantity: 1, amount_cents: c.amount_cents, project_id: proj?.id ?? null, note: "合同类型：运维服务" }];
        } else if (c.contract_type === "saas_sub") {
          items = [{ kind: "product", name: "SaaS 产品订阅", quantity: 1, amount_cents: c.amount_cents, note: "合同类型：SaaS订阅" }];
        } else if (c.contract_type === "implementation") {
          items = [{ kind: "implementation", name: "实施服务", quantity: 1, amount_cents: c.amount_cents, project_id: proj?.id ?? null, note: "合同类型：实施" }];
        } else {
          const serviceLed = /外包|实施|开发|迁移|备份|对接|建设|人力/.test(c.title);
          items = serviceLed
            ? [{ kind: "implementation", name: "实施/开发服务", quantity: 1, amount_cents: c.amount_cents, project_id: proj?.id ?? null, note: "按合同标题判定以服务为主" },
               { kind: "product", name: "配套产品许可", quantity: 1, amount_cents: null, note: "金额未单列：如含产品许可请编辑拆分，合计以合同额为准" }]
            : [{ kind: "product", name: "产品交付", quantity: 1, amount_cents: c.amount_cents, note: "按合同标题判定以产品为主" },
               { kind: "implementation", name: "实施服务", quantity: 1, amount_cents: null, project_id: proj?.id ?? null, note: "金额未单列：如含实施请编辑拆分，合计以合同额为准" }];
        }
        await db((s) => s.from("order_items").insert(items.map((i) => ({ order_id: order.id, ...i }))));
        created += 1;
      }
      await audit(user, "generate_orders", "contracts", { created, skipped });
      json(response, 200, { created, skipped }); return true;
    }
    if (method === "POST" && id && sub === "items") {
      const rows = await db((s) => s.from("orders").select("*").eq("id", Number(id)).limit(1));
      const order = rows?.[0];
      if (!order || !owns(user, order)) { json(response, 404, { error: "not_found" }); return true; }
      const name = clean(body.name, 120);
      if (!name) { json(response, 400, { error: "invalid_fields" }); return true; }
      const kind = ["product", "implementation", "service"].includes(body.kind) ? body.kind : "product";
      const cents = body.amount === "" || body.amount === null || body.amount === undefined ? null : yuanToCents(body.amount);
      if (cents !== null && cents < 0) { json(response, 400, { error: "invalid_amount" }); return true; }
      const sum = await itemSum(order.id);
      if (cents !== null && sum + cents > order.amount_cents) { json(response, 409, { error: "amount_exceeds_order" }); return true; }
      const inserted = await db((s) => s.from("order_items").insert({ order_id: order.id, kind, name, spec: clean(body.spec, 120) || null, quantity: Number(body.quantity) > 0 ? Number(body.quantity) : 1, unit_price_cents: yuanToCents(body.unitPrice), amount_cents: cents, project_id: body.projectId ? Number(body.projectId) : null, note: clean(body.note, 500) || null }).select("*"));
      json(response, 200, { item: inserted[0] }); return true;
    }
    if (method === "POST" && !id) {
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const code = clean(body.code, 60); const title = clean(body.title, 120); const cents = yuanToCents(body.amount);
      if (!code || !title || cents === null) { json(response, 400, { error: "invalid_fields" }); return true; }
      if (body.contractId) {
        const pendingChange = await db((s) => s.from("contract_changes").select("id").eq("contract_id", Number(body.contractId)).eq("status", "pending").limit(1));
        if (pendingChange?.length) { json(response, 409, { error: "change_pending_downstream" }); return true; }
      }
      const dup = await db((s) => s.from("orders").select("id").eq("code", code).limit(1));
      if (dup?.length) { json(response, 409, { error: "code_taken" }); return true; }
      const rows = await db((s) => s.from("orders").insert({ contract_id: body.contractId ? Number(body.contractId) : null, customer_id: customer.id, code, title, amount_cents: cents, owner_id: customer.owner_id, order_date: isDate(body.orderDate) ? body.orderDate : null, project_id: body.projectId ? Number(body.projectId) : null, note: clean(body.note, 1000) }).select("*"));
      await audit(user, "create_order", code);
      json(response, 200, { order: rows[0] }); return true;
    }
    if (method === "PATCH" && id && !sub) {
      const rows = await db((s) => s.from("orders").select("*").eq("id", Number(id)).limit(1));
      const order = rows?.[0];
      if (!order || !owns(user, order)) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.status && ["pending", "confirmed", "delivering", "completed", "cancelled"].includes(body.status)) patch.status = body.status;
      if (body.title !== undefined) patch.title = clean(body.title, 120);
      if (body.note !== undefined) patch.note = clean(body.note, 1000);
      if (body.amount !== undefined) { const c = yuanToCents(body.amount); if (c === null) { json(response, 400, { error: "invalid_amount" }); return true; } patch.amount_cents = c; }
      if (body.projectId !== undefined) {
        if (body.projectId === null || body.projectId === "") patch.project_id = null;
        else {
          const ps = await db((s) => s.from("projects").select("id,customer_id").eq("id", Number(body.projectId)).limit(1));
          if (!ps?.[0] || (ps[0].customer_id !== order.customer_id && !isAdmin(user))) { json(response, 400, { error: "project_mismatch" }); return true; }
          patch.project_id = ps[0].id;
        }
      }
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("orders").update(patch).eq("id", order.id).select("*"));
      json(response, 200, { order: updated[0] }); return true;
    }
  }

  // ----- order items (订单明细：产品/实施/服务，可挂项目) -----
  if (resource === "order-items") {
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("order_items").select("*, order:orders(id,owner_id,amount_cents,customer_id)").eq("id", Number(id)).limit(1));
      const item = rows?.[0];
      if (!item || !item.order || !owns(user, item.order)) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.name !== undefined) patch.name = clean(body.name, 120);
      if (body.kind && ["product", "implementation", "service"].includes(body.kind)) patch.kind = body.kind;
      if (body.spec !== undefined) patch.spec = clean(body.spec, 120) || null;
      if (body.note !== undefined) patch.note = clean(body.note, 500) || null;
      if (body.quantity !== undefined) patch.quantity = Number(body.quantity) > 0 ? Number(body.quantity) : 1;
      if (body.unitPrice !== undefined) patch.unit_price_cents = yuanToCents(body.unitPrice);
      if (body.amount !== undefined) {
        const c = body.amount === "" || body.amount === null ? null : yuanToCents(body.amount);
        if (c !== null && c < 0) { json(response, 400, { error: "invalid_amount" }); return true; }
        const sum = await itemSum(item.order_id, item.id);
        if (c !== null && sum + c > item.order.amount_cents) { json(response, 409, { error: "amount_exceeds_order" }); return true; }
        patch.amount_cents = c;
      }
      if (body.projectId !== undefined) patch.project_id = body.projectId === null || body.projectId === "" ? null : Number(body.projectId);
      const updated = await db((s) => s.from("order_items").update(patch).eq("id", item.id).select("*"));
      json(response, 200, { item: updated[0] }); return true;
    }
    if (method === "DELETE" && id) {
      const rows = await db((s) => s.from("order_items").select("*, order:orders(id,owner_id)").eq("id", Number(id)).limit(1));
      const item = rows?.[0];
      if (!item || !item.order || !owns(user, item.order)) { json(response, 404, { error: "not_found" }); return true; }
      await db((s) => s.from("order_items").delete().eq("id", item.id));
      json(response, 200, { ok: true }); return true;
    }
  }

  // ----- projects & tasks -----
  if (resource === "projects") {
    if (method === "GET" && !id) {
      let q = sb().from("projects").select("*, customer:customers(id,name), manager:app_users!projects_manager_id_fkey(id,name)").order("created_at", { ascending: false }).limit(200);
      if (!isAdmin(user)) q = q.eq("manager_id", user.id);
      json(response, 200, { projects: await db(() => q) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("projects").select("*, customer:customers(id,name), manager:app_users!projects_manager_id_fkey(id,name)").eq("id", Number(id)).limit(1));
      const project = rows?.[0];
      if (!project || (!isAdmin(user) && project.manager_id !== user.id)) { json(response, 404, { error: "not_found" }); return true; }
      const tasks = await db((s) => s.from("project_tasks").select("*, assignee:app_users!project_tasks_assignee_id_fkey(id,name)").eq("project_id", project.id).order("id"));
      const orders = await db((s) => s.from("orders").select("id,code,title,amount_cents,status,order_date,contract_id").or(`project_id.eq.${project.id}${project.contract_id ? `,contract_id.eq.${project.contract_id}` : ""}`).order("id"));
      json(response, 200, { project, tasks, orders }); return true;
    }
    if (method === "POST" && !id) {
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const name = clean(body.name, 120);
      if (!name) { json(response, 400, { error: "name_required" }); return true; }
      if (body.contractId) {
        const pendingChange = await db((s) => s.from("contract_changes").select("id").eq("contract_id", Number(body.contractId)).eq("status", "pending").limit(1));
        if (pendingChange?.length) { json(response, 409, { error: "change_pending_downstream" }); return true; }
      }
      const rows = await db((s) => s.from("projects").insert({ contract_id: body.contractId ? Number(body.contractId) : null, customer_id: customer.id, name, manager_id: body.managerId ? Number(body.managerId) : user.id, start_date: isDate(body.startDate) ? body.startDate : null, note: clean(body.note, 1000) }).select("*"));
      await audit(user, "create_project", name);
      json(response, 200, { project: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("projects").select("*").eq("id", Number(id)).limit(1));
      const project = rows?.[0];
      if (!project || (!isAdmin(user) && project.manager_id !== user.id)) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.status && ["planning", "active", "delivered", "accepted", "closed"].includes(body.status)) patch.status = body.status;
      if (body.name !== undefined) patch.name = clean(body.name, 120);
      if (body.endDate !== undefined) patch.end_date = isDate(body.endDate) ? body.endDate : null;
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("projects").update(patch).eq("id", project.id).select("*"));
      json(response, 200, { project: updated[0] }); return true;
    }
    if (method === "POST" && id && sub === "tasks") {
      const rows = await db((s) => s.from("projects").select("*").eq("id", Number(id)).limit(1));
      const project = rows?.[0];
      if (!project || (!isAdmin(user) && project.manager_id !== user.id)) { json(response, 404, { error: "not_found" }); return true; }
      const title = clean(body.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const task = await db((s) => s.from("project_tasks").insert({ project_id: project.id, title, assignee_id: body.assigneeId ? Number(body.assigneeId) : null, due_date: isDate(body.dueDate) ? body.dueDate : null, note: clean(body.note, 500) }).select("*"));
      if (task[0].assignee_id) await notify(task[0].assignee_id, "新项目任务", `${project.name}：${title}`, "task", "project", project.id);
      json(response, 200, { task: task[0] }); return true;
    }
  }
  if (resource === "tasks" && method === "PATCH" && id) {
    const rows = await db((s) => s.from("project_tasks").select("*, project:projects(id,name,manager_id)").eq("id", Number(id)).limit(1));
    const task = rows?.[0];
    const canEdit = task && (isAdmin(user) || task.project.manager_id === user.id || task.assignee_id === user.id);
    if (!canEdit) { json(response, 404, { error: "not_found" }); return true; }
    const patch = {};
    if (body.status && ["pending", "doing", "done"].includes(body.status)) patch.status = body.status;
    if (body.hours !== undefined) patch.hours = Number(body.hours) || 0;
    if (body.assigneeId !== undefined) patch.assignee_id = body.assigneeId ? Number(body.assigneeId) : null;
    patch.updated_at = nowIso();
    const updated = await db((s) => s.from("project_tasks").update(patch).eq("id", task.id).select("*"));
    json(response, 200, { task: updated[0] }); return true;
  }

  // ----- service tickets -----
  if (resource === "tickets") {
    if (method === "GET" && !id) {
      let q = sb().from("service_tickets").select("*, customer:customers(id,name), assignee:app_users!service_tickets_assignee_id_fkey(id,name)").order("created_at", { ascending: false }).limit(200);
      if (!isAdmin(user)) q = q.or(`assignee_id.eq.${user.id},created_by.eq.${user.id}`);
      json(response, 200, { tickets: await db(() => q) }); return true;
    }
    if (method === "POST" && !id) {
      const customers = await db((s) => s.from("customers").select("*").eq("id", Number(body.customerId)).limit(1));
      const customer = customers?.[0];
      if (!customer || !owns(user, customer)) { json(response, 404, { error: "customer_not_found" }); return true; }
      const title = clean(body.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const rows = await db((s) => s.from("service_tickets").insert({ project_id: body.projectId ? Number(body.projectId) : null, customer_id: customer.id, title, content: clean(body.content, 2000), assignee_id: body.assigneeId ? Number(body.assigneeId) : null, created_by: user.id }).select("*"));
      if (rows[0].assignee_id) await notify(rows[0].assignee_id, "新售后工单", title, "ticket", "ticket", rows[0].id);
      await audit(user, "create_ticket", title);
      json(response, 200, { ticket: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("service_tickets").select("*").eq("id", Number(id)).limit(1));
      const ticket = rows?.[0];
      const canEdit = ticket && (isAdmin(user) || ticket.assignee_id === user.id || ticket.created_by === user.id);
      if (!canEdit) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.status && ["open", "processing", "resolved", "closed"].includes(body.status)) patch.status = body.status;
      if (body.resolution !== undefined) patch.resolution = clean(body.resolution, 2000);
      if (body.assigneeId !== undefined) patch.assignee_id = body.assigneeId ? Number(body.assigneeId) : null;
      patch.updated_at = nowIso();
      const updated = await db((s) => s.from("service_tickets").update(patch).eq("id", ticket.id).select("*"));
      json(response, 200, { ticket: updated[0] }); return true;
    }
  }

  // ----- approvals -----
  if (resource === "approval-flows") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (method === "GET") { json(response, 200, { flows: await db((s) => s.from("approval_flows").select("*").order("id")) }); return true; }
    if (method === "POST") {
      const name = clean(body.name, 80);
      const bizType = clean(body.bizType, 30) || "contract";
      if (!["contract", "contract_change", "general"].includes(bizType)) { json(response, 400, { error: "invalid_flow" }); return true; }
      const nodes = Array.isArray(body.nodes) ? body.nodes.slice(0, 10).map((n) => ({ name: clean(n.name, 60) || "审批节点", mode: n.mode === "all" ? "all" : "any", approverIds: (Array.isArray(n.approverIds) ? n.approverIds : []).map(Number).filter(Boolean) })) : [];
      if (!name || !nodes.length || nodes.some((n) => !n.approverIds.length)) { json(response, 400, { error: "invalid_flow" }); return true; }
      let formFields = [];
      try { formFields = flowFormFields({ form_fields: body.formFields ?? [] }); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "change_form_field_invalid" }); return true; }
      const rows = await db((s) => s.from("approval_flows").insert({ name, biz_type: bizType, nodes, form_fields: formFields }).select("*"));
      json(response, 200, { flow: rows[0] }); return true;
    }
  }
  if (resource === "approvals") {
    if (method === "GET" && !id) {
      const rows = await db((s) => s.from("approvals").select("*, applicant:app_users!approvals_applicant_id_fkey(id,name)").order("created_at", { ascending: false }).limit(200));
      let visible = rows;
      if (!isAdmin(user)) {
        // 参与人=现有成员+历次转交转出/转入人（对齐原版「曾被分配节点的参与者可回看」）。
        const [myNodes, fromNodes, toNodes] = await Promise.all([
          db((s) => s.from("approval_nodes").select("approval_id").contains("approver_ids", JSON.stringify([user.id]))),
          db((s) => s.from("approval_nodes").select("approval_id").contains("transfers", JSON.stringify([{ fromUserId: user.id }]))),
          db((s) => s.from("approval_nodes").select("approval_id").contains("transfers", JSON.stringify([{ toUserId: user.id }]))),
        ]);
        const ids = new Set([...myNodes, ...fromNodes, ...toNodes].map((n) => n.approval_id));
        visible = rows.filter((a) => a.applicant_id === user.id || ids.has(a.id));
      }
      json(response, 200, { approvals: visible }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("approvals").select("*, applicant:app_users!approvals_applicant_id_fkey(id,name)").eq("id", Number(id)).limit(1));
      const approval = rows?.[0];
      if (!approval) { json(response, 404, { error: "not_found" }); return true; }
      const nodes = await db((s) => s.from("approval_nodes").select("*, decider:app_users!approval_nodes_decided_by_fkey(id,name)").eq("approval_id", approval.id).order("idx"));
      const canSee = isAdmin(user) || approval.applicant_id === user.id || nodes.some((n) => nodeParticipantIds(n).has(user.id));
      if (!canSee) { json(response, 403, { error: "not_participant" }); return true; }
      json(response, 200, { approval, nodes }); return true;
    }
    // ----- 审批转审（对齐原版 approval.transfer 契约；节点级，转审不是审批、不触发业务回调） -----
    if (id && sub === "nodes" && seg[4] && (seg[5] === "transfer-people" || seg[5] === "transfer")) {
      const nodeId = Number(seg[4]);
      const rows = await db((s) => s.from("approvals").select("*").eq("id", Number(id)).limit(1));
      const approval = rows?.[0];
      if (!approval || !Number.isSafeInteger(nodeId) || nodeId < 1) { json(response, 404, { error: "not_found" }); return true; }
      const nodes = await db((s) => s.from("approval_nodes").select("*").eq("approval_id", approval.id).order("idx"));
      const canSee = isAdmin(user) || approval.applicant_id === user.id || nodes.some((n) => nodeParticipantIds(n).has(user.id));
      if (!canSee) { json(response, 403, { error: "not_participant" }); return true; }
      const node = nodes.find((n) => Number(n.id) === nodeId);
      if (!node) { json(response, 404, { error: "node_not_found" }); return true; }
      try { requireTransferState(approval, node); }
      catch (e) { json(response, e.status ?? 400, { error: e.error ?? "transfer_not_pending" }); return true; }

      if (method === "GET" && seg[5] === "transfer-people") {
        if (!isAdmin(user) && (!(node.approver_ids ?? []).includes(user.id) || node.idx !== approval.current_node || user.id === approval.applicant_id)) {
          json(response, 403, { error: "transfer_forbidden" }); return true;
        }
        const [users, depts] = await Promise.all([
          db((s) => s.from("app_users").select("id,name,status,dept_id").order("id").limit(TRANSFER_PEOPLE_BUDGET + 1)),
          db((s) => s.from("departments").select("id")),
        ]);
        if (users.length > TRANSFER_PEOPLE_BUDGET) { json(response, 400, { error: "transfer_people_budget" }); return true; }
        const people = shapeTransferPeople({ users, validDeptIds: new Set(depts.map((d) => Number(d.id))), applicantId: approval.applicant_id, excludeIds: node.approver_ids ?? [] });
        json(response, 200, { people }); return true;
      }

      if (method === "POST" && seg[5] === "transfer") {
        let input;
        try { input = parseTransferInput(body); }
        catch (e) { json(response, e.status ?? 400, { error: e.error ?? "transfer_fields_invalid" }); return true; }
        // 幂等重放：同 requestKey 返回原结果；同 key 改参数拒绝（对齐原版 runCommand 语义）。
        const prior = await db((s) => s.from("audit_logs").select("detail").eq("action", "approval.transfer").eq("detail->>requestKey", input.requestKey).limit(1));
        if (prior?.length) {
          const d = prior[0].detail ?? {};
          const sameParams = Number(d.approvalId) === approval.id && Number(d.nodeId) === node.id
            && Number(d.targetUserId) === input.targetUserId && String(d.reason ?? "") === input.reason
            && (input.fromUserId === undefined || Number(d.fromUserId) === input.fromUserId);
          if (!sameParams) { json(response, 409, { error: "transfer_request_key_conflict" }); return true; }
          json(response, 200, { ...(d.result ?? {}), replayed: true }); return true;
        }
        // 钉钉原生审批连接期间不支持本地转审（对齐原版 dws-oa 映射守卫）。
        const ext = await db((s) => s.from("integration_mappings").select("id").eq("provider", "dws-oa").eq("kind", "approval").eq("object_id", approval.id).limit(1));
        if (ext?.length) { json(response, 403, { error: "transfer_external_linked" }); return true; }
        let fromUserId;
        try {
          fromUserId = transferSlot({ node, actorId: user.id, isAdmin: isAdmin(user), applicantId: approval.applicant_id, currentNodeIdx: approval.current_node, fromUserId: input.fromUserId });
        } catch (e) { json(response, e.status ?? 400, { error: e.error ?? "transfer_forbidden" }); return true; }
        const [targetRows, fromRows, depts] = await Promise.all([
          db((s) => s.from("app_users").select("id,name,status,dept_id").eq("id", input.targetUserId).limit(1)),
          db((s) => s.from("app_users").select("id,name").eq("id", fromUserId).limit(1)),
          db((s) => s.from("departments").select("id")),
        ]);
        const target = targetRows?.[0] ?? null;
        try {
          validateTransferPlan({ approval, node, input, fromUserId, target, targetEligible: transferTargetEligible(target, new Set(depts.map((d) => Number(d.id)))) });
        } catch (e) { json(response, e.status ?? 400, { error: e.error ?? "transfer_fields_invalid" }); return true; }
        const current = node.idx === approval.current_node;
        const entry = {
          fromUserId, fromName: fromRows?.[0]?.name ?? "历史人员", toUserId: Number(target.id), toName: target.name,
          reason: input.reason, byUserId: user.id, byName: user.name, at: nowIso(),
          administratorRecovery: isAdmin(user) && fromUserId !== user.id,
        };
        const next = applyTransfer(node, entry);
        const stamp = transferStamp(approval, Date.now());
        // 无跨表事务：节点成员守卫更新 + 审批版本守卫推进，失败补偿回滚（并发转审/审批决定只有一个成功）。
        let nodeApplied = false;
        const rollbackNode = async () => {
          if (!nodeApplied) return;
          try {
            await db((s) => s.from("approval_nodes").update({ approver_ids: node.approver_ids, transfers: node.transfers ?? [], dingtalk_todo_id: node.dingtalk_todo_id ?? null }).eq("id", node.id).contains("approver_ids", JSON.stringify([Number(target.id)])));
          } catch (e) { console.error("transfer rollback failed", node.id, e.dbCode ?? e.code); }
        };
        try {
          const nodeUpdated = await db((s) => s.from("approval_nodes").update({ approver_ids: next.approverIds, transfers: next.transfers, dingtalk_todo_id: null }).eq("id", node.id).eq("status", "pending").contains("approver_ids", JSON.stringify([fromUserId])).select("id"));
          if (!nodeUpdated?.length) { json(response, 409, { error: "transfer_version_conflict" }); return true; }
          nodeApplied = true;
          const apprUpdated = await db((s) => s.from("approvals").update({ updated_at: stamp }).eq("id", approval.id).eq("updated_at", input.expectedUpdatedAt).select("id"));
          if (!apprUpdated?.length) { await rollbackNode(); json(response, 409, { error: "transfer_version_conflict" }); return true; }
        } catch (e) {
          await rollbackNode();
          json(response, 503, { error: "transfer_commit_failed" }); return true;
        }
        // 站内通知：原审批人/接收人/申请人（去重）；转交不发送外部消息（对齐原版）。
        const content = transferNotification({ nodeName: node.name, fromName: entry.fromName, toName: entry.toName, current, reason: input.reason });
        for (const uid of new Set([fromUserId, Number(target.id), approval.applicant_id])) {
          await notify(uid, "审批转交", content, "approval", "approval", approval.id);
        }
        const result = { id: approval.id, nodeId: node.id, status: approval.status, updatedAt: stamp };
        await audit(user, "approval.transfer", approval.title, { requestKey: input.requestKey, approvalId: approval.id, nodeId: node.id, fromUserId, targetUserId: Number(target.id), reason: input.reason, current, administratorRecovery: entry.administratorRecovery, result });
        json(response, 200, result); return true;
      }
    }
    if (method === "POST" && !id) {
      const flows = await db((s) => s.from("approval_flows").select("*").eq("id", Number(body.flowId)).eq("status", "active").limit(1));
      const flow = flows?.[0];
      if (!flow) { json(response, 404, { error: "flow_not_found" }); return true; }
      if (flow.biz_type === "contract_change") { json(response, 400, { error: "change_use_contract_entry" }); return true; }
      const title = clean(body.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const rows = await db((s) => s.from("approvals").insert({ flow_id: flow.id, biz_type: flow.biz_type, biz_id: body.bizId ? Number(body.bizId) : null, title, applicant_id: user.id, form: body.form ?? {} }).select("*"));
      const approval = rows[0];
      const nodeRows = flow.nodes.map((n, idx) => ({ approval_id: approval.id, idx, name: n.name, mode: n.mode, approver_ids: n.approverIds, status: idx === 0 ? "pending" : "pending" }));
      await db((s) => s.from("approval_nodes").insert(nodeRows));
      for (const uid of flow.nodes[0].approverIds) await notify(uid, "待审批", title, "approval", "approval", approval.id);
      await audit(user, "submit_approval", title);
      json(response, 200, { approval }); return true;
    }
    if (method === "POST" && id && sub === "decide") {
      const rows = await db((s) => s.from("approvals").select("*").eq("id", Number(id)).limit(1));
      const approval = rows?.[0];
      if (!approval || approval.status !== "pending") { json(response, 409, { error: "not_pending" }); return true; }
      const nodes = await db((s) => s.from("approval_nodes").select("*").eq("approval_id", approval.id).order("idx"));
      const current = nodes.find((n) => n.idx === approval.current_node);
      if (!current || !current.approver_ids.includes(user.id)) { json(response, 403, { error: "not_current_approver" }); return true; }
      if (current.decided_by === user.id) { json(response, 409, { error: "already_decided" }); return true; }
      if (approval.biz_type === "contract_change" && approval.applicant_id === user.id) { json(response, 403, { error: "change_self_approval" }); return true; }
      const decision = body.decision === "approve" ? "approved" : "rejected";
      const comment = clean(body.comment, 500);
      if (decision === "rejected") {
        await db((s) => s.from("approval_nodes").update({ status: "rejected", decided_by: user.id, decided_at: nowIso(), comment }).eq("id", current.id));
        await db((s) => s.from("approvals").update({ status: "rejected", updated_at: nowIso() }).eq("id", approval.id));
        if (approval.biz_type === "contract_change") {
          await db((s) => s.from("contract_changes").update({ status: "rejected", updated_at: nowIso() }).eq("approval_id", approval.id).eq("status", "pending"));
        }
        await notify(approval.applicant_id, "审批被驳回", `${approval.title}：${comment}`, "approval", "approval", approval.id);
      } else {
        const nodeDone = current.mode === "any" || current.approver_ids.every((uid) => uid === user.id || nodes.some((n) => n.idx === current.idx && n.decided_by === uid));
        const isFinal = nodeDone && approval.current_node + 1 >= nodes.length;
        // 合同变更：先业务写入（版本守卫+补偿），失败则节点保持待处理（对齐原版批准整体失败语义）。
        let rollbackChange = null;
        if (isFinal && approval.biz_type === "contract_change") {
          const outcome = await applyContractChangeApproval(approval, user);
          if (outcome.error) { json(response, outcome.error.status, { error: outcome.error.error }); return true; }
          rollbackChange = outcome.rollback;
        }
        try {
          await db((s) => s.from("approval_nodes").update({ status: nodeDone ? "approved" : "pending", decided_by: user.id, decided_at: nowIso(), comment }).eq("id", current.id));
          if (nodeDone) {
            const nextIdx = approval.current_node + 1;
            if (nextIdx >= nodes.length) {
              await db((s) => s.from("approvals").update({ status: "approved", current_node: nextIdx, updated_at: nowIso() }).eq("id", approval.id));
              // B05: 审批通过仅进入"允许签约"状态，不自动制造签约事实/应收；签约需明确操作
              await notify(approval.applicant_id, "审批已通过", approval.title + "（审批通过不等于已签约，请在合同台账明确签约）", "approval", "approval", approval.id);
            } else {
              await db((s) => s.from("approvals").update({ current_node: nextIdx, updated_at: nowIso() }).eq("id", approval.id));
              for (const uid of nodes[nextIdx].approver_ids) await notify(uid, "待审批", approval.title, "approval", "approval", approval.id);
            }
          }
        } catch (e) {
          if (rollbackChange) await rollbackChange();
          throw e;
        }
      }
      await audit(user, "approval_decide", approval.title, { decision });
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "withdraw") {
      const rows = await db((s) => s.from("approvals").select("*").eq("id", Number(id)).limit(1));
      const approval = rows?.[0];
      if (!approval || approval.applicant_id !== user.id || approval.status !== "pending") { json(response, 409, { error: "cannot_withdraw" }); return true; }
      await db((s) => s.from("approvals").update({ status: "withdrawn", updated_at: nowIso() }).eq("id", approval.id));
      if (approval.biz_type === "contract_change") {
        await db((s) => s.from("contract_changes").update({ status: "withdrawn", updated_at: nowIso() }).eq("approval_id", approval.id).eq("status", "pending"));
      }
      json(response, 200, { ok: true }); return true;
    }
  }

  // ----- payment plans / invoices -----
  if (resource === "payment-plans") {
    if (method === "GET" && !id) {
      let q = sb().from("payment_plans").select("*, contract:contracts!inner(id,code,title,owner_id), customer:customers(id,name,owner_id)").limit(500);
      const contractId = url.searchParams.get("contractId");
      if (contractId) q = q.eq("contract_id", Number(contractId));
      const kw = clean(url.searchParams.get("q"), 80);
      if (kw) q = q.ilike("contract.code", `%${kw}%`);
      q = applyScope(q, "contract.owner_id", user, optsFrom(url));
      q = applyListOpts(q, user, optsFrom(url), "planned_date", ["planned_date", "planned_amount_cents"], "planned_date");
      json(response, 200, { plans: await db(() => q) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("payment_plans").select("*, contract:contracts(id,code,title,amount_cents,sign_date,status), customer:customers(id,name,owner_id)").eq("id", Number(id)).limit(1));
      const plan = rows?.[0];
      if (!plan || !owns(user, { owner_id: plan.customer?.owner_id })) { json(response, 404, { error: "not_found" }); return true; }
      const allocations = await db((s) => s.from("receipt_allocations").select("id,amount_cents,active,receipt:receipts(id,receipt_no,receipt_date,amount_cents,status)").eq("payment_plan_id", plan.id).order("id"));
      json(response, 200, { plan, allocations }); return true;
    }
    if (method === "POST") {
      const contracts = await db((s) => s.from("contracts").select("*").eq("id", Number(body.contractId)).limit(1));
      const contract = contracts?.[0];
      if (!contract || !owns(user, contract)) { json(response, 404, { error: "contract_not_found" }); return true; }
      const cents = yuanToCents(body.amount);
      if (cents === null || cents <= 0) { json(response, 400, { error: "invalid_amount" }); return true; }
      const rows = await db((s) => s.from("payment_plans").insert({ contract_id: contract.id, customer_id: contract.customer_id, period_no: Number(body.periodNo) || 1, planned_amount_cents: cents, planned_date: isDate(body.plannedDate) ? body.plannedDate : null, note: clean(body.note, 500) }).select("*"));
      json(response, 200, { plan: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("payment_plans").select("*, customer:customers(id,owner_id)").eq("id", Number(id)).limit(1));
      const plan = rows?.[0];
      if (!plan || !owns(user, { owner_id: plan.customer?.owner_id })) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.status && ["planned", "received", "overdue", "pending", "completed", "partial", "cancelled"].includes(body.status)) patch.status = body.status;
      if (body.amount !== undefined) { const c = yuanToCents(body.amount); if (c === null || c <= 0) { json(response, 400, { error: "invalid_amount" }); return true; } patch.planned_amount_cents = c; }
      if (body.plannedDate !== undefined) patch.planned_date = isDate(body.plannedDate) ? body.plannedDate : null;
      if (body.note !== undefined) patch.note = clean(body.note, 500);
      const updated = await db((s) => s.from("payment_plans").update(patch).eq("id", plan.id).select("*"));
      json(response, 200, { plan: updated[0] }); return true;
    }
  }
  if (resource === "invoices") {
    if (method === "GET" && !id) {
      let q = sb().from("invoices").select("*, contract:contracts!inner(id,code,title,owner_id), customer:customers(id,name,owner_id)").limit(500);
      const contractId = url.searchParams.get("contractId");
      if (contractId) q = q.eq("contract_id", Number(contractId));
      const kw = clean(url.searchParams.get("q"), 80);
      if (kw) q = q.ilike("invoice_no", `%${kw}%`);
      q = applyScope(q, "contract.owner_id", user, optsFrom(url));
      q = applyListOpts(q, user, optsFrom(url), "invoice_date", ["invoice_date", "amount_cents"], "invoice_date");
      json(response, 200, { invoices: await db(() => q) }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("invoices").select("*, contract:contracts(id,code,title,amount_cents,sign_date,status), customer:customers(id,name,owner_id)").eq("id", Number(id)).limit(1));
      const invoice = rows?.[0];
      if (!invoice || !owns(user, { owner_id: invoice.customer?.owner_id })) { json(response, 404, { error: "not_found" }); return true; }
      json(response, 200, { invoice }); return true;
    }
    if (method === "POST") {
      const contracts = await db((s) => s.from("contracts").select("*").eq("id", Number(body.contractId)).limit(1));
      const contract = contracts?.[0];
      if (!contract || !owns(user, contract)) { json(response, 404, { error: "contract_not_found" }); return true; }
      const cents = yuanToCents(body.amount);
      if (cents === null || cents <= 0) { json(response, 400, { error: "invalid_amount" }); return true; }
      const rows = await db((s) => s.from("invoices").insert({ contract_id: contract.id, customer_id: contract.customer_id, invoice_no: clean(body.invoiceNo, 60), amount_cents: cents, tax_rate: clean(body.taxRate, 20), tax_amount_cents: yuanToCents(body.taxAmount) ?? 0, invoice_date: isDate(body.invoiceDate) ? body.invoiceDate : null, note: clean(body.note, 500) }).select("*"));
      json(response, 200, { invoice: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("invoices").select("*, customer:customers(id,owner_id)").eq("id", Number(id)).limit(1));
      const invoice = rows?.[0];
      if (!invoice || !owns(user, { owner_id: invoice.customer?.owner_id })) { json(response, 404, { error: "not_found" }); return true; }
      const patch = {};
      if (body.invoiceNo !== undefined) patch.invoice_no = clean(body.invoiceNo, 60);
      if (body.amount !== undefined) { const c = yuanToCents(body.amount); if (c === null || c <= 0) { json(response, 400, { error: "invalid_amount" }); return true; } patch.amount_cents = c; }
      if (body.taxRate !== undefined) patch.tax_rate = clean(body.taxRate, 20);
      if (body.taxAmount !== undefined) patch.tax_amount_cents = yuanToCents(body.taxAmount) ?? 0;
      if (body.invoiceDate !== undefined) patch.invoice_date = isDate(body.invoiceDate) ? body.invoiceDate : null;
      if (body.note !== undefined) patch.note = clean(body.note, 500);
      const updated = await db((s) => s.from("invoices").update(patch).eq("id", invoice.id).select("*"));
      json(response, 200, { invoice: updated[0] }); return true;
    }
  }

  // ----- action plans / calendar -----
  if (resource === "actions") {
    if (method === "GET") {
      let q = sb().from("action_plans").select("*, customer:customers(id,name), owner:app_users!action_plans_owner_id_fkey(id,name)").limit(1000);
      q = scopeOwn(q);
      const st = url.searchParams.get("status"); if (st) q = q.eq("status", st);
      const cust = url.searchParams.get("customerId"); if (cust) q = q.eq("customer_id", Number(cust));
      q = applyListOpts(q, user, optsFrom(url), "plan_date", ["plan_date", "created_at", "title", "priority"], "plan_date");
      json(response, 200, { actions: await db(() => q) }); return true;
    }
    if (method === "POST") {
      const title = clean(body.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const rows = await db((s) => s.from("action_plans").insert({ customer_id: body.customerId ? Number(body.customerId) : null, opportunity_id: body.opportunityId ? Number(body.opportunityId) : null, title, content: clean(body.content, 1000), owner_id: user.id, plan_date: isDate(body.planDate) ? body.planDate : null }).select("*"));
      json(response, 200, { action: rows[0] }); return true;
    }
    if (method === "PATCH" && id) {
      const rows = await db((s) => s.from("action_plans").select("*").eq("id", Number(id)).limit(1));
      const action = rows?.[0];
      if (!action || !owns(user, action)) { json(response, 404, { error: "not_found" }); return true; }
      const patch = { updated_at: nowIso() };
      if (body.status && ["open", "done"].includes(body.status)) patch.status = body.status;
      const updated = await db((s) => s.from("action_plans").update(patch).eq("id", action.id).select("*"));
      json(response, 200, { action: updated[0] }); return true;
    }
  }
  if (resource === "calendar") {
    if (method === "GET") {
      let q = sb().from("calendar_entries").select("*", { count: "exact" }).order("start_at", { ascending: true, nullsFirst: false }).limit(2000);
      if (!isAdmin(user)) q = q.eq("user_id", user.id);
      const from = url.searchParams.get("from"); const to = url.searchParams.get("to");
      if (isDate(from)) q = q.gte("start_at", from + "T00:00:00");
      if (isDate(to)) q = q.lte("start_at", to + "T23:59:59");
      const source = url.searchParams.get("source"); if (source && source !== "all") q = q.eq("source", source);
      const status = url.searchParams.get("status"); if (status && status !== "all") q = q.eq("status", status);
      const result = await q;
      if (result.error) { const e = new Error("Database operation failed"); e.dbCode = String(result.error.code); throw e; }
      json(response, 200, { entries: result.data ?? [], total: result.count ?? (result.data ?? []).length }); return true;
    }
    if (method === "POST") {
      const title = clean(body.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const rows = await db((s) => s.from("calendar_entries").insert({ user_id: user.id, title, start_at: body.startAt || null, end_at: body.endAt || null, note: clean(body.note, 500) }).select("*"));
      json(response, 200, { entry: rows[0] }); return true;
    }
  }

  // ----- notifications -----
  if (resource === "notifications") {
    if (method === "GET" && !id) {
      json(response, 200, { notifications: await db((s) => s.from("notifications").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100)) }); return true;
    }
    if (method === "POST" && id === "read-all") {
      await db((s) => s.from("notifications").update({ read: true }).eq("user_id", user.id).eq("read", false));
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id && sub === "read") {
      await db((s) => s.from("notifications").update({ read: true }).eq("id", Number(id)).eq("user_id", user.id));
      json(response, 200, { ok: true }); return true;
    }
  }

  // ----- products -----
  if (resource === "products") {
    if (method === "GET") { json(response, 200, { products: await db((s) => s.from("products").select("*").order("id").limit(200)) }); return true; }
    if (method === "POST") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      const name = clean(body.name, 120);
      if (!name) { json(response, 400, { error: "name_required" }); return true; }
      const rows = await db((s) => s.from("products").insert({ name, spec: clean(body.spec, 120), kind: body.kind === "custom" ? "custom" : "standard", price_cents: yuanToCents(body.price) ?? 0, note: clean(body.note, 500) }).select("*"));
      json(response, 200, { product: rows[0] }); return true;
    }
  }

  // ----- business knowledge (产品报价与客户项目知识，管理员内部资料) -----
  if (resource === "knowledge") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (method === "GET" && id === "stats") {
      const rows = await db((s) => s.from("knowledge_entries").select("kind"));
      const byKind = {}; rows.forEach((r) => byKind[r.kind] = (byKind[r.kind] || 0) + 1);
      json(response, 200, { total: rows.length, byKind }); return true;
    }
    if (method === "GET" && !id) {
      const kind = clean(url.searchParams.get("kind"), 20);
      const q = clean(url.searchParams.get("q"), 80);
      const customerId = url.searchParams.get("customerId");
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      const size = Math.min(50, Math.max(1, Number(url.searchParams.get("size")) || 20));
      const filter = (query) => {
        if (kind) query = query.eq("kind", kind);
        if (customerId) query = query.eq("customer_id", Number(customerId));
        if (q) query = query.or(`title.ilike.%${q}%,summary.ilike.%${q}%`);
        return query;
      };
      let count = 0; let rows = [];
      try {
        const result = await filter(sb().from("knowledge_entries").select("id,source_key,kind,title,summary,customer_id,customer_key,evidence_status,version,updated_at,customer:customers(id,name)", { count: "exact" })).order("kind").order("id").range((page - 1) * size, page * size - 1);
        if (result.error) throw new Error(result.error.message);
        rows = result.data ?? []; count = result.count ?? rows.length;
      } catch (e) { if (e instanceof DatabaseUnavailableError) throw e; throw new DatabaseUnavailableError(); }
      json(response, 200, { entries: rows, total: count, page, size }); return true;
    }
    if (method === "GET" && id && !sub) {
      const rows = await db((s) => s.from("knowledge_entries").select("*, customer:customers(id,name)").eq("id", Number(id)).limit(1));
      const entry = rows?.[0];
      if (!entry) { json(response, 404, { error: "not_found" }); return true; }
      json(response, 200, { entry }); return true;
    }
  }

  // ----- analytics (contract & collection statistics) -----
  if (resource === "analytics" && !id && method === "GET") {
    const [contracts, receipts, plans, invoices, opps] = await Promise.all([
      db(() => scopeOwn(sb().from("contracts").select("id,amount_cents,status,sign_date,customer_id")).limit(10000)),
      db(() => scopeOwn(sb().from("receipts").select("id,amount_cents,receipt_date,contract_id,contract:contracts!inner(owner_id)"), "contract.owner_id").limit(10000)),
      db(() => scopeOwn(sb().from("payment_plans").select("id,planned_amount_cents,outstanding_amount_cents,planned_date,status,contract_id,contract:contracts!inner(owner_id)"), "contract.owner_id").limit(10000)),
      db(() => scopeOwn(sb().from("invoices").select("id,amount_cents,contract_id,contract:contracts!inner(owner_id)"), "contract.owner_id").limit(10000)),
      db(() => scopeOwn(sb().from("opportunities").select("id,stage,amount_cents")).limit(10000)),
    ]);
    const effective = contracts.filter((c) => c.status !== "draft");
    const contractTotal = effective.reduce((s, c) => s + c.amount_cents, 0);
    const receivedTotal = receipts.reduce((s, r) => s + r.amount_cents, 0);
    const invoicedTotal = invoices.reduce((s, i) => s + i.amount_cents, 0);
    const effIds = new Set(effective.map((c) => c.id));
    const receivedOnContracts = receipts.filter((r) => effIds.has(r.contract_id)).reduce((s, r) => s + r.amount_cents, 0);
    const year = Number(url.searchParams.get("year")) || new Date().getFullYear();
    const matrix = [];
    for (let m = 1; m <= 12; m += 1) {
      const key = `${year}-${String(m).padStart(2, "0")}`;
      matrix.push({
        month: key,
        planned: plans.filter((p) => String(p.planned_date ?? "").startsWith(key)).reduce((s, p) => s + p.planned_amount_cents, 0),
        received: receipts.filter((r) => String(r.receipt_date).startsWith(key)).reduce((s, r) => s + r.amount_cents, 0),
      });
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    const overdue = plans.filter((p) => !["received", "completed", "cancelled"].includes(p.status) && p.planned_date && p.planned_date < todayStr);
    const funnel = ["lead", "quote", "negotiation", "won", "lost"].map((st) => ({ stage: st, count: opps.filter((o) => o.stage === st).length, cents: opps.filter((o) => o.stage === st).reduce((s, o) => s + o.amount_cents, 0) }));
    json(response, 200, {
      contractCount: effective.length, contractCents: contractTotal,
      receivedCents: receivedTotal, outstandingCents: Math.max(0, contractTotal - receivedOnContracts),
      invoicedCents: invoicedTotal,
      overdueCount: overdue.length, overdueCents: overdue.reduce((s, p) => s + (p.outstanding_amount_cents ?? p.planned_amount_cents), 0),
      year, matrix, funnel,
    }); return true;
  }

  // ----- DingTalk sync (calendar two-way + approval todos) -----
  if (resource === "dingtalk-sync") {
    if (method === "GET" && id === "settings") {
      const rows = await db((s) => s.from("dingtalk_sync_settings").select("*").eq("user_id", user.id).limit(1));
      const full = await db((s) => s.from("app_users").select("dingtalk_union_id").eq("id", user.id).limit(1));
      json(response, 200, { settings: rows?.[0] ?? { calendar_pull: false, calendar_push: false, todo_push: false, last_sync_at: null, last_error: "" }, linked: Boolean(full?.[0]?.dingtalk_union_id), configured: dtConfigured() }); return true;
    }
    if (method === "POST" && id === "settings") {
      const row = { user_id: user.id, calendar_pull: Boolean(body.calendarPull), calendar_push: Boolean(body.calendarPush), todo_push: Boolean(body.todoPush), updated_at: nowIso() };
      await db((s) => s.from("dingtalk_sync_settings").upsert(row, { onConflict: "user_id" }));
      json(response, 200, { ok: true }); return true;
    }
    if (method === "POST" && id === "run") {
      try { json(response, 200, await runDingTalkSync(user)); }
      catch (e) { json(response, e.status ?? 502, { error: e.message, dtCode: e.dtCode }); }
      return true;
    }
  }

  // ----- business analytics: faithful 7-metric batch口径 (BUSINESS_CASH_METRICS) -----
  if (resource === "analytics" && id === "business" && method === "GET") {
    const from = url.searchParams.get("from"); const to = url.searchParams.get("to");
    const ownerId = url.searchParams.get("ownerId");
    let cq = scopeOwn(sb().from("contracts").select("*, customer:customers(id,name,channel_brand), owner:app_users!contracts_owner_id_fkey(id,name)")).limit(10000);
    if (isDate(from)) cq = cq.gte("sign_date", from);
    if (isDate(to)) cq = cq.lte("sign_date", to);
    if (ownerId && isAdmin(user)) cq = cq.eq("owner_id", Number(ownerId));
    const all = await db(() => cq);
    if (all.length >= 10000) { json(response, 400, { error: "too_many_rows" }); return true; }
    const contracts = all.filter((c) => (c.currency ?? "CNY") === "CNY" && ["signed", "completed"].includes(c.status));
    const ids = contracts.map((c) => c.id);
    const empty = [];
    const [plans, invoices, receipts, allocations, projects] = ids.length ? await Promise.all([
      db((s) => s.from("payment_plans").select("*").in("contract_id", ids)),
      db((s) => s.from("invoices").select("*").in("contract_id", ids)),
      db((s) => s.from("receipts").select("*").in("contract_id", ids)),
      db((s) => s.from("receipt_allocations").select("*").eq("active", true)),
      db((s) => s.from("projects").select("*").in("contract_id", ids)),
    ]) : [empty, empty, empty, empty, empty];
    const validInvoice = (v) => v.direction === "output" && ["invoiced", "sent", "received", "verified", "issued"].includes(v.status);
    const allocByPlan = {};
    for (const a of allocations) allocByPlan[a.payment_plan_id] = (allocByPlan[a.payment_plan_id] ?? 0) + a.amount_cents;
    const rows = contracts.map((c) => {
      const cPlans = plans.filter((p) => p.contract_id === c.id);
      const cInvoices = invoices.filter((v) => v.contract_id === c.id && validInvoice(v));
      const received = c.total_received_cents || receipts.filter((r) => r.contract_id === c.id && r.status === "confirmed").reduce((s, r) => s + r.amount_cents, 0);
      const outstanding = c.total_outstanding_cents || Math.max(0, c.amount_cents - received);
      const invoiced = c.total_invoiced_cents || cInvoices.reduce((s, v) => s + v.amount_cents, 0);
      let invReceived = 0; let invUnpaid = 0; let unmatched = 0;
      for (const v of cInvoices) {
        const linked = cPlans.filter((p) => p.invoice_id === v.id);
        if (!linked.length) { unmatched += 1; continue; }
        const linkedReceived = linked.reduce((s, p) => s + (allocByPlan[p.id] ?? 0), 0);
        invReceived += Math.min(v.amount_cents, linkedReceived);
        invUnpaid += Math.max(0, v.amount_cents - linkedReceived);
      }
      const cProjects = projects.filter((p) => p.contract_id === c.id);
      const building = cProjects.some((p) => ["planning", "active", "delivered"].includes(p.status));
      const accepted = cProjects.some((p) => ["accepted", "closed"].includes(p.status));
      return {
        id: c.id, name: c.title, contractNo: c.code, customerName: c.customer?.name ?? "", customerId: c.customer_id,
        ownerName: c.owner?.name ?? "", channelBrand: c.customer?.channel_brand ?? "",
        amount: c.amount_cents, received, outstanding, invoiced,
        invoiceReceived: unmatched ? null : invReceived, invoiceUnpaid: unmatched ? null : invUnpaid,
        invoiceKnownReceived: invReceived, invoiceKnownUnpaid: invUnpaid, unmatchedInvoiceCount: unmatched,
        signDate: c.sign_date, category: c.category ?? "business", classificationConfirmed: c.classification_confirmed,
        building, accepted, plans: cPlans,
      };
    });
    const business = rows.filter((r) => r.category !== "software_commission");
    const commission = rows.filter((r) => r.category === "software_commission");
    const sum = (arr, f) => arr.reduce((s, r) => s + (f(r) ?? 0), 0);
    const anyUnmatched = business.some((r) => r.unmatchedInvoiceCount > 0);
    const summary = {
      signed: sum(business, (r) => r.amount), contractReceived: sum(business, (r) => r.received),
      unpaid: sum(business, (r) => r.outstanding), invoiced: sum(business, (r) => r.invoiced),
      invoiceReceived: anyUnmatched ? null : sum(business, (r) => r.invoiceReceived),
      invoiceUnpaid: anyUnmatched ? null : sum(business, (r) => r.invoiceUnpaid),
      invoiceKnownReceived: sum(business, (r) => r.invoiceKnownReceived),
      invoiceKnownUnpaid: sum(business, (r) => r.invoiceKnownUnpaid),
      construction: sum(business.filter((r) => r.building), (r) => r.amount),
      commission: sum(commission, (r) => r.amount),
      commissionReceived: sum(commission, (r) => r.received), commissionUnpaid: sum(commission, (r) => r.outstanding),
      unmatchedInvoiceCount: sum(business, (r) => r.unmatchedInvoiceCount),
      unclassifiedCount: business.filter((r) => !r.classificationConfirmed).length,
    };
    const metric = url.searchParams.get("metric") ?? "contracts";
    const metricFilter = {
      contracts: (r) => r.category !== "software_commission", contractReceived: (r) => r.received > 0 && r.category !== "software_commission",
      unpaid: (r) => r.outstanding > 0 && r.category !== "software_commission", invoiced: (r) => r.invoiced > 0 && r.category !== "software_commission",
      invoiceReceived: (r) => (r.invoiceKnownReceived ?? 0) > 0 && r.category !== "software_commission",
      invoiceUnpaid: (r) => (r.invoiceKnownUnpaid ?? 0) > 0 && r.category !== "software_commission",
      construction: (r) => r.building && r.category !== "software_commission", commission: (r) => r.category === "software_commission",
    }[metric] ?? (() => true);
    let filtered = rows.filter(metricFilter);
    const sortBy = url.searchParams.get("sortBy") ?? "signDate";
    const desc = (url.searchParams.get("sortOrder") ?? "desc") === "desc";
    filtered.sort((a, b) => {
      const av = a[sortBy] ?? ""; const bv = b[sortBy] ?? "";
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return desc ? -cmp : cmp;
    });
    // ---- cash projection: exact rules from BUSINESS_CASH_METRICS ----
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const addDays = (d, n) => new Date(d.getTime() + n * 86400_000);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const cashRows = [];
    for (const r of business) {
      if (r.outstanding <= 0) continue;
      const open = r.plans.filter((p) => !["completed", "cancelled"].includes(p.status) && (p.outstanding_amount_cents > 0 || p.status === "pending" || p.status === "partial" || p.status === "overdue"));
      const plan = open.sort((a, b) => String(a.planned_date ?? "9999").localeCompare(String(b.planned_date ?? "9999")))[0];
      const basis = []; let weight = 50;
      if (r.received > 0) { weight += 10; basis.push("同合同有已收款+10"); }
      const planInvoiced = plan && plan.invoice_id && invoices.some((v) => v.id === plan.invoice_id && validInvoice(v));
      if (planInvoiced) { weight += 15; basis.push("分期关联有效销项发票+15"); }
      if (r.accepted) { weight += 10; basis.push("项目已验收/完成+10"); }
      let scheduled; let reason = "";
      const due = plan?.planned_date ? new Date(plan.planned_date) : null;
      if (due) {
        weight += 5; basis.push("分期已填预计日期+5");
        const overdueDays = Math.floor((today - due) / 86400_000);
        if (overdueDays > 90) { weight -= 25; scheduled = addDays(today, 60); reason = `逾期${overdueDays}天-25，暂排60天后`; }
        else if (overdueDays > 30) { weight -= 15; scheduled = addDays(today, 30); reason = `逾期${overdueDays}天-15，暂排30天后`; }
        else if (overdueDays > 0) { scheduled = addDays(today, 14); reason = `已到期${overdueDays}天，留14天跟催窗口`; }
        else { scheduled = due < addDays(today, 7) ? addDays(today, 7) : due; reason = "未来按预计日且至少保留7天"; }
      } else {
        weight -= 15; scheduled = addDays(today, 60); reason = "预计收款日未填-15，暂排60天后";
        basis.push("预计日期缺失-15");
      }
      const projEnd = projects.filter((p) => p.contract_id === r.id && p.end_date).map((p) => new Date(p.end_date)).sort((a, b) => b - a)[0];
      if (projEnd && projEnd > scheduled) { scheduled = addDays(projEnd, 14); reason += "；推至计划完工后14天(日期须核实)"; }
      weight = Math.max(20, Math.min(90, weight));
      cashRows.push({
        id: `${r.id}`, contractId: r.id, name: r.name, customerName: r.customerName, ownerName: r.ownerName,
        amount: r.outstanding, expectedDate: fmt(scheduled), weight, weighted: Math.round(r.outstanding * weight / 100),
        basis: [...basis, reason].filter(Boolean),
      });
    }
    const bucketOf = (d) => {
      const days = Math.ceil((new Date(d) - today) / 86400_000);
      if (days <= 30) return "未来30天";
      if (days <= 60) return "第31—60天";
      if (days <= 90) return "第61—90天";
      return "90天以后";
    };
    const buckets = ["未来30天", "第31—60天", "第61—90天", "90天以后"].map((name) => {
      const rs = cashRows.filter((r) => bucketOf(r.expectedDate) === name);
      return { name, count: rs.length, amount: rs.reduce((s, r) => s + r.amount, 0), weighted: rs.reduce((s, r) => s + r.weighted, 0) };
    }).filter((b) => b.count > 0);
    const channelMap = {};
    for (const r of rows) {
      if (!r.channelBrand) continue;
      channelMap[r.customerId] = channelMap[r.customerId] ?? { id: r.customerId, name: r.customerName, channelBrand: r.channelBrand, amount: 0, received: 0, outstanding: 0, commission: 0, commissionReceived: 0, commissionOutstanding: 0 };
      const ch = channelMap[r.customerId];
      if (r.category === "software_commission") { ch.commission += r.amount; ch.commissionReceived += r.received; ch.commissionOutstanding += r.outstanding; }
      else { ch.amount += r.amount; ch.received += r.received; ch.outstanding += r.outstanding; }
    }
    json(response, 200, {
      summary, projectAccess: true,
      notices: [
        "按所选签约日期归集合同批次，开票与余额为该批合同当前累计值，不是所选结束日的历史快照。",
        "合同待收款=合同金额−累计已收；已开票待收款属于合同待收款的一部分，不能相加。",
        "已开票已收/待收按发票→分期→核销匹配；存在无法归属的发票时显示待核实，并列已确认部分。",
        "在建项目=关联项目处于规划/进行/已交付未验收的合同，每份合同只计一次；已完成/运维/关闭不纳入。",
        "预计收款权重为可解释规则（起点50，已收+10/发票+15/验收+10/日期+5，逾期-15/-25，缺日期-15，限20—90），不是客户承诺或校准概率。只分配合同未回余额，不叠加开票未回。",
        "渠道作为甲方支付的实施/开发/外包计入我方业务；软件返佣单列。未分类合同暂按业务统计并标待核。",
      ],
      generatedAt: nowIso(),
      contracts: { items: filtered.slice(0, 500).map(({ plans, ...rest }) => rest), meta: { total: filtered.length } },
      channels: Object.values(channelMap),
      cashProjection: { rulesVersion: "1.0", total: cashRows.reduce((s, r) => s + r.amount, 0), weighted: cashRows.reduce((s, r) => s + r.weighted, 0), buckets, details: { items: cashRows.sort((a, b) => a.expectedDate.localeCompare(b.expectedDate)), meta: { total: cashRows.length } } },
    }); return true;
  }

  // ----- sales funnel: configurable stages, single table + drill-through -----
  if (resource === "analytics" && id === "funnel" && method === "GET") {
    const from = url.searchParams.get("from"); const to = url.searchParams.get("to");
    const ownerId = url.searchParams.get("ownerId");
    let oq = scopeOwn(sb().from("opportunities").select("*, customer:customers(id,name,channel_brand), owner:app_users!opportunities_owner_id_fkey(id,name)")).limit(10000);
    if (isDate(from)) oq = oq.gte("created_at", from);
    if (isDate(to)) oq = oq.lte("created_at", to + "T23:59:59");
    if (ownerId && isAdmin(user)) oq = oq.eq("owner_id", Number(ownerId));
    let lq = scopeOwn(sb().from("leads").select("*, owner:app_users!leads_owner_id_fkey(id,name)")).limit(10000);
    if (isDate(from)) lq = lq.gte("created_at", from);
    if (isDate(to)) lq = lq.lte("created_at", to + "T23:59:59");
    const [opps, leads, stages, actions] = await Promise.all([
      db(() => oq), db(() => lq),
      db((s) => s.from("opportunity_stages").select("*").eq("is_active", true).order("sort_order")),
      db(() => scopeOwn(sb().from("action_plans").select("opportunity_id,title,status").eq("status", "open")).limit(5000)),
    ]);
    const nextByOpp = {};
    for (const a of actions) if (a.opportunity_id) nextByOpp[a.opportunity_id] = a.title;
    const stageNames = {};
    for (const st of stages) stageNames[st.code] = st.name;
    const items = [
      ...opps.map((o) => ({
        opportunityId: o.id, customerId: o.customer_id, customerName: o.customer?.name ?? "客户名字待核实", name: o.title,
        stage: o.stage, stageName: stageNames[o.stage] ?? o.stage,
        outcome: o.status === "won" ? "won" : o.status === "lost" ? "lost" : "open",
        amount: o.amount_cents, channel: o.customer?.channel_brand ?? "", ownerName: o.owner?.name ?? "",
        lossReason: o.lost_reason || null, sourceDate: o.created_at, nextAction: nextByOpp[o.id] ?? (o.next_action || null),
        contractId: null,
      })),
      ...leads.map((l) => ({
        leadId: l.id, customerId: l.customer_id, customerName: l.name, name: l.name, stage: "lead", stageName: "线索",
        outcome: l.status === "converted" ? "converted" : "lead", amount: null, channel: "", ownerName: l.owner?.name ?? "",
        lossReason: null, sourceDate: l.created_at, nextAction: null, contractId: null,
      })),
    ];
    const lost = items.filter((i) => i.outcome === "lost");
    const open = items.filter((i) => i.outcome === "open");
    const won = items.filter((i) => i.outcome === "won");
    const stageDistribution = Object.entries(stageNames).map(([code, name]) => {
      const rs = open.filter((i) => i.stage === code);
      return { code, name, count: rs.length, amount: rs.reduce((s, i) => s + (i.amount ?? 0), 0) };
    }).filter((s) => s.count > 0);
    const totalLeads = leads.length;
    const convertedLeads = leads.filter((l) => l.status === "converted").length;
    const oppsFromLeads = opps.filter((o) => o.lead_id).length;
    json(response, 200, {
      items, stageNames,
      summary: {
        count: items.length,
        openCount: open.length, openAmount: open.reduce((s, i) => s + (i.amount ?? 0), 0),
        wonCount: won.length, wonAmount: won.reduce((s, i) => s + (i.amount ?? 0), 0),
        lostCount: lost.length, lostAmount: lost.reduce((s, i) => s + (i.amount ?? 0), 0),
        stageDistribution,
        leadConversion: { totalLeads, convertedLeads, assignedLeads: leads.filter((l) => l.status === "assigned").length, oppsFromLeads, rate: totalLeads ? Math.round(convertedLeads / totalLeads * 1000) / 10 : 0 },
      },
    }); return true;
  }

  // ----- contract 360 drill-through -----
  if (resource === "contracts" && id && method === "GET" && !sub) {
    const rows = await db((s) => s.from("contracts").select("*, customer:customers(id,name,channel_brand), owner:app_users!contracts_owner_id_fkey(id,name), opportunity:opportunities(id,title,stage)").eq("id", Number(id)).limit(1));
    const contract = rows?.[0];
    if (!contract || !owns(user, contract)) { json(response, 404, { error: "not_found" }); return true; }
    const [plans, invoices, receipts, items] = await Promise.all([
      db((s) => s.from("payment_plans").select("*").eq("contract_id", contract.id).order("id")),
      db((s) => s.from("invoices").select("*").eq("contract_id", contract.id).order("id")),
      db((s) => s.from("receipts").select("*").eq("contract_id", contract.id).order("receipt_date")),
      db((s) => s.from("contract_items").select("*").eq("contract_id", contract.id)),
    ]);
    const planIds = plans.map((p) => p.id);
    const receiptIds = receipts.map((r) => r.id);
    const [allocations, events] = await Promise.all([
      planIds.length ? db((s) => s.from("receipt_allocations").select("*").in("payment_plan_id", planIds)) : Promise.resolve([]),
      receiptIds.length ? db((s) => s.from("finance_events").select("*").in("receipt_id", receiptIds).order("id")) : Promise.resolve([]),
    ]);
    json(response, 200, { contract, plans, invoices, receipts, allocations, events, items }); return true;
  }

  // ----- stages & departments -----
  if (resource === "opportunity-stages" && method === "GET") {
    json(response, 200, { stages: await db((s) => s.from("opportunity_stages").select("*").order("sort_order")) }); return true;
  }

  // ----- opportunity 360 read-only detail (drill-through) -----
  if (resource === "opportunities" && id && method === "GET" && !sub) {
    const rows = await db((s) => s.from("opportunities").select("*, customer:customers(id,name,channel_brand,owner_id), owner:app_users!opportunities_owner_id_fkey(id,name)").eq("id", Number(id)).limit(1));
    const opp = rows?.[0];
    if (!opp || !owns(user, opp)) { json(response, 404, { error: "not_found" }); return true; }
    const [followUps, quotes, contracts, actions] = await Promise.all([
      db((s) => s.from("follow_ups").select("*, author:app_users!follow_ups_user_id_fkey(id,name)").eq("opportunity_id", opp.id).order("created_at", { ascending: false }).limit(100)),
      db((s) => s.from("opportunity_quotes").select("*, author:app_users!opportunity_quotes_created_by_fkey(id,name)").eq("opportunity_id", opp.id).order("version", { ascending: false })),
      db((s) => s.from("contracts").select("id,code,title,amount_cents,status,sign_date").eq("opportunity_id", opp.id)),
      db((s) => s.from("action_plans").select("*, owner:app_users!action_plans_owner_id_fkey(id,name)").eq("opportunity_id", opp.id).order("plan_date", { ascending: true, nullsFirst: false })),
    ]);
    json(response, 200, { opportunity: opp, followUps, quotes, contracts, actions }); return true;
  }
  if (resource === "departments" && method === "GET") {
    json(response, 200, { departments: await db((s) => s.from("departments").select("*").order("sort_order")) }); return true;
  }

  // ----- finance: aging (四桶+日期待补) + collections analysis -----
  if (resource === "finance" && id === "aging" && method === "GET") {
    const plans = await db(() => applyScope(sb().from("payment_plans").select("*, customer:customers(id,name,owner_id), contract:contracts!inner(id,code,title,owner_id)"), "contract.owner_id", user, optsFrom(url)).limit(10000));
    const open = plans.filter((p) => !["completed", "cancelled", "received"].includes(p.status) && p.outstanding_amount_cents > 0);
    const todayMs = Date.now();
    const bucketOf = (p) => {
      if (!p.planned_date) return "undated";
      const days = Math.floor((todayMs - new Date(p.planned_date).getTime()) / 86400_000);
      if (days <= 0) return "not_due";
      if (days <= 30) return "d1_30";
      if (days <= 60) return "d31_60";
      return "d60_plus";
    };
    const defs = [["not_due", "未到期"], ["d1_30", "逾期1—30天"], ["d31_60", "逾期31—60天"], ["d60_plus", "逾期60天以上"], ["undated", "日期待补"]];
    const total = open.reduce((s, p) => s + p.outstanding_amount_cents, 0);
    const buckets = defs.map(([bucket, label]) => {
      const rs = open.filter((p) => bucketOf(p) === bucket);
      const amount = rs.reduce((s, p) => s + p.outstanding_amount_cents, 0);
      return { bucket, label, amount, count: rs.length, percent: total ? Math.round(amount / total * 100) : 0 };
    });
    const byCustomer = {};
    for (const p of open) {
      const key = p.customer_id;
      byCustomer[key] = byCustomer[key] ?? { customerId: key, customerName: p.customer?.name ?? "", outstanding: 0, maxOverdueDays: 0, planCount: 0 };
      const c = byCustomer[key];
      c.outstanding += p.outstanding_amount_cents; c.planCount += 1;
      if (p.planned_date) { const d = Math.floor((todayMs - new Date(p.planned_date).getTime()) / 86400_000); if (d > c.maxOverdueDays) c.maxOverdueDays = d; }
    }
    const subjects = Object.values(byCustomer).map((c) => ({ ...c, riskLevel: c.maxOverdueDays > 60 ? "high" : c.maxOverdueDays > 30 ? "medium" : "low" })).sort((a, b) => b.outstanding - a.outstanding);
    const overdueTotal = buckets.filter((b) => ["d1_30", "d31_60", "d60_plus"].includes(b.bucket)).reduce((s, b) => s + b.amount, 0);
    json(response, 200, { buckets, totalOutstanding: total, overdueTotal, overdueRate: total ? Math.round(overdueTotal / total * 1000) / 10 : 0, subjects }); return true;
  }
  if (resource === "finance" && id === "collections" && method === "GET") {
    const year = Number(url.searchParams.get("year")) || new Date().getFullYear();
    const [receipts, contracts, plans] = await Promise.all([
      db(() => applyScope(sb().from("receipts").select("amount_cents,receipt_date,contract_id,created_by,customer:customers(id,name,owner_id),contract:contracts!inner(owner_id)"), "contract.owner_id", user, optsFrom(url)).eq("status", "confirmed").limit(10000)),
      db(() => scopeOwn(sb().from("contracts").select("id,amount_cents,total_received_cents,total_outstanding_cents,status,owner_id,customer:customers(id,name)")).limit(10000)),
      db(() => applyScope(sb().from("payment_plans").select("planned_amount_cents,planned_date,status,customer_id,contract:contracts!inner(owner_id)"), "contract.owner_id", user, optsFrom(url)).limit(10000)),
    ]);
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${String(m).padStart(2, "0")}`;
      const rs = receipts.filter((r) => String(r.receipt_date).startsWith(key));
      const ps = plans.filter((p) => String(p.planned_date ?? "").startsWith(key));
      months.push({ month: key, received: rs.reduce((s, r) => s + r.amount_cents, 0), planned: ps.reduce((s, p) => s + p.planned_amount_cents, 0), count: rs.length });
    }
    const yearReceipts = receipts.filter((r) => String(r.receipt_date).startsWith(String(year)));
    const byOwner = {};
    for (const r of yearReceipts) {
      const oid = r.contract?.owner_id ?? r.customer?.owner_id ?? r.created_by;
      byOwner[oid] = byOwner[oid] ?? { ownerId: oid, received: 0, count: 0 };
      byOwner[oid].received += r.amount_cents; byOwner[oid].count += 1;
    }
    const users = await db((s) => s.from("app_users").select("id,name"));
    const uname = Object.fromEntries(users.map((u) => [u.id, u.name]));
    const owners = Object.values(byOwner).map((o) => ({ ...o, ownerName: uname[o.ownerId] ?? "—" })).sort((a, b) => b.received - a.received);
    const byCustomer = {};
    for (const r of yearReceipts) {
      const cid = r.customer?.id;
      byCustomer[cid] = byCustomer[cid] ?? { customerId: cid, customerName: r.customer?.name ?? "", received: 0, count: 0 };
      byCustomer[cid].received += r.amount_cents; byCustomer[cid].count += 1;
    }
    const customers = Object.values(byCustomer).sort((a, b) => b.received - a.received).slice(0, 20);
    const eff = contracts.filter((c) => c.status !== "draft");
    json(response, 200, {
      year, months, owners, customers,
      yearReceived: months.reduce((s, m) => s + m.received, 0),
      yearCount: months.reduce((s, m) => s + m.count, 0),
      totalReceived: receipts.reduce((s, r) => s + r.amount_cents, 0),
      totalOutstanding: eff.reduce((s, c) => s + (c.total_outstanding_cents || Math.max(0, c.amount_cents - c.total_received_cents)), 0),
      contractTotal: eff.reduce((s, c) => s + c.amount_cents, 0),
    }); return true;
  }

  // ----- receipt ledger actions (复核/作废) -----
  if (resource === "receipts" && id && (sub === "confirm" || sub === "void") && method === "POST") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    const rows = await db((s) => s.from("receipts").select("*").eq("id", Number(id)).limit(1));
    const receipt = rows?.[0];
    if (!receipt) { json(response, 404, { error: "not_found" }); return true; }
    if (sub === "confirm") {
      if (receipt.status !== "draft") { json(response, 409, { error: "not_draft" }); return true; }
      if (receipt.created_by === user.id) { json(response, 403, { error: "cannot_confirm_own" }); return true; }
      await db((s) => s.from("receipts").update({ status: "confirmed", confirmed_by: user.id, confirmed_at: nowIso() }).eq("id", receipt.id));
      await db((s) => s.from("finance_events").insert({ receipt_id: receipt.id, actor_id: user.id, kind: "receipt.confirm", note: "管理员复核确认", evidence: {} }));
    } else {
      if (receipt.status === "voided") { json(response, 409, { error: "already_voided" }); return true; }
      const body2 = await readJson(request);
      await db((s) => s.from("receipts").update({ status: "voided", void_reason: clean(body2.reason, 200) }).eq("id", receipt.id));
      await db((s) => s.from("finance_events").insert({ receipt_id: receipt.id, actor_id: user.id, kind: "receipt.void", note: clean(body2.reason, 200) || "作废", evidence: {} }));
    }
    await audit(user, sub === "confirm" ? "confirm_receipt" : "void_receipt", receipt.receipt_no);
    json(response, 200, { ok: true }); return true;
  }

  // ----- trade classification (admin confirms 我方业务/软件返佣 with basis) -----
  if (resource === "contracts" && id && sub === "classify" && method === "POST") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    const body2 = await readJson(request);
    const category = body2.category === "software_commission" ? "software_commission" : "business";
    const basis = clean(body2.basis, 500);
    if (!basis) { json(response, 400, { error: "basis_required" }); return true; }
    const rows = await db((s) => s.from("contracts").select("id,code").eq("id", Number(id)).limit(1));
    if (!rows?.[0]) { json(response, 404, { error: "not_found" }); return true; }
    await db((s) => s.from("contracts").update({ category, classification_confirmed: true, classification_basis: basis, updated_at: nowIso() }).eq("id", Number(id)));
    await audit(user, "trade_classify", rows[0].code, { category, basis });
    json(response, 200, { ok: true }); return true;
  }

  // ----- attachments (挂任意业务记录：平台OSS直传 + 台账 + 下载/删除) -----
  if (resource === "attachments") {
    const ATT_TYPES = ["payment_plan", "invoice", "contract", "order", "customer", "opportunity", "project", "receipt", "follow_up", "action", "lead", "contact", "ticket"];
    if (id === "sign-upload" && method === "POST") {
      if (!storageReady()) { json(response, 503, { error: "storage_not_configured" }); return true; }
      const objectType = clean(body.objectType, 30); const objectId = Number(body.objectId);
      if (!ATT_TYPES.includes(objectType) || !Number.isInteger(objectId) || objectId <= 0) { json(response, 400, { error: "invalid_object" }); return true; }
      if (!(await canAccessObject(user, objectType, objectId))) { json(response, 403, { error: "forbidden" }); return true; }
      const filename = sanitizeArchiveFilename(body.filename);
      const path = `attachments/${objectType}/${objectId}/${Date.now()}_${filename}`;
      const c = storageConfig();
      const r = await fetch(`${c.base}/api/page-storage/uploads`, {
        method: "POST", headers: storageHeaders(c),
        body: JSON.stringify({ logical_path: path, content_type: clean(body.contentType, 100) || "application/octet-stream" }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) { json(response, r.status, { error: "sign_upload_failed" }); return true; }
      const { data } = await r.json();
      json(response, 200, { ...data, path, filename }); return true;
    }
    if (method === "GET" && !id) {
      const objectType = clean(url.searchParams.get("objectType"), 30); const objectId = Number(url.searchParams.get("objectId"));
      if (!ATT_TYPES.includes(objectType) || !objectId) { json(response, 400, { error: "invalid_object" }); return true; }
      if (!(await canAccessObject(user, objectType, objectId))) { json(response, 403, { error: "forbidden" }); return true; }
      const rows = await db((s) => s.from("attachments").select("*, uploader:app_users!attachments_uploaded_by_fkey(id,name)").eq("object_type", objectType).eq("object_id", objectId).order("id"));
      json(response, 200, { attachments: rows }); return true;
    }
    if (method === "POST" && !id) {
      const objectType = clean(body.objectType, 30); const objectId = Number(body.objectId);
      const storagePath = clean(body.storagePath, 220).replace(/\.\./g, "");
      if (!ATT_TYPES.includes(objectType) || !Number.isInteger(objectId) || objectId <= 0 || !storagePath.startsWith(`attachments/${objectType}/${objectId}/`)) { json(response, 400, { error: "invalid_object" }); return true; }
      if (!(await canAccessObject(user, objectType, objectId))) { json(response, 403, { error: "forbidden" }); return true; }
      const rows = await db((s) => s.from("attachments").insert({ object_type: objectType, object_id: objectId, filename: sanitizeArchiveFilename(body.filename), storage_path: storagePath, size_bytes: Number(body.sizeBytes) > 0 ? Number(body.sizeBytes) : null, content_type: clean(body.contentType, 100) || null, uploaded_by: user.id }).select("*"));
      await audit(user, "attach_file", `${objectType}:${objectId}`, { filename: rows[0].filename });
      json(response, 200, { attachment: rows[0] }); return true;
    }
    if (method === "GET" && id && sub === "download") {
      const rows = await db((s) => s.from("attachments").select("*").eq("id", Number(id)).limit(1));
      const att = rows?.[0];
      if (!att) { json(response, 404, { error: "not_found" }); return true; }
      if (!(await canAccessObject(user, att.object_type, att.object_id))) { json(response, 403, { error: "forbidden" }); return true; }
      if (!storageReady()) { json(response, 503, { error: "storage_not_configured" }); return true; }
      const location = await storageDownloadUrl(storageConfig(), att.storage_path);
      if (!location) { json(response, 404, { error: "storage_file_not_found" }); return true; }
      response.writeHead(302, { location }); response.end(); return true;
    }
    if (method === "DELETE" && id && !sub) {
      const rows = await db((s) => s.from("attachments").select("*").eq("id", Number(id)).limit(1));
      const att = rows?.[0];
      if (!att) { json(response, 404, { error: "not_found" }); return true; }
      if (!isAdmin(user) && att.uploaded_by !== user.id) { json(response, 403, { error: "forbidden" }); return true; }
      await db((s) => s.from("attachments").delete().eq("id", att.id));
      await audit(user, "detach_file", `${att.object_type}:${att.object_id}`, { filename: att.filename });
      json(response, 200, { ok: true }); return true;
    }
    if (id === "download" && method === "GET") {
      if (!storageReady()) { json(response, 503, { error: "storage_not_configured" }); return true; }
      const path = clean(url.searchParams.get("path"), 200).replace(/\.\./g, "");
      const attRows = await db((s) => s.from("attachments").select("object_type,object_id").eq("storage_path", path).limit(1));
      const att = attRows?.[0];
      if (att) { if (!(await canAccessObject(user, att.object_type, att.object_id))) { json(response, 403, { error: "forbidden" }); return true; } }
      else if (!isAdmin(user)) { json(response, 403, { error: "forbidden" }); return true; }
      const location = await storageDownloadUrl(storageConfig(), path);
      if (!location) { json(response, 404, { error: "download_failed" }); return true; }
      response.writeHead(302, { location });
      response.end(); return true;
    }
  }

  // ----- XLSX export (#3, person-scoped, Chinese headers) -----
  if (resource === "export" && id && method === "GET") {
    const opts = optsFrom(url);
    const yuan = (c) => (Number(c ?? 0) / 100).toFixed(2);
    let rows = []; let sheet = "数据";
    if (id === "customers") { sheet = "客户"; rows = (await dataCustomers(user, clean(url.searchParams.get("q"), 80), opts)).map((c) => ({ "编码": c.code ?? "", "客户名称": c.name, "行业": c.industry ?? "", "级别": c.level ?? "", "池": c.pool_type === "public" ? "公海" : "私海", "负责人": c.owner?.name ?? "", "来源": c.source ?? "", "合同额": yuan(c.contract_amount_cents), "最近跟进": c.last_follow_at ? String(c.last_follow_at).slice(0, 10) : "", "状态": c.status })); }
    else if (id === "contracts") { sheet = "合同"; rows = (await dataContracts(user, url.searchParams.get("status"), clean(url.searchParams.get("q"), 80), opts)).map((c) => ({ "合同编号": c.code, "名称": c.title, "客户": c.customer?.name ?? "", "金额": yuan(c.amount_cents), "已回款": yuan(c.received_cents), "待收": yuan(Math.max(0, c.amount_cents - (c.received_cents ?? 0))), "签约日期": c.sign_date ?? "", "状态": c.status === "draft" ? "草稿" : c.status === "signed" ? "已签约" : "已完成", "负责人": c.owner?.name ?? "" })); }
    else if (id === "receipts") { sheet = "回款"; rows = (await dataReceipts(user, opts)).map((r) => ({ "回款单号": r.receipt_no ?? "", "客户": r.customer?.name ?? "", "合同": r.contract?.code ?? "", "金额": yuan(r.amount_cents), "已核销": yuan(r.allocated_amount_cents), "未核销": yuan(r.unallocated_amount_cents), "收款日期": r.receipt_date, "方式": r.method ?? "", "状态": r.status })); }
    else if (id === "opportunities") { sheet = "商机"; rows = (await dataOpportunities(user, url.searchParams.get("stage"), clean(url.searchParams.get("q"), 80), opts)).map((o) => ({ "商机": o.title, "客户": o.customer?.name ?? "", "金额": yuan(o.amount_cents), "阶段": o.stage, "结果": o.status === "won" ? "成交" : o.status === "lost" ? "掉单" : "开放", "预计成交": o.expected_date ?? "", "负责人": o.owner?.name ?? "", "掉单原因": o.lost_reason ?? "" })); }
    else if (id === "leads") { sheet = "线索"; rows = (await db(() => applyScope(sb().from("leads").select("*, owner:app_users!leads_owner_id_fkey(name)"), "owner_id", user, opts))).map((l) => ({ "线索": l.name, "联系人": l.contact_name ?? "", "电话": l.phone ?? "", "来源": l.source ?? "", "状态": l.status, "负责人": l.owner?.name ?? "", "需求": l.demand ?? "" })); }
    else if (id === "followups") { sheet = "跟进"; rows = (await db(() => applyScope(sb().from("follow_ups").select("*, customer:customers(name), author:app_users!follow_ups_user_id_fkey(name)"), "user_id", user, opts))).map((f) => ({ "客户": f.customer?.name ?? "", "方式": f.kind, "内容": f.content, "结果": f.result ?? "", "下一步": f.next_action ?? "", "记录人": f.author?.name ?? "", "时间": String(f.created_at).slice(0, 16) })); }
    else if (id === "actions") { sheet = "行动"; rows = (await db(() => applyScope(sb().from("action_plans").select("*, customer:customers(name), owner:app_users!action_plans_owner_id_fkey(name)"), "owner_id", user, opts))).map((a) => ({ "行动": a.title, "客户": a.customer?.name ?? "", "内容": a.content ?? "", "计划日期": a.plan_date ?? "", "状态": a.status === "done" ? "已完成" : "待完成", "执行人": a.owner?.name ?? "" })); }
    else { json(response, 404, { error: "unknown_export_type" }); return true; }
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ "说明": "当前范围无数据" }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheet);
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    response.writeHead(200, {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${encodeURIComponent(sheet)}.xlsx"`,
      "x-content-type-options": "nosniff",
    });
    response.end(buf);
    await audit(user, "export_xlsx", id, { rows: rows.length });
    return true;
  }

  // ----- contact / lead / follow-up detail + edit (#4 #5 #6) -----
  if (resource === "contacts" && id && method === "GET") {
    const rows = await db((s) => s.from("contacts").select("*, customer:customers(id,name,owner_id)").eq("id", Number(id)).limit(1));
    const c = rows?.[0];
    if (!c || !owns(user, c.customer)) { json(response, 404, { error: "not_found" }); return true; }
    json(response, 200, { contact: c }); return true;
  }
  if (resource === "contacts" && id && method === "PATCH") {
    const rows = await db((s) => s.from("contacts").select("*, customer:customers(id,name,owner_id)").eq("id", Number(id)).limit(1));
    const c = rows?.[0];
    if (!c || !owns(user, c.customer)) { json(response, 404, { error: "not_found" }); return true; }
    const b = await readJson(request);
    const patch = {};
    for (const k of ["name", "phone", "title", "email", "wechat", "decision_role", "department", "birthday"]) if (b[k] !== undefined) patch[k] = clean(b[k], 120);
    if (b.note !== undefined) patch.note = clean(b.note, 1000);
    if (b.is_primary !== undefined) patch.is_primary = Boolean(b.is_primary);
    const updated = await db((s) => s.from("contacts").update(patch).eq("id", c.id).select("*"));
    await audit(user, "update_contact", c.name);
    json(response, 200, { contact: updated[0] }); return true;
  }
  if (resource === "leads" && id && method === "GET") {
    const rows = await db((s) => s.from("leads").select("*, owner:app_users!leads_owner_id_fkey(id,name), customer:customers(id,name)").eq("id", Number(id)).limit(1));
    const l = rows?.[0];
    if (!l || !owns(user, l)) { json(response, 404, { error: "not_found" }); return true; }
    const opps = await db((s) => s.from("opportunities").select("id,title,amount_cents,status,stage").eq("lead_id", l.id));
    json(response, 200, { lead: l, opportunities: opps }); return true;
  }
  if (resource === "follow-ups" && id && method === "GET") {
    const rows = await db((s) => s.from("follow_ups").select("*, customer:customers(id,name,owner_id), author:app_users!follow_ups_user_id_fkey(id,name), opportunity:opportunities(id,title)").eq("id", Number(id)).limit(1));
    const f = rows?.[0];
    if (!f || !owns(user, f.customer)) { json(response, 404, { error: "not_found" }); return true; }
    json(response, 200, { followUp: f }); return true;
  }
  if (resource === "follow-ups" && id && method === "PATCH") {
    const rows = await db((s) => s.from("follow_ups").select("*, customer:customers(id,name,owner_id)").eq("id", Number(id)).limit(1));
    const f = rows?.[0];
    if (!f || !owns(user, f.customer)) { json(response, 404, { error: "not_found" }); return true; }
    const b = await readJson(request);
    const patch = {};
    if (b.content !== undefined) patch.content = clean(b.content, 5000);
    if (b.kind !== undefined) patch.kind = clean(b.kind, 20);
    if (b.result !== undefined) patch.result = clean(b.result, 1000);
    if (b.next_action !== undefined) patch.next_action = clean(b.next_action, 500);
    if (b.next_date !== undefined) patch.next_date = isDate(b.next_date) ? b.next_date : null;
    const updated = await db((s) => s.from("follow_ups").update(patch).eq("id", f.id).select("*"));
    await audit(user, "update_followup", String(f.id));
    json(response, 200, { followUp: updated[0] }); return true;
  }

  // ----- DingTalk integration overview / test / org mapping (B14 four tabs) -----
  if (resource === "integrations") {
    if (id === "overview" && method === "GET") {
      const cfg = dtConfig();
      const users = await db((s) => s.from("app_users").select("id,dingtalk_union_id,status"));
      const flows = await db((s) => s.from("approval_flows").select("id,name,biz_type,status,version,nodes"));
      const sync = (await db((s) => s.from("dingtalk_sync_settings").select("*").eq("user_id", user.id).limit(1)))[0] ?? null;
      const deptCount = (await db((s) => s.from("departments").select("id"))).length;
      json(response, 200, {
        configured: dtConfigured(), corpId: cfg.corpId, clientIdMasked: cfg.clientId ? cfg.clientId.slice(0, 6) + "…" : "",
        capabilities: ["Contact.User.Read（个人信息）", "Calendar.Read/Write（日历读写）", "Todo.Todo.Read/Write（待办）"],
        org: { departments: deptCount, users: users.length, linked: users.filter((u) => u.dingtalk_union_id).length, active: users.filter((u) => u.status === "active").length },
        flows: flows.map((f) => ({ id: f.id, name: f.name, bizType: f.biz_type, status: f.status, version: f.version, nodeCount: (f.nodes ?? []).length })),
        sync,
      }); return true;
    }
    if (id === "test" && method === "POST") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      try { await getAppToken(); json(response, 200, { ok: true, message: "企业凭证有效，已取得应用令牌" }); }
      catch (e) { json(response, 502, { ok: false, message: "凭证无效或权限不足：" + (e.dtCode ?? e.message) }); }
      return true;
    }
    if (id === "org" && method === "GET") {
      if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
      const users = await db((s) => s.from("app_users").select("id,name,username,role,dept_name,dingtalk_union_id,status").order("id"));
      const depts = await db((s) => s.from("departments").select("*").order("sort_order"));
      json(response, 200, { users: users.map((u) => ({ ...u, linked: Boolean(u.dingtalk_union_id) })), departments: depts }); return true;
    }
  }

  // ----- AI limited delegation (B12: grant -> propose -> approve -> execute -> receipt -> revoke) -----
  if (resource === "agent") {
    if (id === "grants" && method === "GET") {
      const rows = await db((s) => s.from("agent_grants").select("id,purpose,capabilities,budget,admitted_calls,status,expires_at,created_at").eq("owner_id", user.id).order("created_at", { ascending: false }));
      json(response, 200, { grants: rows }); return true;
    }
    if (id === "grants" && method === "POST" && !sub) {
      const body2 = await readJson(request);
      const purpose = clean(body2.purpose, 200);
      const caps = (Array.isArray(body2.capabilities) ? body2.capabilities : ["customer.search", "action.propose", "action.execute"]).filter((c) => ["customer.search", "customer.get", "action.propose", "action.execute", "report.read"].includes(c));
      const ttl = Math.min(Math.max(Number(body2.ttlMinutes) || 60, 5), 1440);
      const budget = Math.min(Math.max(Number(body2.budget) || 100, 1), 1000);
      if (!purpose || !caps.length) { json(response, 400, { error: "purpose_and_caps_required" }); return true; }
      const token = "agt_" + randomBytes(24).toString("hex");
      const rows = await db((s) => s.from("agent_grants").insert({ owner_id: user.id, purpose, capabilities: caps, token_hash: sha256(token), budget, expires_at: new Date(Date.now() + ttl * 60000).toISOString() }).select("id,purpose,capabilities,budget,expires_at"));
      await audit(user, "agent_grant_create", purpose, { caps, budget });
      json(response, 200, { grant: rows[0], token }); return true;
    }
    if (id === "grants" && sub && method === "POST" && seg[4] === "revoke") {
      const gid = Number(sub);
      const rows = await db((s) => s.from("agent_grants").select("*").eq("id", gid).eq("owner_id", user.id).limit(1));
      if (!rows?.[0]) { json(response, 404, { error: "not_found" }); return true; }
      await db((s) => s.from("agent_grants").update({ status: "revoked" }).eq("id", gid));
      await audit(user, "agent_grant_revoke", String(gid));
      json(response, 200, { ok: true }); return true;
    }
    if (id === "proposals" && method === "GET") {
      const rows = await db((s) => s.from("agent_proposals").select("*, grant:agent_grants(purpose)").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(100));
      json(response, 200, { proposals: rows }); return true;
    }
    if (id === "proposals" && sub && seg[4] === "decide" && method === "POST") {
      const pid = Number(sub);
      const rows = await db((s) => s.from("agent_proposals").select("*").eq("id", pid).eq("owner_id", user.id).limit(1));
      const p = rows?.[0];
      if (!p || p.status !== "pending") { json(response, 409, { error: "not_pending" }); return true; }
      if (new Date(p.expires_at) < new Date()) { json(response, 410, { error: "proposal_expired" }); return true; }
      const body2 = await readJson(request);
      const decision = body2.decision === "approve" ? "approved" : "rejected";
      await db((s) => s.from("agent_proposals").update({ status: decision, decided_by: user.id, decided_at: nowIso(), decision_note: clean(body2.note, 500) }).eq("id", pid));
      await audit(user, "agent_proposal_decide", p.title, { decision });
      json(response, 200, { ok: true }); return true;
    }
    if (id === "proposals" && sub && seg[4] === "execute" && method === "POST") {
      const pid = Number(sub);
      const rows = await db((s) => s.from("agent_proposals").select("*").eq("id", pid).eq("owner_id", user.id).limit(1));
      const p = rows?.[0];
      if (!p) { json(response, 404, { error: "not_found" }); return true; }
      const body2 = await readJson(request);
      const requestKey = clean(body2.requestKey, 80) || ("exec_" + pid);
      const prior = await db((s) => s.from("agent_executions").select("*").eq("request_key", requestKey).limit(1));
      if (prior?.[0]) { json(response, 200, { execution: prior[0], replayed: true }); return true; }
      if (p.status !== "approved") { json(response, 409, { error: "not_approved" }); return true; }
      const action = await db((s) => s.from("action_plans").insert({ customer_id: p.customer_id, title: p.title, content: p.content + "\n[来源：AI委托建议，经本人批准执行]", owner_id: user.id, plan_date: p.plan_date, source: "ai_recommend" }).select("id"));
      const exec = await db((s) => s.from("agent_executions").insert({ proposal_id: pid, grant_id: p.grant_id, request_key: requestKey, action_id: action[0].id, receipt: { actionId: action[0].id, title: p.title, approvedBy: user.id, approvedAt: p.decided_at } }).select("*"));
      await db((s) => s.from("agent_proposals").update({ status: "executed" }).eq("id", pid));
      await audit(user, "agent_execute", p.title, { actionId: action[0].id });
      json(response, 200, { execution: exec[0] }); return true;
    }
  }
  // agent runtime (grant-token authenticated propose/execute)
  if (resource === "agent-runtime" && id === "invoke" && method === "POST") {
    const auth = String(request.headers.authorization ?? "");
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const grants = token ? await db((s) => s.from("agent_grants").select("*").eq("token_hash", sha256(token)).limit(1)) : [];
    const g = grants?.[0];
    if (!g || g.status !== "active" || new Date(g.expires_at) < new Date()) { json(response, 401, { error: "invalid_grant" }); return true; }
    if (g.admitted_calls >= g.budget) { json(response, 429, { error: "budget_exhausted" }); return true; }
    const body2 = await readJson(request);
    const cap = body2.capability;
    if (!g.capabilities.includes(cap)) { json(response, 403, { error: "capability_not_granted" }); return true; }
    await db((s) => s.from("agent_grants").update({ admitted_calls: g.admitted_calls + 1 }).eq("id", g.id));
    const owner = (await db((s) => s.from("app_users").select("id,name,status").eq("id", g.owner_id).limit(1)))[0];
    if (!owner || owner.status !== "active") { json(response, 403, { error: "owner_inactive" }); return true; }
    if (cap === "action.propose") {
      const requestKey = clean(body2.requestKey, 80) || ("prop_" + randomBytes(8).toString("hex"));
      const prior = await db((s) => s.from("agent_proposals").select("*").eq("request_key", requestKey).limit(1));
      if (prior?.[0]) { json(response, 200, { proposal: prior[0], replayed: true }); return true; }
      const title = clean(body2.input?.title, 120);
      if (!title) { json(response, 400, { error: "title_required" }); return true; }
      const rows = await db((s) => s.from("agent_proposals").insert({ grant_id: g.id, owner_id: g.owner_id, capability: cap, title, content: clean(body2.input?.content, 2000), customer_id: body2.input?.customerId ? Number(body2.input.customerId) : null, plan_date: isDate(body2.input?.planDate) ? body2.input.planDate : null, request_key: requestKey, expires_at: new Date(Date.now() + 30 * 60000).toISOString() }).select("*"));
      json(response, 200, { proposal: rows[0] }); return true;
    }
    if (cap === "customer.search") {
      const rows = await dataCustomers(owner, clean(body2.input?.query, 80));
      json(response, 200, { customers: rows.slice(0, 20) }); return true;
    }
    if (cap === "report.read") { json(response, 200, await dataDashboard(owner)); return true; }
    json(response, 400, { error: "unsupported_capability" }); return true;
  }

  // ----- source archives (历史资料与补录来源) -----
  if (resource === "source-archives" && method === "GET") {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    if (!id) { json(response, 200, { archives: await db((s) => s.from("source_archives").select("id,filename,sha256,size,row_count,summary,created_at,sheets,storage_path").order("id")) }); return true; }
    const rows = await db((s) => s.from("source_archives").select("*").eq("id", Number(id)).limit(1));
    const archive = rows?.[0];
    if (sub === "download") {
      if (!archive) { json(response, 404, { error: "not_found" }); return true; }
      if (!archive.storage_path) { json(response, 404, { error: "not_in_storage" }); return true; }
      if (!storageReady()) { json(response, 503, { error: "storage_not_configured" }); return true; }
      try {
        const location = await storageDownloadUrl(storageConfig(), archive.storage_path);
        if (!location) { json(response, 404, { error: "storage_file_not_found" }); return true; }
        response.writeHead(302, { location }); response.end(); return true;
      } catch (e) { storageFail(response, e); return true; }
    }
    json(response, 200, { archive: archive ?? null }); return true;
  }
  // 原件二进制入库：sign-upload 浏览器直传对象存储，complete-upload 服务端按SHA256校验后落storage_path
  if (resource === "source-archives" && id && method === "POST" && (sub === "upload-url" || sub === "complete-upload")) {
    if (!isAdmin(user)) { json(response, 403, { error: "admin_only" }); return true; }
    const rows = await db((s) => s.from("source_archives").select("*").eq("id", Number(id)).limit(1));
    const archive = rows?.[0];
    if (!archive) { json(response, 404, { error: "not_found" }); return true; }
    if (!storageReady()) { json(response, 503, { error: "storage_not_configured" }); return true; }
    const c = storageConfig();
    const path = archiveLogicalPath(archive.id, archive.filename);
    if (sub === "upload-url") {
      const body = await readJson(request);
      const contentType = clean(body.contentType, 200) || "application/octet-stream";
      try {
        const r = await fetch(`${c.base}/api/page-storage/uploads`, {
          method: "POST", headers: storageHeaders(c),
          body: JSON.stringify({ logical_path: path, content_type: contentType }), signal: AbortSignal.timeout(30_000),
        });
        const data = unwrapStorageEnvelope(await r.json().catch(() => null), r.status);
        json(response, 200, { ...data, path }); return true;
      } catch (e) { storageFail(response, e); return true; }
    }
    try {
      const location = await storageDownloadUrl(c, path);
      if (!location) { json(response, 404, { error: "upload_not_found" }); return true; }
      const bytesResp = await fetch(location, { signal: AbortSignal.timeout(120_000) });
      if (!bytesResp.ok) { json(response, 502, { error: "storage_api_failed" }); return true; }
      const buf = Buffer.from(await bytesResp.arrayBuffer());
      if (sha256(buf) !== archive.sha256 || buf.length !== Number(archive.size)) {
        json(response, 409, { error: "hash_mismatch" }); return true;
      }
      await db((s) => s.from("source_archives").update({ storage_path: path }).eq("id", archive.id));
      await audit(user, "archive_intake", archive.filename, { sha256: archive.sha256, size: buf.length, path });
      json(response, 200, { ok: true, storage_path: path }); return true;
    } catch (e) { storageFail(response, e); return true; }
  }

  return false;
}

// ---------- shared read models (HTTP + MCP use the same functions) ----------
function applyListOpts(query, user, opts, dateField, sortWhitelist, defaultSort) {
  let q = query;
  if (opts.from && isDate(opts.from)) q = q.gte(dateField, opts.from);
  if (opts.to && isDate(opts.to)) q = q.lte(dateField, dateField === "created_at" ? opts.to + "T23:59:59" : opts.to);
  if (opts.ownerId && isAdmin(user)) q = q.eq("owner_id", Number(opts.ownerId));
  const sortBy = sortWhitelist.includes(opts.sortBy) ? opts.sortBy : defaultSort;
  q = q.order(sortBy, { ascending: (opts.sortOrder ?? "desc") === "asc", nullsFirst: false });
  return q;
}
const optsFrom = (url) => ({ from: url.searchParams.get("from"), to: url.searchParams.get("to"), ownerId: url.searchParams.get("ownerId"), personRange: url.searchParams.get("personRange"), sortBy: url.searchParams.get("sortBy"), sortOrder: url.searchParams.get("sortOrder"), pool: url.searchParams.get("pool") });
// #2 人员范围：默认本人；admin/boss可选全公司或他人；manager本部门；sales仅本人
function scopeIdsFor(user, opts = {}) {
  const pr = opts.personRange || user.default_scope || "self";
  if (pr === "company" || pr === "dept") return user._scopeIds;
  if (pr === "person" && opts.ownerId) {
    const t = Number(opts.ownerId);
    if (user._scopeIds === null) return [t];
    if (Array.isArray(user._scopeIds) && user._scopeIds.includes(t)) return [t];
    return [user.id];
  }
  return [user.id];
}
function applyScope(query, field, user, opts = {}) {
  const ids = scopeIdsFor(user, opts);
  return ids ? query.in(field, ids) : query;
}
async function dataCustomers(user, q, opts = {}) {
  let query = sb().from("customers").select("*, owner:app_users!customers_owner_id_fkey(id,name)").limit(500);
  query = applyScope(query, "owner_id", user, opts);
  if (q) query = query.ilike("name", `%${q}%`);
  if (opts.pool) query = query.eq("pool_type", opts.pool);
  query = applyListOpts(query, user, opts, "created_at", ["name", "created_at", "updated_at", "last_follow_at"], "updated_at");
  return db(() => query);
}
async function dataCustomerDetail(user, id) {
  const rows = await db((s) => s.from("customers").select("*, owner:app_users!customers_owner_id_fkey(id,name)").eq("id", Number(id)).limit(1));
  const customer = rows?.[0];
  if (!customer || !owns(user, customer)) return null;
  const [contacts, followUps, opportunities, contracts, receipts, projects, invoices, actions] = await Promise.all([
    db((s) => s.from("contacts").select("*").eq("customer_id", customer.id).order("id")),
    db((s) => s.from("follow_ups").select("*, author:app_users!follow_ups_user_id_fkey(id,name)").eq("customer_id", customer.id).order("created_at", { ascending: false }).limit(100)),
    db((s) => s.from("opportunities").select("*").eq("customer_id", customer.id).order("updated_at", { ascending: false })),
    db((s) => s.from("contracts").select("*").eq("customer_id", customer.id).order("sign_date", { ascending: false })),
    db((s) => s.from("receipts").select("*").eq("customer_id", customer.id).order("receipt_date", { ascending: false })),
    db((s) => s.from("projects").select("*").eq("customer_id", customer.id)),
    db((s) => s.from("invoices").select("*").eq("customer_id", customer.id)),
    db((s) => s.from("action_plans").select("*, owner:app_users!action_plans_owner_id_fkey(id,name)").eq("customer_id", customer.id).eq("status", "open").order("plan_date", { ascending: true, nullsFirst: false }).limit(10)),
  ]);
  const receivedCents = receipts.filter((r) => r.status === "confirmed").reduce((sum, r) => sum + r.amount_cents, 0);
  const contractTotal = contracts.filter((c) => c.status !== "draft").reduce((sum, c) => sum + c.amount_cents, 0);
  const stats = {
    totalReceived: receivedCents, totalOutstanding: Math.max(0, contractTotal - receivedCents),
    openOpportunities: opportunities.filter((o) => (o.status ?? "open") === "open").length,
    activeProjects: projects.filter((p) => ["planning", "active", "delivered"].includes(p.status)).length,
    contactCount: contacts.length,
  };
  return { customer, contacts, followUps, opportunities, contracts, receipts, projects, invoices, actions, receivedCents, contractTotal, stats };
}
async function dataOpportunities(user, stage, q, opts = {}) {
  let query = sb().from("opportunities").select("*, customer:customers(id,name), owner:app_users!opportunities_owner_id_fkey(id,name)").limit(500);
  query = applyScope(query, "owner_id", user, opts);
  if (stage && OPP_STAGES.includes(stage)) query = query.eq("stage", stage);
  if (q) query = query.ilike("title", `%${q}%`);
  query = applyListOpts(query, user, opts, "created_at", ["title", "amount_cents", "expected_date", "created_at", "updated_at"], "updated_at");
  return db(() => query);
}
async function dataContracts(user, status, q, opts = {}) {
  let query = sb().from("contracts").select("*, customer:customers(id,name), owner:app_users!contracts_owner_id_fkey(id,name)").limit(500);
  query = applyScope(query, "owner_id", user, opts);
  if (status && CONTRACT_STATUS_FILTER.includes(status)) query = query.eq("status", status);
  if (q) query = query.ilike("title", `%${q}%`);
  query = applyListOpts(query, user, opts, "sign_date", ["code", "title", "amount_cents", "sign_date", "created_at"], "sign_date");
  const rows = await db(() => query);
  const contractIds = rows.map((r) => r.id);
  const receivedByContract = {};
  if (contractIds.length) {
    const receipts = await db((s) => s.from("receipts").select("contract_id,amount_cents").in("contract_id", contractIds));
    for (const r of receipts) receivedByContract[r.contract_id] = (receivedByContract[r.contract_id] ?? 0) + r.amount_cents;
  }
  return rows.map((r) => ({ ...r, received_cents: receivedByContract[r.id] ?? 0 }));
}
async function dataReceipts(user, { customerId, from, to, ownerId, personRange, sortBy, sortOrder } = {}) {
  let query = sb().from("receipts").select("*, customer:customers(id,name,owner_id), contract:contracts!inner(id,code,title,owner_id)").limit(500);
  query = applyScope(query, "contract.owner_id", user, { personRange, ownerId });
  if (customerId) query = query.eq("customer_id", Number(customerId));
  if (isDate(from)) query = query.gte("receipt_date", from);
  if (isDate(to)) query = query.lte("receipt_date", to);
  const sb2 = ["receipt_date", "amount_cents", "created_at"].includes(sortBy) ? sortBy : "receipt_date";
  query = query.order(sb2, { ascending: (sortOrder ?? "desc") === "asc" });
  return db(() => query);
}
async function dataDashboard(user, opts = {}) {
  const scope = (query, field = "owner_id") => applyScope(query, field, user, opts);
  const periodActive = Boolean((opts.from && isDate(opts.from)) || (opts.to && isDate(opts.to)));
  const dateRange = (q, field) => { let r = q; if (opts.from && isDate(opts.from)) r = r.gte(field, opts.from); if (opts.to && isDate(opts.to)) r = r.lte(field, field === "created_at" ? opts.to + "T23:59:59" : opts.to); return r; };
  const [customers, opps, contracts, receipts, followUps] = await Promise.all([
    db(() => scope(sb().from("customers").select("id")).limit(10000)),
    db(() => dateRange(scope(sb().from("opportunities").select("id,title,amount_cents,stage,status,customer:customers(id,name)")), "created_at").limit(10000)),
    db(() => dateRange(scope(sb().from("contracts").select("id,amount_cents,status,sign_date,total_received_cents,total_outstanding_cents")), "sign_date").limit(10000)),
    db(() => dateRange(scope(sb().from("receipts").select("id,amount_cents,receipt_date,contract_id,contract:contracts!inner(owner_id)"), "contract.owner_id"), "receipt_date").eq("status", "confirmed").limit(10000)),
    db(() => scope(sb().from("follow_ups").select("id,content,kind,created_at,customer:customers!inner(id,name,owner_id),author:app_users!follow_ups_user_id_fkey(name)"), "customer.owner_id").order("created_at", { ascending: false }).limit(8)),
  ]);
  const open = opps.filter((o) => (o.status ?? "open") === "open");
  const effective = contracts.filter((c) => c.status === "signed" || c.status === "completed");
  const contractTotal = effective.reduce((s, c) => s + c.amount_cents, 0);
  const outstandingTotal = effective.reduce((s, c) => s + (c.total_outstanding_cents ?? Math.max(0, c.amount_cents - (c.total_received_cents ?? 0))), 0);
  const receivedTotal = receipts.reduce((s, r) => s + r.amount_cents, 0);
  const months = [];
  const base = new Date();
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    months.push({ month: key, cents: receipts.filter((r) => String(r.receipt_date).startsWith(key)).reduce((s, r) => s + r.amount_cents, 0) });
  }
  return {
    periodActive,
    customerCount: customers.length,
    openCount: open.length,
    pipelineCents: open.reduce((s, o) => s + o.amount_cents, 0),
    wonCount: opps.filter((o) => o.status === "won").length,
    lostCount: opps.filter((o) => o.status === "lost").length,
    lostCents: opps.filter((o) => o.status === "lost").reduce((s, o) => s + o.amount_cents, 0),
    wonCents: opps.filter((o) => o.status === "won").reduce((s, o) => s + o.amount_cents, 0),
    contractCount: effective.length,
    contractCents: contractTotal,
    receivedCents: receivedTotal,
    receivedCount: receipts.length,
    outstandingCents: Math.max(0, outstandingTotal),
    months,
    recentFollowUps: followUps,
    topOpportunities: [...open].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 5),
  };
}

// ---------- MCP (read-only, Bearer token, Streamable HTTP) ----------
const MCP_TOOLS = [
  { name: "crm_dashboard", description: "CRM经营看板：客户数、进行中商机管道金额、有效合同额、累计回款、合同待收、近6月回款、重点商机。金额单位为分。", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "crm_search_customers", description: "搜索客户（名称模糊匹配），返回客户及负责人。", inputSchema: { type: "object", properties: { query: { type: "string", description: "客户名称关键词，可空" } }, additionalProperties: false } },
  { name: "crm_customer_detail", description: "客户360：资料、联系人、最近跟进、商机、合同、回款合计。", inputSchema: { type: "object", properties: { customerId: { type: "number", description: "客户ID" } }, required: ["customerId"], additionalProperties: false } },
  { name: "crm_opportunities", description: "商机列表，可按阶段筛选：lead/quote/negotiation/won/lost。", inputSchema: { type: "object", properties: { stage: { type: "string", enum: ["lead", "quote", "negotiation", "won", "lost"] }, query: { type: "string" } }, additionalProperties: false } },
  { name: "crm_contracts", description: "合同台账，含每份合同已回款金额；可按状态筛选 draft/signed/completed。", inputSchema: { type: "object", properties: { status: { type: "string", enum: ["draft", "signed", "completed"] }, query: { type: "string" } }, additionalProperties: false } },
  { name: "crm_receipts", description: "回款记录（手工登记+导入的记账数据），可按客户与日期区间筛选。", inputSchema: { type: "object", properties: { customerId: { type: "number" }, from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string", description: "YYYY-MM-DD" } }, additionalProperties: false } },
];
async function mcpTool(name, args, user) {
  switch (name) {
    case "crm_dashboard": return dataDashboard(user, args);
    case "crm_search_customers": return { customers: await dataCustomers(user, clean(args.query, 80)) };
    case "crm_customer_detail": {
      const detail = await dataCustomerDetail(user, args.customerId);
      if (!detail) throw new Error("客户不存在");
      return detail;
    }
    case "crm_opportunities": return { opportunities: await dataOpportunities(user, args.stage, clean(args.query, 80)) };
    case "crm_contracts": return { contracts: await dataContracts(user, args.status, clean(args.query, 80)) };
    case "crm_receipts": return { receipts: await dataReceipts(user, args) };
    default: throw new Error("未知工具");
  }
}
async function handleMcp(request, response) {
  if (request.method !== "POST") { json(response, 405, { error: "method_not_allowed" }); return; }
  if (!mcpAuthorized(request)) { json(response, 401, { error: "unauthorized" }); return; }
  let msg;
  try { msg = JSON.parse(await readBody(request)); } catch {
    json(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return;
  }
  const reply = (result) => json(response, 200, { jsonrpc: "2.0", id: msg.id ?? null, result });
  const method = msg.method;
  if (method === "initialize") {
    const requested = msg.params?.protocolVersion;
    const supported = ["2025-06-18", "2025-03-26", "2024-11-05"];
    reply({
      protocolVersion: supported.includes(requested) ? requested : "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "banyuan-crm-personal", version: "1.0.0" },
    });
    return;
  }
  if (method === "notifications/initialized") { response.writeHead(202); response.end(); return; }
  if (method === "ping") { reply({}); return; }
  if (method === "tools/list") { reply({ tools: MCP_TOOLS }); return; }
  if (method === "tools/call") {
    const admin = { id: null, role: "admin", name: "MCP只读令牌", username: "mcp" };
    try {
      const data = await mcpTool(msg.params?.name, msg.params?.arguments ?? {}, admin);
      reply({ content: [{ type: "text", text: JSON.stringify(data) }], isError: false });
    } catch (e) {
      reply({ content: [{ type: "text", text: `调用失败: ${e.dbCode ?? "error"}` }], isError: true });
    }
    return;
  }
  json(response, 200, { jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32601, message: "Method not found" } });
}

// ---------- DingTalk OAuth (app-owned; human login, complements MCP machine access) ----------
// 共用：用授权码换用户身份并映射/创建本帐套账号（扫码登录与工作台H5免登共用）。
async function dingtalkUserByCode(code) {
  const cfg = dtConfig();
  const token = await postJSON(`${DINGTALK_API}/v1.0/oauth2/userAccessToken`, {
    clientId: cfg.clientId, clientSecret: cfg.clientSecret, code, grantType: "authorization_code",
  });
  if (!token.ok || !token.body?.accessToken) throw Object.assign(new Error("token_exchange_failed"), { status: 401 });
  if (token.body.corpId && token.body.corpId !== cfg.corpId) throw Object.assign(new Error("organization_not_allowed"), { status: 403 });
  const profileResp = await fetch(`${DINGTALK_API}/v1.0/contact/users/me`, {
    headers: { "x-acs-dingtalk-access-token": token.body.accessToken }, signal: AbortSignal.timeout(8000),
  });
  if (!profileResp.ok) throw Object.assign(new Error("profile_read_failed"), { status: 403 });
  const profile = await profileResp.json();
  if (!profile?.unionId) throw Object.assign(new Error("profile_incomplete"), { status: 403 });
  const existing = await db((s) => s.from("app_users").select("*").eq("dingtalk_union_id", profile.unionId).limit(1));
  let user = existing?.[0];
  if (user) {
    if (user.status !== "active") throw Object.assign(new Error("user_disabled"), { status: 403 });
    await db((s) => s.from("app_users").update({
      name: clean(profile.nick, 60) || user.name, avatar_url: profile.avatarUrl ?? user.avatar_url,
      dingtalk_open_id: profile.openId ?? null, last_login_at: nowIso(),
    }).eq("id", user.id));
  } else {
    const username = "dt_" + sha256(profile.unionId).slice(0, 12);
    const rows = await db((s) => s.from("app_users").insert({
      username, name: clean(profile.nick, 60) || "钉钉用户", role: "member",
      password_hash: "dingtalk$" + randomBytes(24).toString("hex"),
      status: "active", dingtalk_union_id: profile.unionId, dingtalk_open_id: profile.openId ?? null,
      avatar_url: profile.avatarUrl ?? null, last_login_at: nowIso(),
    }).select("*"));
    user = rows[0];
  }
  return user;
}
async function startDingtalkSession(response, user) {
  const sessionToken = randomBytes(32).toString("hex");
  await db((s) => s.from("app_sessions").insert({
    id: sha256(sessionToken), user_id: user.id, expires_at: new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString(),
  }));
  setSessionCookie(response, sessionToken, SESSION_DAYS * 86400);
  await audit(user, "dingtalk_login", user.username);
}
async function handleDingTalk(request, response, url) {
  const isH5Login = url.pathname === "/auth/dingtalk/h5-login" && request.method === "POST";
  if (request.method !== "GET" && !isH5Login) { json(response, 405, { error: "method_not_allowed" }); return; }
  if (!dtConfigured()) { json(response, 503, { error: "dingtalk_not_configured" }); return; }
  const cfg = dtConfig();
  const redirectUri = `${publicOrigin(request)}/auth/dingtalk/callback`;
  const makeState = async (next) => {
    const nonce = randomBytes(16).toString("hex");
    const state = sealValue({ n: nonce, p: safeNext(next), exp: Date.now() + STATE_TTL_MS }, cfg.sessionKey);
    await db((s) => s.from("oauth_states").insert({ id: nonce, expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString() }));
    return state;
  };
  const path = url.pathname;
  if (isH5Login) {
    const body = await readJson(request);
    const code = clean(body.authCode || body.code, 300);
    if (!code) { json(response, 400, { error: "missing_auth_code" }); return; }
    try {
      const user = await dingtalkUserByCode(code);
      await startDingtalkSession(response, user);
      json(response, 200, { user: pick(user, ["id", "username", "name", "role", "default_scope"]) });
    } catch (e) { json(response, e.status || 500, { error: e.message || "dingtalk_login_failed" }); }
    return;
  }
  if (path === "/auth/dingtalk/config") {
    const state = await makeState(url.searchParams.get("next"));
    json(response, 200, { clientId: cfg.clientId, corpId: cfg.corpId, redirectUri, state });
    return;
  }
  if (path === "/auth/dingtalk/start") {
    const state = await makeState(url.searchParams.get("next"));
    const query = new URLSearchParams({
      client_id: cfg.clientId, redirect_uri: redirectUri, response_type: "code",
      scope: "openid corpid", prompt: "consent", state,
    });
    response.writeHead(302, { location: `${DINGTALK_AUTHORIZE}?${query}` });
    response.end();
    return;
  }
  if (path === "/auth/dingtalk/callback") {
    const code = url.searchParams.get("authCode") || url.searchParams.get("code");
    const state = unsealValue(url.searchParams.get("state"), cfg.sessionKey);
    if (!code) { json(response, 400, { error: "missing_auth_code" }); return; }
    if (!state) { json(response, 400, { error: "invalid_state" }); return; }
    const nonces = await db((s) => s.from("oauth_states").select("id").eq("id", state.n).limit(1));
    if (!nonces?.length) { json(response, 400, { error: "state_replayed" }); return; }
    await db((s) => s.from("oauth_states").delete().eq("id", state.n));
    try {
      const user = await dingtalkUserByCode(code);
      await startDingtalkSession(response, user);
      response.writeHead(302, { location: safeNext(state.p) });
      response.end();
    } catch (e) { json(response, e.status || 500, { error: e.message || "dingtalk_login_failed" }); }
    return;
  }
  json(response, 404, { error: "not_found" });
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://qwenwork.local");
    if (url.pathname === "/healthz" || url.pathname === "/api/health") {
      json(response, 200, { status: "ok" }); return;
    }
    if (url.pathname.startsWith("/auth/dingtalk/")) {
      await handleDingTalk(request, response, url);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const handled = await handleApi(request, response, url);
      if (!handled) json(response, 404, { error: "not_found" });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("allow", "GET, HEAD");
      send(response, 405, "Method Not Allowed", "text/plain; charset=utf-8"); return;
    }
    const file = await resolveClientFile(url.pathname);
    if (!file) { send(response, 404, "Not Found", "text/plain; charset=utf-8"); return; }
    const body = request.method === "HEAD" ? undefined : await readFile(file);
    send(response, 200, body, contentTypes.get(extname(file).toLowerCase()) ?? "application/octet-stream");
  } catch (error) {
    const status = error.status ?? (error instanceof DatabaseUnavailableError || error.dbCode ? 503 : 500);
    if (status >= 500) console.error("Request failed", error.dbCode ?? error.code ?? "error");
    json(response, status, { error: status === 503 ? "database_unavailable" : status === 413 ? "body_too_large" : status === 400 ? "bad_request" : "internal_error" });
  }
});
server.listen(port, host, () => { console.log(`QW Page server listening on http://${host}:${port}`); });