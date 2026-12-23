import { useEffect, useState } from "react";
import { api, errText, defaultPersonRange } from "../api";
import { Dashboard as Data, KINDS, STAGES, User, money, shortMoney } from "../types";
import { useEffect as useEff } from "react";
import { Empty, ErrorNote, FilterBar, Loading, PageHead, StatCard, useFilters } from "../ui";

export function Dashboard({ user }: { user: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const { filters, set, qs } = useFilters("created_at");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  useEff(() => { if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [user.role]);

  useEffect(() => {
    api.get<Data>(`/api/dashboard?${qs}`).then(setData).catch((e) => setError(errText(e)));
  }, [qs]);

  if (error) return <ErrorNote text={error} />;
  if (!data) return <Loading />;
  const maxMonth = Math.max(1, ...data.months.map((m) => m.cents));

  return (
    <div>
      <PageHead eyebrow="Business Workspace · 经营工作台" title={`经营工作台`} sub={`${user.name} · 默认${defaultPersonRange === "company" ? "全公司" : "本人"}，可切换人员/日期 · 指标与名称均可点击穿透`} />
      <FilterBar filters={filters} set={set} users={user.role === "admin" ? users : undefined}
        sortFields={[{ key: "created_at", label: "录入日期" }]} note="时间/人员范围贯穿指标与钻取" />
      <div className="stat-grid">
        <div onClick={() => { window.location.hash = "#/customers"; }}><StatCard label="客户数" value={String(data.customerCount)} sub={`进行中商机 ${data.openCount} · 已成交 ${data.wonCount}`} /></div>
        <div onClick={() => { window.location.hash = "#/board"; }}><StatCard label="进行中管道" value={shortMoney(data.pipelineCents)} sub="未成交/未掉单商机合计 · 点击看板" /></div>
        <div onClick={() => { window.location.hash = "#/analytics"; }}><StatCard label={data.periodActive ? "本期签约合同额" : "有效合同额"} value={shortMoney(data.contractCents)} sub={data.periodActive ? `${data.contractCount} 份 · 待收 ${shortMoney(data.outstandingCents)}` : `已签约/已完成 ${data.contractCount} 份 · 点击穿透`} /></div>
        <div onClick={() => { window.location.hash = "#/collections"; }}><StatCard label={data.periodActive ? "本期回款" : "累计回款"} value={shortMoney(data.receivedCents)} sub={data.periodActive ? `${data.receivedCount ?? 0} 笔 · 按收款日期筛选` : `合同待收 ${shortMoney(data.outstandingCents)} · 点击穿透`} /></div>
      </div>
      <div className="grid-2">
        <section className="card">
          <h3 className="card-title">近6月回款</h3>
          <div className="bars">
            {data.months.map((m) => (
              <div className="bar-col" key={m.month}>
                <div className="bar-value">{m.cents > 0 ? shortMoney(m.cents) : ""}</div>
                <div className="bar-track">
                  <div className="bar-fill" style={{ height: `${Math.round((m.cents / maxMonth) * 100)}%` }} />
                </div>
                <div className="bar-label">{m.month.slice(5)}月</div>
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <h3 className="card-title">重点商机 Top5</h3>
          {data.topOpportunities.length === 0 ? <Empty text="暂无进行中商机" /> : (
            <ul className="rank-list">
              {data.topOpportunities.map((o) => (
                <li key={o.id}>
                  <div className="rank-main">
                    <span className="rank-title link-cell" onClick={() => { window.location.hash = `#/opportunities/${o.id}`; }}>{o.title}</span>
                    <span className="rank-sub">{o.customer?.id ? <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${o.customer!.id}`; }}>{o.customer?.name}</span> : (o.customer?.name ?? "")} · {STAGES[o.stage]}</span>
                  </div>
                  <span className="rank-amount">{money(o.amount_cents)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="card">
        <h3 className="card-title">最近跟进</h3>
        {data.recentFollowUps.length === 0 ? <Empty text="暂无跟进记录" /> : (
          <ul className="feed">
            {data.recentFollowUps.map((f) => (
              <li key={f.id}>
                <div className="feed-meta">
                  <span className="feed-customer">{f.customer?.id ? <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${f.customer!.id}`; }}>{f.customer?.name}</span> : (f.customer?.name ?? "未知客户")}</span>
                  <span className="feed-kind">{KINDS[f.kind] ?? f.kind}</span>
                  <span className="feed-time">{String(f.created_at).slice(0, 16).replace("T", " ")}</span>
                </div>
                <div className="feed-content">{f.content}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}