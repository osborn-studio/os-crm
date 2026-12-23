// 合同变更/终止（对齐原 CODEX 版 contract.change.* 契约与 contract-change-policy）。
// 纯函数：入参校验 / 变更补丁 / 前后快照 / 资格校验 / 税额拆分 / 审批表单校验。
// 云端映射：金额以「分」整数（原版 Decimal 元）；原版 signed/executing 可变更 → 云端 signed；
// 原版 sales(contract:create) 发起 → 云端合同负责人或 admin；仅 admin 可配置审批流。
// 无跨表事务：批准回调的逐行更新+补偿回滚在 server.mjs，本模块只产出确定性计划。

export const CHANGE_TYPES = ["amount", "schedule", "terms", "terminate"];
export const CHANGE_TYPE_NAMES = { amount: "金额/税率", schedule: "日期", terms: "付款条款", terminate: "终止" };
// 原版：系统保留的审批金额与证据字段不能作为自定义字段编码
export const RESERVED_FORM_KEYS = ["amount", "evidence"];
export const CHANGE_REASON_MAX = 3000;
export const CUSTOMER_TOTAL_CAP_CENTS = 999999999999999; // 原版 9999999999999.99 元

function fail(status, error) {
  return Object.assign(new Error(error), { status, error });
}

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// 元文本 → 分（精确整数，拒绝浮点误差）。调用前先过格式校验。
function yuanTextToCents(text) {
  const [int, dec = ""] = String(text).split(".");
  return Number(int) * 100 + Number((dec + "00").slice(0, 2));
}

const isValidDateText = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number(value.slice(0, 4)) >= 1000 && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

// 变更补丁（对齐原版 changePatch）：类型白名单 + 字段白名单 + 逐字段校验。
// 返回云端列语义补丁 {amountCents?, taxRate?, startDate?, endDate?, paymentTerms?, status?}。
export function changePatch(type, input) {
  const allowed = {
    amount: ["amount", "taxRate"],
    schedule: ["startDate", "endDate"],
    terms: ["paymentTerms"],
    terminate: [],
  };
  if (!Object.hasOwn(allowed, type) || !isPlainObject(input) ||
    Object.keys(input).some((k) => !allowed[type].includes(k))) {
    throw fail(400, "change_type_invalid");
  }
  const patch = {};
  if (type === "amount") {
    if (typeof input.amount !== "string" || !/^\d{1,13}(\.\d{1,2})?$/.test(input.amount) ||
      yuanTextToCents(input.amount) <= 0) {
      throw fail(400, "change_amount_invalid");
    }
    patch.amountCents = yuanTextToCents(input.amount);
    if (input.taxRate !== undefined) {
      if (typeof input.taxRate !== "string" || !/^\d{1,3}(\.\d{1,2})?$/.test(input.taxRate) ||
        Number(input.taxRate) > 100) {
        throw fail(400, "change_tax_rate_invalid");
      }
      patch.taxRate = Number(input.taxRate);
    }
  }
  if (type === "terms") {
    const terms = typeof input.paymentTerms === "string" ? input.paymentTerms.trim() : "";
    if (!terms || terms.length > 200) throw fail(400, "change_terms_invalid");
    patch.paymentTerms = terms;
  }
  if (type === "schedule") {
    if (!Object.keys(input).length) throw fail(400, "change_schedule_empty");
    for (const key of ["startDate", "endDate"]) {
      if (key in input) {
        const value = input[key];
        if (value !== null && !isValidDateText(value)) throw fail(400, "change_date_invalid");
        patch[key] = value;
      }
    }
  }
  if (type === "terminate") patch.status = "terminated";
  return patch;
}

// 合同快照（对齐原版 contractSnapshot；金额分→元文本，税率默认13）。
export function contractSnapshot(c) {
  return {
    amount: (Number(c.amount_cents) / 100).toFixed(2),
    taxRate: String(Number(c.tax_rate ?? 13)),
    startDate: c.start_date ?? null,
    endDate: c.end_date ?? null,
    paymentTerms: c.payment_terms ?? "",
    status: c.status,
    updatedAt: c.updated_at,
  };
}

// 预览用「变更后」完整快照：服务端固定，申请人不能用自填表单伪造。
export function proposedSnapshot(before, patch) {
  const out = { ...before };
  if (patch.amountCents !== undefined) out.amount = (patch.amountCents / 100).toFixed(2);
  if (patch.taxRate !== undefined) out.taxRate = String(patch.taxRate);
  if (patch.startDate !== undefined) out.startDate = patch.startDate;
  if (patch.endDate !== undefined) out.endDate = patch.endDate;
  if (patch.paymentTerms !== undefined) out.paymentTerms = patch.paymentTerms;
  if (patch.status !== undefined) out.status = patch.status;
  return out;
}

