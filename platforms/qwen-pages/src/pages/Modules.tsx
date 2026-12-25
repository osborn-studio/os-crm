import { useEffect, useState } from "react";
import { api, errText } from "../api";
import { ModulePage } from "../module";
import { Badge, PageHead, FormModal, useList, DataTable, FilterBar, useFilters, Drawer, Field, ErrorNote, Loading, Empty, ExportButton, AttachmentPanel, REC } from "../ui";
import {
  ActionPlan, Contact, FollowUp, Invoice, KINDS, Lead, LEAD_STATUS,
  Notification, ORDER_STATUS, ORDER_ITEM_KIND, Order, OrderItem, PaymentPlan, PLAN_STATUS, PLAN_STATUS_EDIT, INVOICE_STATUS, Product, Ticket, TICKET_STATUS,
  money, Opportunity, User } from "../types";

const custLink = (id: number | undefined | null, name: string | undefined | null) => id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/customers/${id}`; }}>{name ?? "客户"}</span> : <span>{name ?? "—"}</span>;
const contractLink = (id: number | undefined | null, code: string | undefined | null) => id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/contracts/${id}`; }}>{code ?? "合同"}</span> : <span>{code ?? "—"}</span>;

export function LeadsPage() {
  const { filters, set, qs } = useFilters("updated_at");
  const [status, setStatus] = useState("");
  const { rows, error, setError, reload } = useList<Lead>(`/api/leads?${qs}${status ? `&status=${status}` : ""}`);
  const [detail, setDetail] = useState<{ lead: Lead; opportunities: Opportunity[] } | null>(null);
  const [editing, setEditing] = useState<Lead | "new" | null>(null);
  const open = async (id: number) => { try { setDetail(await api.get(`/api/leads/${id}`)); } catch (e) { setError(errText(e)); } };
  const convert = async (l: Lead) => {
    if (!window.confirm(`将线索「${l.name}」转化为客户和商机？`)) return;
    try { await api.post(`/api/leads/${l.id}/convert`, {}); reload(); setDetail(null); } catch (e) { setError(errText(e)); }
  };
  return (
    <div>
      <PageHead eyebrow="客户经营 · LEADS" title="线索管理" sub="点击线索查看详情/需求/转化 · 线索转化商机计入转化率"
        action={<div className="btn-group"><ExportButton type="leads" qs={qs} /><button className="btn btn-primary" onClick={() => setEditing("new")}>+ 新建线索</button></div>} />
      <FilterBar filters={filters} set={set} sortFields={[{ key: "updated_at", label: "最近更新" }, { key: "created_at", label: "创建时间" }, { key: "name", label: "名称" }]} searchPlaceholder="搜索线索…" />
      <div className="toolbar chips">
        <button className={`chip ${status === "" ? "active" : ""}`} onClick={() => setStatus("")}>全部</button>
        {Object.entries(LEAD_STATUS).map(([k, v]) => <button key={k} className={`chip ${status === k ? "active" : ""}`} onClick={() => setStatus(k)}>{v}</button>)}
      </div>
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "name", title: "线索名称", render: (r: Lead) => <div><div className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); open(r.id); }}>{r.name}</div><div className="cell-sub">{r.contact_name} {r.phone}</div></div> },
          { key: "source", title: "来源", render: (r: Lead) => r.source || "—" },
          { key: "demand", title: "需求摘要", render: (r: Lead) => <span className="muted">{(r.demand || r.note || "").slice(0, 30) || "—"}</span> },
          { key: "status", title: "状态", render: (r: Lead) => <Badge tone={r.status === "converted" ? "green" : r.status === "invalid" ? "gray" : "blue"}>{LEAD_STATUS[r.status] ?? r.status}</Badge> },
          { key: "owner", title: "负责人", render: (r: Lead) => r.owner?.name ?? "—" },
          { key: "_a", title: "操作", render: (r: Lead) => <div className="btn-group" onClick={(e) => e.stopPropagation()}>
            <button className="btn btn-small" onClick={() => open(r.id)}>详情</button>
            {r.status !== "converted" && r.status !== "invalid" && <button className="btn btn-small" onClick={() => convert(r)}>转化</button>}
          </div> },
        ]} rows={rows} onRow={(r) => open(r.id)} empty="暂无线索" />
      )}
      {detail && (
        <Drawer title={detail.lead.name} onClose={() => setDetail(null)}>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            <Badge tone={detail.lead.status === "converted" ? "green" : "blue"}>{LEAD_STATUS[detail.lead.status] ?? detail.lead.status}</Badge>
            <span>负责人 {detail.lead.owner?.name ?? "—"}</span>
            {detail.lead.customer_id && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${detail.lead.customer_id}`; setDetail(null); }}>已关联客户</span>}
          </div>
          <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
            <div className="info-item"><span className="info-k">联系人</span><span className="info-v">{detail.lead.contact_name || "—"} {detail.lead.phone}</span></div>
            <div className="info-item"><span className="info-k">来源</span><span className="info-v">{detail.lead.source || "—"}{detail.lead.source_detail ? ` · ${detail.lead.source_detail}` : ""}</span></div>
            <div className="info-item"><span className="info-k">编号</span><span className="info-v">{detail.lead.code || "—"}</span></div>
          </div>
          <h3 className="card-title" style={{ marginTop: 14 }}>需求与备注</h3>
          <p className="detail-note">{detail.lead.demand || detail.lead.note || "—"}</p>
          <h3 className="card-title" style={{ marginTop: 14 }}>转化商机（{detail.opportunities.length}）</h3>
          {detail.opportunities.length === 0 ? <Empty text="尚未转化商机" /> : (
            <ul className="mini-list">{detail.opportunities.map((o) => <li key={o.id}><span>{o.title}</span><span className="num money">{money(o.amount_cents)}</span></li>)}</ul>
          )}
          <div className="btn-group" style={{ marginTop: 14 }}>
            <button className="btn" onClick={() => { setEditing(detail.lead); setDetail(null); }}>编辑</button>
            {detail.lead.status !== "converted" && detail.lead.status !== "invalid" && <button className="btn btn-primary" onClick={() => convert(detail.lead)}>转化为客户+商机</button>}
          </div>
        </Drawer>
      )}
      {editing && (
        <FormModal title={editing === "new" ? "新建线索" : "编辑线索"}
          fields={[
            { name: "name", label: "线索名称", required: true }, { name: "contactName", label: "联系人" },
            { name: "phone", label: "电话" }, { name: "source", label: "来源" },
            { name: "demand", label: "需求", type: "textarea" }, { name: "note", label: "备注", type: "textarea" },
            { name: "status", label: "状态", type: "select", options: Object.entries(LEAD_STATUS).map(([value, label]) => ({ value, label })) },
          ]}
          initial={editing === "new" ? undefined : { name: editing.name, contactName: editing.contact_name, phone: editing.phone, source: editing.source, demand: editing.demand ?? "", note: editing.note, status: editing.status }}
          onClose={() => setEditing(null)}
          onSubmit={async (v) => {
            if (editing === "new") await api.post("/api/leads", { name: v.name, contactName: v.contactName, phone: v.phone, source: v.source, note: v.note });
            else await api.patch(`/api/leads/${editing.id}`, { name: v.name, contactName: v.contactName, phone: v.phone, source: v.source, demand: v.demand, note: v.note, status: v.status });
            setEditing(null); reload();
          }} />
      )}
    </div>
  );
}

export function ContactsPage() {
  const { rows, error, setError, reload } = useList<Contact>("/api/contacts");
  const [detail, setDetail] = useState<Contact | null>(null);
  const [editing, setEditing] = useState<Contact | null>(null);
  const open = async (id: number) => { try { setDetail((await api.get<{ contact: Contact }>(`/api/contacts/${id}`)).contact); } catch (e) { setError(errText(e)); } };
  return (
    <div>
      <PageHead eyebrow="客户经营 · CONTACTS" title="联系人" sub="点击联系人查看详情并编辑完整信息" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "name", title: "姓名", render: (r: Contact) => <span className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); open(r.id); }}>{r.name}{r.is_primary ? <Badge tone="blue">主要</Badge> : null}</span> },
          { key: "customer", title: "客户", render: (r: Contact) => custLink(r.customer?.id, r.customer?.name) },
          { key: "title", title: "职务", render: (r: Contact) => r.title || "—" },
          { key: "decision_role", title: "决策角色", render: (r: Contact) => r.decision_role || "—" },
          { key: "phone", title: "电话", render: (r: Contact) => r.phone || "—" },
          { key: "_a", title: "操作", render: (r: Contact) => <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); open(r.id); }}>详情</button> },
        ]} rows={rows} onRow={(r) => open(r.id)} empty="暂无联系人" />
      )}
      {detail && (
        <Drawer title={detail.name} onClose={() => setDetail(null)}>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            {detail.customer && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${detail.customer_id}`; setDetail(null); }}>{detail.customer.name}</span>}
            {detail.is_primary && <Badge tone="blue">主要联系人</Badge>}
            {detail.decision_role && <Badge tone="amber">{detail.decision_role}</Badge>}
          </div>
          <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
            <div className="info-item"><span className="info-k">职务</span><span className="info-v">{detail.title || "—"}</span></div>
            <div className="info-item"><span className="info-k">部门</span><span className="info-v">{detail.department || "—"}</span></div>
            <div className="info-item"><span className="info-k">电话</span><span className="info-v">{detail.phone || "—"}</span></div>
            <div className="info-item"><span className="info-k">邮箱</span><span className="info-v">{detail.email || "—"}</span></div>
            <div className="info-item"><span className="info-k">微信</span><span className="info-v">{detail.wechat || "—"}</span></div>
            <div className="info-item"><span className="info-k">生日</span><span className="info-v">{detail.birthday || "—"}</span></div>
          </div>
          <h3 className="card-title" style={{ marginTop: 14 }}>备注/偏好</h3>
          <p className="detail-note">{detail.note || "—"}</p>
          <AttachmentPanel objectType="contact" objectId={detail.id} title="联系人附件（名片等）" />
          <button className="btn btn-primary btn-block" onClick={() => { setEditing(detail); setDetail(null); }}>编辑联系人</button>
        </Drawer>
      )}
      {editing && (
        <FormModal title="编辑联系人" wide
          fields={[
            { name: "name", label: "姓名", required: true }, { name: "title", label: "职务" },
            { name: "phone", label: "电话" }, { name: "email", label: "邮箱" },
            { name: "wechat", label: "微信" }, { name: "decision_role", label: "决策角色" },
            { name: "department", label: "部门" }, { name: "birthday", label: "生日" },
            { name: "note", label: "备注/偏好", type: "textarea" },
          ]}
          initial={editing as unknown as Record<string, unknown>}
          onClose={() => setEditing(null)}
          onSubmit={async (v) => { await api.patch(`/api/contacts/${editing.id}`, v); setEditing(null); reload(); }} />
      )}
    </div>
  );
}

