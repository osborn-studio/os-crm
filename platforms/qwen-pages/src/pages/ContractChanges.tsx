import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, ErrorNote, Field, Modal } from "../ui";
import { CHANGE_STATUS, CHANGE_TYPE_NAMES, CONTRACT_STATUS, ChangePreview, ChangeFormField, Contract, ContractChange, User } from "../types";

const FIELD_LABELS: [string, string][] = [
  ["amount", "含税金额"], ["taxRate", "税率%"], ["startDate", "开始日期"], ["endDate", "结束日期"], ["paymentTerms", "付款条款"], ["status", "合同状态"],
];
const newRequestKey = () => {
  try { return crypto.randomUUID(); } catch { return `chg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
};
const changeTone = (s: string) => s === "approved" ? "green" : s === "rejected" ? "red" : s === "withdrawn" ? "gray" : "amber";

// 前后对照（对齐原版 ChangeComparison：服务端固定快照，逐字段展示）。
export function ChangeComparison({ before, after }: { before: Record<string, unknown>; after: Record<string, unknown> }) {
  const cell = (field: string, v: unknown) => {
    if (v === undefined || v === null || v === "") return "—";
    if (field === "status") return CONTRACT_STATUS[String(v)] ?? String(v);
    return String(v);
  };
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>内容</th><th>变更前</th><th>变更后</th></tr></thead>
        <tbody>
          {FIELD_LABELS.map(([field, label]) => (
            <tr key={field}>
              <td>{label}</td>
              <td>{cell(field, before[field])}</td>
              <td>{cell(field, after[field])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ContractChangesModal({ contract, user, onClose, onChanged }: { contract: Contract; user: User; onClose: () => void; onChanged: () => void }) {
  const canRequest = user.role === "admin" || contract.owner_id === user.id;
  const [tab, setTab] = useState("history");
  const [history, setHistory] = useState<ContractChange[] | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [changeType, setChangeType] = useState("amount");
  const [amount, setAmount] = useState(String(contract.amount_cents / 100));
  const [taxRate, setTaxRate] = useState(String(contract.tax_rate ?? 13));
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [terms, setTerms] = useState("");
  const [reason, setReason] = useState("");
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<ChangePreview | null>(null);
  const requestKey = useRef(newRequestKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(() => {
    api.get<{ changes: ContractChange[] }>(`/api/contract-changes?contractId=${contract.id}`)
      .then((r) => setHistory(r.changes)).catch((e) => setError(errText(e)));
  }, [contract.id]);
  useEffect(() => { load(); }, [load]);

  const values = () => {
    if (changeType === "terminate") return {};
    if (changeType === "schedule") return { startDate: startDate || null, endDate: endDate || null };
    if (changeType === "amount") return { amount, ...(taxRate.trim() !== "" ? { taxRate } : {}) };
    return { paymentTerms: terms };
  };
  const invalidate = () => { setPlan(null); setNote(""); requestKey.current = newRequestKey(); };

  const preview = async () => {
    setBusy(true); setError(""); setNote("");
    try {
      const p = await api.post<ChangePreview>("/api/contract-changes/preview", { contractId: contract.id, changeType, data: values() });
      requestKey.current = newRequestKey();
      setFormValues({});
      setPlan(p);
    } catch (e) { setError(errText(e)); setPlan(null); }
    finally { setBusy(false); }
  };
  const submit = async () => {
    if (!plan) return;
    if (!reason.trim()) { setError("请填写变更原因及凭据说明"); return; }
    for (const f of plan.formFields) {
      if (f.required && !(formValues[f.key] ?? "").trim()) { setError(`请填写「${f.label}」`); return; }
    }
    setBusy(true); setError("");
    try {
      await api.post("/api/contract-changes", {
        requestKey: requestKey.current, contractId: contract.id, expectedUpdatedAt: plan.expectedUpdatedAt,
        changeType, data: values(), reason: reason.trim(), form: formValues,
      });
      setNote("变更已进入审批，原合同尚未变更");
      setPlan(null); setReason(""); setFormValues({});
      load(); onChanged();
    } catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };

  const selected = history?.find((h) => h.id === expanded) ?? null;

  return (
    <Modal title={`合同变更 · ${contract.code} ${contract.title}`} onClose={onClose} wide>
      <div className="tabs">
        <button className={`tab ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>变更记录</button>
        {canRequest && <button className={`tab ${tab === "request" ? "active" : ""}`} onClick={() => setTab("request")}>发起变更 / 终止</button>}
      </div>
      <ErrorNote text={error} />
      {note ? <div className="info-note">{note}</div> : null}
      {tab === "history" && (
        !history ? <div className="loading">加载中…</div> : (
          <>
            <DataTable columns={[
              { key: "changeType", title: "变更", render: (r: ContractChange) => CHANGE_TYPE_NAMES[r.changeType] ?? r.changeType },
              { key: "status", title: "状态", render: (r: ContractChange) => <Badge tone={changeTone(r.status)}>{CHANGE_STATUS[r.status] ?? r.status}</Badge> },
              { key: "requestedBy", title: "申请人" },
              { key: "approvedBy", title: "审批人", render: (r: ContractChange) => r.approvedBy ?? "—" },
              { key: "reason", title: "原因及凭据说明" },
              { key: "createdAt", title: "发起时间", render: (r: ContractChange) => String(r.createdAt).slice(0, 16).replace("T", " ") },
            ]} rows={history} onRow={(r) => setExpanded(expanded === r.id ? null : r.id)} empty="暂无变更记录" />
            {selected && (
              <div style={{ marginTop: 10 }}>
                <div className="card-title">变更前后对照（{CHANGE_TYPE_NAMES[selected.changeType] ?? selected.changeType}）</div>
                <ChangeComparison before={selected.before} after={selected.after} />
              </div>
            )}
          </>
        )
      )}
      {tab === "request" && canRequest && (
        <div>
          <div className="info-note">
            需配置「合同变更/终止」审批流；本批仅支持尚无订单、项目、开票或核销，且只有一笔未执行回款计划的签约合同。
          </div>
          <Field label="变更类型">
            <select aria-label="变更类型" value={changeType} onChange={(e) => { setChangeType(e.target.value); invalidate(); }}>
              <option value="amount">金额 / 税率</option>
              <option value="schedule">日期</option>
              <option value="terms">付款条款</option>
              <option value="terminate">终止合同</option>
            </select>
          </Field>
          {changeType === "amount" && (
            <div className="grid-2">
              <Field label="新含税金额（元）*"><input aria-label="新含税金额" placeholder="例如12000.50" value={amount} onChange={(e) => { setAmount(e.target.value); invalidate(); }} /></Field>
              <Field label="新税率%（可选）"><input aria-label="新税率" placeholder="例如13" value={taxRate} onChange={(e) => { setTaxRate(e.target.value); invalidate(); }} /></Field>
            </div>
          )}
          {changeType === "schedule" && (
            <div className="grid-2">
              <Field label="开始日期（留空清除）"><input aria-label="开始日期" type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); invalidate(); }} /></Field>
              <Field label="结束日期（留空清除）"><input aria-label="结束日期" type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); invalidate(); }} /></Field>
            </div>
          )}
          {changeType === "terms" && (
            <Field label="新付款条款 *"><textarea aria-label="新付款条款" rows={2} maxLength={200} value={terms} onChange={(e) => { setTerms(e.target.value); invalidate(); }} /></Field>
          )}
          {changeType === "terminate" && (
            <div className="error-note">批准后终止合同、取消未执行回款计划；不自动处理外部法律手续或退款。</div>
          )}
          <Field label="变更原因及凭据说明 *">
            <textarea aria-label="变更原因及凭据说明" rows={3} maxLength={3000} placeholder="填写原因及凭据说明（必填，1-3000字）" value={reason} onChange={(e) => { setReason(e.target.value); setNote(""); }} />
          </Field>
          <button className="btn" disabled={busy} onClick={() => void preview()}>{busy && !plan ? "预检中…" : "预检影响与审批表单"}</button>
          {plan && (
            <div style={{ marginTop: 12 }}>
              <div className="info-note">{plan.flowName}：{plan.impact}</div>
              <div style={{ margin: "10px 0" }}>
                <ChangeComparison before={plan.before} after={plan.proposed} />
              </div>
              {plan.formFields.map((f: ChangeFormField) => (
                <Field key={f.key} label={f.label + (f.required ? " *" : "")}>
                  <input aria-label={f.label} type={f.type === "date" ? "date" : "text"} inputMode={f.type === "number" ? "decimal" : undefined}
                    value={formValues[f.key] ?? ""} onChange={(e) => setFormValues({ ...formValues, [f.key]: e.target.value })} />
                </Field>
              ))}
              <button className="btn btn-primary" disabled={busy} onClick={() => void submit()}>{busy ? "提交中…" : "确认提交审批"}</button>
              <p className="muted" style={{ marginTop: 8 }}>提交时会重新检查资格、合同版本与审批流；预检后合同有变化须重新预检。</p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}