import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Customer, Opportunity, Quote, User, money } from "../types";
import { Badge, DataTable, Empty, ErrorNote, ExportButton, Field, FilterBar, Loading, Modal, PageHead, useFilters } from "../ui";
import { OpportunityDrawer } from "./OpportunityDrawer";

interface Stage { id: number; code: string; name: string; sort_order: number; probability: number; is_won: boolean; is_lost: boolean }
const FALLBACK: Stage[] = [
  { id: 1, code: "new", name: "初步接洽", sort_order: 1, probability: 10, is_won: false, is_lost: false },
  { id: 2, code: "qualified", name: "需求确认", sort_order: 2, probability: 20, is_won: false, is_lost: false },
  { id: 3, code: "proposal", name: "方案报价", sort_order: 3, probability: 40, is_won: false, is_lost: false },
  { id: 4, code: "negotiation", name: "商务谈判", sort_order: 4, probability: 60, is_won: false, is_lost: false },
  { id: 5, code: "signing", name: "签约", sort_order: 5, probability: 80, is_won: false, is_lost: false },
  { id: 6, code: "won", name: "成交", sort_order: 6, probability: 100, is_won: true, is_lost: false },
  { id: 7, code: "lost", name: "掉单", sort_order: 7, probability: 0, is_won: false, is_lost: true },
];
const tone = (s: Stage | undefined) => s?.is_won ? "green" : s?.is_lost ? "red" : "blue";

