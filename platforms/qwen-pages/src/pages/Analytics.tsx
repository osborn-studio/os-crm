import { useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, Empty, ErrorNote, FilterBar, Loading, PageHead, useFilters } from "../ui";
import { ContractDrawer } from "./ContractDrawer";
import { STAGES, User, enumLabel, money, shortMoney } from "../types";

interface ContractRow { id: number; name: string; contractNo: string; customerName: string; ownerName: string; amount: number; received: number; outstanding: number; invoiced: number; invoiceReceived: number | null; invoiceUnpaid: number | null; invoiceKnownReceived: number; invoiceKnownUnpaid: number; signDate: string | null; category: string; classificationConfirmed: boolean; building: boolean }
interface CashRow { id: string; contractId: number; name: string; customerName: string; ownerName: string; amount: number; expectedDate: string; weight: number; weighted: number; basis: string[] }
interface BusinessReport {
  summary: { signed: number; contractReceived: number; unpaid: number; invoiced: number; invoiceReceived: number | null; invoiceUnpaid: number | null; invoiceKnownReceived: number; invoiceKnownUnpaid: number; construction: number; commission: number; commissionReceived: number; commissionUnpaid: number; unmatchedInvoiceCount: number; unclassifiedCount: number };
  notices: string[]; generatedAt: string;
  contracts: { items: ContractRow[]; meta: { total: number } };
  channels: { id: number; name: string; channelBrand: string; amount: number; received: number; outstanding: number; commission: number; commissionReceived: number; commissionOutstanding: number }[];
  cashProjection: { rulesVersion: string; total: number; weighted: number; buckets: { name: string; count: number; amount: number; weighted: number }[]; details: { items: CashRow[]; meta: { total: number } } };
}
interface FunnelItem { opportunityId?: number; leadId?: number; customerId: number | null; customerName: string; name: string; stage: string; stageName: string; outcome: string; amount: number | null; channel: string; ownerName: string; lossReason: string | null; sourceDate: string; nextAction: string | null }
interface FunnelResult { items: FunnelItem[]; stageNames: Record<string, string>; summary: { count: number; openCount: number; openAmount: number; wonCount: number; wonAmount: number; lostCount: number; lostAmount: number; stageDistribution: { code: string; name: string; count: number; amount: number }[]; leadConversion: { totalLeads: number; convertedLeads: number; assignedLeads: number; oppsFromLeads: number; rate: number } } }

const METRICS: [string, keyof BusinessReport["summary"], string][] = [
  ["合同总金额", "signed", "contracts"], ["合同已收款", "contractReceived", "contractReceived"],
  ["合同待收款", "unpaid", "unpaid"], ["已开票金额", "invoiced", "invoiced"],
  ["已开票已收款", "invoiceReceived", "invoiceReceived"], ["已开票待收款", "invoiceUnpaid", "invoiceUnpaid"],
  ["在建项目金额", "construction", "construction"], ["软件返佣（另列）", "commission", "commission"],
];

