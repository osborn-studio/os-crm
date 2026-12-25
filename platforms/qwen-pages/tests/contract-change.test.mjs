import assert from "node:assert/strict";
import test from "node:test";
import {
  changePatch, contractSnapshot, proposedSnapshot, changeEligible, splitTaxCents,
  changeApplyPlan, customerContractTotals, parseChangeInput, flowFormFields,
  validateChangeFlow, validateChangeForm, changeImpact, shapeChangeHistory,
} from "../server/contract-change.mjs";

const V = "2026-11-15T10:00:00.000Z";
const contract = (over = {}) => ({
  id: 21, code: "HT-2026-001", customer_id: 1, amount_cents: 1000000, tax_rate: 13,
  start_date: "2026-01-01", end_date: "2026-12-31", payment_terms: "验收后30天",
  status: "signed", total_received_cents: 0, total_invoiced_cents: 0, updated_at: V, ...over,
});
const plan = (over = {}) => ({
  id: 31, contract_id: 21, planned_amount_cents: 1000000, received_amount_cents: 0,
  invoice_id: null, status: "planned", ...over,
});
const downstream = { orders: 0, projects: 0, invoices: 0, allocations: 0 };
const flow = (over = {}) => ({
  id: 5, name: "合同变更/终止", biz_type: "contract_change", status: "active",
  nodes: [{ name: "财务审批", mode: "any", approverIds: [9] }], form_fields: [], ...over,
});

test("changePatch amount validates positive decimal text and optional taxRate 0..100", () => {
  assert.deepEqual(changePatch("amount", { amount: "12000.50" }), { amountCents: 1200050 });
  assert.deepEqual(changePatch("amount", { amount: "0.01", taxRate: "6" }), { amountCents: 1, taxRate: 6 });
  assert.deepEqual(changePatch("amount", { amount: "100", taxRate: "0" }), { amountCents: 10000, taxRate: 0 });
  assert.deepEqual(changePatch("amount", { amount: "100", taxRate: "100" }), { amountCents: 10000, taxRate: 100 });
  for (const bad of ["0", "0.00", "-5", "1.234", "abc", "", "12345678901234"]) {
    assert.throws(() => changePatch("amount", { amount: bad }), (e) => e.error === "change_amount_invalid");
  }
  assert.throws(() => changePatch("amount", { amount: 100 }), (e) => e.error === "change_amount_invalid");
  assert.throws(() => changePatch("amount", { amount: "100", taxRate: "100.01" }), (e) => e.error === "change_tax_rate_invalid");
  assert.throws(() => changePatch("amount", { amount: "100", taxRate: "101" }), (e) => e.error === "change_tax_rate_invalid");
  assert.throws(() => changePatch("amount", { amount: "100", status: "terminated" }), (e) => e.error === "change_type_invalid");
  assert.throws(() => changePatch("unknown", {}), (e) => e.error === "change_type_invalid");
});

test("changePatch schedule/terms/terminate follow original field whitelist", () => {
  assert.deepEqual(changePatch("schedule", { startDate: "2026-02-01", endDate: null }), { startDate: "2026-02-01", endDate: null });
  assert.throws(() => changePatch("schedule", {}), (e) => e.error === "change_schedule_empty");
  assert.throws(() => changePatch("schedule", { startDate: "2026-02-30" }), (e) => e.error === "change_date_invalid");
  assert.throws(() => changePatch("schedule", { startDate: "0999-01-01" }), (e) => e.error === "change_date_invalid");
  assert.throws(() => changePatch("schedule", { startDate: 20260201 }), (e) => e.error === "change_date_invalid");
  assert.deepEqual(changePatch("terms", { paymentTerms: " 预付50% " }), { paymentTerms: "预付50%" });
  assert.throws(() => changePatch("terms", { paymentTerms: "" }), (e) => e.error === "change_terms_invalid");
  assert.throws(() => changePatch("terms", { paymentTerms: "x".repeat(201) }), (e) => e.error === "change_terms_invalid");
  assert.deepEqual(changePatch("terminate", {}), { status: "terminated" });
  assert.throws(() => changePatch("terminate", { amount: "1" }), (e) => e.error === "change_type_invalid");
});

