import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { User } from "../types";
import { Badge, Empty, ErrorNote, Field, Loading, Modal, PageHead } from "../ui";

export function Settings({ user }: { user: User }) {
  return (
    <div>
      <PageHead title="设置" sub="个人密码与人员管理" />
      <ChangePassword />
      {user.role === "admin" && <UserManager currentUser={user} />}
      <section className="card">
        <h3 className="card-title">关于本系统</h3>
        <p className="muted">伴圆CRM · 千问个人版。业务设计复用伴圆CRM（客户→跟进→商机→合同→回款）。本版本不含审批引擎、网银/税务/会计对接；回款仅为手工登记与CSV导入的记账数据。钉钉登录与组织同步为二期能力。</p>
      </section>
    </div>
  );
}

function ChangePassword() {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setMsg("");
    if (newPassword !== confirm) { setError("两次输入的新密码不一致"); return; }
    setBusy(true);
    try { await api.post("/api/auth/password", { oldPassword, newPassword }); setMsg("密码已修改"); setOldPassword(""); setNewPassword(""); setConfirm(""); }
    catch (err) { setError(errText(err)); }
    finally { setBusy(false); }
  };
  return (
    <section className="card">
      <h3 className="card-title">修改密码</h3>
      <form onSubmit={submit} className="narrow-form">
        <Field label="原密码"><input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="新密码（至少8位）"><input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" /></Field>
        <Field label="确认新密码"><input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></Field>
        <ErrorNote text={error} />
        {msg ? <div className="ok-note">{msg}</div> : null}
        <button className="btn btn-primary" disabled={busy}>{busy ? "提交中…" : "修改密码"}</button>
      </form>
    </section>
  );
}

function UserManager({ currentUser }: { currentUser: User }) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);

  const load = useCallback(() => {
    api.get<{ users: User[] }>("/api/users").then((r) => setUsers(r.users)).catch((e) => setError(errText(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggleStatus = async (u: User) => {
    const next = u.status === "active" ? "disabled" : "active";
    if (!window.confirm(`确认${next === "disabled" ? "停用" : "启用"} ${u.name}（${u.username}）？`)) return;
    try { await api.post(`/api/users/${u.id}/status`, { status: next }); load(); }
    catch (err) { setError(errText(err)); }
  };

  const [depts, setDepts] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { api.get<{ departments: { id: number; name: string }[] }>("/api/departments").then((r) => setDepts(r.departments)).catch(() => {}); }, []);
  const ROLE_LABEL: Record<string, string> = { admin: "管理员", boss: "老板", manager: "销售主管", sales: "销售", member: "成员" };
  const SCOPE: Record<string, string> = { admin: "全公司", boss: "全公司", manager: "本部门及下属", sales: "本人", member: "本人" };
  const setRole = async (u: User, role: string) => {
    try { await api.post(`/api/users/${u.id}/role`, { role }); load(); }
    catch (err) { setError(errText(err)); }
  };
  const setDept = async (u: User, deptId: string) => {
    try { await api.post(`/api/users/${u.id}/dept`, { deptId: deptId ? Number(deptId) : null }); load(); }
    catch (err) { setError(errText(err)); }
  };
  const setDefaultScope = async (u: User, scope: string) => {
    try { await api.post(`/api/users/${u.id}/default-scope`, { scope }); load(); }
    catch (err) { setError(errText(err)); }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h3 className="card-title">组织与权限</h3>
        <button className="btn btn-small" onClick={() => setCreating(true)}>+ 新增人员</button>
      </div>
      <div className="info-note">数据范围=角色权限上限（管理员/老板=全公司；销售主管=本部门及下属；销售/成员=本人）。默认视角=登录时首屏看到的范围，管理员可设为"全公司"使其登录即见全部，仍可手动切换。后端与MCP实时复用同一范围，变更即时生效。</div>
      <ErrorNote text={error} />
      {!users ? <Loading /> : users.length === 0 ? <Empty text="暂无人员" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>姓名</th><th>账号</th><th>角色</th><th>部门</th><th>数据范围</th><th>默认视角</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="cell-main">{u.name}</td>
                  <td className="muted">{u.username}</td>
                  <td><select style={{ width: 110 }} value={u.role} onChange={(e) => setRole(u, e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                  <td><select style={{ width: 130 }} value={(u as User & { dept_id?: number }).dept_id ?? ""} onChange={(e) => setDept(u, e.target.value)}><option value="">未分配</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></td>
                  <td><Badge tone={u.role === "admin" || u.role === "boss" ? "blue" : u.role === "manager" ? "amber" : "gray"}>{SCOPE[u.role] ?? "本人"}</Badge></td>
                  <td>{u.role === "admin" || u.role === "boss"
                    ? <select style={{ width: 100 }} value={u.default_scope === "company" ? "company" : "self"} onChange={(e) => setDefaultScope(u, e.target.value)}><option value="self">本人</option><option value="company">全公司</option></select>
                    : <span className="muted">本人</span>}</td>
                  <td>{u.status !== "active" ? <Badge tone="red">停用</Badge> : <Badge tone="green">启用</Badge>}</td>
                  <td><div className="btn-group">
                    <button className="btn btn-small" onClick={() => setResetting(u)}>重置密码</button>
                    {u.id !== currentUser.id && <button className="btn btn-small" onClick={() => toggleStatus(u)}>{u.status === "active" ? "停用" : "启用"}</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="card-title" style={{ marginTop: 16 }}>部门（{depts.length}）</h3>
      <div className="contact-cards">{depts.map((d) => <div className="contact-card" key={d.id}>{d.name}</div>)}</div>
      {creating && <CreateUser onClose={() => setCreating(false)} onDone={() => { setCreating(false); load(); }} onError={setError} />}
      {resetting && <ResetPassword target={resetting} onClose={() => setResetting(null)} onDone={() => { setResetting(null); load(); }} onError={setError} />}
    </section>
  );
}

function CreateUser({ onClose, onDone, onError }: { onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [username, setUsername] = useState(""); const [name, setName] = useState("");
  const [role, setRole] = useState("member"); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [localError, setLocalError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setLocalError("");
    try { await api.post("/api/users", { username, name, role, password }); onDone(); }
    catch (err) { setLocalError(errText(err)); onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="新增人员" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="用户名 *"><input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="3-60位字母/数字/_@.-" /></Field>
        <Field label="姓名 *"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="角色">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="member">成员（仅本人数据）</option>
            <option value="admin">管理员（全部数据）</option>
          </select>
        </Field>
        <Field label="初始密码（至少8位）*"><input value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <ErrorNote text={localError} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "创建中…" : "创建"}</button>
      </form>
    </Modal>
  );
}

function ResetPassword({ target, onClose, onDone, onError }: { target: User; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false); const [localError, setLocalError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setLocalError("");
    try { await api.post(`/api/users/${target.id}/reset-password`, { password }); onDone(); }
    catch (err) { setLocalError(errText(err)); onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title={`重置密码 · ${target.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="新密码（至少8位）"><input value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <p className="muted">重置后该人员所有登录会话将失效。</p>
        <ErrorNote text={localError} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "提交中…" : "确认重置"}</button>
      </form>
    </Modal>
  );
}