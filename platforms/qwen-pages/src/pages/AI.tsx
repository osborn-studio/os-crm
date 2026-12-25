import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, Empty, ErrorNote, Field, Loading, Modal, PageHead } from "../ui";
import { User } from "../types";

interface Grant { id: number; purpose: string; capabilities: string[]; budget: number; admitted_calls: number; status: string; expires_at: string; created_at: string }
interface Proposal { id: number; grant_id: number; title: string; content: string; customer_id: number | null; plan_date: string | null; status: string; decision_note: string; created_at: string; grant?: { purpose: string } }
interface Execution { id: number; proposal_id: number; action_id: number; receipt: { actionId?: number; title?: string }; created_at: string }

const CAPS = [["customer.search", "客户查询"], ["customer.get", "客户详情"], ["report.read", "报表读取"], ["action.propose", "行动预演"], ["action.execute", "行动执行"]];
const STATUS: Record<string, [string, "amber" | "green" | "red" | "blue" | "gray"]> = { pending: ["待核对", "amber"], approved: ["已批准", "blue"], rejected: ["已拒绝", "red"], executed: ["已执行", "green"], cancelled: ["已取消", "gray"] };

export function AIPage({ user }: { user: User }) {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState("");
  const [execs, setExecs] = useState<Record<number, Execution>>({});

  const load = useCallback(() => {
    api.get<{ grants: Grant[] }>("/api/agent/grants").then((r) => setGrants(r.grants)).catch((e) => setError(errText(e)));
    api.get<{ proposals: Proposal[] }>("/api/agent/proposals").then((r) => setProposals(r.proposals)).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (p: Proposal, decision: string) => {
    const note = window.prompt(decision === "approve" ? "批准意见（可选）：" : "拒绝原因：") ?? "";
    if (decision === "reject" && !note) return;
    try { await api.post(`/api/agent/proposals/${p.id}/decide`, { decision, note }); load(); }
    catch (e) { setError(errText(e)); }
  };
  const execute = async (p: Proposal) => {
    if (!window.confirm(`执行已批准的建议「${p.title}」？将创建一条行动计划并生成回执。`)) return;
    try {
      const r = await api.post<{ execution: Execution }>(`/api/agent/proposals/${p.id}/execute`, {});
      setExecs((m) => ({ ...m, [p.id]: r.execution })); load();
    } catch (e) { setError(errText(e)); }
  };
  const revoke = async (g: Grant) => {
    if (!window.confirm(`撤销委托「${g.purpose}」？撤销后该凭证立即失效。`)) return;
    try { await api.post(`/api/agent/grants/${g.id}/revoke`, {}); load(); }
    catch (e) { setError(errText(e)); }
  };

  return (
    <div>
      <PageHead eyebrow="AI · Agent Workspace" title="AI与智能体" sub="受限委托闭环：读资料→提候选→人工核对→授权执行→回执。读写与网页同权限，财务/审批决定不开放。" />
      <div className="agent-steps">
        {["读资料", "提候选", "人工核对", "授权执行", "回执"].map((s, i) => <div className="agent-step" key={s}><span className="agent-step-n">{i + 1}</span>{s}</div>)}
      </div>
      <div className="info-note">当前为规则化委托执行框架，<b>未内置大模型</b>（不虚构模型接通）。外部模型/千问通过 MCP 用委托凭证调用 action.propose 提出建议，须经本人在此核对批准后才执行。MCP只读工具（crm_dashboard等）独立可用。</div>
      <ErrorNote text={error} />
      {newToken && (
        <div className="ok-note">委托凭证（仅显示一次，请安全保存）：<code style={{ wordBreak: "break-all" }}>{newToken}</code>
          <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => setNewToken("")}>关闭</button></div>
      )}
      <section className="card">
        <div className="card-head"><h3 className="card-title">限时委托</h3><button className="btn btn-primary btn-small" onClick={() => setCreating(true)}>+ 创建委托</button></div>
        {!grants ? <Loading /> : grants.length === 0 ? <Empty text="暂无委托" /> : (
          <div className="table-wrap"><table className="data">
            <thead><tr><th>用途</th><th>能力</th><th>预算</th><th>期限</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>{grants.map((g) => (
              <tr key={g.id}>
                <td className="cell-main">{g.purpose}</td>
                <td className="muted" style={{ fontSize: 12 }}>{g.capabilities.map((c) => CAPS.find((x) => x[0] === c)?.[1] ?? c).join("、")}</td>
                <td className="num">{g.admitted_calls}/{g.budget}</td>
                <td className="muted" style={{ fontSize: 12 }}>{String(g.expires_at).slice(0, 16).replace("T", " ")}</td>
                <td><Badge tone={g.status === "active" ? "green" : "gray"}>{g.status === "active" ? "有效" : g.status === "revoked" ? "已撤销" : "已过期"}</Badge></td>
                <td>{g.status === "active" && <button className="btn btn-small btn-danger" onClick={() => revoke(g)}>撤销</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <section className="card">
        <h3 className="card-title">待核对建议与执行回执</h3>
        {!proposals ? <Loading /> : proposals.length === 0 ? <Empty text="暂无建议。外部智能体通过委托凭证提出行动建议后，会出现在这里待你核对。" /> : (
          <ul className="feed">
            {proposals.map((p) => (
              <li key={p.id}>
                <div className="feed-meta">
                  <span className="feed-customer">{p.title}</span>
                  <Badge tone={STATUS[p.status]?.[1] ?? "gray"}>{STATUS[p.status]?.[0] ?? p.status}</Badge>
                  <span className="muted">委托：{p.grant?.purpose ?? ""}</span>
                  <span className="feed-time">{String(p.created_at).slice(0, 16).replace("T", " ")}</span>
                </div>
                <div className="feed-content">{p.content}{p.plan_date ? `\n计划日期：${p.plan_date}` : ""}</div>
                {p.decision_note ? <div className="muted" style={{ fontSize: 12 }}>核对意见：{p.decision_note}</div> : null}
                <div className="btn-group" style={{ marginTop: 6 }}>
                  {p.status === "pending" && <><button className="btn btn-small btn-primary" onClick={() => decide(p, "approve")}>批准</button><button className="btn btn-small btn-danger" onClick={() => decide(p, "reject")}>拒绝</button></>}
                  {p.status === "approved" && <button className="btn btn-small btn-primary" onClick={() => execute(p)}>执行</button>}
                  {p.status === "executed" && (execs[p.id] ? <span className="ok" style={{ fontSize: 12 }}>✓ 已生成行动 #{execs[p.id].action_id}</span> : <span className="ok" style={{ fontSize: 12 }}>✓ 已执行</span>)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {creating && <CreateGrant onClose={() => setCreating(false)} onCreated={(t) => { setCreating(false); setNewToken(t); load(); }} onError={setError} />}
    </div>
  );
}

function CreateGrant({ onClose, onCreated, onError }: { onClose: () => void; onCreated: (token: string) => void; onError: (s: string) => void }) {
  const [purpose, setPurpose] = useState("");
  const [caps, setCaps] = useState<string[]>(["customer.search", "action.propose", "action.execute"]);
  const [ttl, setTtl] = useState("60");
  const [budget, setBudget] = useState("100");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api.post<{ token: string }>("/api/agent/grants", { purpose, capabilities: caps, ttlMinutes: Number(ttl), budget: Number(budget) });
      onCreated(r.token);
    } catch (err) { onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="创建限时委托" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="用途 *"><input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="如：千问助手查客户并提跟进建议" /></Field>
        <Field label="能力（勾选授权）">
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {CAPS.map(([k, label]) => (
              <label key={k} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                <input type="checkbox" style={{ width: "auto" }} checked={caps.includes(k)} onChange={(e) => setCaps(e.target.checked ? [...caps, k] : caps.filter((x) => x !== k))} />{label}
              </label>
            ))}
          </div>
        </Field>
        <div className="btn-group">
          <Field label="期限（分钟，≤1440）"><input value={ttl} onChange={(e) => setTtl(e.target.value)} inputMode="numeric" style={{ width: 120 }} /></Field>
          <Field label="调用预算（≤1000）"><input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="numeric" style={{ width: 120 }} /></Field>
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "创建中…" : "创建并生成凭证"}</button>
      </form>
    </Modal>
  );
}