// 审批转审（对齐原 CODEX 版 approval.transfer / transfer-policy 契约）。
// 云端模型映射：原版「每审批人一行节点，转交=原节点 transferred + 继任节点」在云端
// approval_nodes「每逻辑节点一行 + approver_ids 数组（或签/会签）」下映射为
// 「原位替换对应成员 + transfers 历史追加」，语义不变：
// - 仅待处理审批的待处理节点可转交；转审不是审批，不触发任何业务回调；
// - 普通审批人只能转交当前轮到自己的成员位；管理员可恢复当前或后续待处理节点；
// - 申请人不得代办转审（管理员除外）；
// - 不能转给申请人、原审批人或同一会签组仍在等待/已同意的成员；
// - 接收人须为已启用、部门有效（或无部门）的人员（原版 approval:approve+reject 权限在
//   云端 admin/member 模型下映射为「可被指派审批的启用账号」）；
// - requestKey 幂等重放、expectedUpdatedAt 乐观版本、失败补偿回滚（平台无跨表事务）。
// 原版「前后加签」在 CODEX 原版中亦未实现（转审批/会签批均明确延后），云端保持一致不新造。

export const TRANSFER_PEOPLE_BUDGET = 200;

function fail(status, error) {
  return Object.assign(new Error(error), { status, error });
}

// 入参白名单（原版仅 requestKey/expectedUpdatedAt/targetUserId/reason；
// fromUserId 为云端数组模型的必要扩展：会签节点管理员恢复时指定转交哪个成员位）。
export function parseTransferInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "transfer_fields_invalid");
  if (Object.keys(body).some((k) => !["requestKey", "expectedUpdatedAt", "targetUserId", "reason", "fromUserId"].includes(k))) {
    throw fail(400, "transfer_fields_invalid");
  }
  const targetUserId = Number(body.targetUserId);
  if (!Number.isSafeInteger(targetUserId) || targetUserId < 1) throw fail(400, "transfer_fields_invalid");
  const reason = String(body.reason ?? "").trim();
  if (!reason || reason.length > 1000) throw fail(400, "transfer_reason_required");
  const requestKey = String(body.requestKey ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestKey)) throw fail(400, "transfer_request_key_required");
  const expectedUpdatedAt = String(body.expectedUpdatedAt ?? "").trim();
  if (!expectedUpdatedAt || expectedUpdatedAt.length > 40 || Number.isNaN(Date.parse(expectedUpdatedAt))) {
    throw fail(400, "transfer_fields_invalid");
  }
  const out = { targetUserId, reason, requestKey, expectedUpdatedAt };
  if (body.fromUserId !== undefined) {
    const fromUserId = Number(body.fromUserId);
    if (!Number.isSafeInteger(fromUserId) || fromUserId < 1) throw fail(400, "transfer_fields_invalid");
    out.fromUserId = fromUserId;
  }
  return out;
}

// 只能转交待处理的审批节点（原版 BadRequest）。
export function requireTransferState(approval, node) {
  if (approval?.status !== "pending" || node?.status !== "pending") throw fail(400, "transfer_not_pending");
}

// 解析转交的成员位并做权限校验（原版 requireTransfer 的云端映射）。
export function transferSlot({ node, actorId, isAdmin, applicantId, currentNodeIdx, fromUserId }) {
  const members = (node.approver_ids ?? []).map(Number);
  if (fromUserId !== undefined) {
    if (!members.includes(fromUserId)) throw fail(400, "transfer_slot_invalid");
    if (!isAdmin && fromUserId !== actorId) throw fail(403, "transfer_forbidden");
  } else if (members.includes(actorId)) {
    fromUserId = actorId;
  } else if (isAdmin && members.length === 1) {
    fromUserId = members[0];
  } else if (isAdmin) {
    throw fail(400, "transfer_slot_required");
  } else {
    throw fail(403, "transfer_forbidden");
  }
  if (!isAdmin) {
    if (node.idx !== currentNodeIdx) throw fail(403, "transfer_forbidden");
    if (actorId === applicantId) throw fail(403, "transfer_applicant_forbidden");
  }
  return fromUserId;
}

// 接收人资格：已启用、部门有效或无部门（原版 active + canDecide + 部门有效）。
export function transferTargetEligible(user, validDeptIds) {
  return Boolean(user)
    && user.status === "active"
    && (user.dept_id == null || validDeptIds.has(Number(user.dept_id)));
}

export function transferVersionOk(row, expectedUpdatedAt) {
  const a = Date.parse(row?.updated_at ?? "");
  const b = Date.parse(expectedUpdatedAt ?? "");
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

// 转交计划校验：版本一致、接收人有效、非申请人、不在本节点成员组（含原审批人/会签组成员）。
export function validateTransferPlan({ approval, node, input, fromUserId, target, targetEligible }) {
  if (!transferVersionOk(approval, input.expectedUpdatedAt)) throw fail(409, "transfer_version_conflict");
  if (!target || !targetEligible) throw fail(400, "transfer_recipient_invalid");
  if (Number(target.id) === Number(approval.applicant_id)) throw fail(400, "transfer_target_applicant");
  if ((node.approver_ids ?? []).map(Number).includes(Number(target.id))) throw fail(400, "transfer_target_in_group");
  return { fromUserId, toUserId: Number(target.id) };
}

// 原位替换成员并追加转交历史（保留原审批人/原因/时间/操作者/管理员恢复标记，多次转交全保留）。
export function applyTransfer(node, entry) {
  const members = (node.approver_ids ?? []).map(Number);
  const at = members.indexOf(Number(entry.fromUserId));
  if (at < 0) throw fail(409, "transfer_slot_invalid");
  const approverIds = members.slice();
  approverIds[at] = Number(entry.toUserId);
  const transfers = Array.isArray(node.transfers) ? node.transfers.slice() : [];
  transfers.push(entry);
  return { approverIds, transfers };
}

// 版本戳必须前进（至少 +1ms，对齐原版）。
export function transferStamp(row, nowMs) {
  const prev = Date.parse(row?.updated_at ?? "");
  return new Date(Math.max(nowMs, (Number.isFinite(prev) ? prev : 0) + 1)).toISOString();
}

// 站内通知文案（对齐原版 approval.transferred）。
export function transferNotification({ nodeName, fromName, toName, current, reason }) {
  return `节点“${nodeName}”已从${fromName}转交${toName}。${current ? "当前待审" : "后续节点，尚未轮到处理"}。原因：${reason}`;
}

// 候选人员：过滤资格，排除申请人与本节点现有成员（原版排除申请人/原审批人/同组 pending+approved）。
export function shapeTransferPeople({ users, validDeptIds, applicantId, excludeIds }) {
  const excluded = new Set([...(excludeIds ?? []).map(Number), Number(applicantId)]);
  return users
    .filter((u) => transferTargetEligible(u, validDeptIds) && !excluded.has(Number(u.id)))
    .map((u) => ({ id: u.id, name: u.name }));
}

// 节点参与人 = 现有成员 + 历次转交转出/转入人（原版「曾被分配节点的参与者可回看」）。
export function nodeParticipantIds(node) {
  const ids = new Set((node.approver_ids ?? []).map(Number));
  for (const t of Array.isArray(node.transfers) ? node.transfers : []) {
    if (t && typeof t === "object") {
      if (Number.isSafeInteger(Number(t.fromUserId))) ids.add(Number(t.fromUserId));
      if (Number.isSafeInteger(Number(t.toUserId))) ids.add(Number(t.toUserId));
    }
  }
  return ids;
}