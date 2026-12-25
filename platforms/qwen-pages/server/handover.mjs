// 客户整体交接（对齐原 CODEX 版 customer.sales.handover 契约）。
// 纯函数：入参校验 / 计划校验 / 关联图谱摘要 / 计数。
// 云端角色模型 admin/member：仅 admin 可操作（原版 admin/sales_manager + customer:assign）；
// 接收人复用分配工作台的「已启用、有有效部门的 member（销售）」映射。
// 云端 projects 无 sales_owner 列：项目销售归属随合同/客户负责人传递，manager_id（项目经理）保持原记录。
import { createHash } from "node:crypto";
import { recipientEligible, allocationStamp, allocationVersionOk } from "./allocation.mjs";

export const HANDOVER_OPTIONS_BUDGET = 100;
export { recipientEligible, allocationStamp, allocationVersionOk };

function fail(status, error) {
  return Object.assign(new Error(error), { status, error });
}

// 解析 preview/commit 入参。preview 仅 {userId}；commit 需 requestKey/expectedUpdatedAt/digest/userId/reason。
export function parseHandoverInput(body, write) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "invalid_handover_fields");
  const allowed = write
    ? ["requestKey", "expectedUpdatedAt", "digest", "userId", "reason"]
    : ["userId"];
  if (Object.keys(body).some((k) => !allowed.includes(k))) throw fail(400, "invalid_handover_fields");
  const target = Number(body.userId);
  if (!Number.isSafeInteger(target) || target < 1) throw fail(400, "invalid_handover_fields");
  const out = { target };
  if (write) {
    const requestKey = String(body.requestKey ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestKey)) throw fail(400, "handover_request_key_required");
    const expectedUpdatedAt = String(body.expectedUpdatedAt ?? "").trim();
    if (!expectedUpdatedAt || expectedUpdatedAt.length > 40 || Number.isNaN(Date.parse(expectedUpdatedAt))) {
      throw fail(400, "invalid_handover_fields");
    }
    const digest = String(body.digest ?? "").trim();
    if (!/^[0-9a-f]{64}$/.test(digest)) throw fail(400, "invalid_handover_fields");
    const reason = String(body.reason ?? "").trim();
    if (!reason || reason.length > 1000) throw fail(400, "handover_reason_required");
    Object.assign(out, { requestKey, expectedUpdatedAt, digest, reason });
  }
  return out;
}

// 关联图谱投影（与原版一致的最小字段；云端列名）。每表按 id 排序后参与摘要，保证与读取顺序无关。
export function handoverDigest({ customer, target, graph }) {
  const sortById = (rows) => rows.slice().sort((a, b) => Number(a.id) - Number(b.id));
  const payload = {
    customerVersion: customer.updated_at,
    ownerId: customer.owner_id ?? null,
    poolType: customer.pool_type,
    target: { id: target.id, deptId: target.dept_id ?? null },
    graph: [graph.opportunities, graph.contracts, graph.orders, graph.projects, graph.leads, graph.actions].map(sortById),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function handoverCounts(graph) {
  return {
    opportunities: graph.opportunities.length,
    contracts: graph.contracts.length,
    orders: graph.orders.length,
    projects: graph.projects.length,
    leads: graph.leads.length,
    actions: graph.actions.length,
  };
}

// 计划校验（preview 与 commit 共用）：客户存在、接收人合格、无处理中的关联合同审批。
export function validateHandoverPlan({ customer, target, targetEligible, pendingApprovalCount }) {
  if (!customer) throw fail(404, "handover_customer_not_found");
  if (!target || !targetEligible) throw fail(400, "handover_recipient_invalid");
  if (Number(pendingApprovalCount) > 0) throw fail(409, "handover_pending_approval");
  return true;
}

// commit 专属：接收人已是负责人（原版在提交时校验，预览不拦截）。
export function handoverAlreadyOwner(customer, target) {
  return customer.owner_id != null && Number(customer.owner_id) === Number(target.id);
}