export function FollowUpsPage() {
  const { filters, set, qs } = useFilters("created_at");
  const { rows, error, setError, reload } = useList<FollowUp>(`/api/follow-ups?${qs}`);
  const [detail, setDetail] = useState<FollowUp | null>(null);
  const [editing, setEditing] = useState<FollowUp | null>(null);
  const [creating, setCreating] = useState(false);
  const open = async (id: number) => { try { setDetail((await api.get<{ followUp: FollowUp }>(`/api/follow-ups/${id}`)).followUp); } catch (e) { setError(errText(e)); } };
  return (
    <div>
      <PageHead eyebrow="客户经营 · FOLLOW-UPS" title="跟进记录" sub="点击跟进查看完整内容/结果/下一步 · 点客户名进客户360"
        action={<div className="btn-group"><ExportButton type="followups" qs={qs} /><button className="btn btn-primary" onClick={() => setCreating(true)}>+ 写跟进</button></div>} />
      <FilterBar filters={filters} set={set} sortFields={[{ key: "created_at", label: "跟进时间" }]} searchPlaceholder="搜索客户…" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "customer", title: "客户", render: (r: FollowUp) => <span className="cell-main">{custLink(r.customer?.id, r.customer?.name)}</span> },
          { key: "kind", title: "方式", render: (r: FollowUp) => KINDS[r.kind] ?? r.kind },
          { key: "content", title: "内容摘要", render: (r: FollowUp) => <span>{r.content.slice(0, 50)}{r.content.length > 50 ? "…" : ""}</span> },
          { key: "author", title: "记录人", render: (r: FollowUp) => r.author?.name ?? "—" },
          { key: "created_at", title: "时间", render: (r: FollowUp) => String(r.created_at).slice(0, 16).replace("T", " ") },
          { key: "_a", title: "操作", render: (r: FollowUp) => <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); open(r.id); }}>详情</button> },
        ]} rows={rows} onRow={(r) => open(r.id)} empty="暂无跟进" />
      )}
      {detail && (
        <Drawer title={`跟进 · ${detail.customer?.name ?? ""}`} onClose={() => setDetail(null)}>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            <Badge tone="blue">{KINDS[detail.kind] ?? detail.kind}</Badge>
            {custLink(detail.customer?.id ?? detail.customer_id, detail.customer?.name)}
            <span>{detail.author?.name ?? ""}</span>
            <span className="muted">{String(detail.created_at).slice(0, 16).replace("T", " ")}</span>
            {detail.opportunity && <span className="muted">商机：{detail.opportunity.title}</span>}
          </div>
          <h3 className="card-title">跟进内容</h3>
          <p className="detail-note">{detail.content}</p>
          {detail.result && <><h3 className="card-title" style={{ marginTop: 12 }}>结果</h3><p className="detail-note">{detail.result}</p></>}
          {detail.next_action && <><h3 className="card-title" style={{ marginTop: 12 }}>下一步</h3><p className="detail-note">{detail.next_action}{detail.next_date ? ` · ${detail.next_date}` : ""}</p></>}
          <AttachmentPanel objectType="follow_up" objectId={detail.id} title="跟进附件（名片/纪要/照片）" />
          <button className="btn btn-primary btn-block" onClick={() => { setEditing(detail); setDetail(null); }}>编辑跟进</button>
        </Drawer>
      )}
      {creating && (
        <FormModal title="写跟进" wide
          fields={[
            { name: "customerId", label: "客户", type: "record", record: REC.customers, required: true },
            { name: "kind", label: "方式", type: "select", options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) },
            { name: "content", label: "跟进内容", type: "textarea", required: true },
            { name: "nextDate", label: "下次跟进日期", type: "date" },
          ]}
          onClose={() => setCreating(false)}
          onSubmit={async (v) => { await api.post("/api/follow-ups", { customerId: Number(v.customerId), kind: v.kind, content: v.content, nextDate: v.nextDate || undefined }); setCreating(false); reload(); }} />
      )}
      {editing && (
        <FormModal title="编辑跟进" wide
          fields={[
            { name: "kind", label: "方式", type: "select", options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) },
            { name: "content", label: "跟进内容", type: "textarea", required: true },
            { name: "result", label: "结果", type: "textarea" },
            { name: "next_action", label: "下一步", type: "textarea" },
            { name: "next_date", label: "下次跟进日期", type: "date" },
          ]}
          initial={{ kind: editing.kind, content: editing.content, result: editing.result ?? "", next_action: editing.next_action ?? "", next_date: editing.next_date ?? "" }}
          onClose={() => setEditing(null)}
          onSubmit={async (v) => { await api.patch(`/api/follow-ups/${editing.id}`, v); setEditing(null); reload(); }} />
      )}
    </div>
  );
}

