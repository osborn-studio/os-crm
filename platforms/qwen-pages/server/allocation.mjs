// 客户批量分配工作台（对齐原 CODEX 版 customer-allocation 契约）。
// 纯函数：输入校验 / 接收人资格 / 版本校验 / 分配计划校验 / 历史整形。
// 云端角色模型为 admin/member：工作台仅 admin 可操作（原版 admin/sales_manager + customer:assign），
// 接收人映射为「已启用、有有效部门的 member（销售）」；无跨表事务，整批一致性由服务端版本守卫+补偿回滚保证。

export const ALLOCATION_MAX_BATCH = 50;
export const ALLOCATION_PEOPLE_BUDGET = 200;
export const ALLOCATION_OWNERS_BUDGET = 500;
export const ALLOCATION_PROTECT_DAYS = 30;

function fail(status, error) {
  return Object.assign(new Error(error), { status, error });
}

// 解析 preview/commit 入参。write=true 时额外要求 requestKey（幂等键，1..80 位安全字符）。
export function parseAllocationInput(body, write) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "invalid_allocation_fields");
  const allowed = ["records", "userId", "reason", ...(write ? ["requestKey"] : [])];
  if (Object.keys(body).some((k) => !allowed.includes(k))) throw fail(400, "invalid_allocation_fields");
  if (!Array.isArray(body.records) || body.records.length < 1 || body.records.length > ALLOCATION_MAX_BATCH) {
    throw fail(400, "allocation_batch_size");
  }
  const records = body.records.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw fail(400, "invalid_allocation_fields");
    if (Object.keys(item).some((k) => !["id", "expectedUpdatedAt"].includes(k))) throw fail(400, "invalid_allocation_fields");
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "invalid_allocation_fields");
    const expectedUpdatedAt = String(item.expectedUpdatedAt ?? "").trim();
    if (!expectedUpdatedAt || expectedUpdatedAt.length > 40 || Number.isNaN(Date.parse(expectedUpdatedAt))) {
      throw fail(400, "invalid_allocation_fields");
    }
    return { id, expectedUpdatedAt };
  });
  if (new Set(records.map((r) => r.id)).size !== records.length) throw fail(400, "allocation_duplicate_ids");
  const target = Number(body.userId);
  if (!Number.isSafeInteger(target) || target < 1) throw fail(400, "invalid_allocation_fields");
  const reason = String(body.reason ?? "").trim();
  if (!reason || reason.length > 500) throw fail(400, "allocation_reason_required");
  const out = { records, target, reason };
  if (write) {
    const requestKey = String(body.requestKey ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestKey)) throw fail(400, "allocation_request_key_required");
    out.requestKey = requestKey;
  }
  return out;
}

// 接收人资格：已启用、有有效部门、member（销售）。admins 是管理者，不作为接收销售。
export function recipientEligible(user, validDeptIds) {
  return Boolean(user)
    && user.status === "active"
    && user.role === "member"
    && user.dept_id != null
    && validDeptIds.has(Number(user.dept_id));
}

// 乐观版本校验：期望版本必须与当前 updated_at 一致（毫秒级比较）。
export function allocationVersionOk(row, expectedUpdatedAt) {
  const a = Date.parse(row?.updated_at ?? "");
  const b = Date.parse(expectedUpdatedAt ?? "");
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

// 校验整批分配计划。customers: 按 id 索引的当前行；related: 每客户关联业务计数；target: 接收人对象或 null。
// 返回 items；任何一条不满足即整批失败（与原版一致：整批成功或整体回滚）。
export function validateAllocationPlan({ records, customers, related, target, targetEligible }) {
  if (!target || !targetEligible) throw fail(400, "allocation_recipient_invalid");
  const items = [];
  for (const r of records) {
    const row = customers.get(r.id);
    if (!row) throw fail(404, "allocation_customer_not_found");
    if (!allocationVersionOk(row, r.expectedUpdatedAt)) throw fail(409, "allocation_version_conflict");
    const rel = related.get(r.id);
    if (rel && Object.values(rel).some((n) => Number(n) > 0)) throw fail(409, "allocation_related_business");
    if (row.owner_id === target.id && row.pool_type === "private") throw fail(409, "allocation_already_owned");
    items.push({ id: row.id, name: String(row.name), fromUserId: row.owner_id ?? null, toUserId: target.id, toName: target.name });
  }
  return items;
}

// 每客户分配后的保护期与版本戳（版本必须前进，至少 +1ms，对齐原版）。
export function allocationStamp(row, nowMs) {
  const until = new Date(nowMs + ALLOCATION_PROTECT_DAYS * 86400_000).toISOString();
  const prev = Date.parse(row?.updated_at ?? "");
  const stamp = new Date(Math.max(nowMs, (Number.isFinite(prev) ? prev : 0) + 1)).toISOString();
  return { protectUntil: until, stamp };
}

// 历史整形：仅保留仍存在的客户条目；任一客户不可见时隐藏原因（对齐原版）。
export function shapeAllocationHistory(auditRows, visibleIds) {
  const out = [];
  for (const row of auditRows) {
    const detail = row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? row.detail : {};
    const rawItems = Array.isArray(detail.items) ? detail.items : [];
    const items = rawItems.filter((i) => i && typeof i === "object" && !Array.isArray(i) && visibleIds.has(Number(i.id)));
    if (!items.length) continue;
    const allVisible = rawItems.every((i) => i && typeof i === "object" && visibleIds.has(Number(i.id)));
    out.push({
      id: row.id,
      createdAt: row.created_at,
      actorId: row.user_id,
      reason: allVisible ? String(detail.reason ?? "") : "部分客户已不在当前可见范围，历史原因隐藏",
      items: items.map((i) => ({ id: Number(i.id), name: String(i.name ?? ""), toName: String(i.toName ?? "") })),
    });
  }
  return out;
}