test("contractSnapshot and proposedSnapshot are server-fixed comparisons", () => {
  const before = contractSnapshot(contract());
  assert.deepEqual(before, {
    amount: "10000.00", taxRate: "13", startDate: "2026-01-01", endDate: "2026-12-31",
    paymentTerms: "验收后30天", status: "signed", updatedAt: V,
  });
  assert.equal(contractSnapshot(contract({ tax_rate: null })).taxRate, "13");
  const proposed = proposedSnapshot(before, changePatch("amount", { amount: "12000.50", taxRate: "6" }));
  assert.equal(proposed.amount, "12000.50");
  assert.equal(proposed.taxRate, "6");
  assert.equal(proposed.status, "signed");
  const terminated = proposedSnapshot(before, changePatch("terminate", {}));
  assert.equal(terminated.status, "terminated");
  assert.equal(terminated.amount, "10000.00");
});

test("changeEligible enforces signed status, no downstream execution and one unexecuted plan", () => {
  const base = { contract: contract(), downstream, plans: [plan()] };
  assert.equal(changeEligible(base), true);
  for (const status of ["draft", "completed", "terminated"]) {
    assert.throws(() => changeEligible({ ...base, contract: contract({ status }) }), (e) => e.status === 400 && e.error === "change_not_signed");
  }
  for (const key of ["orders", "projects", "invoices", "allocations"]) {
    assert.throws(() => changeEligible({ ...base, downstream: { ...downstream, [key]: 1 } }), (e) => e.status === 409 && e.error === "change_downstream_exists");
  }
  assert.throws(() => changeEligible({ ...base, contract: contract({ total_received_cents: 1 }) }), (e) => e.error === "change_downstream_exists");
  assert.throws(() => changeEligible({ ...base, contract: contract({ total_invoiced_cents: 1 }) }), (e) => e.error === "change_downstream_exists");
  assert.throws(() => changeEligible({ ...base, plans: [] }), (e) => e.error === "change_plan_executed");
  assert.throws(() => changeEligible({ ...base, plans: [plan(), plan({ id: 32 })] }), (e) => e.error === "change_plan_executed");
  assert.throws(() => changeEligible({ ...base, plans: [plan({ received_amount_cents: 1 })] }), (e) => e.error === "change_plan_executed");
  assert.throws(() => changeEligible({ ...base, plans: [plan({ invoice_id: 7 })] }), (e) => e.error === "change_plan_executed");
  assert.throws(() => changeEligible({ ...base, plans: [plan({ planned_amount_cents: 999 })] }), (e) => e.error === "change_plan_executed");
});

test("splitTaxCents matches Decimal HALF-up division including large amounts", () => {
  assert.deepEqual(splitTaxCents(10000, 13), { exclCents: 8850, taxCents: 1150 }); // 100/1.13=88.4955…→88.50
  assert.deepEqual(splitTaxCents(10000, 0), { exclCents: 10000, taxCents: 0 });
  assert.deepEqual(splitTaxCents(1, 13), { exclCents: 1, taxCents: 0 });
  assert.deepEqual(splitTaxCents(113, 13), { exclCents: 100, taxCents: 13 });
  const big = splitTaxCents(999999999999999, 13);
  assert.equal(big.exclCents + big.taxCents, 999999999999999);
  assert.equal(big.exclCents, 884955752212388); // 精确 HALF_UP，避免浮点误差
  assert.deepEqual(splitTaxCents(10000, 6.5), { exclCents: 9390, taxCents: 610 }); // 100/1.065=93.896…→93.90
});

