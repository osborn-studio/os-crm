import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAllocationInput, recipientEligible, allocationVersionOk, validateAllocationPlan, allocationStamp, shapeAllocationHistory,
} from "../server/allocation.mjs";

const rec = (id, v = "2026-11-15T10:00:00.000Z") => ({ id, expectedUpdatedAt: v });
const body = (over = {}) => ({ records: [rec(1)], userId: 9, reason: "区域调整", ...over });

test("parseAllocationInput accepts a valid preview body and rejects extra fields", () => {
  const p = parseAllocationInput(body(), false);
  assert.equal(p.records.length, 1);
  assert.equal(p.target, 9);
  assert.equal(p.reason, "区域调整");
  assert.throws(() => parseAllocationInput(body({ extra: 1 }), false), (e) => e.error === "invalid_allocation_fields");
  assert.throws(() => parseAllocationInput(body({ records: [rec(1), { id: 2, expectedUpdatedAt: "2026-11-15T10:00:00.000Z", x: 1 }] }), false), (e) => e.error === "invalid_allocation_fields");
});

test("parseAllocationInput enforces batch size 1..50, unique ids, reason and requestKey", () => {
  assert.throws(() => parseAllocationInput(body({ records: [] }), false), (e) => e.error === "allocation_batch_size");
  const tooMany = Array.from({ length: 51 }, (_, i) => rec(i + 1));
  assert.throws(() => parseAllocationInput(body({ records: tooMany }), false), (e) => e.error === "allocation_batch_size");
  assert.throws(() => parseAllocationInput(body({ records: [rec(1), rec(1)] }), false), (e) => e.error === "allocation_duplicate_ids");
  assert.throws(() => parseAllocationInput(body({ reason: "  " }), false), (e) => e.error === "allocation_reason_required");
  assert.throws(() => parseAllocationInput(body({ reason: "x".repeat(501) }), false), (e) => e.error === "allocation_reason_required");
  assert.throws(() => parseAllocationInput(body(), true), (e) => e.error === "allocation_request_key_required");
  assert.throws(() => parseAllocationInput(body({ requestKey: "bad key!" }), true), (e) => e.error === "allocation_request_key_required");
  const ok = parseAllocationInput(body({ requestKey: "alloc-123_ABC" }), true);
  assert.equal(ok.requestKey, "alloc-123_ABC");
  assert.throws(() => parseAllocationInput(body({ records: [rec(0)] }), false), (e) => e.error === "invalid_allocation_fields");
  assert.throws(() => parseAllocationInput(body({ records: [{ id: 1, expectedUpdatedAt: "not-a-date" }] }), false), (e) => e.error === "invalid_allocation_fields");
});

test("recipientEligible requires active member with an existing department", () => {
  const depts = new Set([3, 5]);
  assert.equal(recipientEligible({ status: "active", role: "member", dept_id: 3 }, depts), true);
  assert.equal(recipientEligible({ status: "disabled", role: "member", dept_id: 3 }, depts), false);
  assert.equal(recipientEligible({ status: "active", role: "admin", dept_id: 3 }, depts), false);
  assert.equal(recipientEligible({ status: "active", role: "member", dept_id: null }, depts), false);
  assert.equal(recipientEligible({ status: "active", role: "member", dept_id: 7 }, depts), false);
  assert.equal(recipientEligible(null, depts), false);
});

test("allocationVersionOk compares instants and rejects stale or invalid versions", () => {
  const row = { updated_at: "2026-11-15T10:00:00.000Z" };
  assert.equal(allocationVersionOk(row, "2026-11-15T10:00:00.000Z"), true);
  assert.equal(allocationVersionOk(row, "2026-11-15T10:00:00.001Z"), false);
  assert.equal(allocationVersionOk(row, ""), false);
  assert.equal(allocationVersionOk({}, "2026-11-15T10:00:00.000Z"), false);
});

const target = { id: 9, name: "销售甲", status: "active", role: "member", dept_id: 3 };
const plan = (over = {}) => ({
  records: [rec(1)],
  customers: new Map([[1, { id: 1, name: "客户A", owner_id: 2, pool_type: "private", updated_at: "2026-11-15T10:00:00.000Z" }]]),
  related: new Map([[1, { opportunities: 0, contracts: 0, orders: 0, projects: 0, leads: 0 }]]),
  target,
  targetEligible: true,
  ...over,
});

