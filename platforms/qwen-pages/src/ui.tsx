import { ReactNode, useEffect, useState, useRef, FormEvent } from "react";
import { api, errText, defaultPersonRange } from "./api";
import { Attachment } from "./types";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Badge({ tone, children }: { tone: "blue" | "green" | "gray" | "red" | "amber"; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Empty({ text }: { text: string }) {
  return <div className="empty">{text}</div>;
}

export function Loading() {
  return <div className="loading">加载中…</div>;
}

export function ErrorNote({ text }: { text: string }) {
  return text ? <div className="error-note">{text}</div> : null;
}

export function StatCard({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`stat-card ${accent ? "stat-accent" : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </div>
  );
}

export function PageHead({ title, sub, action, eyebrow }: { title: string; sub?: string; action?: ReactNode; eyebrow?: string }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h2>{title}</h2>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {action}
    </div>
  );
}

// ---------- generic data table ----------
export interface Column<T> { key: string; title: string; render?: (row: T) => ReactNode; width?: string }
export function DataTable<T extends { id: number | string }>({ columns, rows, onRow, empty }: { columns: Column<T>[]; rows: T[]; onRow?: (row: T) => void; empty?: string }) {
  if (!rows.length) return <div className="table-wrap"><Empty text={empty ?? "暂无数据"} /></div>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr>{columns.map((c) => <th key={c.key} style={c.width ? { width: c.width } : undefined}>{c.title}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={onRow ? "clickable" : ""} onClick={onRow ? () => onRow(r) : undefined}>
              {columns.map((c) => <td key={c.key}>{c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? "—")}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- config-driven form modal ----------
export interface RecordSource { path: string; label: (r: Record<string, any>) => string; sub?: (r: Record<string, any>) => string }
export const REC: Record<string, RecordSource> = {
  customers: { path: "/api/customers?personRange=company", label: (r) => String(r.name ?? ""), sub: (r) => String(r.code ?? "") },
  contracts: { path: "/api/contracts?personRange=company", label: (r) => `${r.code ?? ""} · ${r.title ?? ""}`, sub: (r) => r.customer?.name ?? "" },
  opportunities: { path: "/api/opportunities?personRange=company", label: (r) => String(r.title ?? ""), sub: (r) => r.customer?.name ?? "" },
  projects: { path: "/api/projects", label: (r) => String(r.name ?? ""), sub: (r) => r.customer?.name ?? "" },
  users: { path: "/api/users", label: (r) => String(r.name ?? ""), sub: (r) => String(r.dept_name ?? r.username ?? "") },
};

export function RecordPicker({ source, value, onChange, placeholder }: { source: RecordSource; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [rows, setRows] = useState<Record<string, any>[] | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api.get<Record<string, any[]>>(source.path).then((r) => {
      const k = Object.keys(r).find((key) => Array.isArray(r[key]));
      setRows(k ? r[k] : []);
    }).catch(() => setRows([]));
  }, [source.path]);
  const selected = (rows ?? []).find((r) => String(r.id) === value);
  const kw = q.trim().toLowerCase();
  const matches = (rows ?? []).filter((r) => !kw || source.label(r).toLowerCase().includes(kw) || (source.sub?.(r) ?? "").toLowerCase().includes(kw)).slice(0, 30);
  return (
    <div className="record-picker">
      <input value={open ? q : selected ? source.label(selected) : ""} placeholder={placeholder ?? "输入关键词，从档案中选择…"}
        onFocus={() => { setOpen(true); setQ(""); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); if (value) onChange(""); }}
        onBlur={() => { window.setTimeout(() => setOpen(false), 150); }} />
      {open && rows && (
        <div className="record-options">
          {matches.length === 0 ? <div className="record-empty">{rows.length === 0 ? "加载中或无权限…" : "无匹配记录"}</div> : matches.map((r) => (
            <div key={String(r.id)} className="record-option" onMouseDown={(e) => { e.preventDefault(); onChange(String(r.id)); setOpen(false); setQ(""); }}>
              <span className="record-label">{source.label(r)}</span>
              {source.sub && <span className="cell-sub">{source.sub(r)}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface FieldDef { name: string; label: string; type?: "text" | "textarea" | "number" | "date" | "select" | "record"; options?: { value: string; label: string }[]; record?: RecordSource; required?: boolean; placeholder?: string }
export function FormModal({ title, fields, initial, onClose, onSubmit, wide }: { title: string; fields: FieldDef[]; initial?: Record<string, unknown>; onClose: () => void; onSubmit: (values: Record<string, string>) => Promise<void>; wide?: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const f of fields) v[f.name] = initial?.[f.name] != null ? String(initial[f.name]) : "";
    return v;
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try { await onSubmit(values); } catch (err) { setError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <form onSubmit={submit}>
        {fields.map((f) => (
          <Field key={f.name} label={f.label + (f.required ? " *" : "")}>
            {f.type === "textarea" ? (
              <textarea rows={3} value={values[f.name]} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            ) : f.type === "record" && f.record ? (
              <RecordPicker source={f.record} value={values[f.name]} onChange={(v) => setValues({ ...values, [f.name]: v })} />
            ) : f.type === "select" ? (
              <select value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                <option value="">请选择</option>
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input type={f.type === "number" ? "text" : f.type ?? "text"} inputMode={f.type === "number" ? "decimal" : undefined} value={values[f.name]} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            )}
          </Field>
        ))}
        <ErrorNote text={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}

// ---------- list hook ----------
export function useList<T>(path: string, reloadKey?: unknown) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api.get<Record<string, T[]>>(path).then((r) => {
      if (cancelled) return;
      const key = Object.keys(r).find((k) => Array.isArray(r[k]));
      setRows(key ? r[key] : []);
    }).catch((e) => { if (!cancelled) setError(errText(e)); });
    return () => { cancelled = true; };
  }, [path, tick, reloadKey]);
  return { rows, error, setError, reload: () => setTick((t) => t + 1) };
}



// ---------- filters (date 2010-2060 + people scope + sort, per original) ----------
export interface Filters { from: string; to: string; ownerId: string; personRange: string; sortBy: string; sortOrder: string; q: string }
export function useFilters(defaultSort: string, defaultOrder = "desc") {
  const [filters, setFilters] = useState<Filters>({ from: "", to: "", ownerId: "", personRange: defaultPersonRange, sortBy: defaultSort, sortOrder: defaultOrder, q: "" });
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const qs = Object.entries(filters).filter(([, v]) => v !== "").map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return { filters, set, qs };
}
export function FilterBar({ filters, set, sortFields, users, note, searchPlaceholder }: {
  filters: Filters; set: (p: Partial<Filters>) => void;
  sortFields: { key: string; label: string }[];
  users?: { id: number; name: string }[];
  note?: string; searchPlaceholder?: string;
}) {
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const yearStart = `${now.getFullYear()}-01-01`;
  const todayStr = now.toISOString().slice(0, 10);
  return (
    <div className="filter-bar">
      <div className="filter-row">
        <span className="filter-label">查看时间</span>
        <input type="date" min="2010-01-01" max="2060-12-31" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        <span className="muted">至</span>
        <input type="date" min="2010-01-01" max="2060-12-31" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        <button className="chip" onClick={() => set({ from: monthStart, to: todayStr })}>本月</button>
        <button className="chip" onClick={() => set({ from: yearStart, to: todayStr })}>本年</button>
        <button className="chip" onClick={() => set({ from: "", to: "" })}>全部</button>
        <span className="filter-label" style={{ marginLeft: 8 }}>人员</span>
        <select value={filters.personRange} onChange={(e) => set({ personRange: e.target.value, ownerId: "" })}>
          <option value="self">本人</option>
          <option value="company">全公司</option>
          <option value="person">指定人员</option>
        </select>
        {filters.personRange === "person" && users && users.length > 0 && (
          <select value={filters.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
            <option value="">选择人员</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </div>
      <div className="filter-row">
        <span className="filter-label">排序</span>
        <select value={filters.sortBy} onChange={(e) => set({ sortBy: e.target.value })}>
          {sortFields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        <button className={`sort-btn ${filters.sortOrder === "asc" ? "active" : ""}`} onClick={() => set({ sortOrder: "asc" })}>正序↑</button>
        <button className={`sort-btn ${filters.sortOrder === "desc" ? "active" : ""}`} onClick={() => set({ sortOrder: "desc" })}>倒序↓</button>
        <input className="search" placeholder={searchPlaceholder ?? "搜索…"} value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        {note ? <span className="filter-note">{note}</span> : null}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
  return (
    <>
      <div className="drawer-mask" onClick={onClose} />
      <div className="drawer">
        <div className="drawer-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </>
  );
}
export function ExportButton({ type, qs }: { type: string; qs?: string }) {
  return <a className="btn" href={`/api/export/${type}${qs ? `?${qs}` : ""}`} download>导出XLSX</a>;
}

const fmtSize = (n: number | null) => !n ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;

export function AttachmentPanel({ objectType, objectId, title = "附件" }: { objectType: string; objectId: number; title?: string }) {
  const [rows, setRows] = useState<Attachment[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = async () => {
    try { setRows((await api.get<{ attachments: Attachment[] }>(`/api/attachments?objectType=${objectType}&objectId=${objectId}`)).attachments); }
    catch (e) { setError(errText(e)); }
  };
  useEffect(() => { load(); }, [objectType, objectId]);
  const upload = async (file: File) => {
    setBusy(true); setError("");
    try {
      const sign = await api.post<{ method: string; url: string; headers: Record<string, string>; path: string; filename: string }>("/api/attachments/sign-upload", { objectType, objectId, filename: file.name, contentType: file.type || "application/octet-stream" });
      const put = await fetch(sign.url, { method: sign.method, headers: sign.headers, body: file });
      if (!put.ok) throw new Error("upload_failed");
      await api.post("/api/attachments", { objectType, objectId, filename: sign.filename, storagePath: sign.path, sizeBytes: file.size, contentType: file.type });
      await load();
    } catch (e) { setError(errText(e)); }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  };
  const remove = async (a: Attachment) => {
    if (!window.confirm(`删除附件「${a.filename}」？`)) return;
    try { await api.del(`/api/attachments/${a.id}`); await load(); } catch (e) { setError(errText(e)); }
  };
  return (
    <div style={{ marginTop: 14 }}>
      <div className="card-head">
        <h3 className="card-title">{title}{rows ? `（${rows.length}）` : ""}</h3>
        <button className="btn btn-small btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? "上传中…" : "+ 上传附件"}</button>
        <input ref={fileRef} type="file" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
      </div>
      {error ? <div className="error-note">{error}</div> : null}
      {!rows ? <div className="muted" style={{ fontSize: 12 }}>加载中…</div> : rows.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>暂无附件，可上传合同扫描件、发票影像、验收单等</div> : (
        <ul className="mini-list">
          {rows.map((a) => (
            <li key={a.id}>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <a className="link-cell" href={`/api/attachments/${a.id}/download`} target="_blank" rel="noreferrer">{a.filename}</a>
                <span className="cell-sub">　{fmtSize(a.size_bytes)} · {a.uploader?.name ?? ""} · {String(a.created_at).slice(0, 10)}</span>
              </span>
              <button className="btn btn-small btn-danger" onClick={() => remove(a)}>删除</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
