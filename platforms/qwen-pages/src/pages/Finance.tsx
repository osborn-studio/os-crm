import { useCallback, useEffect, useRef, useState, ChangeEvent } from "react";
import { api, ApiError, errText, defaultPersonRange } from "../api";
import { AttachmentPanel, Badge, DataTable, Drawer, Empty, ErrorNote, FilterBar, Loading, PageHead, useFilters } from "../ui";
import { Receipt, User, money, shortMoney } from "../types";

const METHOD: Record<string, string> = { bank_transfer: "银行转账", bank: "银行转账", check: "支票", cash: "现金", online: "在线", bill: "承兑", "": "待补" };

function useUsers(role: string) {
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { if (role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [role]);
  return users;
}

function PersonSelect({ personRange, setPersonRange, ownerId, setOwnerId, users }: { personRange: string; setPersonRange: (v: string) => void; ownerId: string; setOwnerId: (v: string) => void; users: { id: number; name: string }[] }) {
  return (<>
    <select style={{ width: 120 }} value={personRange} onChange={(e) => { setPersonRange(e.target.value); setOwnerId(""); }}>
      <option value="self">本人</option><option value="company">全公司</option>{users.length > 0 && <option value="person">指定人员</option>}
    </select>
    {personRange === "person" && (
      <select style={{ width: 130 }} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
        <option value="">选择人员</option>
        {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
    )}
  </>);
}

const custLink = (id: number | undefined | null, name: string | undefined | null) => id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/customers/${id}`; }}>{name ?? "客户"}</span> : <span>{name ?? "—"}</span>;
const contractLink = (id: number | undefined | null, code: string | undefined | null) => id ? <span className="link-cell" onClick={(e) => { e.stopPropagation(); window.location.hash = `#/contracts/${id}`; }}>{code ?? "合同"}</span> : <span>{code ?? "未关联"}</span>;

export function LedgerPage({ user }: { user: User }) {
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [error, setError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const users = useUsers(user.role);
  const { filters, set, qs } = useFilters("receipt_date");
  const load = useCallback(() => {
    api.get<{ receipts: Receipt[] }>(`/api/receipts?${qs}`).then((r) => setRows(r.receipts)).catch((e) => setError(errText(e)));
  }, [qs]);
  useEffect(() => { load(); }, [load]);
  const act = async (r: Receipt, action: "confirm" | "void") => {
    const reason = action === "void" ? window.prompt("作废原因：") : null;
    if (action === "void" && reason === null) return;
    if (action === "confirm" && !window.confirm(`复核确认回款 ${money(r.amount_cents)}？（需非登记人本人）`)) return;
    try { await api.post(`/api/receipts/${r.id}/${action}`, { reason: reason ?? undefined }); load(); }
    catch (e) { setError(errText(e)); }
  };
  const total = (rows ?? []).reduce((s, r) => s + r.amount_cents, 0);
  const alloc = (rows ?? []).reduce((s, r) => s + ((r as Receipt & { allocated_amount_cents?: number }).allocated_amount_cents ?? 0), 0);
  return (
    <div>
      <PageHead eyebrow="Finance · 收款登记与核销" title="收款台账" sub="历史回款单与核销状态 · 内部单号非银行流水 · 复核需另一管理员"
        action={<button className="btn btn-primary" onClick={() => { window.location.hash = "#/receipt-entry"; }}>+ 登记回款 / CSV导入</button>} />
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
        <div className="stat-card static"><div className="stat-label">回款总额</div><div className="stat-value">{shortMoney(total)}</div></div>
        <div className="stat-card static"><div className="stat-label">已核销</div><div className="stat-value ok">{shortMoney(alloc)}</div></div>
        <div className="stat-card static"><div className="stat-label">未核销</div><div className="stat-value warn">{shortMoney(Math.max(0, total - alloc))}</div></div>
      </div>
      <FilterBar filters={filters} set={set} sortFields={[{ key: "receipt_date", label: "收款日期" }, { key: "amount_cents", label: "金额" }]} users={users.length ? users : undefined} note="按收款日期筛选 · 点击行穿透核销明细" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "receipt_no", title: "回款单号", render: (r: Receipt) => <span className="cell-main num link-cell" onClick={(e) => { e.stopPropagation(); setDetailId(r.id); }}>{(r as Receipt & { receipt_no?: string }).receipt_no ?? `#${r.id}`}</span> },
          { key: "customer", title: "客户", render: (r: Receipt) => custLink(r.customer?.id, r.customer?.name) },
          { key: "contract", title: "合同", render: (r: Receipt) => contractLink(r.contract?.id, r.contract?.code) },
          { key: "amount_cents", title: "金额", render: (r: Receipt) => <span className="num money ok">{money(r.amount_cents)}</span> },
          { key: "allocated", title: "已核销", render: (r: Receipt) => <span className="num money">{money((r as Receipt & { allocated_amount_cents?: number }).allocated_amount_cents ?? 0)}</span> },
          { key: "unallocated", title: "未核销", render: (r: Receipt) => <span className="num money warn">{money((r as Receipt & { unallocated_amount_cents?: number }).unallocated_amount_cents ?? 0)}</span> },
          { key: "receipt_date", title: "收款日期" },
          { key: "method", title: "方式", render: (r: Receipt) => METHOD[r.method] ?? r.method ?? "待补" },
          { key: "status", title: "状态", render: (r: Receipt) => {
            const st = (r as Receipt & { status?: string }).status ?? "confirmed";
            return <Badge tone={st === "confirmed" ? "green" : st === "voided" ? "red" : "gray"}>{st === "confirmed" ? "已复核" : st === "voided" ? "已作废" : "待复核"}</Badge>;
          } },
          ...(user.role === "admin" ? [{ key: "_a", title: "操作", render: (r: Receipt) => {
            const st = (r as Receipt & { status?: string }).status ?? "confirmed";
            return <div className="btn-group">
              {st === "draft" && <button className="btn btn-small" onClick={() => act(r, "confirm")}>复核</button>}
              {st !== "voided" && <button className="btn btn-small btn-danger" onClick={() => act(r, "void")}>作废</button>}
            </div>;
          } }] : []),
        ]} rows={rows} onRow={(r) => setDetailId(r.id)} empty="暂无回款记录" />
      )}
      {detailId !== null && <ReceiptDrawer receiptId={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

interface ReceiptDetail { receipt: Receipt & { receipt_no?: string; status?: string; allocated_amount_cents?: number; unallocated_amount_cents?: number; payer_name?: string; bank_account?: string; void_reason?: string }; allocations: { id: number; amount_cents: number; active: boolean; allocated_at: string; remark: string | null; plan?: { id: number; period_no: number; planned_date: string | null; planned_amount_cents: number } | null }[] }

function ReceiptDrawer({ receiptId, onClose }: { receiptId: number; onClose: () => void }) {
  const [data, setData] = useState<ReceiptDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.get<ReceiptDetail>(`/api/receipts/${receiptId}`).then(setData).catch((e) => setError(errText(e))); }, [receiptId]);
  return (
    <Drawer title={`回款 · ${data?.receipt?.receipt_no ?? `#${receiptId}`}`} onClose={onClose}>
      {error && <div className="error-note">{error}</div>}
      {!data ? <Loading /> : (<>
        <div className="detail-meta" style={{ marginBottom: 12 }}>
          <Badge tone={data.receipt.status === "confirmed" ? "green" : data.receipt.status === "voided" ? "red" : "gray"}>{data.receipt.status === "confirmed" ? "已复核" : data.receipt.status === "voided" ? "已作废" : "待复核"}</Badge>
          {custLink(data.receipt.customer?.id, data.receipt.customer?.name)}
          {contractLink(data.receipt.contract?.id, data.receipt.contract?.code)}
          <span className="num money" style={{ fontWeight: 700 }}>{money(data.receipt.amount_cents)}</span>
        </div>
        <div className="info-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <div className="info-item"><span className="info-k">收款日期</span><span className="info-v">{data.receipt.receipt_date}</span></div>
          <div className="info-item"><span className="info-k">方式</span><span className="info-v">{METHOD[data.receipt.method] ?? data.receipt.method ?? "待补"}</span></div>
          <div className="info-item"><span className="info-k">已核销</span><span className="info-v num money ok">{money(data.receipt.allocated_amount_cents ?? 0)}</span></div>
          <div className="info-item"><span className="info-k">未核销</span><span className="info-v num money warn">{money(data.receipt.unallocated_amount_cents ?? 0)}</span></div>
          <div className="info-item"><span className="info-k">付款方</span><span className="info-v">{data.receipt.payer_name || "—"}</span></div>
          <div className="info-item"><span className="info-k">银行账号</span><span className="info-v">{data.receipt.bank_account || "—"}</span></div>
          <div className="info-item"><span className="info-k">参考号</span><span className="info-v">{data.receipt.reference || "—"}</span></div>
          <div className="info-item"><span className="info-k">来源</span><span className="info-v">{data.receipt.source || "手工登记"}</span></div>
        </div>
        {data.receipt.note && <p className="detail-note">{data.receipt.note}</p>}
        {data.receipt.void_reason && <div className="error-note">作废原因：{data.receipt.void_reason}</div>}
        <h3 className="card-title" style={{ marginTop: 16 }}>核销明细（{data.allocations.length}）</h3>
        {data.allocations.length === 0 ? <Empty text="尚未核销到收款计划" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>期次</th><th>计划日期</th><th>核销金额</th><th>状态</th><th>核销时间</th></tr></thead>
              <tbody>
                {data.allocations.map((a) => (
                  <tr key={a.id}>
                    <td>{a.plan ? `第${a.plan.period_no}期` : "—"}</td>
                    <td>{a.plan?.planned_date ?? "—"}</td>
                    <td className="num money">{money(a.amount_cents)}</td>
                    <td><Badge tone={a.active ? "green" : "gray"}>{a.active ? "有效" : "已冲销"}</Badge></td>
                    <td>{String(a.allocated_at ?? "").slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <AttachmentPanel objectType="receipt" objectId={receiptId} title="回款附件（银行回单/凭证）" />
      </>)}
    </Drawer>
  );
}

interface Aging { buckets: { bucket: string; label: string; amount: number; count: number; percent: number }[]; totalOutstanding: number; overdueTotal: number; overdueRate: number; subjects: { customerId: number; customerName: string; outstanding: number; maxOverdueDays: number; planCount: number; riskLevel: string }[] }
const BUCKET_COLOR: Record<string, string> = { not_due: "#16a34a", d1_30: "#d97706", d31_60: "#ea580c", d60_plus: "#dc2626", undated: "#64748b" };

export function AgingPage({ user }: { user: User }) {
  const [data, setData] = useState<Aging | null>(null);
  const [error, setError] = useState("");
  const [personRange, setPersonRange] = useState(defaultPersonRange);
  const [ownerId, setOwnerId] = useState("");
  const users = useUsers(user.role);
  useEffect(() => { api.get<Aging>(`/api/finance/aging?personRange=${personRange}${ownerId ? `&ownerId=${ownerId}` : ""}`).then(setData).catch((e) => setError(errText(e))); }, [personRange, ownerId]);
  if (error) return <ErrorNote text={error} />;
  if (!data) return <Loading />;
  return (
    <div>
      <PageHead eyebrow="Finance · Aging" title="账龄分析" sub="按分期预计收款日计算逾期 · 无日期单列日期待补 · 点击客户穿透"
        action={<div className="btn-group"><PersonSelect personRange={personRange} setPersonRange={setPersonRange} ownerId={ownerId} setOwnerId={setOwnerId} users={users} /></div>} />
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
        {data.buckets.map((b) => (
          <div className="stat-card static" key={b.bucket} style={{ borderTopColor: BUCKET_COLOR[b.bucket] }}>
            <div className="stat-label"><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: BUCKET_COLOR[b.bucket], marginRight: 6 }} />{b.label}</div>
            <div className="stat-value" style={{ color: BUCKET_COLOR[b.bucket], fontSize: 19 }}>{shortMoney(b.amount)}</div>
            <div className="stat-sub">{b.count}笔 · {b.percent}%</div>
            <div className="aging-bar"><div style={{ width: `${b.percent}%`, background: BUCKET_COLOR[b.bucket] }} /></div>
          </div>
        ))}
      </div>
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <div className="stat-card static"><div className="stat-label">应收总额</div><div className="stat-value">{shortMoney(data.totalOutstanding)}</div></div>
        <div className="stat-card static"><div className="stat-label">逾期总额</div><div className="stat-value warn">{shortMoney(data.overdueTotal)}</div></div>
        <div className="stat-card static"><div className="stat-label">逾期率</div><div className="stat-value" style={{ color: "#d97706" }}>{data.overdueRate}%</div></div>
        <div className="stat-card static"><div className="stat-label">风险客户数</div><div className="stat-value warn">{data.subjects.filter((s) => s.riskLevel === "high").length}</div></div>
      </div>
      <section className="card">
        <h3 className="card-title">客户账龄风险榜</h3>
        <DataTable columns={[
          { key: "customerName", title: "客户", render: (s: Aging["subjects"][0]) => <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${s.customerId}`; }}>{s.customerName}</span> },
          { key: "outstanding", title: "未收金额", render: (s: Aging["subjects"][0]) => <span className="num money">{money(s.outstanding)}</span> },
          { key: "maxOverdueDays", title: "最长逾期", render: (s: Aging["subjects"][0]) => s.maxOverdueDays > 0 ? <Badge tone={s.maxOverdueDays > 60 ? "red" : s.maxOverdueDays > 30 ? "amber" : "blue"}>{s.maxOverdueDays}天</Badge> : "—" },
          { key: "planCount", title: "未结笔数" },
          { key: "riskLevel", title: "风险等级", render: (s: Aging["subjects"][0]) => <Badge tone={s.riskLevel === "high" ? "red" : s.riskLevel === "medium" ? "amber" : "green"}>{s.riskLevel === "high" ? "高" : s.riskLevel === "medium" ? "中" : "低"}</Badge> },
        ]} rows={data.subjects.map((s) => ({ ...s, id: s.customerId }))} />
      </section>
    </div>
  );
}

interface Collections { year: number; months: { month: string; received: number; planned: number; count: number }[]; owners: { ownerId: number; ownerName: string; received: number; count: number }[]; customers: { customerId: number; customerName: string; received: number; count: number }[]; yearReceived: number; yearCount: number; totalReceived: number; totalOutstanding: number; contractTotal: number }

export function CollectionsPage({ user }: { user: User }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [personRange, setPersonRange] = useState(defaultPersonRange);
  const [ownerId, setOwnerId] = useState("");
  const users = useUsers(user.role);
  const [data, setData] = useState<Collections | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.get<Collections>(`/api/finance/collections?year=${year}&personRange=${personRange}${ownerId ? `&ownerId=${ownerId}` : ""}`).then(setData).catch((e) => setError(errText(e))); }, [year, personRange, ownerId]);
  if (error) return <ErrorNote text={error} />;
  if (!data) return <Loading />;
  const maxV = Math.max(1, ...data.months.map((m) => Math.max(m.received, m.planned)));
  return (
    <div>
      <PageHead eyebrow="Finance · Collections & Receivables" title="回款与应收分析" sub="月度实收vs计划 · 负责人/客户回款排行 · 应收余额"
        action={<div className="btn-group"><PersonSelect personRange={personRange} setPersonRange={setPersonRange} ownerId={ownerId} setOwnerId={setOwnerId} users={users} /><select style={{ width: 100 }} value={year} onChange={(e) => setYear(Number(e.target.value))}>{[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}年</option>)}</select></div>} />
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <div className="stat-card static"><div className="stat-label">{data.year}年回款（本年）</div><div className="stat-value ok">{shortMoney(data.yearReceived)}</div><div className="stat-sub">{data.yearCount} 笔</div></div>
        <div className="stat-card static"><div className="stat-label">累计实收（历年）</div><div className="stat-value ok">{shortMoney(data.totalReceived)}</div></div>
        <div className="stat-card static"><div className="stat-label">应收余额</div><div className="stat-value warn">{shortMoney(data.totalOutstanding)}</div></div>
        <div className="stat-card static"><div className="stat-label">有效合同额</div><div className="stat-value">{shortMoney(data.contractTotal)}</div><div className="stat-sub">= 累计实收 + 应收余额</div></div>
      </div>
      <section className="card">
        <h3 className="card-title">{year}年 月度回款（实收 vs 计划）</h3>
        <div className="bars" style={{ height: 200 }}>
          {data.months.map((m) => (
            <div className="bar-col" key={m.month}>
              <div className="bar-value">{m.received > 0 ? shortMoney(m.received) : ""}</div>
              <div className="bar-track" style={{ maxWidth: 52, gap: 2, display: "flex", alignItems: "flex-end" }}>
                <div style={{ flex: 1, background: "#bfdbfe", height: `${(m.planned / maxV) * 100}%`, borderRadius: 3, minHeight: 2 }} />
                <div style={{ flex: 1, background: "#2b5ce6", height: `${(m.received / maxV) * 100}%`, borderRadius: 3, minHeight: 2 }} />
              </div>
              <div className="bar-label">{m.month.slice(5)}月</div>
            </div>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>浅蓝=计划应收，深蓝=实际回款</p>
      </section>
      <div className="grid-2">
        <section className="card">
          <h3 className="card-title">{year}年 负责人回款排行</h3>
          <DataTable columns={[
            { key: "ownerName", title: "负责人", render: (o: Collections["owners"][0]) => <span className="cell-main">{o.ownerName}</span> },
            { key: "received", title: "回款额", render: (o: Collections["owners"][0]) => <span className="num money">{money(o.received)}</span> },
            { key: "count", title: "笔数" },
          ]} rows={data.owners.map((o) => ({ ...o, id: o.ownerId }))} />
        </section>
        <section className="card">
          <h3 className="card-title">{year}年 客户回款 Top20</h3>
          <DataTable columns={[
            { key: "customerName", title: "客户", render: (c: Collections["customers"][0]) => <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${c.customerId}`; }}>{c.customerName}</span> },
            { key: "received", title: "回款额", render: (c: Collections["customers"][0]) => <span className="num money">{money(c.received)}</span> },
            { key: "count", title: "笔数" },
          ]} rows={data.customers.map((c) => ({ ...c, id: c.customerId }))} />
        </section>
      </div>
    </div>
  );
}

interface SourceArchive { id: number; filename: string; sha256: string; size: number; row_count: number; summary: string; created_at: string; sheets: unknown; storage_path: string }

async function fileSha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function SourceArchivesPage() {
  const [archives, setArchives] = useState<SourceArchive[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<SourceArchive | null>(null);
  const load = useCallback(() => {
    api.get<{ archives: SourceArchive[] }>("/api/source-archives").then((r) => setArchives(r.archives)).catch((e) => setError(errText(e)));
  }, []);
  useEffect(() => { load(); }, [load]);
  const pick = (a: SourceArchive) => { targetRef.current = a; setError(""); setNote(""); fileRef.current?.click(); };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = "";
    const a = targetRef.current;
    if (!file || !a) return;
    setBusyId(a.id); setError(""); setNote("");
    try {
      if (await fileSha256(file) !== a.sha256) throw new ApiError(409, "hash_mismatch");
      const sign = await api.post<{ method: string; url: string; headers: Record<string, string>; path: string }>(`/api/source-archives/${a.id}/upload-url`, { contentType: file.type || "application/octet-stream" });
      // Forward every signed header verbatim; do not set Content-Type ourselves.
      const put = await fetch(sign.url, { method: sign.method, headers: sign.headers, body: file });
      if (!put.ok) throw new ApiError(put.status, "storage_upload_failed");
      await api.post(`/api/source-archives/${a.id}/complete-upload`);
      setNote(`「${a.filename}」原件已校验入库（SHA256一致），可下载。`);
      await load();
    } catch (err) { setError(errText(err)); }
    setBusyId(null);
  };
  const inStorage = (archives ?? []).filter((a) => a.storage_path).length;
  return (
    <div>
      <PageHead eyebrow="Historical Intake · 历史资料与补录来源" title="历史资料与补录来源" sub="已导入原件的工作表/行数/SHA256归档 · 仅管理员可见 · 原件字节经平台存储入库后可下载" />
      <div className="info-note">历史补录（historical intake）流程：原件SHA256归档 → 严格清单预演 → 管理员原子提交 → 来源映射与审计。导入回执保存在 record_import_log，可逐份核对。原件字节入库：管理员选择对应原件上传，浏览器直传平台对象存储，服务端按SHA256与文件大小双重校验一致后标记「已入库」并可下载。已入库 {inStorage}/{archives?.length ?? 0}。</div>
      <ErrorNote text={error} />
      {note ? <div className="info-note">{note}</div> : null}
      <input ref={fileRef} type="file" style={{ display: "none" }} onChange={onFile} />
      {!archives ? <Loading /> : (
        <DataTable columns={[
          { key: "filename", title: "原件文件", render: (a: SourceArchive) => <span className="cell-main">{a.filename}</span> },
          { key: "row_count", title: "行数" },
          { key: "size", title: "大小", render: (a: SourceArchive) => `${(a.size / 1024).toFixed(0)}KB` },
          { key: "sha256", title: "SHA256", render: (a: SourceArchive) => <span className="muted num" style={{ fontSize: 11 }}>{a.sha256.slice(0, 16)}…</span> },
          { key: "storage", title: "原件状态", render: (a: SourceArchive) => <Badge tone={a.storage_path ? "green" : "gray"}>{a.storage_path ? "已入库" : "未入库"}</Badge> },
          { key: "op", title: "操作", render: (a: SourceArchive) => a.storage_path
            ? <a className="btn btn-small" href={`/api/source-archives/${a.id}/download`} target="_blank" rel="noreferrer">下载原件</a>
            : <button className="btn btn-small" disabled={busyId === a.id} onClick={() => pick(a)}>{busyId === a.id ? "入库中…" : "上传原件"}</button> },
          { key: "summary", title: "摘要", render: (a: SourceArchive) => <span className="muted" style={{ fontSize: 12 }}>{(a.summary || "").slice(0, 60)}</span> },
        ]} rows={archives} empty="暂无归档" />
      )}
    </div>
  );
}