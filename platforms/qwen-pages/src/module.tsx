import { ReactNode, useEffect, useState } from "react";
import { api } from "./api";
import { Column, DataTable, Drawer, FieldDef, FilterBar, FormModal, PageHead, useFilters, useList } from "./ui";
import { xlsxExport } from "./xlsx";

export interface ModuleConfig<T extends { id: number }> {
  title: string; eyebrow: string; sub?: string;
  apiPath: string;
  columns: Column<T>[];
  fields?: FieldDef[];
  createBody?: (v: Record<string, string>) => Record<string, unknown>;
  editFields?: FieldDef[];
  editBody?: (v: Record<string, string>) => Record<string, unknown>;
  filters?: { label: string; param: string }[];
  filterKey?: string;
  filterBar?: { sortFields: { key: string; label: string }[]; defaultSort?: string };
  rowActions?: (row: T, reload: () => void, setError: (s: string) => void) => ReactNode;
  detail?: (row: T, reload: () => void, close: () => void) => ReactNode;
  detailTitle?: (row: T) => string;
  exportName?: string;
  exportRow?: (row: T) => (string | number)[];
  createLabel?: string;
}

export function ModulePage<T extends { id: number }>({ cfg }: { cfg: ModuleConfig<T> }) {
  const [filter, setFilter] = useState("");
  const { filters, set, qs } = useFilters(cfg.filterBar?.defaultSort ?? "created_at");
  const query = [qs, filter && cfg.filterKey ? `${cfg.filterKey}=${filter}` : ""].filter(Boolean).join("&");
  const path = cfg.apiPath + (query ? `?${query}` : "");
  const { rows, error, setError, reload } = useList<T>(path);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<T | null>(null);
  const [viewing, setViewing] = useState<T | null>(null);
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, []);

  return (
    <div>
      <PageHead eyebrow={cfg.eyebrow} title={cfg.title} sub={cfg.sub}
        action={
          <div className="btn-group">
            {cfg.exportName && rows && rows.length > 0 && (
              <button className="btn" onClick={() => xlsxExport(cfg.exportName!, cfg.columns.map((c) => c.title), rows.map((r) => cfg.exportRow ? cfg.exportRow!(r) : cfg.columns.map((c) => String((r as Record<string, unknown>)[c.key] ?? ""))))}>导出Excel</button>
            )}
            {cfg.fields && <button className="btn btn-primary" onClick={() => setCreating(true)}>{cfg.createLabel ?? "+ 新建"}</button>}
          </div>
        } />
      {cfg.filterBar && <FilterBar filters={filters} set={set} sortFields={cfg.filterBar.sortFields} users={users.length ? users : undefined} />}
      {cfg.filters && (
        <div className="toolbar">
          <button className={`chip ${filter === "" ? "active" : ""}`} onClick={() => setFilter("")}>全部</button>
          {cfg.filters.map((f) => <button key={f.param} className={`chip ${filter === f.param ? "active" : ""}`} onClick={() => setFilter(f.param)}>{f.label}</button>)}
        </div>
      )}
      {error ? <div className="error-note">{error}</div> : null}
      {!rows ? <div className="loading">加载中…</div> : (
        <DataTable columns={cfg.rowActions ? [...cfg.columns, { key: "_act", title: "操作", render: (r: T) => <div className="btn-group" onClick={(e) => e.stopPropagation()}>{cfg.detail && <button className="btn btn-small" onClick={() => setViewing(r)}>详情</button>}{cfg.rowActions!(r, reload, setError)}</div> }] : cfg.columns}
          rows={rows} onRow={cfg.detail ? (r) => setViewing(r) : cfg.editFields ? (r) => setEditing(r) : undefined} />
      )}
      {viewing && cfg.detail && (
        <Drawer title={cfg.detailTitle ? cfg.detailTitle(viewing) : `${cfg.title} · 详情`} onClose={() => setViewing(null)}>
          {cfg.detail(viewing, reload, () => setViewing(null))}
        </Drawer>
      )}
      {creating && cfg.fields && (
        <FormModal title={`新建 · ${cfg.title}`} fields={cfg.fields} onClose={() => setCreating(false)}
          onSubmit={async (v) => { await api.post(cfg.apiPath, cfg.createBody ? cfg.createBody(v) : v); setCreating(false); reload(); }} />
      )}
      {editing && cfg.editFields && (
        <FormModal title={`编辑 · ${cfg.title}`} fields={cfg.editFields} initial={editing as Record<string, unknown>} onClose={() => setEditing(null)}
          onSubmit={async (v) => { await api.patch(`${cfg.apiPath}/${editing.id}`, cfg.editBody ? cfg.editBody(v) : v); setEditing(null); reload(); }} />
      )}
    </div>
  );
}