export function Opportunities({ user, board, oppId }: { user: User; board?: boolean; oppId?: string | null }) {
  const [rows, setRows] = useState<Opportunity[] | null>(null);
  const [stages, setStages] = useState<Stage[]>(FALLBACK);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Opportunity | "new" | null>(null);
  const [quotesFor, setQuotesFor] = useState<Opportunity | null>(null);
  const [drawerId, setDrawerId] = useState<number | null>(oppId ? Number(oppId) : null);
  useEffect(() => { if (oppId) setDrawerId(Number(oppId)); }, [oppId]);
  const [result, setResult] = useState<"open" | "won" | "lost" | "all">("open");
  const { filters, set, qs } = useFilters("updated_at");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => {
    api.get<{ stages: Stage[] }>("/api/opportunity-stages").then((r) => { if (r.stages.length) setStages(r.stages); }).catch(() => {});
    if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {});
  }, [user.role]);

  const load = useCallback(() => {
    api.get<{ opportunities: Opportunity[] }>(`/api/opportunities?stage=${stage}&${qs}`)
      .then((r) => setRows(r.opportunities)).catch((e) => setError(errText(e)));
  }, [stage, qs]);
  useEffect(() => { load(); }, [load]);

  const stageOf = (code: string) => stages.find((s) => s.code === code);
  const openStages = stages.filter((s) => !s.is_won && !s.is_lost);
  const total = (rows ?? []).reduce((s, o) => s + o.amount_cents, 0);
  const advance = async (o: Opportunity) => {
    const idx = openStages.findIndex((s) => s.code === o.stage);
    const next = openStages[idx + 1];
    if (!next) return;
    try { await api.patch(`/api/opportunities/${o.id}`, { stage: next.code }); load(); } catch (e) { setError(errText(e)); }
  };

  return (
    <div>
      <PageHead eyebrow={board ? "Sales Pipeline · 商机看板" : "Sales · 商机与报价"} title={board ? "商机看板" : "商机与报价"}
        sub={`${user.role === "admin" ? "全部" : "本人"}商机 · 当前范围合计 ${money(total)}${board ? " · 阶段数量和金额为本页汇总，完整统计见合同与收款统计" : ""}`}
        action={<div className="btn-group"><ExportButton type="opportunities" qs={qs} /><button className="btn btn-primary" onClick={() => setEditing("new")}>+ 新建商机</button></div>} />
      <FilterBar filters={filters} set={set} users={user.role === "admin" ? users : undefined}
        sortFields={[{ key: "updated_at", label: "最近更新" }, { key: "amount_cents", label: "金额" }, { key: "expected_date", label: "预计成交" }, { key: "title", label: "标题" }]} />
      {!board && (
        <div className="toolbar chips">
          <button className={`chip ${stage === "" ? "active" : ""}`} onClick={() => setStage("")}>全部</button>
          {stages.map((s) => <button key={s.code} className={`chip ${stage === s.code ? "active" : ""}`} onClick={() => setStage(s.code)}>{s.name}</button>)}
        </div>
      )}
      <ErrorNote text={error} />
      {board && (
        <div className="toolbar chips">
          {([["open", "开放商机"], ["won", "已成交"], ["lost", "已掉单"], ["all", "全部"]] as const).map(([k, l]) => (
            <button key={k} className={`chip ${result === k ? "active" : ""}`} onClick={() => setResult(k)}>{l}</button>
          ))}
          <span className="filter-note">默认开放商机 · 销售阶段同排 · 成交/掉单独立结果筛选</span>
        </div>
      )}
      {!rows ? <Loading /> : board ? (
        <div className="board-scroll">
          {stages.filter((st) => !["delivery", "acceptance", "closed"].includes(st.code)).map((s, i) => {
            const items = rows.filter((o) => o.stage === s.code && (result === "all" || (o.status ?? "open") === result));
            const sum = items.reduce((a, o) => a + o.amount_cents, 0);
            const border = ["#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8", "#1e40af", "#172554", "#0f172a"][i % 8];
            return (
              <div className="board-col" key={s.code}>
                <div className="board-col-head" style={{ borderTopColor: border }}>
                  <div className="kanban-title"><span>{s.name}</span><span className="kanban-count">本页 {items.length}</span></div>
                  <div className="kanban-sum">{money(sum)}</div>
                </div>
                {items.map((o) => (
                  <div className="kanban-card" key={o.id} onClick={() => setDrawerId(o.id)}>
                    <div className="t">{o.title}</div>
                    <div className="s">客户：{o.customer?.id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/customers/${o.customer!.id}`; }}>{o.customer?.name}</span> : (o.customer?.name ?? "客户名字待核实")}</div>
                    <div className="a">我方金额：{money(o.amount_cents)}</div>
                    <div style={{ marginTop: 4 }}>{o.status === "won" ? <Badge tone="green">已赢单</Badge> : o.status === "lost" ? <Badge tone="red">已掉单</Badge> : <Badge tone="blue">进行中</Badge>}</div>
                    <div className="s" style={{ marginTop: 4 }}>{o.owner?.name ?? ""} · {o.expected_date ?? "预计日待补"}</div>
                    {o.next_action ? <div className="next">下一步：{o.next_action}</div> : null}
                    {(o.status ?? "open") === "open" && <button className="advance" onClick={(e) => { e.stopPropagation(); advance(o); }}>推进下一阶段 →</button>}
                  </div>
                ))}
                {items.length === 0 ? <div className="muted" style={{ fontSize: 12, textAlign: "center", padding: 8 }}>空</div> : null}
              </div>
            );
          })}
        </div>
      ) : (
        <DataTable columns={[
          { key: "title", title: "商机", render: (o: Opportunity) => <div><div className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); setDrawerId(o.id); }}>{o.title}</div><div className="cell-sub">{o.customer?.id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/customers/${o.customer!.id}`; }}>{o.customer?.name}</span> : ""} · 预计 {o.expected_date ?? "未定"}</div>{o.status === "lost" && o.lost_reason ? <div className="cell-sub warn">掉单：{o.lost_reason}</div> : null}</div> },
          { key: "amount_cents", title: "金额", render: (o: Opportunity) => <span className="num money">{money(o.amount_cents)}</span> },
          { key: "stage", title: "阶段", render: (o: Opportunity) => o.status === "won" ? <Badge tone="green">成交</Badge> : o.status === "lost" ? <Badge tone="red">掉单</Badge> : <Badge tone={tone(stageOf(o.stage))}>{stageOf(o.stage)?.name ?? o.stage}</Badge> },
          { key: "owner", title: "负责人", render: (o: Opportunity) => o.owner?.name ?? "—" },
          { key: "_a", title: "操作", render: (o: Opportunity) => (
            <div className="btn-group" onClick={(e) => e.stopPropagation()}>
              <button className="btn btn-small" onClick={() => setDrawerId(o.id)}>详情</button>
              <button className="btn btn-small" onClick={() => setQuotesFor(o)}>报价</button>
              <button className="btn btn-small" onClick={() => setEditing(o)}>编辑</button>
            </div>
          ) },
        ]} rows={rows} empty="暂无商机" />
      )}
      {editing && <OpportunityForm opp={editing === "new" ? null : editing} stages={stages} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} onError={setError} />}
      {quotesFor && <QuotesModal opp={quotesFor} onClose={() => setQuotesFor(null)} onChanged={load} onError={setError} />}
      {drawerId !== null && <OpportunityDrawer oppId={drawerId} onClose={() => setDrawerId(null)} onEdit={(o) => { setDrawerId(null); setEditing(o); }} onChanged={load} />}
    </div>
  );
}

