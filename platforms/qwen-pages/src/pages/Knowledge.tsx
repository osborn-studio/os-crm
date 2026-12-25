import { useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, Drawer, Empty, ErrorNote, Loading, PageHead } from "../ui";
import { User, money } from "../types";

export interface KnowledgeEntry {
  id: number; source_key: string; kind: string; title: string; summary: string | null;
  customer_id: number | null; customer_key: string | null; evidence_status: string | null;
  version: number; updated_at: string; customer?: { id: number; name: string } | null;
  sources?: { id?: string; label?: string; location?: string; sha256?: string }[];
  content?: Record<string, unknown>; activity_links?: unknown[]; content_hash?: string;
}

const KINDS: { key: string; label: string; desc: string }[] = [
  { key: "product", label: "产品服务", desc: "产品与服务知识卡" },
  { key: "price", label: "版本报价", desc: "厂家价/采购成本/销售报价/项目价格分层" },
  { key: "project", label: "客户历程", desc: "客户项目事项与阶段" },
  { key: "meeting", label: "会议听记", desc: "会议与录音整理" },
  { key: "outsourcing", label: "外包能力", desc: "外包模块与交付能力分析" },
];
const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.map((k) => [k.key, k.label]));
const EVIDENCE: Record<string, { label: string; tone: "blue" | "green" | "gray" | "amber" }> = {
  verified_source: { label: "来源已核", tone: "green" },
  historical: { label: "历史证据", tone: "blue" },
  pending: { label: "拟定/待核", tone: "amber" },
  pending_review: { label: "待核实", tone: "amber" },
  draft: { label: "拟定", tone: "gray" },
};

function ContentValue({ v }: { v: unknown }) {
  if (v === null || v === undefined || v === "") return <span className="muted">待核实 / 未提供</span>;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return <span style={{ whiteSpace: "pre-wrap" }}>{String(v)}</span>;
  if (Array.isArray(v)) return <ul style={{ margin: 0, paddingLeft: 18 }}>{v.map((x, i) => <li key={i} style={{ marginBottom: 4 }}><ContentValue v={x} /></li>)}</ul>;
  if (typeof v === "object") return <div style={{ display: "grid", gap: 4 }}>{Object.entries(v as Record<string, unknown>).map(([k, val]) => <div key={k}><span className="muted" style={{ fontSize: 12 }}>{k}：</span><ContentValue v={val} /></div>)}</div>;
  return <span>{String(v)}</span>;
}