export function ActionsPage() {
  const { filters, set, qs } = useFilters("plan_date", "asc");
  const [status, setStatus] = useState("");
  const path = `/api/actions?${qs}${status ? `&status=${status}` : ""}`;
  const { rows, error, setError, reload } = useList<ActionPlan>(path);
  const [detail, setDetail] = useState<ActionPlan | null>(null);
  const [editing, setEditing] = useState<ActionPlan | "new" | null>(null);
  const complete = async (a: ActionPlan) => {
    if (!window.confirm(`确认完成行动「${a.title}」？完成将记录回执。`)) return;
    try { await api.patch(`/api/actions/${a.id}`, { status: "done" }); reload(); setDetail(null); }
    catch (e) { setError(errText(e)); }
  };
  return (
    <div>
      <PageHead eyebrow="客户经营 · ACTION PLANS" title="行动计划" sub="按合同/客户区分具体动作 · 计划日期默认正序（最近待办优先）· 点击查看详情与依据"
        action={<div className="btn-group"><ExportButton type="actions" qs={qs} /><button className="btn btn-primary" onClick={() => setEditing("new")}>+ 新建行动</button></div>} />
      <FilterBar filters={filters} set={set} sortFields={[{ key: "plan_date", label: "计划日期" }, { key: "created_at", label: "创建时间" }, { key: "priority", label: "优先级" }, { key: "title", label: "标题" }]} searchPlaceholder="搜索行动标题…" />
      <div className="toolbar chips">
        <button className={`chip ${status === "" ? "active" : ""}`} onClick={() => setStatus("")}>全部</button>
        <button className={`chip ${status === "open" ? "active" : ""}`} onClick={() => setStatus("open")}>待完成</button>
        <button className={`chip ${status === "done" ? "active" : ""}`} onClick={() => setStatus("done")}>已完成</button>
      </div>
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "title", title: "行动", render: (a: ActionPlan) => <div><div className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); setDetail(a); }}>{a.title}</div><div className="cell-sub">{custLink(a.customer?.id ?? a.customer_id, a.customer?.name)}{a.content ? ` · ${a.content.slice(0, 30)}` : ""}</div></div> },
          { key: "plan_date", title: "计划日期", render: (a: ActionPlan) => a.plan_date ?? <span className="warn">待补</span> },
          { key: "priority", title: "优先级", render: (a: ActionPlan) => a.priority === "high" ? <Badge tone="red">高</Badge> : a.priority === "medium" ? <Badge tone="amber">中</Badge> : <span className="muted">—</span> },
          { key: "status", title: "状态", render: (a: ActionPlan) => <Badge tone={a.status === "done" ? "green" : "amber"}>{a.status === "done" ? "已完成" : "待完成"}</Badge> },
          { key: "owner", title: "执行人", render: (a: ActionPlan) => a.owner?.name ?? "—" },
          { key: "_a", title: "操作", render: (a: ActionPlan) => <div className="btn-group" onClick={(e) => e.stopPropagation()}>
            <button className="btn btn-small" onClick={() => setDetail(a)}>详情</button>
            <button className="btn btn-small" onClick={() => setEditing(a)}>编辑</button>
            {a.status === "open" && <button className="btn btn-small" onClick={() => complete(a)}>完成</button>}
          </div> },
        ]} rows={rows} onRow={(a) => setDetail(a)} empty="暂无行动" />
      )}
      {detail && (
        <Drawer title={detail.title} onClose={() => setDetail(null)}>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            {detail.customer_id ? <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${detail.customer_id}`; setDetail(null); }}>{detail.customer?.name ?? "客户"}</span> : <span className="muted">未关联客户</span>}
            <Badge tone={detail.status === "done" ? "green" : "amber"}>{detail.status === "done" ? "已完成" : "待完成"}</Badge>
            <span>执行人 {detail.owner?.name ?? "—"}</span>
          </div>
          <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
            <div className="info-item"><span className="info-k">计划日期</span><span className="info-v">{detail.plan_date ?? "待补（不编造日期）"}</span></div>
            <div className="info-item"><span className="info-k">优先级</span><span className="info-v">{detail.priority || "—"}</span></div>
            <div className="info-item"><span className="info-k">来源</span><span className="info-v">{detail.source === "manual" ? "手工" : detail.source === "import" ? "历史资料整理" : detail.source}</span></div>
            <div className="info-item"><span className="info-k">关联商机</span><span className="info-v">{detail.opportunity_id ? `#${detail.opportunity_id}` : "—"}</span></div>
          </div>
          <h3 className="card-title" style={{ marginTop: 14 }}>行动内容与依据</h3>
          <p className="detail-note">{detail.content || "—"}</p>
          <AttachmentPanel objectType="action" objectId={detail.id} title="行动附件" />
          {detail.status === "open" && <button className="btn btn-primary btn-block" onClick={() => complete(detail)}>确认完成（记录回执）</button>}
        </Drawer>
      )}
      {editing && (
        <FormModal title={editing === "new" ? "新建行动" : "编辑行动"}
          fields={[
            { name: "title", label: "行动标题", required: true },
            { name: "customerId", label: "关联客户（可选）", type: "record", record: REC.customers },
            { name: "content", label: "内容与依据", type: "textarea" },
            { name: "planDate", label: "计划日期", type: "date" },
            { name: "priority", label: "优先级", type: "select", options: [{ value: "high", label: "高" }, { value: "medium", label: "中" }, { value: "low", label: "低" }] },
          ]}
          initial={editing === "new" ? undefined : { title: editing.title, content: editing.content, planDate: editing.plan_date ?? "", priority: editing.priority, customerId: editing.customer_id ? String(editing.customer_id) : "" }}
          onClose={() => setEditing(null)}
          onSubmit={async (v) => {
            if (editing === "new") await api.post("/api/actions", { title: v.title, content: v.content, planDate: v.planDate, priority: v.priority, customerId: v.customerId ? Number(v.customerId) : undefined });
            else await api.patch(`/api/actions/${editing.id}`, { title: v.title, content: v.content, planDate: v.planDate, priority: v.priority });
            setEditing(null); reload();
          }} />
      )}
    </div>
  );
}

