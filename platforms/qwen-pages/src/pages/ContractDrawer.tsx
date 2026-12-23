import { useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, Drawer, Loading, DataTable } from "../ui";
import { CONTRACT_STATUS, money } from "../types";

interface Detail {
  contract: Record<string, unknown> & { id: number; code: string; title: string; amount_cents: number; total_received_cents: number; total_outstanding_cents: number; total_invoiced_cents: number; sign_date: string | null; status: string; category: string; signing_company: string; payment_terms: string; note: string; customer?: { name: string }; owner?: { name: string }; opportunity?: { id: number; title: string } | null };
  plans: { id: number; plan_no: string; period_no: number; planned_amount_cents: number; received_amount_cents: number; outstanding_amount_cents: number; planned_date: string | null; status: string; overdue_days: number; invoice_id: number | null; trigger_condition: string; note: string }[];
  invoices: { id: number; invoice_no: string; real_invoice_no: string; amount_cents: number; tax_amount_cents: number; invoice_date: string | null; status: string; direction: string; invoice_title: string; content: string }[];
  receipts: { id: number; receipt_no: string; amount_cents: number; allocated_amount_cents: number; unallocated_amount_cents: number; receipt_date: string; method: string; reference: string; status: string; payer_name: string; note: string }[];
  allocations: { id: number; receipt_id: number; payment_plan_id: number; amount_cents: number; active: boolean; remark: string }[];
  events: { id: number; receipt_id: number; kind: string; note: string; created_at: string }[];
  items: { id: number; name: string; spec: string; quantity: string; amount_cents: number }[];
}

const PLAN_STATUS: Record<string, string> = { pending: "待收", partial: "部分已收", completed: "已收齐", overdue: "逾期", cancelled: "已取消", planned: "待收", received: "已收" };

