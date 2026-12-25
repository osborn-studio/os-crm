import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { ActionPlan, Contact, Contract, Customer, FollowUp, Invoice, KINDS, Opportunity, Receipt, STAGES, User, money, shortMoney } from "../types";
import { Badge, DataTable, Empty, ErrorNote, ExportButton, Field, FilterBar, Loading, Modal, PageHead, useFilters } from "../ui";

const POOL: Record<string, [string, "gray" | "blue" | "green"]> = { public: ["公海", "gray"], dept: ["部门池", "blue"], private: ["私海", "green"] };
const LEVEL: Record<string, [string, "blue" | "gray" | "green"]> = { "重点客户": ["重点", "blue"], "普通客户": ["普通", "gray"], "潜在客户": ["潜在", "green"] };

interface Detail {
  customer: Customer; contacts: Contact[]; followUps: FollowUp[]; opportunities: Opportunity[];
  contracts: Contract[]; receipts: Receipt[]; projects: { id: number; name: string; status: string }[]; invoices: Invoice[]; actions: ActionPlan[];
  receivedCents: number; contractTotal: number;
  stats: { totalReceived: number; totalOutstanding: number; openOpportunities: number; activeProjects: number; contactCount: number };
}

export function Customers({ user, customerId }: { user: User; customerId: string | null }) {
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const { filters, set, qs } = useFilters("updated_at");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => { if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [user.role]);
  const load = useCallback(() => {
    api.get<{ customers: Customer[] }>(`/api/customers?${qs}`).then((r) => setRows(r.customers)).catch((e) => setError(errText(e)));
  }, [qs]);
  useEffect(() => { load(); }, [load]);
  const openDetail = useCallback((id: number) => {
    api.get<Detail>(`/api/customers/${id}`).then(setDetail).catch((e) => setError(errText(e)));
  }, []);
  useEffect(() => { if (customerId) openDetail(Number(customerId)); else setDetail(null); }, [customerId, openDetail]);

  if (detail) return <CustomerDetail detail={detail} onBack={() => { window.location.hash = "#/customers"; }} onChanged={() => { openDetail(detail.customer.id); load(); }} />;

  return (
    <div>
      <PageHead eyebrow="Customer Management · 客户经营" title="客户档案" sub={user.role === "admin" ? "全部客户 · 点击名称进入客户360" : "我名下的客户"}
        action={<div className="btn-group">
          <ExportButton type="customers" qs={qs} />
          <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 新建客户</button>
        </div>} />
      <FilterBar filters={filters} set={set} users={user.role === "admin" ? users : undefined}
        sortFields={[{ key: "updated_at", label: "最近更新" }, { key: "created_at", label: "创建时间" }, { key: "name", label: "客户名称" }]}
        searchPlaceholder="搜索客户名称…" note="仅展示数据权限内的范围" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "code", title: "编码", width: "120px", render: (c: Customer) => <span className="muted num">{c.code ?? "—"}</span> },
          { key: "name", title: "客户名称", render: (c: Customer) => <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${c.id}`; }}>{c.name}</span> },
          { key: "industry", title: "行业", width: "90px", render: (c: Customer) => c.industry || "—" },
          { key: "level", title: "级别", width: "70px", render: (c: Customer) => c.level && LEVEL[c.level] ? <Badge tone={LEVEL[c.level][1]}>{LEVEL[c.level][0]}</Badge> : "—" },
          { key: "pool", title: "池", width: "70px", render: (c: Customer) => c.pool_type && POOL[c.pool_type] ? <Badge tone={POOL[c.pool_type][1]}>{POOL[c.pool_type][0]}</Badge> : "—" },
          { key: "owner", title: "负责人", width: "80px", render: (c: Customer) => c.owner?.name ?? "—" },
          { key: "last_follow_at", title: "最近跟进", width: "110px", render: (c: Customer) => c.last_follow_at ? <span className="num">{String(c.last_follow_at).slice(5, 16).replace("T", " ")}</span> : <span className="warn">未跟进</span> },
          { key: "contract_amount_cents", title: "合同额", width: "90px", render: (c: Customer) => (c.contract_amount_cents ?? 0) > 0 ? <span className="num money">{shortMoney(c.contract_amount_cents ?? 0)}</span> : "—" },
          { key: "status", title: "状态", width: "70px", render: (c: Customer) => <Badge tone={c.status === "active" ? "green" : c.status === "churned" ? "red" : "gray"}>{c.status === "active" ? "活跃" : c.status === "churned" ? "流失" : "停用"}</Badge> },
          { key: "_a", title: "操作", width: "70px", render: (c: Customer) => <button className="btn btn-small" onClick={() => { window.location.hash = `#/customers/${c.id}`; }}>详情</button> },
        ]} rows={rows} onRow={(c) => { window.location.hash = `#/customers/${c.id}`; }} empty="暂无客户，点击右上角新建" />
      )}
      {creating && <CreateCustomer onClose={() => setCreating(false)} onCreated={() => { setCreating(false); load(); }} />}
    </div>
  );
}