export function OrdersPage({ user }: { user: User }) {
  const { filters, set, qs } = useFilters("created_at");
  const { rows, error, setError, reload } = useList<Order>(`/api/orders?${qs}`);
  const [detail, setDetail] = useState<{ order: Order; items: OrderItem[]; projects: { id: number; name: string; stage?: string; status?: string }[] } | null>(null);
  const [creating, setCreating] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [genMsg, setGenMsg] = useState("");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [user.role]);
  const open = async (id: number) => { try { setDetail(await api.get(`/api/orders/${id}`)); } catch (e) { setError(errText(e)); } };
  const generate = async () => {
    if (!window.confirm("为所有已签约且尚无订单的合同生成订单（含产品/实施明细，已有订单的合同自动跳过）？")) return;
    setGenBusy(true); setGenMsg("");
    try { const r = await api.post<{ created: number; skipped: number }>("/api/orders/generate"); setGenMsg(`已生成 ${r.created} 张订单，跳过 ${r.skipped} 份已有订单的合同`); reload(); }
    catch (e) { setError(errText(e)); }
    setGenBusy(false);
  };
  return (
    <div>
      <PageHead eyebrow="合同与订单 · ORDERS" title="订单管理" sub="订单由合同生成：产品/实施/服务明细可拆分金额、挂项目、上传附件"
        action={<div className="btn-group">
          {user.role === "admin" && <button className="btn btn-gold" disabled={genBusy} onClick={generate}>{genBusy ? "生成中…" : "从合同生成订单"}</button>}
          <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 新建订单</button>
        </div>} />
      {genMsg && <div className="ok-note">{genMsg}</div>}
      <FilterBar filters={filters} set={set} sortFields={[{ key: "created_at", label: "创建时间" }, { key: "amount_cents", label: "金额" }, { key: "order_date", label: "订单日期" }]} users={user.role === "admin" ? users : undefined} searchPlaceholder="搜索订单…" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "code", title: "订单编号", render: (r: Order) => <div><div className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); open(r.id); }}>{r.code}</div><div className="cell-sub">{r.title}</div></div> },
          { key: "customer", title: "客户", render: (r: Order) => custLink(r.customer?.id, r.customer?.name) },
          { key: "contract", title: "来源合同", render: (r: Order) => contractLink(r.contract?.id, r.contract?.code) },
          { key: "amount_cents", title: "金额", render: (r: Order) => <span className="num money">{money(r.amount_cents)}</span> },
          { key: "project", title: "关联项目", render: (r: Order) => r.project ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = "#/projects"; }}>{r.project.name}</span> : <span className="muted">未关联</span> },
          { key: "status", title: "状态", render: (r: Order) => <Badge tone={r.status === "completed" ? "green" : r.status === "cancelled" ? "gray" : r.status === "delivering" ? "amber" : "blue"}>{ORDER_STATUS[r.status]}</Badge> },
          { key: "order_date", title: "日期", render: (r: Order) => r.order_date ?? "—" },
          { key: "_a", title: "操作", render: (r: Order) => <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); open(r.id); }}>详情</button> },
        ]} rows={rows} onRow={(r) => open(r.id)} empty="暂无订单，点「从合同生成订单」一键生成" />
      )}
      {detail && <OrderDrawer detail={detail} onClose={() => setDetail(null)} onChanged={async () => { await open(detail.order.id); reload(); }} setError={setError} />}
      {creating && (
        <FormModal title="新建订单" fields={[
          { name: "code", label: "订单编号", required: true }, { name: "title", label: "订单名称", required: true },
          { name: "customerId", label: "客户", type: "record", record: REC.customers, required: true }, { name: "contractId", label: "来源合同（可选）", type: "record", record: REC.contracts },
          { name: "amount", label: "金额（元）", type: "number", required: true }, { name: "orderDate", label: "订单日期", type: "date" },
        ]} onClose={() => setCreating(false)}
          onSubmit={async (v) => { await api.post("/api/orders", { code: v.code, title: v.title, customerId: Number(v.customerId), contractId: v.contractId ? Number(v.contractId) : undefined, amount: v.amount, orderDate: v.orderDate }); setCreating(false); reload(); }} />
      )}
    </div>
  );
}

