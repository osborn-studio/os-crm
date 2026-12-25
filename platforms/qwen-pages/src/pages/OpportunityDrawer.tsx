import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, Drawer, Empty, Field, Loading, Modal, DataTable } from "../ui";
import { ContractDrawer } from "./ContractDrawer";
import { ActionPlan, Contract, FollowUp, KINDS, Opportunity, Quote, enumLabel, money } from "../types";

interface Detail { opportunity: Opportunity & { demand_summary?: string; source?: string; next_action?: string; next_action_date?: string; customer?: { id: number; name: string; channel_brand?: string } }; followUps: FollowUp[]; quotes: Quote[]; contracts: Contract[]; actions: ActionPlan[] }

export function OpportunityDrawer({ oppId, onClose, onEdit, onChanged }: { oppId: number; onClose: () => void; onEdit: (o: Opportunity) => void; onChanged: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("follow");
  const [contractId, setContractId] = useState<number | null>(null);
  const [followForm, setFollowForm] = useState(false);

  const load = useCallback(() => {
    api.get<Detail>(`/api/opportunities/${oppId}`).then(setData).catch((e) => setError(errText(e)));
  }, [oppId]);
  useEffect(() => { load(); }, [load]);

  return (
    <Drawer title={data ? data.opportunity.title : "商机详情"} onClose={onClose}>
      {error ? <div className="error-note">{error}</div> : null}
      {!data ? <Loading /> : (
        <>
          <div className="detail-meta" style={{ marginBottom: 10 }}>
            <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${data.opportunity.customer_id}`; onClose(); }}>{data.opportunity.customer?.name ?? "客户名字待核实"}</span>
            <Badge tone={data.opportunity.status === "won" ? "green" : data.opportunity.status === "lost" ? "red" : "blue"}>{data.opportunity.status === "won" ? "已成交" : data.opportunity.status === "lost" ? "已掉单" : "进行中"}</Badge>
            <span>负责人 {data.opportunity.owner?.name ?? "—"}</span>
            <span>预计成交 {data.opportunity.expected_date ?? "待补"}</span>
          </div>
          <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
            <div className="stat-card static"><div className="stat-label">我方金额</div><div className="stat-value" style={{ fontSize: 18 }}>{money(data.opportunity.amount_cents)}</div></div>
            <div className="stat-card static"><div className="stat-label">跟进次数</div><div className="stat-value" style={{ fontSize: 18 }}>{data.followUps.length}</div></div>
            <div className="stat-card static"><div className="stat-label">报价版本</div><div className="stat-value" style={{ fontSize: 18 }}>{data.quotes.length}</div></div>
          </div>
          {data.opportunity.status === "lost" && data.opportunity.lost_reason ? (
            <div className="error-note">掉单原因：{enumLabel(data.opportunity.lost_reason)}</div>
          ) : null}
          <div className="next-action-panel">
            <span className="muted">下一行动：</span>{data.opportunity.next_action || "待规划"}
            {data.opportunity.next_action_date ? <span className="muted"> · {data.opportunity.next_action_date}</span> : null}
            <button className="btn btn-small" style={{ marginLeft: "auto" }} onClick={() => onEdit(data.opportunity)}>编辑商机</button>
          </div>
          <div className="tabs">
            {[["follow", `跟进(${data.followUps.length})`], ["quotes", `报价(${data.quotes.length})`], ["contracts", `合同(${data.contracts.length})`], ["actions", `行动(${data.actions.length})`], ["source", "来源"]].map(([k, label]) => (
              <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          {tab === "follow" && (
            <div>
              <button className="btn btn-small" style={{ marginBottom: 10 }} onClick={() => setFollowForm(true)}>+ 追加跟进</button>
              {data.followUps.length === 0 ? <Empty text="暂无跟进" /> : (
                <ul className="feed">
                  {data.followUps.map((f) => (
                    <li key={f.id}>
                      <div className="feed-meta"><span className="feed-kind">{KINDS[f.kind] ?? f.kind}</span><span>{f.author?.name ?? ""}</span><span className="feed-time">{String(f.created_at).slice(0, 16).replace("T", " ")}</span>{f.next_date ? <Badge tone="amber">下次 {f.next_date}</Badge> : null}</div>
                      <div className="feed-content">{f.content}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {tab === "quotes" && (
            data.quotes.length === 0 ? <Empty text="暂无报价" /> : (
              <DataTable columns={[
                { key: "version", title: "版本", render: (q: Quote) => <Badge tone="blue">V{q.version}</Badge> },
                { key: "amount_cents", title: "金额", render: (q: Quote) => <span className="num money">{money(q.amount_cents)}</span> },
                { key: "note", title: "说明" },
                { key: "created_at", title: "时间", render: (q: Quote) => String(q.created_at).slice(0, 10) },
              ]} rows={data.quotes} />
            )
          )}
          {tab === "contracts" && (
            data.contracts.length === 0 ? <Empty text="暂无关联合同" /> : (
              <DataTable columns={[
                { key: "code", title: "合同", render: (c: Contract) => <span className="link-cell" onClick={() => setContractId(c.id)}>{c.code}</span> },
                { key: "title", title: "名称" },
                { key: "amount_cents", title: "金额", render: (c: Contract) => <span className="num money">{money(c.amount_cents)}</span> },
                { key: "status", title: "状态", render: (c: Contract) => <Badge tone={c.status === "draft" ? "gray" : "green"}>{c.status === "draft" ? "草稿" : "已签约"}</Badge> },
              ]} rows={data.contracts} />
            )
          )}
          {tab === "actions" && (
            data.actions.length === 0 ? <Empty text="暂无行动" /> : (
              <DataTable columns={[
                { key: "title", title: "行动", render: (a: ActionPlan) => <span className="cell-main">{a.title}</span> },
                { key: "plan_date", title: "计划日期", render: (a: ActionPlan) => a.plan_date ?? "待补" },
                { key: "status", title: "状态", render: (a: ActionPlan) => <Badge tone={a.status === "done" ? "green" : "amber"}>{a.status === "done" ? "已完成" : "待完成"}</Badge> },
                { key: "owner", title: "执行人", render: (a: ActionPlan) => a.owner?.name ?? "—" },
              ]} rows={data.actions} />
            )
          )}
          {tab === "source" && (
            <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
              <div className="info-item"><span className="info-k">来源</span><span className="info-v">{enumLabel(data.opportunity.source)}</span></div>
              <div className="info-item"><span className="info-k">渠道品牌</span><span className="info-v">{data.opportunity.customer?.channel_brand || "—"}</span></div>
              <div className="info-item"><span className="info-k">需求摘要</span><span className="info-v">{data.opportunity.demand_summary || "—"}</span></div>
              <div className="info-item"><span className="info-k">阶段历史</span><span className="info-v">{((data.opportunity as Opportunity & { stage_history?: { stage: string; note?: string }[] }).stage_history ?? []).map((h) => `${h.stage}${h.note ? "（" + h.note + "）" : ""}`).join(" → ") || "—"}</span></div>
            </div>
          )}
        </>
      )}
      {followForm && data && <FollowForm oppId={oppId} customerId={data.opportunity.customer_id} onClose={() => setFollowForm(false)} onDone={() => { setFollowForm(false); load(); onChanged(); }} onError={setError} />}
      {contractId !== null && <ContractDrawer contractId={contractId} onClose={() => setContractId(null)} />}
    </Drawer>
  );
}

function FollowForm({ oppId, customerId, onClose, onDone, onError }: { oppId: number; customerId: number; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [kind, setKind] = useState("call"); const [content, setContent] = useState(""); const [nextDate, setNextDate] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api.post("/api/follow-ups", { customerId, opportunityId: oppId, kind, content, nextDate: nextDate || undefined }); onDone(); }
    catch (err) { onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="追加跟进" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="方式"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="跟进内容 *"><textarea rows={4} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
        <Field label="下次跟进日期"><input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}