test("changeApplyPlan recalculates tax, outstanding and the single payment plan", () => {
  const { contractPatch, planPatch } = changeApplyPlan(contract(), changePatch("amount", { amount: "12000.50", taxRate: "6" }));
  assert.equal(contractPatch.amount_cents, 1200050);
  assert.equal(contractPatch.tax_rate, 6);
  assert.equal(contractPatch.amount_excl_tax_cents + contractPatch.tax_amount_cents, 1200050);
  assert.equal(contractPatch.total_outstanding_cents, 1200050);
  assert.deepEqual(planPatch, { planned_amount_cents: 1200050, outstanding_amount_cents: 1200050 });
  const term = changeApplyPlan(contract(), changePatch("terminate", {}));
  assert.equal(term.contractPatch.status, "terminated");
  assert.equal(term.contractPatch.total_outstanding_cents, 0);
  assert.equal(term.contractPatch.amount_cents, 1000000); // 保留历史原金额
  assert.deepEqual(term.planPatch, { status: "cancelled", outstanding_amount_cents: 0 });
  const sched = changeApplyPlan(contract(), changePatch("schedule", { endDate: null }));
  assert.equal(sched.contractPatch.end_date, null);
  assert.equal(sched.contractPatch.amount_cents, 1000000);
});

test("customerContractTotals sums effective contracts and caps overflow", () => {
  const rows = [contract(), contract({ id: 22, amount_cents: 500, status: "completed" }), contract({ id: 23, status: "draft" }), contract({ id: 24, status: "terminated" })];
  assert.deepEqual(customerContractTotals(rows), { amountCents: 1000500, count: 2, isTrading: true });
  assert.deepEqual(customerContractTotals([contract({ status: "terminated" })]), { amountCents: 0, count: 0, isTrading: false });
  assert.throws(() => customerContractTotals([contract({ amount_cents: 999999999999999 }), contract({ id: 2, amount_cents: 1 })]),
    (e) => e.error === "change_customer_total_overflow");
});

test("parseChangeInput enforces whitelist, requestKey, version and reason bounds", () => {
  const preview = parseChangeInput({ contractId: 21, changeType: "amount", data: { amount: "100" } }, false);
  assert.equal(preview.contractId, 21);
  assert.deepEqual(preview.patch, { amountCents: 10000 });
  assert.throws(() => parseChangeInput({ contractId: 21, changeType: "amount", data: { amount: "100" }, reason: "x" }, false), (e) => e.error === "invalid_change_fields");
  assert.throws(() => parseChangeInput({ contractId: 0, changeType: "amount", data: { amount: "100" } }, false), (e) => e.error === "invalid_change_fields");
  const writeBody = { contractId: 21, changeType: "terminate", data: {}, requestKey: "chg-123_ABC", expectedUpdatedAt: V, reason: "双方协商终止", form: {} };
  const ok = parseChangeInput(writeBody, true);
  assert.equal(ok.requestKey, "chg-123_ABC");
  assert.equal(ok.reason, "双方协商终止");
  assert.throws(() => parseChangeInput({ ...writeBody, requestKey: "bad key!" }, true), (e) => e.error === "change_request_key_required");
  assert.throws(() => parseChangeInput({ ...writeBody, expectedUpdatedAt: "nope" }, true), (e) => e.error === "invalid_change_fields");
  assert.throws(() => parseChangeInput({ ...writeBody, reason: " " }, true), (e) => e.error === "change_reason_required");
  assert.throws(() => parseChangeInput({ ...writeBody, reason: "x".repeat(3001) }, true), (e) => e.error === "change_reason_required");
  assert.equal(parseChangeInput({ ...writeBody, reason: "x".repeat(3000) }, true).reason.length, 3000);
  assert.throws(() => parseChangeInput({ ...writeBody, form: [] }, true), (e) => e.error === "change_form_invalid");
});

