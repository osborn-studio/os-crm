import { useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, PageHead, useList } from "../ui";
import { Customer, User } from "../types";

export function PoolPage({ pool, user }: { pool: "public" | "private"; user: User }) {
  const { rows, error, setError, reload } = useList<Customer>(`/api/pool/${pool}`);
  const [busy, setBusy] = useState(0);
  const act = async (c: Customer, action: "claim" | "release") => {
    if (!window.confirm(action === "claim" ? `领取客户「${c.name}」到私海？` : `将「${c.name}」释放到公海？`)) return;
    setBusy(c.id);
    try { await api.post(`/api/customers/${c.id}/${action}`); reload(); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(0); }
  };
  return (
    <div>
      <PageHead eyebrow="客户经营 · POOL" title={pool === "public" ? "公海客户" : "私海客户"}
        sub={pool === "public" ? "全员可领取；领取后归属领取人" : user.role === "admin" ? "全部在跟客户" : "我名下在跟客户"} />
      {error ? <div className="error-note">{error}</div> : null}
      {!rows ? <div className="loading">加载中…</div> : (
        <DataTable columns={[
          { key: "name", title: "客户", render: (c: Customer) => <div><div className="cell-main">{c.name}</div><div className="cell-sub">{c.source || "未标记来源"}</div></div> },
          { key: "owner", title: "负责人", render: (c: Customer) => c.owner?.name ?? "—" },
          { key: "pool", title: "状态", render: (c: Customer) => <Badge tone={pool === "public" ? "gray" : "blue"}>{pool === "public" ? "公海" : "私海"}</Badge> },
          { key: "updated_at", title: "最近更新", render: (c: Customer) => String(c.updated_at).slice(0, 10) },
          { key: "_a", title: "操作", render: (c: Customer) => (
            <div className="btn-group">
              <button className="btn btn-small" disabled={busy === c.id} onClick={() => act(c, pool === "public" ? "claim" : "release")}>{pool === "public" ? "领取" : "释放"}</button>
              <button className="btn btn-small" onClick={() => { window.location.hash = `#/customers/${c.id}`; }}>详情</button>
            </div>
          ) },
        ]} rows={rows} />
      )}
    </div>
  );
}