export function AnalyticsPage({ user }: { user: User }) {
  const { filters, set, qs } = useFilters("signDate");
  const [tab, setTab] = useState("contracts");
  const [metric, setMetric] = useState("contracts");
  const [view, setView] = useState<"contracts" | "cash">("contracts");
  const [data, setData] = useState<BusinessReport | null>(null);
  const [funnel, setFunnel] = useState<FunnelResult | null>(null);
  const [error, setError] = useState("");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [showNotices, setShowNotices] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [year, setYear] = useState(new Date().getFullYear());
  const [matrix, setMatrix] = useState<{ month: string; planned: number; received: number }[] | null>(null);

  useEffect(() => { if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [user.role]);

  const load = useCallback(() => {
    setError("");
    api.get<BusinessReport>(`/api/analytics/business?${qs}&metric=${metric}`).then(setData).catch((e) => setError(errText(e)));
    api.get<FunnelResult>(`/api/analytics/funnel?${qs}`).then(setFunnel).catch(() => {});
  }, [qs, metric]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (tab === "matrix") api.get<{ matrix: { month: string; planned: number; received: number }[] }>(`/api/analytics?year=${year}`).then((r) => setMatrix(r.matrix)).catch(() => {});
  }, [tab, year]);

  const groups = funnel ? [
    { key: "lead", name: "线索", rows: funnel.items.filter((r) => r.outcome === "lead") },
    ...Object.entries(funnel.stageNames).map(([key, name]) => ({ key: `open:${key}`, name, rows: funnel.items.filter((r) => r.outcome === "open" && r.stage === key) })),
    { key: "won", name: "已成交 / 履约", rows: funnel.items.filter((r) => r.outcome === "won") },
    { key: "lost", name: "掉单", rows: funnel.items.filter((r) => r.outcome === "lost") },
    { key: "converted", name: "线索已转化", rows: funnel.items.filter((r) => r.outcome === "converted") },
  ].filter((g) => g.rows.length > 0 || g.key === "lost") : [];
  const groupSum = (rows: FunnelItem[]) => rows.reduce((s, r) => s + (r.amount ?? 0), 0);
  const current = groups.find((g) => g.key === group);
  const drillRows = (current?.rows ?? []).filter((r) => !keyword || [r.customerName, r.name, r.channel, r.lossReason ?? "", r.ownerName].join(" ").includes(keyword));

  return (
    <div>
      <PageHead eyebrow="Analytics · 合同与收款统计" title="合同与收款统计" sub="七项指标按签约合同批次归集 · 点击金额穿透合同明细 · 日期与人员范围贯穿钻取" />
      <FilterBar filters={filters} set={set} users={user.role === "admin" ? users : undefined}
        sortFields={[{ key: "signDate", label: "签约日期" }, { key: "amount", label: "合同金额" }, { key: "received", label: "已回款" }, { key: "outstanding", label: "待收款" }, { key: "name", label: "合同名称" }, { key: "customerName", label: "客户名称" }]}
        note="日期2010—2060 · 人员默认当前权限" />
      {error ? <ErrorNote text={error} /> : null}
      <div className="tabs">
        <button className={`tab ${tab === "contracts" ? "active" : ""}`} onClick={() => setTab("contracts")}>合同与收款</button>
        <button className={`tab ${tab === "funnel" ? "active" : ""}`} onClick={() => setTab("funnel")}>销售漏斗</button>
        <button className={`tab ${tab === "matrix" ? "active" : ""}`} onClick={() => setTab("matrix")}>年度矩阵</button>
      </div>

      {tab === "contracts" && (!data ? <Loading /> : (
        <>
          <div className="stat-grid">
            {METRICS.map(([title, key, mk]) => (
              <div key={key} className={`stat-card ${metric === mk ? "selected" : ""}`} onClick={() => { setMetric(mk); setView("contracts"); }}>
                <div className="stat-label">{title}</div>
                <div className="stat-value">{data.summary[key] === null ? "待核实" : shortMoney(data.summary[key] as number)}</div>
                {key === "invoiceReceived" && data.summary.invoiceReceived === null ? <div className="stat-sub">已确认 {shortMoney(data.summary.invoiceKnownReceived)}</div> : null}
                {key === "invoiceUnpaid" && data.summary.invoiceUnpaid === null ? <div className="stat-sub">已确认 {shortMoney(data.summary.invoiceKnownUnpaid)}</div> : null}
                {key === "commission" ? <div className="stat-sub">已收 {shortMoney(data.summary.commissionReceived)} · 未收 {shortMoney(data.summary.commissionUnpaid)}</div> : null}
              </div>
            ))}
          </div>
          <div className="info-note">
            我方业务与软件返佣分别统计。"待收款"就是还没有收到的钱；已开票待收款属于合同待收款的一部分，不重复相加。点击金额查看同口径合同明细。
            {data.summary.unclassifiedCount > 0 ? ` 未分类合同 ${data.summary.unclassifiedCount} 份暂按业务统计（待核）。` : ""}
            <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => setShowNotices(!showNotices)}>{showNotices ? "收起口径说明" : "统计口径与回款规则说明"}</button>
            {showNotices && <div style={{ marginTop: 6 }}>{data.notices.map((n, i) => <div key={i}>· {n}</div>)}</div>}
          </div>
          {data.summary.unmatchedInvoiceCount > 0 && (
            <div className="error-note">{data.summary.unmatchedInvoiceCount} 张发票的分期核销关联待核实；已确认部分单列，不以估算冒充完整余额。</div>
          )}
          <section className="card">
            <div className="card-head"><h3 className="card-title">预计收款安排</h3><span className="muted" style={{ fontSize: 12 }}>规则版本 {data.cashProjection.rulesVersion}</span></div>
            <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>合同待收款 {money(data.cashProjection.total)}；谨慎预计收款 {money(data.cashProjection.weighted)}。权重为可解释规则参考，不是客户承诺。</p>
            <DataTable columns={[
              { key: "name", title: "预计时间" }, { key: "count", title: "笔数" },
              { key: "amount", title: "待收款", render: (r: BusinessReport["cashProjection"]["buckets"][0]) => <span className="num money">{money(r.amount)}</span> },
              { key: "weighted", title: "谨慎预计收款", render: (r: BusinessReport["cashProjection"]["buckets"][0]) => <span className="num money">{money(r.weighted)}</span> },
            ]} rows={data.cashProjection.buckets.map((b, i) => ({ ...b, id: i }))} />
            <button className="btn" style={{ marginTop: 10 }} onClick={() => setView("cash")}>查看每笔预计收款与判断依据</button>
          </section>
          {data.channels.length > 0 && (
            <section className="card">
              <h3 className="card-title">渠道客户往来 · 渠道为甲方付款</h3>
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>实施/开发/外包计入我方业绩；软件返佣单列。终端客户项目不记入厂商业绩。</p>
              <DataTable columns={[
                { key: "name", title: "渠道甲方", render: (r: BusinessReport["channels"][0]) => <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${r.id}`; }}>{r.name}</span> },
                { key: "channelBrand", title: "渠道品牌" },
                { key: "amount", title: "我方业务金额", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.amount)}</span> },
                { key: "received", title: "业务已回", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.received)}</span> },
                { key: "outstanding", title: "业务未回", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.outstanding)}</span> },
                { key: "commission", title: "软件返佣", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.commission)}</span> },
                { key: "commissionReceived", title: "返佣已收", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.commissionReceived)}</span> },
                { key: "commissionOutstanding", title: "返佣未收", render: (r: BusinessReport["channels"][0]) => <span className="num money">{money(r.commissionOutstanding)}</span> },
              ]} rows={data.channels} />
            </section>
          )}
          <section className="card">
            <div className="card-head">
              <h3 className="card-title">{view === "cash" ? "每笔预计收款" : METRICS.find((m) => m[2] === metric)?.[0] ?? "合同明细"}（{view === "cash" ? data.cashProjection.details.meta.total : data.contracts.meta.total}）</h3>
              <div className="btn-group">
                <button className={`chip ${view === "contracts" ? "active" : ""}`} onClick={() => setView("contracts")}>合同明细</button>
                <button className={`chip ${view === "cash" ? "active" : ""}`} onClick={() => setView("cash")}>回款安排与权重</button>
              </div>
            </div>
            {view === "contracts" ? (
              <DataTable columns={[
                { key: "name", title: "合同", render: (r: ContractRow) => <span className="link-cell" onClick={() => setDrawerId(r.id)}>{r.name}</span> },
                { key: "customerName", title: "客户" }, { key: "ownerName", title: "负责人" },
                { key: "signDate", title: "签约日期", render: (r: ContractRow) => r.signDate?.slice(0, 10) ?? "待确认" },
                { key: "amount", title: "合同金额", render: (r: ContractRow) => <span className="num money">{money(r.amount)}</span> },
                { key: "received", title: "合同已收款", render: (r: ContractRow) => <span className="num money">{money(r.received)}</span> },
                { key: "outstanding", title: "合同待收款", render: (r: ContractRow) => <span className="num money warn">{money(r.outstanding)}</span> },
                { key: "invoiced", title: "已开票金额", render: (r: ContractRow) => <span className="num money">{money(r.invoiced)}</span> },
                { key: "invoiceReceived", title: "已开票已收款", render: (r: ContractRow) => r.invoiceReceived === null ? <Badge tone="amber">待核实</Badge> : <span className="num money">{money(r.invoiceReceived)}</span> },
                { key: "invoiceUnpaid", title: "已开票待收款", render: (r: ContractRow) => r.invoiceUnpaid === null ? <Badge tone="amber">待核实</Badge> : <span className="num money">{money(r.invoiceUnpaid)}</span> },
                { key: "category", title: "交易分类", render: (r: ContractRow) => (r.category === "software_commission" ? "软件返佣" : "我方业务") + (r.classificationConfirmed ? "" : "（待核）") },
              ]} rows={data.contracts.items} />
            ) : (
              <DataTable columns={[
                { key: "name", title: "合同", render: (r: CashRow) => <span className="link-cell" onClick={() => setDrawerId(r.contractId)}>{r.name}</span> },
                { key: "customerName", title: "客户" }, { key: "ownerName", title: "负责人" },
                { key: "amount", title: "待收款", render: (r: CashRow) => <span className="num money">{money(r.amount)}</span> },
                { key: "expectedDate", title: "预计回款" },
                { key: "weight", title: "参考把握", render: (r: CashRow) => `${r.weight}%` },
                { key: "weighted", title: "谨慎预计收款", render: (r: CashRow) => <span className="num money">{money(r.weighted)}</span> },
                { key: "basis", title: "判断依据", render: (r: CashRow) => <span className="muted" style={{ fontSize: 12 }}>{r.basis.join("；")}</span> },
              ]} rows={data.cashProjection.details.items} />
            )}
          </section>
          <p className="muted" style={{ fontSize: 12 }}>生成于 {new Date(data.generatedAt).toLocaleString("zh-CN")}。金额为当前单据累计值，预计时间和权重可作跟催参考。</p>
        </>
      ))}

      {tab === "funnel" && (!funnel ? <Loading /> : (
        <div>
        <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
          <div className="stat-card static"><div className="stat-label">跟进中商机</div><div className="stat-value" style={{ color: "#2b5ce6" }}>{funnel.summary.openCount}</div><div className="stat-sub">{shortMoney(funnel.summary.openAmount)}</div></div>
          <div className="stat-card static"><div className="stat-label">已成交</div><div className="stat-value ok">{funnel.summary.wonCount}</div><div className="stat-sub">{shortMoney(funnel.summary.wonAmount)}</div></div>
          <div className="stat-card static"><div className="stat-label">已掉单</div><div className="stat-value warn">{funnel.summary.lostCount}</div><div className="stat-sub">{shortMoney(funnel.summary.lostAmount)}</div></div>
          <div className="stat-card static"><div className="stat-label">线索转化率</div><div className="stat-value">{funnel.summary.leadConversion.rate}%</div><div className="stat-sub">{funnel.summary.leadConversion.convertedLeads}/{funnel.summary.leadConversion.totalLeads} 线索转化 · {funnel.summary.leadConversion.oppsFromLeads}商机来自线索</div></div>
        </div>
        <section className="card">
          <h3 className="card-title">开放商机阶段分布</h3>
          <DataTable columns={[
            { key: "name", title: "阶段", render: (r: FunnelResult["summary"]["stageDistribution"][0]) => <span className="cell-main">{r.name}</span> },
            { key: "count", title: "商机数" },
            { key: "amount", title: "金额", render: (r: FunnelResult["summary"]["stageDistribution"][0]) => <span className="num money">{money(r.amount)}</span> },
          ]} rows={funnel.summary.stageDistribution.map((x) => ({ ...x, id: x.code }))} />
        </section>
        <section className="card">
          <h3 className="card-title">销售漏斗统计</h3>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>沿用上方日期及人员权限。点击数量查看明细；掉单报价是机会口径，不是实际收入损失。线索转化率=已转化线索/线索总数。</p>
          <DataTable columns={[
            { key: "name", title: "阶段", render: (g: { key: string; name: string; rows: FunnelItem[] }) => <span className="link-cell" onClick={() => { setGroup(g.key); setKeyword(""); }}>{g.name}</span> },
            { key: "count", title: "数量", render: (g: { key: string; name: string; rows: FunnelItem[] }) => g.rows.length },
            { key: "amount", title: "金额合计", render: (g: { key: string; name: string; rows: FunnelItem[] }) => <span className="num money">{money(groupSum(g.rows))}</span> },
          ]} rows={groups.map((g) => ({ ...g, id: g.key }))} onRow={(g) => { setGroup(g.key); setKeyword(""); }} />
          {current && (
            <div style={{ marginTop: 16 }}>
              <div className="card-head">
                <h3 className="card-title">{current.name}明细（{drillRows.length}）</h3>
                <input className="search" placeholder="搜索客户/商机/原因/负责人…" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
              </div>
              <DataTable columns={[
                { key: "name", title: current.key === "lost" ? "掉单商机" : "名称", render: (r: FunnelItem) => <span className="cell-main">{r.name}</span> },
                { key: "customerName", title: "客户", render: (r: FunnelItem) => r.customerId ? <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${r.customerId}`; }}>{r.customerName}</span> : r.customerName },
                { key: "amount", title: "金额", render: (r: FunnelItem) => r.amount === null ? "—" : <span className="num money">{money(r.amount)}</span> },
                { key: "stageName", title: "最后阶段" },
                { key: "lossReason", title: "掉单原因", render: (r: FunnelItem) => enumLabel(r.lossReason) },
                { key: "channel", title: "渠道", render: (r: FunnelItem) => r.channel || "—" },
                { key: "ownerName", title: "负责人" },
                { key: "nextAction", title: "下一步", render: (r: FunnelItem) => r.nextAction ?? "—" },
              ]} rows={drillRows.map((r, i) => ({ ...r, id: r.opportunityId ?? r.leadId ?? i }))} />
            </div>
          )}
        </section>
        </div>
      ))}

      {tab === "matrix" && (
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">年度回款矩阵 · 计划 vs 实收</h3>
            <select style={{ width: 110 }} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}年</option>)}
            </select>
          </div>
          {!matrix ? <Loading /> : (
            <DataTable columns={[
              { key: "month", title: "月份", render: (m: { month: string; planned: number; received: number }) => m.month.slice(5) + "月" },
              { key: "planned", title: "计划应收", render: (m: { month: string; planned: number; received: number }) => <span className="num money">{money(m.planned)}</span> },
              { key: "received", title: "实际回款", render: (m: { month: string; planned: number; received: number }) => <span className="num money">{money(m.received)}</span> },
              { key: "diff", title: "差额", render: (m: { month: string; planned: number; received: number }) => <span className={`num money ${m.received < m.planned ? "warn" : "ok"}`}>{money(m.received - m.planned)}</span> },
            ]} rows={matrix.map((m, i) => ({ ...m, id: i }))} />
          )}
        </section>
      )}
      {drawerId !== null && <ContractDrawer contractId={drawerId} onClose={() => setDrawerId(null)} />}
    </div>
  );
}