test("flowFormFields normalizes designer fields and rejects reserved codes", () => {
  const fields = flowFormFields(flow({ form_fields: [{ key: "voucherNo", label: "凭据编号", type: "text", required: true }] }));
  assert.deepEqual(fields, [{ key: "voucherNo", label: "凭据编号", type: "text", required: true }]);
  assert.deepEqual(flowFormFields(flow()), []);
  assert.throws(() => flowFormFields(flow({ form_fields: [{ key: "amount", label: "金额", type: "number", required: true }] })), (e) => e.error === "change_form_field_reserved");
  assert.throws(() => flowFormFields(flow({ form_fields: [{ key: "evidence", label: "证据", type: "text", required: false }] })), (e) => e.error === "change_form_field_reserved");
  assert.throws(() => flowFormFields(flow({ form_fields: [{ key: "1bad", label: "x", type: "text", required: true }] })), (e) => e.error === "change_form_field_invalid");
  assert.throws(() => flowFormFields(flow({ form_fields: [{ key: "ok", label: "x", type: "bool", required: true }] })), (e) => e.error === "change_form_field_invalid");
});

test("validateChangeFlow requires published contract_change flow without self approval", () => {
  assert.equal(validateChangeFlow({ flow: flow(), applicantId: 5 }), true);
  assert.throws(() => validateChangeFlow({ flow: null, applicantId: 5 }), (e) => e.status === 409 && e.error === "change_flow_required");
  assert.throws(() => validateChangeFlow({ flow: flow({ status: "disabled" }), applicantId: 5 }), (e) => e.error === "change_flow_required");
  assert.throws(() => validateChangeFlow({ flow: flow({ biz_type: "contract" }), applicantId: 5 }), (e) => e.error === "change_flow_required");
  assert.throws(() => validateChangeFlow({ flow: flow({ nodes: [] }), applicantId: 5 }), (e) => e.error === "change_flow_required");
  assert.throws(() => validateChangeFlow({ flow: flow(), applicantId: 9 }), (e) => e.status === 400 && e.error === "change_self_approval");
});

test("validateChangeForm checks whitelist, required and typed values", () => {
  const fields = [
    { key: "voucherNo", label: "凭据编号", type: "text", required: true },
    { key: "extraAmount", label: "补充金额", type: "number", required: false },
    { key: "signDate", label: "签署日期", type: "date", required: false },
  ];
  assert.deepEqual(validateChangeForm({ voucherNo: "PZ-1", extraAmount: "12.5", signDate: "2026-11-15" }, fields),
    { voucherNo: "PZ-1", extraAmount: 12.5, signDate: "2026-11-15" });
  assert.deepEqual(validateChangeForm({ voucherNo: "PZ-1" }, fields), { voucherNo: "PZ-1" });
  assert.throws(() => validateChangeForm({}, fields), (e) => e.error === "change_form_invalid");
  assert.throws(() => validateChangeForm({ voucherNo: "PZ-1", unknown: "x" }, fields), (e) => e.error === "change_form_invalid");
  assert.throws(() => validateChangeForm({ voucherNo: "PZ-1", extraAmount: "abc" }, fields), (e) => e.error === "change_form_invalid");
  assert.throws(() => validateChangeForm({ voucherNo: "PZ-1", signDate: "2026-13-01" }, fields), (e) => e.error === "change_form_invalid");
});

test("changeImpact and shapeChangeHistory project original semantics", () => {
  assert.match(changeImpact("terminate"), /终止合同/);
  assert.match(changeImpact("amount"), /回款计划/);
  const rows = [{
    id: 1, change_type: "amount", status: "approved", reason: "改价",
    before_value: { amount: "100.00" }, after_value: { amount: "120.00" }, form: {},
    approval_id: 8, requested_by: 5, approved_by: 9, created_at: V,
  }];
  const shaped = shapeChangeHistory(rows, new Map([[5, "测试用户甲"], [9, "财务"]]));
  assert.equal(shaped[0].requestedBy, "测试用户甲");
  assert.equal(shaped[0].approvedBy, "财务");
  assert.equal(shaped[0].changeType, "amount");
  assert.deepEqual(shaped[0].after, { amount: "120.00" });
  assert.equal(shapeChangeHistory([{ ...rows[0], approved_by: null }], new Map())[0].approvedBy, null);
});