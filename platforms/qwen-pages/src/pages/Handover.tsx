import { useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import { ErrorNote, PageHead } from "../ui";
import { User } from "../types";

interface OptionCustomer { id: number; name: string; ownerId: number | null; poolType: string; ownerName: string }
interface Recipient { id: number; name: string }
interface Counts { opportunities: number; contracts: number; orders: number; projects: number; leads: number; actions: number }
interface Preview {
  customerId: number; expectedUpdatedAt: string; digest: string;
  fromUserId: number | null; toUserId: number; toName: string; counts: Counts; deliveryNotice: string;
}

const newRequestKey = () => {
  try { return crypto.randomUUID(); } catch { return `handover-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
};
const COUNT_LABELS: [keyof Counts, string][] = [
  ["opportunities", "商机"], ["contracts", "合同"], ["orders", "订单"], ["projects", "项目"], ["leads", "已转化线索"], ["actions", "未完成行动"],
];

export function HandoverPage({ user }: { user: User }) {
  const [customers, setCustomers] = useState<OptionCustomer[]>([]);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [keyword, setKeyword] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const requestKey = useRef(newRequestKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const loadOptions = async (kw: string) => {
    try {
      const r = await api.get<{ customers: OptionCustomer[]; recipients: Recipient[] }>(
        `/api/customer-handover/options${kw ? `?keyword=${encodeURIComponent(kw)}` : ""}`);
      setCustomers(r.customers); setRecipients(r.recipients);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { if (user.role === "admin") void loadOptions(""); }, [user.role]);

  const invalidate = () => { setPreview(null); setNote(""); };
  const selected = customers.find((c) => String(c.id) === customerId) ?? null;

  const prepare = async () => {
    if (!customerId || !target || !reason.trim()) { setError("请选择交接客户、接收销售并填写交接原因"); return; }
    setBusy(true); setError(""); setNote("");
    try {
      const p = await api.post<Preview>(`/api/customer-handover/${customerId}/preview`, { userId: Number(target) });
      requestKey.current = newRequestKey();
      setPreview(p);
    } catch (e) { setError(errText(e)); setPreview(null); }
    finally { setBusy(false); }
  };
  const commit = async () => {
    if (!preview || !customerId || !target) return;
    setBusy(true); setError("");
    try {
      await api.post(`/api/customer-handover/${customerId}`, {
        requestKey: requestKey.current,
        expectedUpdatedAt: preview.expectedUpdatedAt,
        digest: preview.digest,
        userId: Number(target),
        reason: reason.trim(),
      });
      setNote("关联销售归属已整体交接");
      setPreview(null); setCustomerId(""); setTarget(""); setReason("");
      void loadOptions(keyword.trim());
    } catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };

  if (user.role !== "admin") {
    return (
      <div>
        <PageHead eyebrow="CUSTOMER OWNERSHIP" title="客户整体交接" sub="客户连同关联销售业务一并交接给新销售。" />
        <div className="error-note">仅管理员可操作客户整体交接</div>
      </div>
    );
  }

  return (
    <div>
      <PageHead eyebrow="CUSTOMER OWNERSHIP" title="客户整体交接" sub="客户连同商机、合同、订单、已转化线索与未完成行动一并交接给新销售。" />
      <div className="info-note">
        支持停用或离职人员的客户交接。接收人为已启用、有部门的成员（销售）。关联合同有处理中审批时须先完成或撤回。
        项目经理、项目任务、历史跟进创建人和审批申请人保持原记录；交接后客户转入接收人私海并保护30天。
      </div>
      <ErrorNote text={error} />
      {note ? <div className="info-note">{note}</div> : null}
      <div className="card">
        <div className="card-title">交接设置</div>
        <div className="grid-2">
          <label className="field">
            <span className="field-label">交接客户 *</span>
            <div className="btn-group" style={{ marginBottom: 6 }}>
              <input aria-label="客户名称搜索" placeholder="按名称搜索（前100条）" value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void loadOptions(keyword.trim()); }} />
              <button className="btn btn-small" onClick={() => void loadOptions(keyword.trim())}>搜索</button>
            </div>
            <select aria-label="交接客户" value={customerId} onChange={(e) => { setCustomerId(e.target.value); invalidate(); }}>
              <option value="">选择交接客户</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}（{c.ownerName} · {c.poolType === "public" ? "公海" : "私海"}）</option>
              ))}
            </select>
            {selected ? <span className="muted">当前负责人：{selected.ownerName}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">接收销售 *</span>
            <select aria-label="接收销售" value={target} onChange={(e) => { setTarget(e.target.value); invalidate(); }}>
              <option value="">选择接收销售</option>
              {recipients.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        </div>
        <label className="field">
          <span className="field-label">交接原因 *</span>
          <textarea aria-label="交接原因" rows={2} maxLength={1000} placeholder="填写交接原因及凭据说明（必填，1-1000字）"
            value={reason} onChange={(e) => { setReason(e.target.value); invalidate(); }} />
        </label>
        <div className="btn-group">
          <button className="btn btn-primary" disabled={busy || !customerId || !target || !reason.trim()} onClick={() => void prepare()}>
            {busy && !preview ? "预检中…" : "预检交接范围"}
          </button>
          <button className="btn" disabled={busy || !preview} onClick={() => void commit()}>
            {busy && preview ? "交接中…" : "确认交接"}
          </button>
        </div>
      </div>
      {preview && (
        <div className="card">
          <div className="card-title">交接范围预检</div>
          <p style={{ marginBottom: 8 }}>
            交给{preview.toName}：{COUNT_LABELS.map(([k, label]) => `${label} ${preview.counts[k]}`).join(" · ")}
          </p>
          <div className="info-note">{preview.deliveryNotice}</div>
          <p className="muted" style={{ marginTop: 8 }}>提交时会重新检查权限、客户版本与关联业务；预检后关联业务有变化须重新预检。</p>
        </div>
      )}
    </div>
  );
}