function QuotesModal({ opp, onClose, onChanged, onError }: { opp: Opportunity; onClose: () => void; onChanged: () => void; onError: (s: string) => void }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api.get<{ quotes: Quote[] }>(`/api/opportunities/${opp.id}/quotes`).then((r) => setQuotes(r.quotes)).catch((e) => onError(errText(e)));
  }, [opp.id, onError]);
  useEffect(() => { load(); }, [load]);
  const add = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api.post(`/api/opportunities/${opp.id}/quotes`, { amount, note }); setAmount(""); setNote(""); load(); onChanged(); }
    catch (err) { onError(errText(err)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={`报价版本 · ${opp.title}`} onClose={onClose} wide>
      {!quotes ? <Loading /> : quotes.length === 0 ? <Empty text="暂无报价，新增第一版" /> : (
        <DataTable columns={[
          { key: "version", title: "版本", render: (q: Quote) => <Badge tone="blue">V{q.version}</Badge> },
          { key: "amount_cents", title: "金额", render: (q: Quote) => <span className="num money">{money(q.amount_cents)}</span> },
          { key: "note", title: "说明" },
          { key: "author", title: "报价人", render: (q: Quote) => q.author?.name ?? "—" },
          { key: "created_at", title: "时间", render: (q: Quote) => String(q.created_at).slice(0, 16).replace("T", " ") },
        ]} rows={quotes} />
      )}
      <form onSubmit={add} style={{ marginTop: 14 }}>
        <div className="btn-group">
          <input style={{ width: 160 }} placeholder="金额（元）" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          <input style={{ flex: 1, minWidth: 180 }} placeholder="版本说明" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-primary" disabled={busy}>{busy ? "保存中…" : "新增报价版本"}</button>
        </div>
        <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>新版本金额同步为商机当前金额；历史版本保留，原报价不改写。</p>
      </form>
    </Modal>
  );
}

function OpportunityForm({ opp, stages, onClose, onDone, onError }: { opp: Opportunity | null; stages: Stage[]; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState(opp?.customer_id ?? 0);
  const [title, setTitle] = useState(opp?.title ?? "");
  const [amount, setAmount] = useState(opp ? String(opp.amount_cents / 100) : "");
  const [stage, setStage] = useState(opp?.stage ?? stages[0]?.code ?? "new");
  const [expectedDate, setExpectedDate] = useState(opp?.expected_date ?? "");
  const [lostReason, setLostReason] = useState(opp?.lost_reason ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<{ customers: Customer[] }>("/api/customers").then((r) => setCustomers(r.customers)).catch(() => {}); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      if (opp) await api.patch(`/api/opportunities/${opp.id}`, { title, amount, stage, expectedDate, lostReason });
      else await api.post("/api/opportunities", { customerId, title, amount, stage, expectedDate });
      onDone();
    } catch (err) { onError(errText(err)); setBusy(false); }
  };
  const isLost = stages.find((s) => s.code === stage)?.is_lost;
  return (
    <Modal title={opp ? "编辑商机" : "新建商机"} onClose={onClose}>
      <form onSubmit={submit}>
        {!opp && (
          <Field label="客户 *">
            <select value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
              <option value={0}>请选择客户</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="商机标题 *"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：年度供货框架" /></Field>
        <Field label="预计金额（元）*"><input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="如 120000.00" inputMode="decimal" /></Field>
        <Field label="阶段">
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            {stages.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="预计成交日期"><input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} /></Field>
        {isLost && <Field label="掉单原因"><textarea rows={2} value={lostReason} onChange={(e) => setLostReason(e.target.value)} /></Field>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}