export function KnowledgePage({ user }: { user: User }) {
  const [kind, setKind] = useState("product");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [stats, setStats] = useState<{ total: number; byKind: Record<string, number> } | null>(null);
  const [data, setData] = useState<{ entries: KnowledgeEntry[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<KnowledgeEntry | null>(null);
  const size = 20;

  useEffect(() => { api.get<{ total: number; byKind: Record<string, number> }>("/api/knowledge/stats").then(setStats).catch((e) => setError(errText(e))); }, []);
  const load = useCallback(() => {
    setData(null);
    api.get<{ entries: KnowledgeEntry[]; total: number }>(`/api/knowledge?kind=${kind}&page=${page}&size=${size}${q ? `&q=${encodeURIComponent(q)}` : ""}`)
      .then(setData).catch((e) => setError(errText(e)));
  }, [kind, page, q]);
  useEffect(() => { load(); }, [load]);
  const open = async (id: number) => { try { setDetail((await api.get<{ entry: KnowledgeEntry }>(`/api/knowledge/${id}`)).entry); } catch (e) { setError(errText(e)); } };
  const totalPages = data ? Math.max(1, Math.ceil(data.total / size)) : 1;

  return (
    <div>
      <PageHead eyebrow="Knowledge · 产品报价与客户项目知识" title="产品报价与客户项目知识"
        sub={`内部资料（仅管理员）· 共 ${stats?.total ?? "…"} 条 · 资料与业务合同分层，未核金额保持空，不自动生成合同/应收/发票/回款`} />
      <ErrorNote text={error} />
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
        {KINDS.map((k) => (
          <div key={k.key} className={`stat-card ${kind === k.key ? "selected" : ""}`} style={{ cursor: "pointer" }} onClick={() => { setKind(k.key); setPage(1); }}>
            <div className="stat-label">{k.label}</div>
            <div className="stat-value" style={{ fontSize: 22 }}>{stats?.byKind?.[k.key] ?? 0}</div>
            <div className="stat-sub">{k.desc}</div>
          </div>
        ))}
      </div>
      <div className="filter-bar">
        <div className="filter-row">
          <span className="filter-label">检索</span>
          <input className="search" style={{ maxWidth: 360 }} placeholder="搜索标题 / 摘要…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <span className="filter-note">当前分类：{KIND_LABEL[kind]} · {data?.total ?? 0} 条</span>
        </div>
      </div>
      {!data ? <Loading /> : data.entries.length === 0 ? <div className="card"><Empty text="该分类暂无资料" /></div> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>标题</th><th>客户</th><th>证据状态</th><th>摘要</th><th>操作</th></tr></thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id} className="clickable" onClick={() => open(e.id)}>
                  <td><div className="cell-main link-cell">{e.title}</div><div className="cell-sub">{e.source_key}</div></td>
                  <td>{e.customer?.id ? <span className="link-cell" onClick={(ev) => { ev.stopPropagation(); window.location.hash = `#/customers/${e.customer!.id}`; }}>{e.customer.name}</span> : <span className="muted">{e.customer_key ?? "未归属"}</span>}</td>
                  <td><Badge tone={EVIDENCE[e.evidence_status ?? ""]?.tone ?? "gray"}>{EVIDENCE[e.evidence_status ?? ""]?.label ?? e.evidence_status ?? "—"}</Badge></td>
                  <td><span className="muted">{(e.summary ?? "").slice(0, 60)}{(e.summary ?? "").length > 60 ? "…" : ""}</span></td>
                  <td><button className="btn btn-small" onClick={(ev) => { ev.stopPropagation(); open(e.id); }}>详情</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > size && (
        <div className="toolbar" style={{ justifyContent: "center", marginTop: 12 }}>
          <button className="btn btn-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
          <span className="muted">第 {page} / {totalPages} 页</span>
          <button className="btn btn-small" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button>
        </div>
      )}
      {detail && (
        <Drawer title={detail.title} onClose={() => setDetail(null)}>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            <Badge tone="blue">{KIND_LABEL[detail.kind] ?? detail.kind}</Badge>
            <Badge tone={EVIDENCE[detail.evidence_status ?? ""]?.tone ?? "gray"}>{EVIDENCE[detail.evidence_status ?? ""]?.label ?? detail.evidence_status ?? "—"}</Badge>
            {detail.customer?.id && <span className="link-cell" onClick={() => { window.location.hash = `#/customers/${detail.customer!.id}`; setDetail(null); }}>{detail.customer.name}</span>}
            <span className="muted">v{detail.version}</span>
          </div>
          {detail.summary && <p className="detail-note" style={{ marginBottom: 12 }}>{detail.summary}</p>}
          <h3 className="card-title">资料内容</h3>
          <div className="info-grid" style={{ gridTemplateColumns: "1fr" }}>
            {Object.entries(detail.content ?? {}).map(([k, v]) => (
              <div className="info-item" key={k}><span className="info-k" style={{ width: 150 }}>{k}</span><span className="info-v"><ContentValue v={v} /></span></div>
            ))}
          </div>
          {detail.sources && detail.sources.length > 0 && (<>
            <h3 className="card-title" style={{ marginTop: 16 }}>来源（{detail.sources.length}）</h3>
            <ul className="mini-list">
              {detail.sources.map((s, i) => <li key={i}><span style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{s.label ?? s.id}</b>{s.location ? <span className="cell-sub" style={{ display: "block" }}>{s.location}</span> : null}{s.sha256 ? <span className="cell-sub" style={{ display: "block" }}>SHA256 {s.sha256.slice(0, 16)}…</span> : null}</span></li>)}
            </ul>
          </>)}
          {detail.activity_links && detail.activity_links.length > 0 && (<>
            <h3 className="card-title" style={{ marginTop: 16 }}>关联活动</h3>
            <p className="detail-note">{JSON.stringify(detail.activity_links)}</p>
          </>)}
          <p className="muted" style={{ fontSize: 11, marginTop: 16 }}>来源键 {detail.source_key} · 内容哈希 {detail.content_hash?.slice(0, 16)}… · 更新于 {String(detail.updated_at).slice(0, 10)}</p>
        </Drawer>
      )}
    </div>
  );
}