function OrderDrawer({ detail, onClose, onChanged, setError }: { detail: { order: Order; items: OrderItem[]; projects: { id: number; name: string }[] }; onClose: () => void; onChanged: () => Promise<void>; setError: (s: string) => void }) {
  const { order, items, projects } = detail;
  const [editingItem, setEditingItem] = useState<OrderItem | "new" | null>(null);
  const allocated = items.reduce((s, i) => s + (i.amount_cents ?? 0), 0);
  const unallocated = order.amount_cents - allocated;
  const patchOrder = async (patch: Record<string, unknown>) => { try { await api.patch(`/api/orders/${order.id}`, patch); await onChanged(); } catch (e) { setError(errText(e)); } };
  const itemFields = [
    { name: "name", label: "明细名称", required: true },
    { name: "kind", label: "类型", type: "select" as const, options: Object.entries(ORDER_ITEM_KIND).map(([value, label]) => ({ value, label })) },
    { name: "spec", label: "规格" }, { name: "quantity", label: "数量", type: "number" as const },
    { name: "unitPrice", label: "单价（元）", type: "number" as const },
    { name: "amount", label: "金额（元，留空=未拆分）", type: "number" as const },
    { name: "projectId", label: "挂项目", type: "select" as const, options: [{ value: "", label: "不关联" }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))] },
    { name: "note", label: "备注", type: "textarea" as const },
  ];
  return (
    <Drawer title={`订单 · ${order.code}`} onClose={onClose}>
      <div className="detail-meta" style={{ marginBottom: 12 }}>
        <Badge tone={order.status === "completed" ? "green" : order.status === "cancelled" ? "gray" : "blue"}>{ORDER_STATUS[order.status]}</Badge>
        {order.customer && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${order.customer_id}`; onClose(); }}>{order.customer.name}</span>}
        {order.contract && <span>合同 {contractLink(order.contract.id, order.contract.code)}</span>}
        <span>负责人 {order.owner?.name ?? "—"}</span>
      </div>
      <div className="info-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="info-item"><span className="info-k">订单名称</span><span className="info-v">{order.title}</span></div>
        <div className="info-item"><span className="info-k">订单金额</span><span className="info-v num money">{money(order.amount_cents)}</span></div>
        <div className="info-item"><span className="info-k">订单日期</span><span className="info-v">{order.order_date ?? "—"}</span></div>
        <div className="info-item"><span className="info-k">来源合同</span><span className="info-v">{order.contract ? <>{contractLink(order.contract.id, order.contract.code)}{order.contract.title ? ` · ${order.contract.title}` : ""}</> : "—"}</span></div>
        <div className="info-item"><span className="info-k">关联项目</span><span className="info-v">
          <select value={order.project_id ?? ""} onChange={(e) => patchOrder({ projectId: e.target.value || null })}>
            <option value="">不关联</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></span></div>
        <div className="info-item"><span className="info-k">状态</span><span className="info-v">
          <select value={order.status} onChange={(e) => patchOrder({ status: e.target.value })}>
            {Object.entries(ORDER_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></span></div>
      </div>
      {order.note && <p className="detail-note">{order.note}</p>}
      <div className="card-head" style={{ marginTop: 16 }}>
        <h3 className="card-title">订单明细（{items.length}）</h3>
        <button className="btn btn-small btn-primary" onClick={() => setEditingItem("new")}>+ 添加明细</button>
      </div>
      {unallocated > 0 && <div className="info-note">尚有 <b className="num">{money(unallocated)}</b> 未拆分到明细（明细金额留空=未单列，合计以订单额为准）</div>}
      {unallocated < 0 && <div className="error-note">明细合计超出订单额 {money(-unallocated)}，请调整</div>}
      {items.length === 0 ? <Empty text="暂无明细" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>类型</th><th>名称</th><th>数量</th><th>金额</th><th>项目</th><th>操作</th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <td><Badge tone={i.kind === "product" ? "blue" : i.kind === "implementation" ? "amber" : "green"}>{ORDER_ITEM_KIND[i.kind] ?? i.kind}</Badge></td>
                  <td><div className="cell-main">{i.name}</div>{i.spec && <div className="cell-sub">{i.spec}</div>}{i.note && <div className="cell-sub">{i.note}</div>}</td>
                  <td className="num">{i.quantity ?? "—"}</td>
                  <td className="num money">{i.amount_cents === null ? <Badge tone="gray">未拆分</Badge> : money(i.amount_cents)}</td>
                  <td>{i.project?.name ?? "—"}</td>
                  <td><div className="btn-group">
                    <button className="btn btn-small" onClick={() => setEditingItem(i)}>编辑</button>
                    <button className="btn btn-small btn-danger" onClick={async () => { if (!window.confirm(`删除明细「${i.name}」？`)) return; try { await api.del(`/api/order-items/${i.id}`); await onChanged(); } catch (e) { setError(errText(e)); } }}>删除</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AttachmentPanel objectType="order" objectId={order.id} title="订单附件（合同扫描件/验收单等）" />
      {editingItem && (
        <FormModal title={editingItem === "new" ? "添加明细" : "编辑明细"} fields={itemFields}
          initial={editingItem === "new" ? { kind: "product", quantity: "1" } : { name: editingItem.name, kind: editingItem.kind, spec: editingItem.spec ?? "", quantity: String(editingItem.quantity ?? 1), unitPrice: editingItem.unit_price_cents !== null ? String(editingItem.unit_price_cents / 100) : "", amount: editingItem.amount_cents !== null ? String(editingItem.amount_cents / 100) : "", projectId: editingItem.project_id ? String(editingItem.project_id) : "", note: editingItem.note ?? "" }}
          onClose={() => setEditingItem(null)}
          onSubmit={async (v) => {
            const body = { name: v.name, kind: v.kind, spec: v.spec, quantity: v.quantity, unitPrice: v.unitPrice, amount: v.amount === "" ? null : v.amount, projectId: v.projectId || null, note: v.note };
            if (editingItem === "new") await api.post(`/api/orders/${order.id}/items`, body);
            else await api.patch(`/api/order-items/${editingItem.id}`, body);
            setEditingItem(null); await onChanged();
          }} />
      )}
    </Drawer>
  );
}

export function ProductsPage() {
  return <ModulePage<Product> cfg={{
    title: "产品目录", eyebrow: "销售管理 · PRODUCTS", sub: "产品与服务 · 定价状态分「固定目录价」与「按范围核价」· 未知价格/税率保持空，不以0元或默认13%误导", apiPath: "/api/products",
    columns: [
      { key: "name", title: "产品/服务", render: (r) => <div><div className="cell-main">{r.name}</div><div className="cell-sub">{r.code ?? r.external_key ?? ""}</div></div> },
      { key: "category", title: "分类", render: (r) => r.category ?? r.kind ?? "—" },
      { key: "unit", title: "单位", render: (r) => r.unit ?? "—" },
      { key: "pricing_status", title: "定价状态", render: (r) => <Badge tone={r.pricing_status === "fixed" ? "green" : "amber"}>{r.pricing_status === "fixed" ? "固定目录价" : r.pricing_status === "quote_required" ? "按范围核价" : "—"}</Badge> },
      { key: "price_cents", title: "目录价", render: (r) => r.price_cents === null || r.price_cents === undefined ? <span className="muted">待核价</span> : <span className="num money">{money(r.price_cents)}</span> },
      { key: "tax_rate", title: "税率", render: (r) => r.tax_rate === null || r.tax_rate === undefined ? <span className="muted">待核</span> : <span className="num">{r.tax_rate}%</span> },
    ],
    detailTitle: (r) => r.name,
    detail: (r) => (
      <div>
        <div className="detail-meta" style={{ marginBottom: 12 }}>
          <Badge tone={r.pricing_status === "fixed" ? "green" : "amber"}>{r.pricing_status === "fixed" ? "固定目录价" : "按范围核价"}</Badge>
          <span>{r.category ?? ""} · {r.unit ?? ""}</span>
        </div>
        <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
          <div className="info-item"><span className="info-k">编码</span><span className="info-v">{r.code ?? r.external_key ?? "—"}</span></div>
          <div className="info-item"><span className="info-k">目录价</span><span className="info-v">{r.price_cents === null || r.price_cents === undefined ? "待核价（按范围核价）" : money(r.price_cents)}</span></div>
          <div className="info-item"><span className="info-k">税率</span><span className="info-v">{r.tax_rate === null || r.tax_rate === undefined ? "待核" : `${r.tax_rate}%`}</span></div>
          <div className="info-item"><span className="info-k">规格</span><span className="info-v">{r.spec ?? "—"}</span></div>
        </div>
        <h3 className="card-title" style={{ marginTop: 14 }}>说明</h3>
        <p className="detail-note">{r.description ?? r.note ?? "—"}</p>
        <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>版本报价及依赖详见「产品报价与客户项目知识」页同外部键资料。</p>
      </div>
    ),
    fields: [
      { name: "name", label: "产品名称", required: true }, { name: "spec", label: "规格" },
      { name: "kind", label: "类型", type: "select", options: [{ value: "standard", label: "标准" }, { value: "custom", label: "定制" }] },
      { name: "price", label: "参考价（元，可空）", type: "number" },
    ],
    createBody: (v) => ({ name: v.name, spec: v.spec, kind: v.kind, price: v.price }),
  }} />;
}

export function TicketsPage() {
  return <ModulePage<Ticket> cfg={{
    title: "售后服务工单", eyebrow: "项目交付 · SERVICE TICKETS", apiPath: "/api/tickets",
    columns: [
      { key: "title", title: "工单", render: (r) => <div><div className="cell-main">{r.title}</div><div className="cell-sub">{custLink(r.customer?.id, r.customer?.name)}</div></div> },
      { key: "status", title: "状态", render: (r) => <Badge tone={r.status === "closed" ? "gray" : r.status === "resolved" ? "green" : "amber"}>{TICKET_STATUS[r.status]}</Badge> },
      { key: "assignee", title: "处理人", render: (r) => r.assignee?.name ?? "未指派" },
      { key: "created_at", title: "创建时间", render: (r) => String(r.created_at).slice(0, 10) },
    ],
    fields: [
      { name: "title", label: "工单标题", required: true }, { name: "customerId", label: "客户", type: "record", record: REC.customers, required: true },
      { name: "content", label: "问题描述", type: "textarea" },
    ],
    createBody: (v) => ({ title: v.title, customerId: Number(v.customerId), content: v.content }),
    editFields: [
      { name: "status", label: "状态", type: "select", options: Object.entries(TICKET_STATUS).map(([value, label]) => ({ value, label })) },
      { name: "resolution", label: "解决方案", type: "textarea" },
    ],
    editBody: (v) => ({ status: v.status, resolution: v.resolution }),
  }} />;
}

export function PlansPage() {
  return <ModulePage<PaymentPlan> cfg={{
    title: "收款计划", eyebrow: "财务中心 · PAYMENT PLANS", sub: "合同分期应收计划（记账数据，不对接银行）· 点击行穿透详情/挂附件", apiPath: "/api/payment-plans",
    filterBar: { sortFields: [{ key: "planned_date", label: "计划日期" }, { key: "planned_amount_cents", label: "金额" }], defaultSort: "planned_date" },
    columns: [
      { key: "contract", title: "合同", render: (r) => <div><div className="cell-main">{contractLink(r.contract?.id, r.contract?.code)}</div><div className="cell-sub">{custLink(r.customer?.id, r.customer?.name)}</div></div> },
      { key: "period_no", title: "期次" },
      { key: "planned_amount_cents", title: "计划金额", render: (r) => <span className="num money">{money(r.planned_amount_cents)}</span> },
      { key: "planned_date", title: "计划日期", render: (r) => r.planned_date ?? "—" },
      { key: "status", title: "状态", render: (r) => <Badge tone={r.status === "received" || r.status === "completed" ? "green" : r.status === "overdue" ? "red" : r.status === "cancelled" ? "gray" : "blue"}>{PLAN_STATUS[r.status] ?? r.status}</Badge> },
    ],
    fields: [
      { name: "contractId", label: "合同", type: "record", record: REC.contracts, required: true }, { name: "periodNo", label: "期次", type: "number" },
      { name: "amount", label: "计划金额（元）", type: "number", required: true }, { name: "plannedDate", label: "计划日期", type: "date" },
    ],
    createBody: (v) => ({ contractId: Number(v.contractId), periodNo: Number(v.periodNo), amount: v.amount, plannedDate: v.plannedDate }),
    rowActions: (r, reload) => r.status !== "received" && r.status !== "completed" ? <button className="btn btn-small" onClick={async () => { await api.patch(`/api/payment-plans/${r.id}`, { status: "completed" }); reload(); }}>标记已收</button> : null,
    detailTitle: (r) => `收款计划 · ${r.contract?.code ?? ""} 第${r.period_no}期`,
    detail: (r, reload, close) => <PlanDetail plan={r} reload={reload} close={close} />,
    exportName: "收款计划.xlsx", exportRow: (r) => [r.contract?.code ?? "", r.period_no, r.planned_amount_cents / 100, r.planned_date ?? "", PLAN_STATUS[r.status]],
  }} />;
}

type PlanAlloc = { id: number; amount_cents: number; receipt?: { id: number; receipt_no: string; receipt_date: string; amount_cents: number; status: string } | null };

function PlanDetail({ plan, reload, close }: { plan: PaymentPlan; reload: () => void; close: () => void }) {
  const [data, setData] = useState<{ plan: PaymentPlan; allocations: PlanAlloc[] } | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => { api.get<{ plan: PaymentPlan; allocations: PlanAlloc[] }>(`/api/payment-plans/${plan.id}`).then(setData).catch((e) => setError(errText(e))); }, [plan.id]);
  const p = data?.plan ?? plan;
  return (
    <div>
      <div className="detail-meta" style={{ marginBottom: 12 }}>
        <Badge tone={p.status === "received" || p.status === "completed" ? "green" : p.status === "overdue" ? "red" : "blue"}>{PLAN_STATUS[p.status] ?? p.status}</Badge>
        {p.customer && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${p.customer_id}`; close(); }}>{p.customer.name}</span>}
        <span>第 {p.period_no} 期</span>
      </div>
      <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
        <div className="info-item"><span className="info-k">合同</span><span className="info-v">{p.contract ? <>{contractLink(p.contract.id, p.contract.code)}{p.contract.title ? ` · ${p.contract.title}` : ""}</> : "—"}</span></div>
        <div className="info-item"><span className="info-k">计划金额</span><span className="info-v num money">{money(p.planned_amount_cents)}</span></div>
        <div className="info-item"><span className="info-k">已收 / 未收</span><span className="info-v num money">{money((p as PaymentPlan & { received_amount_cents?: number }).received_amount_cents ?? 0)} / {money((p as PaymentPlan & { outstanding_amount_cents?: number }).outstanding_amount_cents ?? p.planned_amount_cents)}</span></div>
        <div className="info-item"><span className="info-k">计划日期</span><span className="info-v">{p.planned_date ?? "—"}</span></div>
        <div className="info-item"><span className="info-k">备注</span><span className="info-v">{p.note || "—"}</span></div>
      </div>
      <div className="btn-group" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => setEditing(true)}>编辑</button>
        {p.status !== "received" && p.status !== "completed" && <button className="btn btn-primary" onClick={async () => { await api.patch(`/api/payment-plans/${p.id}`, { status: "completed" }); reload(); close(); }}>标记已收</button>}
      </div>
      <h3 className="card-title" style={{ marginTop: 16 }}>该期核销记录{data ? `（${data.allocations.length}）` : ""}</h3>
      {!data ? <Loading /> : data.allocations.length === 0 ? <Empty text="该期暂无回款核销" /> : (
        <ul className="mini-list">
          {data.allocations.map((a) => <li key={a.id}><span>{a.receipt?.receipt_no ?? `核销#${a.id}`} · {a.receipt?.receipt_date ?? ""}</span><span className="num money">{money(a.amount_cents)}</span></li>)}
        </ul>
      )}
      <AttachmentPanel objectType="payment_plan" objectId={plan.id} title="计划附件（付款约定/凭证等）" />
      {error && <div className="error-note">{error}</div>}
      {editing && (
        <FormModal title="编辑收款计划" fields={[
          { name: "amount", label: "计划金额（元）", type: "number", required: true },
          { name: "plannedDate", label: "计划日期", type: "date" },
          { name: "status", label: "状态", type: "select", options: PLAN_STATUS_EDIT.map(([value, label]) => ({ value, label })) },
          { name: "note", label: "备注", type: "textarea" },
        ]} initial={{ amount: String(p.planned_amount_cents / 100), plannedDate: p.planned_date ?? "", status: p.status, note: p.note ?? "" }}
          onClose={() => setEditing(false)}
          onSubmit={async (v) => { await api.patch(`/api/payment-plans/${p.id}`, { amount: v.amount, plannedDate: v.plannedDate, status: v.status, note: v.note }); setEditing(false); reload(); close(); }} />
      )}
    </div>
  );
}

