import { useState } from "react";
import { api, errText } from "../api";
import { AttachmentPanel, Badge, DataTable, Empty, FormModal, Loading, PageHead, REC, useList } from "../ui";
import { ORDER_STATUS, PROJECT_STATUS, Project, ProjectTask, TASK_STATUS, User, money } from "../types";

const PROJECT_STAGE: Record<string, string> = { planning: "规划中", active: "进行中", delivery: "交付中", acceptance: "验收中", accepted: "已验收", closed: "已结项" };
const stageLabel = (p: Project) => PROJECT_STAGE[p.stage ?? ""] ?? PROJECT_STATUS[p.status] ?? p.status;

export function ProjectsPage({ user }: { user: User }) {
  const { rows, error, reload } = useList<Project>("/api/projects");
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ project: Project; tasks: ProjectTask[]; orders?: { id: number; code: string; title: string; amount_cents: number; status: string; order_date: string | null }[] } | null>(null);
  const [taskForm, setTaskForm] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [err, setErr] = useState("");

  const openDetail = async (id: number) => {
    setDetailId(id);
    try { setDetail(await api.get(`/api/projects/${id}`)); } catch (e) { setErr(errText(e)); }
    if (user.role === "admin") api.get<{ users: User[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {});
  };

  if (detailId && detail) {
    const p = detail.project;
    return (
      <div>
        <div className="detail-head">
          <button className="link-btn" onClick={() => { setDetailId(null); setDetail(null); reload(); }}>‹ 返回项目列表</button>
          <h2>{p.name}</h2>
          <div className="detail-meta">
            <span>{p.customer?.id ? <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${p.customer!.id}`; }}>{p.customer?.name}</span> : p.customer?.name}</span><span>负责人 {p.manager?.name ?? "—"}</span>
            <Badge tone={p.stage === "accepted" || p.stage === "closed" || p.status === "accepted" || p.status === "closed" ? "green" : p.stage === "acceptance" ? "amber" : "blue"}>{stageLabel(p)}</Badge>
          </div>
        </div>
        {err ? <div className="error-note">{err}</div> : null}
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">项目任务</h3>
            <div className="btn-group">
              <select style={{ width: 160 }} value={p.status} onChange={async (e) => { await api.patch(`/api/projects/${p.id}`, { status: e.target.value }); openDetail(p.id); }}>
                {Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button className="btn btn-small" onClick={() => setTaskForm(true)}>+ 新任务</button>
            </div>
          </div>
          {detail.tasks.length === 0 ? <Empty text="暂无任务" /> : (
            <DataTable columns={[
              { key: "title", title: "任务", render: (t: ProjectTask) => <span className="cell-main">{t.title}</span> },
              { key: "assignee", title: "执行人", render: (t: ProjectTask) => t.assignee?.name ?? "未指派" },
              { key: "status", title: "状态", render: (t: ProjectTask) => <Badge tone={t.status === "done" ? "green" : t.status === "doing" ? "blue" : "gray"}>{TASK_STATUS[t.status]}</Badge> },
              { key: "hours", title: "工时", render: (t: ProjectTask) => <span className="num">{t.hours}</span> },
              { key: "due_date", title: "截止", render: (t: ProjectTask) => t.due_date ?? "—" },
              { key: "_a", title: "操作", render: (t: ProjectTask) => (
                <div className="btn-group">
                  {t.status !== "done" && <button className="btn btn-small" onClick={async () => { await api.patch(`/api/tasks/${t.id}`, { status: t.status === "pending" ? "doing" : "done" }); openDetail(p.id); }}>{t.status === "pending" ? "开始" : "完成"}</button>}
                </div>
              ) },
            ]} rows={detail.tasks} />
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">关联订单（{detail.orders?.length ?? 0}）</h3>
            <button className="btn btn-small" onClick={() => { window.location.hash = "#/orders"; }}>前往订单管理</button>
          </div>
          {!detail.orders || detail.orders.length === 0 ? <Empty text="暂无关联订单（可在订单详情中将订单挂到本项目）" /> : (
            <DataTable columns={[
              { key: "code", title: "订单编号", render: (o: { id: number; code: string; title: string }) => <div><div className="cell-main">{o.code}</div><div className="cell-sub">{o.title}</div></div> },
              { key: "amount_cents", title: "金额", render: (o: { amount_cents: number }) => <span className="num money">{money(o.amount_cents)}</span> },
              { key: "status", title: "状态", render: (o: { status: string }) => <Badge tone={o.status === "completed" ? "green" : o.status === "cancelled" ? "gray" : "blue"}>{ORDER_STATUS[o.status] ?? o.status}</Badge> },
              { key: "order_date", title: "日期", render: (o: { order_date: string | null }) => o.order_date ?? "—" },
            ]} rows={detail.orders} />
          )}
          <AttachmentPanel objectType="project" objectId={p.id} title="项目附件（验收单/交付物等）" />
        </section>
        {taskForm && <FormModal title="新建任务" fields={[
          { name: "title", label: "任务标题", required: true },
          { name: "assigneeId", label: "执行人", type: "select", options: users.map((u) => ({ value: String(u.id), label: u.name })) },
          { name: "dueDate", label: "截止日期", type: "date" },
        ]} onClose={() => setTaskForm(false)} onSubmit={async (v) => { await api.post(`/api/projects/${p.id}/tasks`, { title: v.title, assigneeId: v.assigneeId ? Number(v.assigneeId) : undefined, dueDate: v.dueDate }); setTaskForm(false); openDetail(p.id); }} />}
      </div>
    );
  }

  return (
    <div>
      <PageHead eyebrow="项目交付 · PROJECTS" title="项目总览"
        action={<button className="btn btn-primary" onClick={() => setCreating(true)}>+ 新建项目</button>} />
      {error ? <div className="error-note">{error}</div> : null}
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "name", title: "项目", render: (p: Project) => <div><div className="cell-main">{p.name}</div><div className="cell-sub">{p.customer?.id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/customers/${p.customer!.id}`; }}>{p.customer?.name}</span> : (p.customer?.name ?? "")}</div></div> },
          { key: "status", title: "状态", render: (p: Project) => <Badge tone={p.stage === "accepted" || p.stage === "closed" || p.status === "accepted" || p.status === "closed" ? "green" : p.stage === "acceptance" ? "amber" : "blue"}>{stageLabel(p)}</Badge> },
          { key: "manager", title: "负责人", render: (p: Project) => p.manager?.name ?? "—" },
          { key: "start_date", title: "启动", render: (p: Project) => p.start_date ?? "—" },
        ]} rows={rows} onRow={(p) => openDetail(p.id)} />
      )}
      {creating && <FormModal title="新建项目" fields={[
        { name: "name", label: "项目名称", required: true },
        { name: "customerId", label: "客户", type: "record", record: REC.customers, required: true },
        { name: "contractId", label: "来源合同（可选）", type: "record", record: REC.contracts },
        { name: "startDate", label: "启动日期", type: "date" },
      ]} onClose={() => setCreating(false)} onSubmit={async (v) => { await api.post("/api/projects", { name: v.name, customerId: Number(v.customerId), contractId: v.contractId ? Number(v.contractId) : undefined, startDate: v.startDate }); setCreating(false); reload(); }} />}
    </div>
  );
}