export function ContractDrawer({ contractId, onClose }: { contractId: number; onClose: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("overview");
  useEffect(() => {
    api.get<Detail>(`/api/contracts/${contractId}`).then(setData).catch((e) => setError(errText(e)));
  }, [contractId]);

  return (
    <Drawer title={data ? `${data.contract.code} · ${data.contract.title}` : "合同详情"} onClose={onClose}>
      {error ? <div className="error-note">{error}</div> : null}
      {!data ? <Loading /> : (
        <>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            <span>{data.contract.customer?.name}</span>
            <span>负责人 {data.contract.owner?.name ?? "—"}</span>
            <span>签约 {data.contract.sign_date ?? "待确认"}</span>
            <Badge tone={data.contract.status === "draft" ? "gray" : data.contract.status === "terminated" ? "red" : "green"}>{CONTRACT_STATUS[data.contract.status] ?? data.contract.status}</Badge>
            <Badge tone={data.contract.category === "software_commission" ? "amber" : "blue"}>{data.contract.category === "software_commission" ? "软件返佣" : "我方业务"}</Badge>
          </div>
          <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
            <div className="stat-card static"><div className="stat-label">合同金额</div><div className="stat-value" style={{ fontSize: 17 }}>{money(data.contract.amount_cents)}</div></div>
            <div className="stat-card static"><div className="stat-label">已收款</div><div className="stat-value" style={{ fontSize: 17 }}>{money(data.contract.total_received_cents)}</div></div>
            <div className="stat-card static"><div className="stat-label">待收款</div><div className="stat-value" style={{ fontSize: 17 }}>{money(data.contract.total_outstanding_cents)}</div></div>
            <div className="stat-card static"><div className="stat-label">已开票</div><div className="stat-value" style={{ fontSize: 17 }}>{money(data.contract.total_invoiced_cents)}</div></div>
          </div>
          <div className="tabs">
            {[["overview", "概览"], ["plans", `分期 ${data.plans.length}`], ["invoices", `发票 ${data.invoices.length}`], ["receipts", `回款 ${data.receipts.length}`], ["alloc", `核销 ${data.allocations.length}`], ["events", `财务事件 ${data.events.length}`]].map(([k, label]) => (
              <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          {tab === "overview" && (
            <div>
              {data.contract.signing_company ? <p style={{ marginBottom: 8 }}><span className="muted">签约主体：</span>{data.contract.signing_company}</p> : null}
              <p style={{ marginBottom: 8 }}>
                <span className="muted">交易分类：</span>
                <Badge tone={data.contract.category === "software_commission" ? "amber" : "blue"}>{data.contract.category === "software_commission" ? "软件返佣" : "我方业务"}</Badge>
                {data.contract.classification_confirmed ? <Badge tone="green">已核</Badge> : <Badge tone="amber">待核</Badge>}
                <button className="btn btn-small" style={{ marginLeft: 8 }} onClick={async () => {
                  const cat = window.prompt("交易分类：输入 business（我方业务）或 software_commission（软件返佣）", String(data.contract.category ?? "business"));
                  if (!cat) return;
                  const basis = window.prompt("分类依据（必填，如来源/甲方/拆分说明）：", String(data.contract.classification_basis ?? ""));
                  if (!basis) return;
                  try { await api.post(`/api/contracts/${data.contract.id}/classify`, { category: cat, basis }); window.location.reload(); }
                  catch (e) { setError(errText(e)); }
                }}>改分类</button>
              </p>
              {data.contract.classification_basis ? <p className="muted" style={{ fontSize: 12, marginBottom: 8 }}>依据：{String(data.contract.classification_basis)}</p> : null}
              {data.contract.payment_terms ? <p style={{ marginBottom: 8 }}><span className="muted">付款条款：</span>{data.contract.payment_terms}</p> : null}
              {data.contract.opportunity ? <p style={{ marginBottom: 8 }}><span className="muted">关联商机：</span><span className="link-cell" onClick={() => { window.location.hash = "#/opportunities"; onClose(); }}>{data.contract.opportunity.title}</span></p> : null}
              {data.items.length > 0 && (
                <DataTable columns={[
                  { key: "name", title: "明细", render: (r: Detail["items"][0]) => r.name },
                  { key: "spec", title: "规格" }, { key: "quantity", title: "数量" },
                  { key: "amount_cents", title: "金额", render: (r: Detail["items"][0]) => <span className="num money">{money(r.amount_cents)}</span> },
                ]} rows={data.items} />
              )}
              {data.contract.note ? <p className="detail-note" style={{ marginTop: 10 }}>{data.contract.note}</p> : null}
            </div>
          )}
          {tab === "plans" && (
            <DataTable columns={[
              { key: "plan_no", title: "分期编号", render: (r: Detail["plans"][0]) => <span className="cell-main">{r.plan_no || `第${r.period_no}期`}</span> },
              { key: "planned_amount_cents", title: "计划金额", render: (r: Detail["plans"][0]) => <span className="num money">{money(r.planned_amount_cents)}</span> },
              { key: "received_amount_cents", title: "已核销", render: (r: Detail["plans"][0]) => <span className="num money ok">{money(r.received_amount_cents)}</span> },
              { key: "outstanding_amount_cents", title: "未收", render: (r: Detail["plans"][0]) => <span className="num money warn">{money(r.outstanding_amount_cents)}</span> },
              { key: "planned_date", title: "预计日期", render: (r: Detail["plans"][0]) => r.planned_date ?? "待核" },
              { key: "status", title: "状态", render: (r: Detail["plans"][0]) => <Badge tone={r.status === "completed" || r.status === "received" ? "green" : r.status === "overdue" ? "red" : "blue"}>{PLAN_STATUS[r.status] ?? r.status}{r.overdue_days > 0 ? ` ${r.overdue_days}天` : ""}</Badge> },
              { key: "invoice_id", title: "关联发票", render: (r: Detail["plans"][0]) => r.invoice_id ? (data.invoices.find((v) => v.id === r.invoice_id)?.invoice_no ?? `#${r.invoice_id}`) : "—" },
            ]} rows={data.plans} />
          )}
          {tab === "invoices" && (
            <DataTable columns={[
              { key: "invoice_no", title: "内部单号", render: (r: Detail["invoices"][0]) => <div><div className="cell-main">{r.invoice_no}</div>{r.real_invoice_no ? <div className="cell-sub">实际票号 {r.real_invoice_no}</div> : null}</div> },
              { key: "amount_cents", title: "金额", render: (r: Detail["invoices"][0]) => <span className="num money">{money(r.amount_cents)}</span> },
              { key: "tax_amount_cents", title: "税额", render: (r: Detail["invoices"][0]) => <span className="num money">{money(r.tax_amount_cents)}</span> },
              { key: "invoice_date", title: "开票日期", render: (r: Detail["invoices"][0]) => r.invoice_date ?? "—" },
              { key: "status", title: "状态", render: (r: Detail["invoices"][0]) => <Badge tone={["voided", "red_flushed"].includes(r.status) ? "red" : "green"}>{r.status}</Badge> },
              { key: "invoice_title", title: "抬头" },
            ]} rows={data.invoices} />
          )}
          {tab === "receipts" && (
            <DataTable columns={[
              { key: "receipt_no", title: "回款单号", render: (r: Detail["receipts"][0]) => <span className="cell-main">{r.receipt_no}</span> },
              { key: "amount_cents", title: "金额", render: (r: Detail["receipts"][0]) => <span className="num money ok">{money(r.amount_cents)}</span> },
              { key: "allocated_amount_cents", title: "已核销", render: (r: Detail["receipts"][0]) => <span className="num money">{money(r.allocated_amount_cents)}</span> },
              { key: "unallocated_amount_cents", title: "未核销", render: (r: Detail["receipts"][0]) => <span className="num money">{money(r.unallocated_amount_cents)}</span> },
              { key: "receipt_date", title: "收款日期" },
              { key: "status", title: "状态", render: (r: Detail["receipts"][0]) => <Badge tone={r.status === "confirmed" ? "green" : r.status === "voided" ? "red" : "gray"}>{r.status === "confirmed" ? "已复核" : r.status === "voided" ? "已作废" : "草稿"}</Badge> },
            ]} rows={data.receipts} />
          )}
          {tab === "alloc" && (
            <DataTable columns={[
              { key: "receipt_id", title: "回款单", render: (r: Detail["allocations"][0]) => data.receipts.find((x) => x.id === r.receipt_id)?.receipt_no ?? `#${r.receipt_id}` },
              { key: "payment_plan_id", title: "分期", render: (r: Detail["allocations"][0]) => data.plans.find((x) => x.id === r.payment_plan_id)?.plan_no ?? `#${r.payment_plan_id}` },
              { key: "amount_cents", title: "核销金额", render: (r: Detail["allocations"][0]) => <span className="num money">{money(r.amount_cents)}</span> },
              { key: "active", title: "状态", render: (r: Detail["allocations"][0]) => <Badge tone={r.active ? "green" : "gray"}>{r.active ? "有效" : "已冲销"}</Badge> },
              { key: "remark", title: "备注" },
            ]} rows={data.allocations} />
          )}
          {tab === "events" && (
            <ul className="feed">
              {data.events.map((e) => (
                <li key={e.id}>
                  <div className="feed-meta"><span className="feed-kind">{e.kind}</span><span className="feed-time">{String(e.created_at).slice(0, 16).replace("T", " ")}</span></div>
                  <div className="feed-content">{e.note}</div>
                </li>
              ))}
              {data.events.length === 0 ? <div className="empty">暂无财务事件</div> : null}
            </ul>
          )}
        </>
      )}
    </Drawer>
  );
}