export function InvoicesPage() {
  return <ModulePage<Invoice> cfg={{
    title: "发票记录", eyebrow: "财务中心 · INVOICES", sub: "开票台账（记账数据，不对接税控）· 点击行穿透详情/挂附件", apiPath: "/api/invoices",
    filterBar: { sortFields: [{ key: "invoice_date", label: "开票日期" }, { key: "amount_cents", label: "金额" }], defaultSort: "invoice_date" },
    columns: [
      { key: "invoice_no", title: "发票号", render: (r) => <span className="cell-main">{r.invoice_no || "—"}</span> },
      { key: "contract", title: "合同", render: (r) => contractLink(r.contract?.id, r.contract?.code) },
      { key: "customer", title: "客户", render: (r) => custLink(r.customer?.id, r.customer?.name) },
      { key: "amount_cents", title: "金额", render: (r) => <span className="num money">{money(r.amount_cents)}</span> },
      { key: "status", title: "状态", render: (r) => <Badge tone={r.status === "invoiced" ? "green" : r.status === "cancelled" ? "gray" : "blue"}>{INVOICE_STATUS[r.status] ?? r.status ?? "—"}</Badge> },
      { key: "invoice_date", title: "开票日期", render: (r) => r.invoice_date ?? "—" },
    ],
    fields: [
      { name: "contractId", label: "合同", type: "record", record: REC.contracts, required: true }, { name: "invoiceNo", label: "发票号" },
      { name: "amount", label: "金额（元）", type: "number", required: true }, { name: "taxRate", label: "税率" },
      { name: "taxAmount", label: "税额（元）", type: "number" }, { name: "invoiceDate", label: "开票日期", type: "date" },
    ],
    createBody: (v) => ({ contractId: Number(v.contractId), invoiceNo: v.invoiceNo, amount: v.amount, taxRate: v.taxRate, taxAmount: v.taxAmount, invoiceDate: v.invoiceDate }),
    detailTitle: (r) => `发票 · ${r.invoice_no || `#${r.id}`}`,
    detail: (r, reload, close) => <InvoiceDetail invoice={r} reload={reload} close={close} />,
    exportName: "发票记录.xlsx", exportRow: (r) => [r.invoice_no, r.contract?.code ?? "", r.customer?.name ?? "", r.amount_cents / 100, r.invoice_date ?? ""],
  }} />;
}

