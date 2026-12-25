import assert from "node:assert/strict";
import test from "node:test";
import {
  parseTransferInput, requireTransferState, transferSlot, transferTargetEligible,
  validateTransferPlan, applyTransfer, transferStamp, transferNotification,
  shapeTransferPeople, nodeParticipantIds,
} from "../server/approval-transfer.mjs";

const V = "2026-11-15T10:00:00.000Z";
const approval = (over = {}) => ({ id: 11, status: "pending", applicant_id: 3, current_node: 0, updated_at: V, ...over });
const node = (over = {}) => ({ id: 21, approval_id: 11, idx: 0, name: "负责人审批", mode: "any", approver_ids: [5], status: "pending", transfers: [], ...over });
const input = (over = {}) => ({ requestKey: "tr-001", expectedUpdatedAt: V, targetUserId: 9, reason: "出差，请代为处理", ...over });
const depts = new Set([1, 2]);

test("parseTransferInput enforces original whitelist plus cloud fromUserId slot", () => {
  const ok = parseTransferInput(input({ fromUserId: 5 }));
  assert.deepEqual(ok, { requestKey: "tr-001", expectedUpdatedAt: V, targetUserId: 9, reason: "出差，请代为处理", fromUserId: 5 });
  assert.equal(parseTransferInput(input()).fromUserId, undefined);
  assert.throws(() => parseTransferInput(input({ extra: 1 })), (e) => e.error === "transfer_fields_invalid");
  assert.throws(() => parseTransferInput(input({ targetUserId: 0 })), (e) => e.error === "transfer_fields_invalid");
  assert.throws(() => parseTransferInput(input({ fromUserId: -2 })), (e) => e.error === "transfer_fields_invalid");
  assert.throws(() => parseTransferInput(null), (e) => e.error === "transfer_fields_invalid");
});

test("parseTransferInput requires reason 1..1000, requestKey pattern and valid version", () => {
  assert.throws(() => parseTransferInput(input({ reason: "  " })), (e) => e.error === "transfer_reason_required");
  assert.throws(() => parseTransferInput(input({ reason: "x".repeat(1001) })), (e) => e.error === "transfer_reason_required");
  assert.equal(parseTransferInput(input({ reason: "x".repeat(1000) })).reason.length, 1000);
  for (const bad of ["", "has space", "中文", "a".repeat(81)]) {
    assert.throws(() => parseTransferInput(input({ requestKey: bad })), (e) => e.error === "transfer_request_key_required");
  }
  assert.throws(() => parseTransferInput(input({ expectedUpdatedAt: "not-a-date" })), (e) => e.error === "transfer_fields_invalid");
});

test("requireTransferState only allows pending approval and pending node", () => {
  assert.doesNotThrow(() => requireTransferState(approval(), node()));
  assert.throws(() => requireTransferState(approval({ status: "approved" }), node()), (e) => e.error === "transfer_not_pending");
  assert.throws(() => requireTransferState(approval(), node({ status: "approved" })), (e) => e.error === "transfer_not_pending");
  assert.throws(() => requireTransferState(approval(), null), (e) => e.error === "transfer_not_pending");
});

test("transferSlot: member transfers own slot; non-member non-admin forbidden", () => {
  assert.equal(transferSlot({ node: node(), actorId: 5, isAdmin: false, applicantId: 3, currentNodeIdx: 0 }), 5);
  assert.throws(() => transferSlot({ node: node(), actorId: 7, isAdmin: false, applicantId: 3, currentNodeIdx: 0 }), (e) => e.error === "transfer_forbidden");
  assert.throws(() => transferSlot({ node: node({ approver_ids: [5, 7] }), actorId: 5, isAdmin: false, applicantId: 3, currentNodeIdx: 0, fromUserId: 7 }), (e) => e.error === "transfer_forbidden");
  assert.throws(() => transferSlot({ node: node(), actorId: 5, isAdmin: false, applicantId: 3, currentNodeIdx: 0, fromUserId: 9 }), (e) => e.error === "transfer_slot_invalid");
});

test("transferSlot: admin recovers any pending slot, must pick slot on multi-member nodes", () => {
  assert.equal(transferSlot({ node: node({ approver_ids: [5, 7] }), actorId: 1, isAdmin: true, applicantId: 3, currentNodeIdx: 0, fromUserId: 7 }), 7);
  assert.equal(transferSlot({ node: node(), actorId: 1, isAdmin: true, applicantId: 3, currentNodeIdx: 0 }), 5);
  assert.throws(() => transferSlot({ node: node({ approver_ids: [5, 7] }), actorId: 1, isAdmin: true, applicantId: 3, currentNodeIdx: 0 }), (e) => e.error === "transfer_slot_required");
});

test("transferSlot: non-admin only current node; applicant cannot proxy-transfer unless admin", () => {
  assert.throws(() => transferSlot({ node: node({ idx: 1 }), actorId: 5, isAdmin: false, applicantId: 3, currentNodeIdx: 0 }), (e) => e.error === "transfer_forbidden");
  assert.doesNotThrow(() => transferSlot({ node: node({ idx: 1 }), actorId: 1, isAdmin: true, applicantId: 3, currentNodeIdx: 0 }));
  assert.throws(() => transferSlot({ node: node({ approver_ids: [3] }), actorId: 3, isAdmin: false, applicantId: 3, currentNodeIdx: 0 }), (e) => e.error === "transfer_applicant_forbidden");
  assert.doesNotThrow(() => transferSlot({ node: node({ approver_ids: [3] }), actorId: 3, isAdmin: true, applicantId: 3, currentNodeIdx: 0 }));
});

