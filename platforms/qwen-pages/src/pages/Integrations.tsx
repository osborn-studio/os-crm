import { useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, Empty, ErrorNote, Loading, PageHead } from "../ui";
import { User } from "../types";

interface Overview {
  configured: boolean; corpId: string; clientIdMasked: string; capabilities: string[];
  org: { departments: number; users: number; linked: number; active: number };
  flows: { id: number; name: string; bizType: string; status: string; version: number; nodeCount: number }[];
  sync: { calendar_pull: boolean; calendar_push: boolean; todo_push: boolean; last_sync_at: string | null; last_error: string } | null;
}
interface OrgUser { id: number; name: string; username: string; role: string; dept_name: string; linked: boolean; status: string }

const ROLE: Record<string, string> = { admin: "管理员", boss: "老板", manager: "销售主管", sales: "销售", member: "成员" };

export function IntegrationsPage({ user }: { user: User }) {
  const [tab, setTab] = useState("org");
  const [ov, setOv] = useState<Overview | null>(null);
  const [org, setOrg] = useState<{ users: OrgUser[]; departments: { id: number; name: string }[] } | null>(null);
  const [error, setError] = useState("");
  const [testMsg, setTestMsg] = useState("");
  const [syncMsg, setSyncMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get<Overview>("/api/integrations/overview").then(setOv).catch((e) => setError(errText(e)));
    if (user.role === "admin") api.get<typeof org>("/api/integrations/org").then(setOrg).catch(() => {});
  }, [user.role]);
  useEffect(() => { load(); }, [load]);

  const test = async () => {
    setBusy(true); setTestMsg("");
    try { const r = await api.post<{ ok: boolean; message: string }>("/api/integrations/test", {}); setTestMsg(r.message); }
    catch (e) { setTestMsg(errText(e)); }
    finally { setBusy(false); }
  };
  const saveSync = async (patch: Record<string, boolean>) => {
    if (!ov?.sync) return;
    const next = { ...ov.sync, ...patch };
    await api.post("/api/dingtalk-sync/settings", { calendarPull: next.calendar_pull, calendarPush: next.calendar_push, todoPush: next.todo_push });
    load();
  };
  const runSync = async () => {
    setBusy(true); setSyncMsg("");
    try { const r = await api.post<{ pulled: number; pushed: number; todos: number; errors: string[] }>("/api/dingtalk-sync/run", {}); setSyncMsg(`拉取${r.pulled} 推送${r.pushed} 待办${r.todos}${r.errors.length ? " 错误：" + r.errors.join("；") : ""}`); load(); }
    catch (e) { setSyncMsg(errText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <PageHead eyebrow="Integration · 钉钉集成" title="钉钉集成" sub="组织对照 / 原生审批 / 本人日程提醒 / 企业接口 · 旧授权不随迁移，重新绑定后先只读核对" />
      <ErrorNote text={error} />
      {!ov ? <Loading /> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
            <div className="stat-card static"><div className="stat-label">企业凭证</div><div className="stat-value" style={{ fontSize: 16 }}>{ov.configured ? "已配置" : "未配置"}</div><div className="stat-sub">{ov.clientIdMasked || "—"}</div></div>
            <div className="stat-card static"><div className="stat-label">部门 / 人员</div><div className="stat-value" style={{ fontSize: 16 }}>{ov.org.departments} / {ov.org.users}</div></div>
            <div className="stat-card static"><div className="stat-label">已绑定钉钉</div><div className="stat-value" style={{ fontSize: 16 }}>{ov.org.linked}</div><div className="stat-sub">启用 {ov.org.active}</div></div>
            <div className="stat-card static"><div className="stat-label">审批流程</div><div className="stat-value" style={{ fontSize: 16 }}>{ov.flows.length}</div></div>
          </div>
          <div className="tabs">
            {[["org", "组织人员对照"], ["approval", "原生审批"], ["sync", "本人日程/提醒"], ["api", "企业接口"]].map(([k, l]) => (
              <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>

          {tab === "org" && (
            <section className="card">
              <h3 className="card-title">组织人员对照（{org?.users.length ?? 0}人 · {org?.departments.length ?? 0}部门）</h3>
              <div className="info-note">钉钉扫码登录后自动绑定unionId到唯一CRM身份。未绑定人员显示"未绑定"，需本人扫码一次。同名不同人不自动合并。</div>
              {!org ? <Loading /> : (
                <DataTable columns={[
                  { key: "name", title: "姓名", render: (u: OrgUser) => <span className="cell-main">{u.name}</span> },
                  { key: "username", title: "账号", render: (u: OrgUser) => <span className="muted">{u.username}</span> },
                  { key: "role", title: "角色", render: (u: OrgUser) => ROLE[u.role] ?? u.role },
                  { key: "dept_name", title: "部门", render: (u: OrgUser) => u.dept_name || "未分配" },
                  { key: "linked", title: "钉钉绑定", render: (u: OrgUser) => u.linked ? <Badge tone="green">已绑定</Badge> : <Badge tone="gray">未绑定</Badge> },
                  { key: "status", title: "状态", render: (u: OrgUser) => u.status === "active" ? <Badge tone="green">启用</Badge> : <Badge tone="red">停用</Badge> },
                ]} rows={org.users} />
              )}
            </section>
          )}

          {tab === "approval" && (
            <section className="card">
              <h3 className="card-title">审批流程与原生审批</h3>
              <div className="info-note">内部审批与外部签章独立：审批通过仅进入"允许签约"，不自动制造签约/应收。或签一人同意即结束，其余人显示"未审核（或签已结束）"。钉钉原生审批结果回写同一状态机，待办完成不代表审批通过。</div>
              <DataTable columns={[
                { key: "name", title: "流程", render: (f: Overview["flows"][0]) => <span className="cell-main">{f.name}</span> },
                { key: "bizType", title: "业务类型", render: (f: Overview["flows"][0]) => f.bizType === "contract" ? "合同" : f.bizType },
                { key: "nodeCount", title: "节点数" },
                { key: "version", title: "版本", render: (f: Overview["flows"][0]) => `v${f.version}` },
                { key: "status", title: "状态", render: (f: Overview["flows"][0]) => <Badge tone={f.status === "active" ? "green" : "gray"}>{f.status === "active" ? "已发布" : "停用"}</Badge> },
              ]} rows={ov.flows} />
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>历史钉钉原生或签联调单已归档（审批中心可查），不重发历史通知。新原生审批需逐单预演确认后外发。</p>
            </section>
          )}

          {tab === "sync" && (
            <section className="card">
              <h3 className="card-title">本人日程与提醒同步</h3>
              {!ov.sync ? <Empty text="尚未配置同步" /> : (
                <>
                  <div className="filter-row" style={{ marginBottom: 10 }}>
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={ov.sync.calendar_pull} onChange={(e) => saveSync({ calendar_pull: e.target.checked })} />拉取钉钉日程→CRM</label>
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={ov.sync.calendar_push} onChange={(e) => saveSync({ calendar_push: e.target.checked })} />推送CRM日程→钉钉</label>
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={ov.sync.todo_push} onChange={(e) => saveSync({ todo_push: e.target.checked })} />审批待办→钉钉</label>
                    <button className="btn btn-primary btn-small" disabled={busy} onClick={runSync}>{busy ? "同步中…" : "立即同步"}</button>
                  </div>
                  <p className="muted" style={{ fontSize: 12 }}>上次同步：{ov.sync.last_sync_at ? String(ov.sync.last_sync_at).slice(0, 19).replace("T", " ") : "从未"}{ov.sync.last_error ? ` · 错误：${ov.sync.last_error}` : ""}</p>
                  <p className="muted" style={{ fontSize: 12 }}>范围：今天起至未来60天，历史日程只读归档不重发。需先扫码绑定钉钉身份。</p>
                  {syncMsg && <div className={syncMsg.startsWith("拉取") ? "ok-note" : "error-note"}>{syncMsg}</div>}
                </>
              )}
            </section>
          )}

          {tab === "api" && (
            <section className="card">
              <h3 className="card-title">企业接口配置</h3>
              <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
                <div className="info-item"><span className="info-k">企业CorpId</span><span className="info-v">{ov.corpId || "未配置"}</span></div>
                <div className="info-item"><span className="info-k">Client ID</span><span className="info-v">{ov.clientIdMasked || "未配置"}</span></div>
                <div className="info-item"><span className="info-k">所需权限</span><span className="info-v">{ov.capabilities.join("；")}</span></div>
              </div>
              <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy || !ov.configured} onClick={test}>{busy ? "测试中…" : "连接测试"}</button>
              {testMsg && <div className={testMsg.includes("有效") ? "ok-note" : "error-note"}>{testMsg}</div>}
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>凭证存于平台环境变量，不进源码/前端。回调地址：{window.location.origin}/auth/dingtalk/callback</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}