test("validateAllocationPlan returns items for a clean batch", () => {
  const items = validateAllocationPlan(plan());
  assert.deepEqual(items, [{ id: 1, name: "客户A", fromUserId: 2, toUserId: 9, toName: "销售甲" }]);
});

test("validateAllocationPlan blocks missing customer, stale version, related business, ineligible target, already owned", () => {
  assert.throws(() => validateAllocationPlan(plan({ customers: new Map() })), (e) => e.error === "allocation_customer_not_found" && e.status === 404);
  assert.throws(() => validateAllocationPlan(plan({ records: [rec(1, "2026-11-15T09:59:59.000Z")] })), (e) => e.error === "allocation_version_conflict" && e.status === 409);
  for (const key of ["opportunities", "contracts", "orders", "projects", "leads"]) {
    const related = new Map([[1, { opportunities: 0, contracts: 0, orders: 0, projects: 0, leads: 0, [key]: 1 }]]);
    assert.throws(() => validateAllocationPlan(plan({ related })), (e) => e.error === "allocation_related_business" && e.status === 409);
  }
  assert.throws(() => validateAllocationPlan(plan({ targetEligible: false })), (e) => e.error === "allocation_recipient_invalid");
  assert.throws(() => validateAllocationPlan(plan({ target: null, targetEligible: false })), (e) => e.error === "allocation_recipient_invalid");
  const owned = new Map([[1, { id: 1, name: "客户A", owner_id: 9, pool_type: "private", updated_at: "2026-11-15T10:00:00.000Z" }]]);
  assert.throws(() => validateAllocationPlan(plan({ customers: owned })), (e) => e.error === "allocation_already_owned" && e.status === 409);
  // 公海客户即使 owner_id 相同也允许分配（领取语义）
  const publicRow = new Map([[1, { id: 1, name: "客户A", owner_id: 9, pool_type: "public", updated_at: "2026-11-15T10:00:00.000Z" }]]);
  assert.equal(validateAllocationPlan(plan({ customers: publicRow })).length, 1);
});

test("validateAllocationPlan fails the whole batch when any record is invalid", () => {
  const p = plan({
    records: [rec(1), rec(2)],
    customers: new Map([
      [1, { id: 1, name: "客户A", owner_id: 2, pool_type: "private", updated_at: "2026-11-15T10:00:00.000Z" }],
      [2, { id: 2, name: "客户B", owner_id: 2, pool_type: "private", updated_at: "2026-11-15T10:00:00.000Z" }],
    ]),
    related: new Map([[1, { opportunities: 0, contracts: 0, orders: 0, projects: 0, leads: 0 }], [2, { opportunities: 1, contracts: 0, orders: 0, projects: 0, leads: 0 }]]),
  });
  assert.throws(() => validateAllocationPlan(p), (e) => e.error === "allocation_related_business");
});

test("allocationStamp always moves the version forward and sets 30-day protection", () => {
  const now = Date.parse("2026-11-15T10:00:00.000Z");
  const same = allocationStamp({ updated_at: new Date(now).toISOString() }, now);
  assert.equal(Date.parse(same.stamp), now + 1);
  assert.equal(Date.parse(same.protectUntil), now + 30 * 86400_000);
  const future = allocationStamp({ updated_at: new Date(now + 5000).toISOString() }, now);
  assert.equal(Date.parse(future.stamp), now + 5001);
});

test("shapeAllocationHistory hides reason when any customer is no longer visible", () => {
  const rows = [
    { id: 11, user_id: 1, created_at: "2026-11-15T10:00:00.000Z", detail: { reason: "区域调整", items: [{ id: 1, name: "客户A", toName: "销售甲" }, { id: 2, name: "客户B", toName: "销售甲" }] } },
    { id: 10, user_id: 1, created_at: "2026-11-15T09:00:00.000Z", detail: { reason: "离职交接", items: [{ id: 3, name: "客户C", toName: "销售乙" }] } },
    { id: 9, user_id: 1, created_at: "2026-11-15T08:00:00.000Z", detail: { items: [] } },
  ];
  const out = shapeAllocationHistory(rows, new Set([1, 3]));
  assert.equal(out.length, 2);
  assert.equal(out[0].reason, "部分客户已不在当前可见范围，历史原因隐藏");
  assert.deepEqual(out[0].items, [{ id: 1, name: "客户A", toName: "销售甲" }]);
  assert.equal(out[1].reason, "离职交接");
  assert.equal(shapeAllocationHistory(rows, new Set()).length, 0);
});