// 资格校验（对齐原版 changeEligible；preview 与批准回调共用）。
// downstream = {orders, projects, invoices, allocations} 计数；plans = 未取消回款计划行。
export function changeEligible({ contract, downstream, plans }) {
  if (contract.status !== "signed") throw fail(400, "change_not_signed");
  if (downstream.orders > 0 || downstream.projects > 0 || downstream.invoices > 0 ||
    downstream.allocations > 0 || Number(contract.total_received_cents) > 0 ||
    Number(contract.total_invoiced_cents) > 0) {
    throw fail(409, "change_downstream_exists");
  }
  if (plans.length !== 1 || Number(plans[0].received_amount_cents) > 0 ||
    plans[0].invoice_id != null || Number(plans[0].planned_amount_cents) !== Number(contract.amount_cents)) {
    throw fail(409, "change_plan_executed");
  }
  return true;
}

// 价税拆分（对齐原版 amount / (1 + rate/100) 两位小数 HALF_UP）：BigInt 精确半分位。
// excl = amountCents * 10000 / (10000 + rate*100)，四舍五入到分。
export function splitTaxCents(amountCents, taxRate) {
  const amount = BigInt(Math.round(Number(amountCents)));
  const bp = BigInt(Math.round(Number(taxRate) * 100));
  const den = 10000n + bp;
  const num = amount * 10000n;
  const excl = (num * 2n + den) / (2n * den);
  return { exclCents: Number(excl), taxCents: Number(amount - excl) };
}

// 批准回调的确定性写入计划：合同补丁 + 唯一未执行回款计划补丁。
export function changeApplyPlan(contract, patch) {
  const amountCents = patch.amountCents ?? Number(contract.amount_cents);
  const taxRate = patch.taxRate ?? Number(contract.tax_rate ?? 13);
  const { exclCents, taxCents } = splitTaxCents(amountCents, taxRate);
  const terminated = patch.status === "terminated";
  const contractPatch = {
    amount_cents: amountCents,
    tax_rate: taxRate,
    amount_excl_tax_cents: exclCents,
    tax_amount_cents: taxCents,
    total_outstanding_cents: terminated ? 0 : amountCents,
  };
  if (patch.paymentTerms !== undefined) contractPatch.payment_terms = patch.paymentTerms;
  if (patch.startDate !== undefined) contractPatch.start_date = patch.startDate;
  if (patch.endDate !== undefined) contractPatch.end_date = patch.endDate;
  if (patch.status !== undefined) contractPatch.status = patch.status;
  const planPatch = terminated
    ? { status: "cancelled", outstanding_amount_cents: 0 }
    : { planned_amount_cents: amountCents, outstanding_amount_cents: amountCents };
  return { contractPatch, planPatch };
}

// 客户有效合同统计（对齐原版 recalculateCustomerContracts；云端 signed/completed 为有效集）。
export function customerContractTotals(contracts) {
  const effective = contracts.filter((c) => ["signed", "completed"].includes(c.status));
  const amountCents = effective.reduce((s, c) => s + Number(c.amount_cents), 0);
  if (amountCents > CUSTOMER_TOTAL_CAP_CENTS) throw fail(400, "change_customer_total_overflow");
  return { amountCents, count: effective.length, isTrading: effective.length > 0 };
}

// 解析 preview/request 入参。preview {contractId, changeType, data}；
// request 追加 requestKey/expectedUpdatedAt/reason/form。
export function parseChangeInput(body, write) {
  if (!isPlainObject(body)) throw fail(400, "invalid_change_fields");
  const allowed = write
    ? ["contractId", "changeType", "data", "requestKey", "expectedUpdatedAt", "reason", "form"]
    : ["contractId", "changeType", "data"];
  if (Object.keys(body).some((k) => !allowed.includes(k))) throw fail(400, "invalid_change_fields");
  const contractId = Number(body.contractId);
  if (!Number.isSafeInteger(contractId) || contractId < 1) throw fail(400, "invalid_change_fields");
  if (!CHANGE_TYPES.includes(body.changeType)) throw fail(400, "change_type_invalid");
  const patch = changePatch(body.changeType, body.data ?? {});
  const out = { contractId, changeType: body.changeType, data: body.data ?? {}, patch };
  if (write) {
    const requestKey = String(body.requestKey ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestKey)) throw fail(400, "change_request_key_required");
    const expectedUpdatedAt = String(body.expectedUpdatedAt ?? "").trim();
    if (!expectedUpdatedAt || expectedUpdatedAt.length > 40 || Number.isNaN(Date.parse(expectedUpdatedAt))) {
      throw fail(400, "invalid_change_fields");
    }
    const reason = String(body.reason ?? "").trim();
    if (!reason || reason.length > CHANGE_REASON_MAX) throw fail(400, "change_reason_required");
    if (body.form !== undefined && !isPlainObject(body.form)) throw fail(400, "change_form_invalid");
    Object.assign(out, { requestKey, expectedUpdatedAt, reason, form: body.form ?? {} });
  }
  return out;
}

