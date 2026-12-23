import assert from "node:assert/strict";
import test from "node:test";
import {
  parseHandoverInput, handoverDigest, handoverCounts, validateHandoverPlan, handoverAlreadyOwner,
  recipientEligible, allocationVersionOk, allocationStamp,
} from "../server/handover.mjs";

const V = "2026-11-15T10:00:00.000Z";
const digest64 = "a".repeat(64);
const commitBody = (over = {}) => ({
  requestKey: "handover-123_ABC", expectedUpdatedAt: V, digest: digest64, userId: 9, reason: "离职交接", ...over,
});
const customer = (over = {}) => ({ id: 1, name: "示例企业网络", owner_id: 5, pool_type: "private", updated_at: V, protect_until: null, ...over });
const target = (over = {}) => ({ id: 9, name: "接收销售", role: "member", status: "active", dept_id: 3, ...over });
const graph = (over = {}) => ({
  opportunities: [{ id: 11, owner_id: 5, updated_at: V }],
  contracts: [{ id: 21, owner_id: 5, status: "signed", updated_at: V }],
  orders: [{ id: 31, owner_id: 5, status: "confirmed", updated_at: V }],
  projects: [{ id: 41, manager_id: 7, status: "active", updated_at: V }],
  leads: [{ id: 51, owner_id: 5, updated_at: V }],
  actions: [{ id: 61, updated_at: V }],
  ...over,
});

test("parseHandoverInput preview accepts only userId and rejects extra or invalid fields", () => {
  assert.deepEqual(parseHandoverInput({ userId: 9 }, false), { target: 9 });
  assert.throws(() => parseHandoverInput({ userId: 9, reason: "x" }, false), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput({ userId: 0 }, false), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput({ userId: 1.5 }, false), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput(null, false), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput([], false), (e) => e.error === "invalid_handover_fields");
});

test("parseHandoverInput commit enforces requestKey, version, digest and reason 1..1000", () => {
  const ok = parseHandoverInput(commitBody(), true);
  assert.equal(ok.target, 9);
  assert.equal(ok.requestKey, "handover-123_ABC");
  assert.equal(ok.reason, "离职交接");
  assert.throws(() => parseHandoverInput(commitBody({ requestKey: "bad key!" }), true), (e) => e.error === "handover_request_key_required");
  assert.throws(() => parseHandoverInput(commitBody({ requestKey: "" }), true), (e) => e.error === "handover_request_key_required");
  assert.throws(() => parseHandoverInput(commitBody({ expectedUpdatedAt: "not-a-date" }), true), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput(commitBody({ digest: "xyz" }), true), (e) => e.error === "invalid_handover_fields");
  assert.throws(() => parseHandoverInput(commitBody({ reason: "  " }), true), (e) => e.error === "handover_reason_required");
  assert.throws(() => parseHandoverInput(commitBody({ reason: "x".repeat(1001) }), true), (e) => e.error === "handover_reason_required");
  assert.equal(parseHandoverInput(commitBody({ reason: "x".repeat(1000) }), true).reason.length, 1000);
});

test("validateHandoverPlan checks customer, recipient eligibility and pending approvals", () => {
  const depts = new Set([3]);
  const base = { customer: customer(), target: target(), targetEligible: true, pendingApprovalCount: 0 };
  assert.equal(validateHandoverPlan(base), true);
  assert.throws(() => validateHandoverPlan({ ...base, customer: null }), (e) => e.status === 404 && e.error === "handover_customer_not_found");
  assert.throws(() => validateHandoverPlan({ ...base, target: null }), (e) => e.error === "handover_recipient_invalid");
  assert.throws(() => validateHandoverPlan({ ...base, targetEligible: false }), (e) => e.error === "handover_recipient_invalid");
  assert.throws(() => validateHandoverPlan({ ...base, pendingApprovalCount: 1 }), (e) => e.status === 409 && e.error === "handover_pending_approval");
  assert.equal(recipientEligible(target(), depts), true);
  assert.equal(recipientEligible(target({ status: "disabled" }), depts), false);
  assert.equal(recipientEligible(target({ role: "admin" }), depts), false);
  assert.equal(recipientEligible(target({ dept_id: null }), depts), false);
});

test("handoverCounts reports every related bucket including projects and open actions", () => {
  assert.deepEqual(handoverCounts(graph()), { opportunities: 1, contracts: 1, orders: 1, projects: 1, leads: 1, actions: 1 });
  assert.deepEqual(handoverCounts(graph({ opportunities: [], contracts: [], orders: [], projects: [], leads: [], actions: [] })),
    { opportunities: 0, contracts: 0, orders: 0, projects: 0, leads: 0, actions: 0 });
});

test("handoverDigest is order-independent and covers version, owner, pool, target and graph", () => {
  const c = customer(), t = target();
  const g = graph();
  const shuffled = graph({
    opportunities: g.opportunities.slice().reverse(),
    contracts: g.contracts.slice().reverse(),
  });
  const d1 = handoverDigest({ customer: c, target: t, graph: g });
  assert.match(d1, /^[0-9a-f]{64}$/);
  assert.equal(handoverDigest({ customer: c, target: t, graph: shuffled }), d1);
  assert.notEqual(handoverDigest({ customer: customer({ updated_at: "2026-11-15T10:00:00.001Z" }), target: t, graph: g }), d1);
  assert.notEqual(handoverDigest({ customer: customer({ owner_id: 6 }), target: t, graph: g }), d1);
  assert.notEqual(handoverDigest({ customer: customer({ pool_type: "public" }), target: t, graph: g }), d1);
  assert.notEqual(handoverDigest({ customer: c, target: target({ dept_id: 4 }), graph: g }), d1);
  assert.notEqual(handoverDigest({ customer: c, target: t, graph: graph({ contracts: [{ id: 21, owner_id: 5, status: "signed", updated_at: "2026-11-15T11:00:00.000Z" }] }) }), d1);
  assert.notEqual(handoverDigest({ customer: c, target: t, graph: graph({ actions: [] }) }), d1);
});

test("handoverAlreadyOwner only blocks when the recipient already owns the customer", () => {
  assert.equal(handoverAlreadyOwner(customer(), target()), false);
  assert.equal(handoverAlreadyOwner(customer({ owner_id: 9 }), target()), true);
  assert.equal(handoverAlreadyOwner(customer({ owner_id: null }), target()), false);
});

test("handover version guard and stamp advance at least +1ms with 30-day protection", () => {
  const row = customer();
  assert.equal(allocationVersionOk(row, V), true);
  assert.equal(allocationVersionOk(row, "2026-11-15T10:00:00.001Z"), false);
  const now = Date.parse("2026-11-15T09:00:00.000Z"); // 早于当前版本：版本仍须前进
  const { protectUntil, stamp } = allocationStamp(row, now);
  assert.equal(Date.parse(stamp), Date.parse(V) + 1);
  assert.equal(Date.parse(protectUntil), now + 30 * 86400_000);
  const later = allocationStamp(row, Date.parse("2026-11-16T00:00:00.000Z"));
  assert.equal(Date.parse(later.stamp), Date.parse("2026-11-16T00:00:00.000Z"));
});