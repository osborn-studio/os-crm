import { useEffect, useMemo, useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, ErrorNote, FilterBar, Modal, PageHead, useFilters, useList } from "../ui";
import { Customer, User } from "../types";

interface Person { id: number; name: string; deptId?: number | null }
interface Owner { id: number; name: string; status?: string }
interface PreviewItem { id: number; name: string; fromUserId: number | null; toUserId: number; toName: string }
interface Preview { count: number; reason: string; items: PreviewItem[] }
interface HistoryItem { id: number; name: string; toName: string }
interface History { id: number; createdAt: string; actorId: number; reason: string; items: HistoryItem[] }

const PAGE_SIZE = 50;
const newRequestKey = () => {
  try { return crypto.randomUUID(); } catch { return `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
};

export function AllocationPage({ user }: { user: User }) {
  const { filters, set, qs } = useFilters("created_at");
  const [pool, setPool] = useState("");
  const [page, setPage] = useState(1);
  const query = [qs, pool ? `pool=${pool}` : ""].filter(Boolean).join("&");
  const path = `/api/customers${query ? `?${query}` : ""}`;
  const { rows, error, setError, reload } = useList<Customer>(path);
  const [people, setPeople] = useState<Person[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState<{ records: { id: number; expectedUpdatedAt: string }[]; userId: number; reason: string; requestKey: string } | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [note, setNote] = useState("");

  const loadMeta = async () => {
    try {
      const [p, o, h] = await Promise.all([
        api.get<{ people: Person[] }>("/api/customer-allocation/people"),
        api.get<{ owners: Owner[] }>("/api/customer-allocation/owners"),
        api.get<{ history: History[] }>("/api/customer-allocation/history"),
      ]);
      setPeople(p.people); setOwners(o.owners); setHistory(h.history);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { if (user.role === "admin") void loadMeta(); }, [user.role]);
  useEffect(() => { setSelected([]); setPage(1); }, [path, pool]);
  useEffect(() => { setSelected([]); }, [page]);

  const all = rows ?? [];
  const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const pageRows = useMemo(() => all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [all, page]);
  const ownerName = (id: number | null) => id == null ? "未分配" : (owners.find((o) => o.id === id)?.name ?? `#${id}`);
  const toggle = (id: number) => setSelected((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);

  const prepare = async () => {
    if (!target || !reason.trim() || !selected.length) { setError("请选择客户、接收销售并填写分配原因"); return; }
    setBusy(true); setError(""); setNote("");
    try {
      const body = {
        records: all.filter((r) => selected.includes(r.id)).map((r) => ({ id: r.id, expectedUpdatedAt: r.updated_at })),
        userId: Number(target),
        reason: reason.trim(),
      };
      const p = await api.post<Preview>("/api/customer-allocation/preview", body);
      setPending({ ...body, requestKey: newRequestKey() });
      setPreview(p);
    } catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };
  const commit = async () => {
    if (!pending) return;
    setBusy(true); setError("");
    try {
      const r = await api.post<{ count: number }>("/api/customer-allocation/commit", pending);
      setNote(`已分配${r.count}个客户`);
      setPreview(null); setPending(null); setSelected([]); setReason("");
      reload(); void loadMeta();
    } catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };

  if (user.role !== "admin") {
    return (
      <div>
        <PageHead eyebrow="CUSTOMER OWNERSHIP" title="客户分配工作台" sub="按人员查询名下客户，核对后单条或批量分配。" />
        <div className="error-note">仅管理员可操作客户分配工作台</div>
      </div>
    );
  }

  return (
    <div>
      <PageHead eyebrow="CUSTOMER OWNERSHIP" title="客户分配工作台" sub="按人员查询名下客户，核对后单条或批量分配。" />
      <div className="info-note">
        每批最多50个客户，整批成功或整体回滚。接收人为已启用、有部门的成员（销售）；停用人员不会进入接收名单。
        含商机、合同、订单、项目或已转化线索关联的客户须走整体交接（客户经营→客户整体交接），不能只修改客户负责人。提交时会重新检查权限、版本和关联业务。
      </div>
      <ErrorNote text={error} />
      {note ? <div className="info-note">{note}</div> : null}
      <FilterBar filters={filters} set={set} users={owners.map((o) => ({ id: o.id, name: `${o.name}${o.status !== "active" ? "（非启用）" : ""}` }))}
        sortFields={[{ key: "created_at", label: "录入日期" }, { key: "updated_at", label: "更新日期" }, { key: "name", label: "客户名称" }, { key: "last_follow_at", label: "最近跟进日期" }]}
        searchPlaceholder="客户名称" note="列表上限500行" />
      <div className="toolbar">
        <button className={`chip ${pool === "" ? "active" : ""}`} onClick={() => setPool("")}>全部公私海</button>
        <button className={`chip ${pool === "public" ? "active" : ""}`} onClick={() => setPool("public")}>公海未分配</button>
        <button className={`chip ${pool === "private" ? "active" : ""}`} onClick={() => setPool("private")}>私海已有负责人</button>
        <button className="btn btn-small" onClick={() => reload()}>刷新</button>
      </div>
      {!rows ? <div className="loading">加载中…</div> : (
        <>
          <DataTable columns={[
            { key: "_sel", title: "选择", width: "48px", render: (c: Customer) => (
              <input type="checkbox" aria-label={`选择客户${c.name}`} checked={selected.includes(c.id)} onChange={() => toggle(c.id)} />
            ) },
            { key: "name", title: "客户", render: (c: Customer) => <div><div className="cell-main">{c.name}</div><div className="cell-sub">{c.source || "未标记来源"}</div></div> },
            { key: "owner", title: "当前负责人", render: (c: Customer) => ownerName(c.owner_id) },
            { key: "pool", title: "客户池", render: (c: Customer) => <Badge tone={c.pool_type === "public" ? "gray" : "blue"}>{c.pool_type === "public" ? "公海" : "私海"}</Badge> },
            { key: "updated_at", title: "最近更新", render: (c: Customer) => String(c.updated_at).slice(0, 10) },
            { key: "_a", title: "操作", render: (c: Customer) => (
              <div className="btn-group">
                <button className="btn btn-small" onClick={() => setSelected([c.id])}>选择此客户分配</button>
                <button className="btn btn-small" onClick={() => { window.location.hash = `#/customers/${c.id}`; }}>详情</button>
              </div>
            ) },
          ]} rows={pageRows} />
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button className="btn btn-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
            <span className="muted">第 {page} / {totalPages} 页 · 共 {all.length} 个客户</span>
            <button className="btn btn-small" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button>
          </div>
        </>
      )}
      <div className="card">
        <div className="card-title">已选择 {selected.length} 个客户</div>
        <div className="grid-2">
          <label className="field">
            <span className="field-label">客户接收销售 *</span>
            <select aria-label="客户接收销售" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">选择接收销售</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">客户分配原因 *</span>
            <textarea aria-label="客户分配原因" rows={2} maxLength={500} placeholder="填写分配原因（必填）" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>
        <button className="btn btn-primary" disabled={busy || !selected.length || !target || !reason.trim()} onClick={() => void prepare()}>
          {busy && !preview ? "核对中…" : "预览分配影响"}
        </button>
      </div>
      <div className="card">
        <div className="card-title">最近50条分配记录（仅当前可见客户）</div>
        <DataTable columns={[
          { key: "createdAt", title: "时间", render: (h: History) => new Date(h.createdAt).toLocaleString("zh-CN") },
          { key: "reason", title: "原因", render: (h: History) => h.reason },
          { key: "count", title: "客户数", render: (h: History) => String(h.items.length) },
          { key: "_x", title: "明细", render: (h: History) => (
            <button className="btn btn-small" onClick={() => setExpanded(expanded === h.id ? null : h.id)}>{expanded === h.id ? "收起" : "展开"}</button>
          ) },
        ]} rows={history} empty="暂无分配记录" />
        {expanded != null && history.find((h) => h.id === expanded) ? (
          <div className="info-note">
            {history.find((h) => h.id === expanded)!.items.map((i) => <div key={i.id}>{i.name} → {i.toName}</div>)}
          </div>
        ) : null}
      </div>
      {preview && (
        <Modal title="确认客户分配" onClose={() => setPreview(null)} wide>
          <p className="muted" style={{ marginBottom: 10 }}>{preview.reason} · 本次{preview.count}个客户；提交时会重新检查权限、版本和关联业务。</p>
          <DataTable columns={[
            { key: "name", title: "客户", render: (i: PreviewItem) => i.name },
            { key: "from", title: "原负责人", render: (i: PreviewItem) => i.fromUserId ? ownerName(i.fromUserId) : "公海未分配" },
            { key: "to", title: "接收销售", render: (i: PreviewItem) => i.toName },
          ]} rows={preview.items} />
          <div className="btn-group" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setPreview(null)}>返回核对</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void commit()}>{busy ? "分配中…" : "确认整批分配"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}