// 审批流自定义字段（原版 formFields；保留编码禁止）。
export function flowFormFields(flow) {
  const raw = flow?.form_fields ?? [];
  if (!Array.isArray(raw) || raw.length > 20) throw fail(400, "change_form_field_invalid");
  return raw.map((f) => {
    if (!isPlainObject(f) || typeof f.key !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(f.key) ||
      typeof f.label !== "string" || !f.label.trim() || f.label.length > 60 ||
      !["text", "number", "date"].includes(f.type) || typeof f.required !== "boolean") {
      throw fail(400, "change_form_field_invalid");
    }
    if (RESERVED_FORM_KEYS.includes(f.key.toLowerCase())) throw fail(400, "change_form_field_reserved");
    return { key: f.key, label: f.label.trim(), type: f.type, required: f.required };
  });
}

// 变更审批流校验：须有已发布的 contract_change 流程，且申请人不能审批自己的变更。
export function validateChangeFlow({ flow, applicantId }) {
  if (!flow || flow.status !== "active" || flow.biz_type !== "contract_change" ||
    !Array.isArray(flow.nodes) || !flow.nodes.length ||
    flow.nodes.some((n) => !Array.isArray(n.approverIds) || !n.approverIds.length)) {
    throw fail(409, "change_flow_required");
  }
  if (flow.nodes.some((n) => n.approverIds.map(Number).includes(Number(applicantId)))) {
    throw fail(400, "change_self_approval");
  }
  return true;
}

// 自定义表单值校验：白名单键 + 必填 + 类型；返回规范化值。
export function validateChangeForm(form, fields) {
  if (!isPlainObject(form)) throw fail(400, "change_form_invalid");
  const byKey = new Map(fields.map((f) => [f.key, f]));
  if (Object.keys(form).some((k) => !byKey.has(k))) throw fail(400, "change_form_invalid");
  const out = {};
  for (const f of fields) {
    const raw = form[f.key];
    const empty = raw === undefined || raw === null || String(raw).trim() === "";
    if (empty) {
      if (f.required) throw fail(400, "change_form_invalid");
      continue;
    }
    if (f.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw fail(400, "change_form_invalid");
      out[f.key] = n;
    } else if (f.type === "date") {
      if (!isValidDateText(String(raw))) throw fail(400, "change_form_invalid");
      out[f.key] = String(raw);
    } else {
      const s = String(raw).trim();
      if (s.length > 500) throw fail(400, "change_form_invalid");
      out[f.key] = s;
    }
  }
  return out;
}

// 变更影响说明（预览面板，对齐原版 impact 文案语义）。
export function changeImpact(type) {
  if (type === "amount") return "批准后更新合同金额、税率与税额，同步唯一未执行回款计划，并重算客户有效合同统计";
  if (type === "schedule") return "批准后更新合同起止日期，并重算客户有效合同统计；不改动金额";
  if (type === "terms") return "批准后更新付款条款，并重算客户有效合同统计；不改动金额";
  return "批准后终止合同、取消未执行回款计划并将待收归零；保留历史金额与申请审批记录，不代替外部签署、法律手续或退款";
}

// 变更记录列表投影（对齐原版 contract.change.list；不可改写历史）。
export function shapeChangeHistory(rows, nameById) {
  return rows.map((r) => ({
    id: r.id,
    changeType: r.change_type,
    status: r.status,
    reason: r.reason,
    before: r.before_value ?? {},
    after: r.after_value ?? {},
    form: r.form ?? {},
    approvalId: r.approval_id ?? null,
    requestedBy: nameById.get(Number(r.requested_by)) ?? `用户#${r.requested_by}`,
    approvedBy: r.approved_by != null ? (nameById.get(Number(r.approved_by)) ?? `用户#${r.approved_by}`) : null,
    createdAt: r.created_at,
  }));
}