function CreateCustomer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState(""); const [source, setSource] = useState(""); const [note, setNote] = useState("");
  const [industry, setIndustry] = useState(""); const [level, setLevel] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try { await api.post("/api/customers", { name, source, note, industry, level }); onCreated(); }
    catch (err) { setError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="新建客户" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="客户名称 *"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="公司全称" /></Field>
        <div className="btn-group">
          <Field label="行业"><input value={industry} onChange={(e) => setIndustry(e.target.value)} /></Field>
          <Field label="级别"><select value={level} onChange={(e) => setLevel(e.target.value)}><option value="">未分级</option><option>重点客户</option><option>普通客户</option><option>潜在客户</option></select></Field>
        </div>
        <Field label="来源渠道"><input value={source} onChange={(e) => setSource(e.target.value)} placeholder="如：展会 / 转介绍 / 用友" /></Field>
        <Field label="备注"><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} /></Field>
        <ErrorNote text={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}

function InfoGrid({ items }: { items: [string, string][] }) {
  return (
    <div className="info-grid">
      {items.map(([k, v]) => <div className="info-item" key={k}><span className="info-k">{k}</span><span className="info-v">{v || "—"}</span></div>)}
    </div>
  );
}

function CustomerDetail({ detail, onBack, onChanged }: { detail: Detail; onBack: () => void; onChanged: () => void }) {
  const { customer, contacts, followUps, opportunities, contracts, receipts, projects, invoices, actions, stats } = detail;
  const [tab, setTab] = useState("overview");
  const [error, setError] = useState("");
  const [followForm, setFollowForm] = useState(false);
  const [contactForm, setContactForm] = useState(false);
  const invTotal = invoices.reduce((s, v) => s + v.amount_cents, 0);

  return (
    <div>
      <div className="detail-head">
        <div className="btn-group" style={{ marginBottom: 6 }}>
          <button className="link-btn" onClick={onBack}>‹ 返回列表</button>
        </div>
        <h2>{customer.name}
          {customer.level && LEVEL[customer.level] ? <Badge tone={LEVEL[customer.level][1]}>{customer.level}</Badge> : null}
          <Badge tone={customer.status === "active" ? "green" : "red"}>{customer.status === "active" ? "活跃" : "流失"}</Badge>
        </h2>
        <div className="detail-meta"><span>编码 {customer.code ?? "—"}</span><span>负责人 {customer.owner?.name ?? "—"}</span><span>{customer.pool_type === "public" ? "公海" : "私海"}</span></div>
      </div>
      <ErrorNote text={error} />
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(6,1fr)" }}>
        <div className="stat-card static"><div className="stat-label">合同总额</div><div className="stat-value" style={{ fontSize: 18 }}>{shortMoney(detail.contractTotal)}</div></div>
        <div className="stat-card static"><div className="stat-label">已回款</div><div className="stat-value ok" style={{ fontSize: 18 }}>{shortMoney(stats.totalReceived)}</div></div>
        <div className="stat-card static"><div className="stat-label">未回款</div><div className="stat-value warn" style={{ fontSize: 18 }}>{shortMoney(stats.totalOutstanding)}</div></div>
        <div className="stat-card static"><div className="stat-label">活跃商机</div><div className="stat-value" style={{ fontSize: 18 }}>{stats.openOpportunities}</div></div>
        <div className="stat-card static"><div className="stat-label">在建项目</div><div className="stat-value" style={{ fontSize: 18 }}>{stats.activeProjects}</div></div>
        <div className="stat-card static"><div className="stat-label">联系人</div><div className="stat-value" style={{ fontSize: 18 }}>{stats.contactCount}</div></div>
      </div>
      <div className="tabs">
        {[["overview", "经营概览"], ["basic", "基本资料"], ["contacts", `联系人(${contacts.length})`], ["opps", `商机(${opportunities.length})`], ["contracts", `合同(${contracts.length})`], ["finance", `发票回款`], ["projects", `项目(${projects.length})`], ["follow", `跟进(${followUps.length})`]].map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === "overview" && (
        <div>
          <section className="card">
            <h3 className="card-title">下一行动</h3>
            {actions.length === 0 ? <Empty text="暂无待办行动" /> : (
              <ul className="mini-list">
                {actions.slice(0, 5).map((a) => (
                  <li key={a.id}><span><b>{a.title}</b>{a.plan_date ? <span className="muted"> · {a.plan_date}</span> : <span className="warn"> · 日期待补</span>}</span><span className="muted">{a.owner?.name ?? ""}</span></li>
                ))}
              </ul>
            )}
          </section>
          <div className="grid-2">
            <section className="card">
              <h3 className="card-title">最近跟进</h3>
              {followUps.length === 0 ? <Empty text="暂无跟进" /> : (
                <ul className="feed">
                  {followUps.slice(0, 3).map((f) => (
                    <li key={f.id}><div className="feed-meta"><span className="feed-kind">{KINDS[f.kind] ?? f.kind}</span><span className="feed-time">{String(f.created_at).slice(0, 16).replace("T", " ")}</span></div><div className="feed-content">{f.content.slice(0, 120)}{f.content.length > 120 ? "…" : ""}</div></li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card">
              <h3 className="card-title">活跃商机</h3>
              {opportunities.filter((o) => (o.status ?? "open") === "open").length === 0 ? <Empty text="无活跃商机" /> : (
                <ul className="mini-list">
                  {opportunities.filter((o) => (o.status ?? "open") === "open").slice(0, 5).map((o) => (
                    <li key={o.id}><span>{o.title}</span><span className="num money">{money(o.amount_cents)}</span></li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <section className="card">
            <h3 className="card-title">关键联系人</h3>
            {contacts.length === 0 ? <Empty text="暂无联系人" /> : (
              <div className="contact-cards">{contacts.slice(0, 6).map((c) => <div className="contact-card" key={c.id}><b>{c.name}</b>{c.title ? <span className="muted"> · {c.title}</span> : null}<div className="muted">{c.phone || "无电话"}</div></div>)}</div>
            )}
          </section>
        </div>
      )}

      {tab === "basic" && (
        <section className="card">
          <InfoGrid items={[
            ["客户编码", customer.code ?? ""], ["客户全称", customer.name], ["客户简称", customer.short_name ?? ""],
            ["行业", customer.industry ?? ""], ["级别", customer.level ?? ""], ["来源", customer.source],
            ["区域", customer.region ?? ""], ["地址", customer.address ?? ""], ["纳税类别", customer.tax_type ?? ""],
            ["交易币种", customer.currency ?? "CNY"], ["用友编码", customer.yonyou_code ?? ""], ["用友产品", customer.yonyou_product ?? ""],
            ["用友模块", customer.yonyou_modules ?? ""], ["服务结束日期", customer.service_expiry ?? ""], ["信用代码", customer.credit_code ?? ""],
            ["法人代表", customer.legal_person ?? ""], ["池类型", customer.pool_type === "public" ? "公海" : "私海"], ["保护期至", customer.protect_until ? String(customer.protect_until).slice(0, 10) : ""],
            ["创建时间", String(customer.created_at).slice(0, 16).replace("T", " ")], ["渠道品牌", customer.channel_brand ?? ""], ["客户分类", customer.category ?? ""],
          ]} />
          {customer.note ? <p className="detail-note" style={{ marginTop: 12 }}>{customer.note}</p> : null}
        </section>
      )}

      {tab === "contacts" && (
        <section className="card">
          <div className="card-head"><h3 className="card-title">联系人</h3><button className="btn btn-small" onClick={() => setContactForm(true)}>+ 添加</button></div>
          {contacts.length === 0 ? <Empty text="暂无联系人" /> : (
            <div className="contact-cards">
              {contacts.map((c) => (
                <div className="contact-card" key={c.id}>
                  <b>{c.name}</b>{c.title ? <span className="muted"> · {c.title}</span> : null}
                  <div className="muted">{c.phone || "无电话"}{c.note ? ` · ${c.note}` : ""}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === "opps" && (
        <section className="card">
          {opportunities.length === 0 ? <Empty text="暂无商机" /> : (
            <DataTable columns={[
              { key: "title", title: "商机", render: (o: Opportunity) => <span className="cell-main">{o.title}</span> },
              { key: "amount_cents", title: "金额", render: (o: Opportunity) => <span className="num money">{money(o.amount_cents)}</span> },
              { key: "stage", title: "阶段", render: (o: Opportunity) => o.status === "won" ? <Badge tone="green">成交</Badge> : o.status === "lost" ? <Badge tone="red">掉单</Badge> : <Badge tone="blue">{STAGES[o.stage] ?? o.stage}</Badge> },
              { key: "expected_date", title: "预计成交", render: (o: Opportunity) => o.expected_date ?? "—" },
            ]} rows={opportunities} />
          )}
        </section>
      )}

      {tab === "contracts" && (
        <section className="card">
          {contracts.length === 0 ? <Empty text="暂无合同" /> : (
            <DataTable columns={[
              { key: "code", title: "合同编号", render: (c: Contract) => <span className="cell-main">{c.code}</span> },
              { key: "title", title: "名称" },
              { key: "amount_cents", title: "金额", render: (c: Contract) => <span className="num money">{money(c.amount_cents)}</span> },
              { key: "received_cents", title: "已回", render: (c: Contract) => <span className="num money">{money(c.received_cents ?? 0)}</span> },
              { key: "sign_date", title: "签约", render: (c: Contract) => c.sign_date ?? "—" },
              { key: "status", title: "状态", render: (c: Contract) => <Badge tone={c.status === "draft" ? "gray" : "green"}>{c.status === "draft" ? "草稿" : c.status === "signed" ? "已签约" : "已完成"}</Badge> },
            ]} rows={contracts} />
          )}
        </section>
      )}

      {tab === "finance" && (
        <div>
          <section className="card">
            <h3 className="card-title">发票（{invoices.length} · 合计 {money(invTotal)}）</h3>
            {invoices.length === 0 ? <Empty text="暂无发票" /> : (
              <DataTable columns={[
                { key: "invoice_no", title: "发票号", render: (v: Invoice) => v.invoice_no },
                { key: "amount_cents", title: "金额", render: (v: Invoice) => <span className="num money">{money(v.amount_cents)}</span> },
                { key: "invoice_date", title: "开票日期", render: (v: Invoice) => v.invoice_date ?? "—" },
                { key: "status", title: "状态", render: (v: Invoice) => <Badge tone="green">{v.status}</Badge> },
              ]} rows={invoices} />
            )}
          </section>
          <section className="card">
            <h3 className="card-title">回款（{receipts.length} · 合计 {money(detail.receivedCents)}）</h3>
            {receipts.length === 0 ? <Empty text="暂无回款" /> : (
              <DataTable columns={[
                { key: "receipt_no", title: "回款单号", render: (r: Receipt) => (r as Receipt & { receipt_no?: string }).receipt_no ?? "—" },
                { key: "amount_cents", title: "金额", render: (r: Receipt) => <span className="num money ok">{money(r.amount_cents)}</span> },
                { key: "receipt_date", title: "收款日期" },
                { key: "status", title: "状态", render: (r: Receipt) => <Badge tone={r.source === "import" ? "gray" : "blue"}>{r.source === "import" ? "历史导入" : "手工"}</Badge> },
              ]} rows={receipts} />
            )}
          </section>
        </div>
      )}

      {tab === "projects" && (
        <section className="card">
          {projects.length === 0 ? <Empty text="暂无项目" /> : (
            <DataTable columns={[
              { key: "name", title: "项目", render: (p: { id: number; name: string; status: string }) => <span className="cell-main">{p.name}</span> },
              { key: "status", title: "状态", render: (p: { id: number; name: string; status: string }) => <Badge tone={["accepted", "closed"].includes(p.status) ? "green" : "blue"}>{p.status}</Badge> },
            ]} rows={projects} />
          )}
        </section>
      )}

      {tab === "follow" && (
        <section className="card">
          <div className="card-head"><h3 className="card-title">跟进记录</h3><button className="btn btn-small" onClick={() => setFollowForm(true)}>+ 写跟进</button></div>
          {followUps.length === 0 ? <Empty text="暂无跟进" /> : (
            <ul className="feed">
              {followUps.map((f) => (
                <li key={f.id}>
                  <div className="feed-meta"><span className="feed-kind">{KINDS[f.kind] ?? f.kind}</span><span>{f.author?.name ?? ""}</span><span className="feed-time">{String(f.created_at).slice(0, 16).replace("T", " ")}</span>{f.next_date ? <Badge tone="amber">下次 {f.next_date}</Badge> : null}</div>
                  <div className="feed-content">{f.content}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {followForm && <FollowForm customerId={customer.id} onClose={() => setFollowForm(false)} onDone={() => { setFollowForm(false); onChanged(); }} onError={setError} />}
      {contactForm && <ContactForm customerId={customer.id} onClose={() => setContactForm(false)} onDone={() => { setContactForm(false); onChanged(); }} onError={setError} />}
    </div>
  );
}

function FollowForm({ customerId, onClose, onDone, onError }: { customerId: number; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [kind, setKind] = useState("call"); const [content, setContent] = useState(""); const [nextDate, setNextDate] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api.post("/api/follow-ups", { customerId, kind, content, nextDate: nextDate || undefined }); onDone(); }
    catch (err) { onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="写跟进" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="方式"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="跟进内容 *"><textarea rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="沟通要点、客户反馈、下一步…" /></Field>
        <Field label="下次跟进日期"><input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}

function ContactForm({ customerId, onClose, onDone, onError }: { customerId: number; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [title, setTitle] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api.post(`/api/customers/${customerId}/contacts`, { name, phone, title, note }); onDone(); }
    catch (err) { onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title="添加联系人" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="姓名 *"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="职务"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="电话"><input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="备注"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}