function InvoiceDetail({ invoice, reload, close }: { invoice: Invoice; reload: () => void; close: () => void }) {
  const [data, setData] = useState<Invoice | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => { api.get<{ invoice: Invoice }>(`/api/invoices/${invoice.id}`).then((r) => setData(r.invoice)).catch((e) => setError(errText(e))); }, [invoice.id]);
  const v = data ?? invoice;
  return (
    <div>
      <div className="detail-meta" style={{ marginBottom: 12 }}>
        <Badge tone={v.status === "invoiced" ? "green" : v.status === "cancelled" ? "gray" : "blue"}>{INVOICE_STATUS[v.status] ?? v.status ?? "—"}</Badge>
        {v.customer && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${v.customer_id}`; close(); }}>{v.customer.name}</span>}
        <span className="num money" style={{ fontWeight: 700 }}>{money(v.amount_cents)}</span>
      </div>
      <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
        <div className="info-item"><span className="info-k">发票号</span><span className="info-v">{v.invoice_no || "—"}</span></div>
        <div className="info-item"><span className="info-k">合同</span><span className="info-v">{v.contract ? <>{contractLink(v.contract.id, v.contract.code)}{v.contract.title ? ` · ${v.contract.title}` : ""}</> : "—"}</span></div>
        <div className="info-item"><span className="info-k">金额</span><span className="info-v num money">{money(v.amount_cents)}</span></div>
        <div className="info-item"><span className="info-k">税率 / 税额</span><span className="info-v">{v.tax_rate || "—"} / {money(v.tax_amount_cents)}</span></div>
        <div className="info-item"><span className="info-k">开票日期</span><span className="info-v">{v.invoice_date ?? "—"}</span></div>
        <div className="info-item"><span className="info-k">备注</span><span className="info-v">{v.note || "—"}</span></div>
      </div>
      <div className="btn-group" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => setEditing(true)}>编辑</button>
      </div>
      <AttachmentPanel objectType="invoice" objectId={invoice.id} title="发票附件（发票影像/扫描件）" />
      {error && <div className="error-note">{error}</div>}
      {editing && (
        <FormModal title="编辑发票" fields={[
          { name: "invoiceNo", label: "发票号" },
          { name: "amount", label: "金额（元）", type: "number", required: true },
          { name: "taxRate", label: "税率" }, { name: "taxAmount", label: "税额（元）", type: "number" },
          { name: "invoiceDate", label: "开票日期", type: "date" }, { name: "note", label: "备注", type: "textarea" },
        ]} initial={{ invoiceNo: v.invoice_no ?? "", amount: String(v.amount_cents / 100), taxRate: v.tax_rate ?? "", taxAmount: String((v.tax_amount_cents ?? 0) / 100), invoiceDate: v.invoice_date ?? "", note: v.note ?? "" }}
          onClose={() => setEditing(false)}
          onSubmit={async (vals) => { await api.patch(`/api/invoices/${v.id}`, { invoiceNo: vals.invoiceNo, amount: vals.amount, taxRate: vals.taxRate, taxAmount: vals.taxAmount, invoiceDate: vals.invoiceDate, note: vals.note }); setEditing(false); reload(); close(); }} />
      )}
    </div>
  );
}

export function NotificationsPage() {
  const { rows, error, reload } = useList<Notification>("/api/notifications");
  return (
    <div>
      <PageHead eyebrow="通知 · NOTIFICATIONS" title="站内通知"
        action={<button className="btn" onClick={async () => { await api.post("/api/notifications/read-all"); reload(); }}>全部已读</button>} />
      {error ? <div className="error-note">{error}</div> : null}
      {!rows ? <div className="loading">加载中…</div> : rows.length === 0 ? <div className="card"><div className="empty">暂无通知</div></div> : (
        <div className="card">
          <ul className="feed">
            {rows.map((n) => (
              <li key={n.id} style={{ opacity: n.read ? 0.6 : 1 }}>
                <div className="feed-meta">
                  <span className="feed-customer">{n.title}</span>
                  <span className="feed-time">{String(n.created_at).slice(0, 16).replace("T", " ")}</span>
                  {!n.read && <Badge tone="red">未读</Badge>}
                </div>
                <div className="feed-content">{n.content}</div>
                {!n.read && <button className="link-btn" onClick={async () => { await api.post(`/api/notifications/${n.id}/read`); reload(); }}>标记已读</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}