test("transferTargetEligible: active with valid or no department", () => {
  assert.equal(transferTargetEligible({ status: "active", dept_id: 1 }, depts), true);
  assert.equal(transferTargetEligible({ status: "active", dept_id: null }, depts), true);
  assert.equal(transferTargetEligible({ status: "disabled", dept_id: 1 }, depts), false);
  assert.equal(transferTargetEligible({ status: "active", dept_id: 99 }, depts), false);
  assert.equal(transferTargetEligible(null, depts), false);
});

test("validateTransferPlan: version guard, recipient validity, applicant and same-group rejection", () => {
  const target = { id: 9, status: "active", dept_id: 1 };
  assert.deepEqual(validateTransferPlan({ approval: approval(), node: node(), input: input(), fromUserId: 5, target, targetEligible: true }), { fromUserId: 5, toUserId: 9 });
  assert.throws(() => validateTransferPlan({ approval: approval({ updated_at: "2026-11-15T10:00:01.000Z" }), node: node(), input: input(), fromUserId: 5, target, targetEligible: true }), (e) => e.error === "transfer_version_conflict");
  assert.throws(() => validateTransferPlan({ approval: approval(), node: node(), input: input(), fromUserId: 5, target, targetEligible: false }), (e) => e.error === "transfer_recipient_invalid");
  assert.throws(() => validateTransferPlan({ approval: approval(), node: node(), input: input(), fromUserId: 5, target: { id: 3 }, targetEligible: true }), (e) => e.error === "transfer_target_applicant");
  assert.throws(() => validateTransferPlan({ approval: approval(), node: node({ approver_ids: [5, 9] }), input: input(), fromUserId: 5, target, targetEligible: true }), (e) => e.error === "transfer_target_in_group");
  assert.throws(() => validateTransferPlan({ approval: approval(), node: node(), input: input({ targetUserId: 5 }), fromUserId: 5, target: { id: 5 }, targetEligible: true }), (e) => e.error === "transfer_target_in_group");
});

test("applyTransfer replaces slot in place and keeps full transfer history", () => {
  const entry = { fromUserId: 5, fromName: "甲", toUserId: 9, toName: "乙", reason: "出差", byUserId: 5, byName: "甲", at: V, administratorRecovery: false };
  const first = applyTransfer(node({ approver_ids: [5, 7] }), entry);
  assert.deepEqual(first.approverIds, [9, 7]);
  assert.equal(first.transfers.length, 1);
  const second = applyTransfer({ ...node({ approver_ids: first.approverIds }), transfers: first.transfers }, { ...entry, fromUserId: 9, toUserId: 12, toName: "丙" });
  assert.deepEqual(second.approverIds, [12, 7]);
  assert.equal(second.transfers.length, 2);
  assert.equal(second.transfers[0].fromName, "甲");
  assert.throws(() => applyTransfer(node(), { ...entry, fromUserId: 99 }), (e) => e.error === "transfer_slot_invalid");
});

test("transferStamp always advances at least +1ms", () => {
  const now = Date.parse(V);
  assert.equal(transferStamp({ updated_at: V }, now), "2026-11-15T10:00:00.001Z");
  assert.equal(transferStamp({ updated_at: V }, now + 5000), "2026-11-15T10:00:05.000Z");
  assert.equal(transferStamp({}, now), new Date(now).toISOString());
});

test("transferNotification matches original current/future wording", () => {
  assert.equal(
    transferNotification({ nodeName: "负责人审批", fromName: "甲", toName: "乙", current: true, reason: "出差" }),
    "节点“负责人审批”已从甲转交乙。当前待审。原因：出差",
  );
  assert.equal(
    transferNotification({ nodeName: "财务复核", fromName: "甲", toName: "乙", current: false, reason: "调岗" }),
    "节点“财务复核”已从甲转交乙。后续节点，尚未轮到处理。原因：调岗",
  );
});

test("shapeTransferPeople filters eligibility and excludes applicant plus current group", () => {
  const users = [
    { id: 3, name: "申请人", status: "active", dept_id: 1 },
    { id: 5, name: "原审批人", status: "active", dept_id: 1 },
    { id: 7, name: "同组成员", status: "active", dept_id: 2 },
    { id: 9, name: "可接收", status: "active", dept_id: 1 },
    { id: 10, name: "停用", status: "disabled", dept_id: 1 },
    { id: 11, name: "无部门", status: "active", dept_id: null },
  ];
  const people = shapeTransferPeople({ users, validDeptIds: depts, applicantId: 3, excludeIds: [5, 7] });
  assert.deepEqual(people, [{ id: 9, name: "可接收" }, { id: 11, name: "无部门" }]);
});

test("nodeParticipantIds includes historical transfer parties for read-back access", () => {
  const n = node({ approver_ids: [9], transfers: [{ fromUserId: 5, toUserId: 9 }, { fromUserId: 7, toUserId: 5 }] });
  assert.deepEqual([...nodeParticipantIds(n)].sort((a, b) => a - b), [5, 7, 9]);
  assert.deepEqual([...nodeParticipantIds(node())], [5]);
});