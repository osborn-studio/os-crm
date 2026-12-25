import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "../api";
import { Badge, Drawer, Empty, ErrorNote, Field, Loading, PageHead } from "../ui";
import { CalendarEntry, User } from "../types";

const DOW = ["日", "一", "二", "三", "四", "五", "六"];
const fmtDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sameDay = (a: Date, b: Date) => fmtDay(a) === fmtDay(b);

interface SyncState { settings: { calendar_pull: boolean; calendar_push: boolean; todo_push: boolean; last_sync_at: string | null; last_error: string }; linked: boolean; configured: boolean }

export function CalendarPage({ user }: { user: User }) {
  const [entries, setEntries] = useState<CalendarEntry[] | null>(null);
  const [error, setError] = useState("");
  const [anchor, setAnchor] = useState(() => new Date());
  const [view, setView] = useState<"month" | "week">("month");
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("all");
  const [keyword, setKeyword] = useState("");
  const [dayDetail, setDayDetail] = useState<Date | null>(null);
  const [creating, setCreating] = useState(false);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [showSync, setShowSync] = useState(false);

  const [total, setTotal] = useState(0);
  const window = useMemo(() => {
    if (view === "week") {
      const start = new Date(anchor); start.setDate(anchor.getDate() - anchor.getDay());
      const end = new Date(start); end.setDate(start.getDate() + 6);
      return { from: fmtDay(start), to: fmtDay(end) };
    }
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    return { from: fmtDay(first), to: fmtDay(last) };
  }, [anchor, view]);
  const load = useCallback(() => {
    api.get<{ entries: CalendarEntry[]; total: number }>(`/api/calendar?from=${window.from}&to=${window.to}`).then((r) => { setEntries(r.entries); setTotal(r.total); }).catch((e) => setError(errText(e)));
  }, [window]);
  useEffect(() => { load(); }, [load]);
  const loadSync = useCallback(() => {
    api.get<SyncState>("/api/dingtalk-sync/settings").then(setSync).catch(() => {});
  }, []);
  useEffect(() => { loadSync(); }, [loadSync]);

  const visible = useMemo(() => (entries ?? []).filter((e) =>
    (source === "all" || e.source === source) &&
    (status === "all" || e.status === status) &&
    (!keyword || e.title.includes(keyword) || (e.note ?? "").includes(keyword))
  ), [entries, source, status, keyword]);

  const byDay = useMemo(() => {
    const m: Record<string, CalendarEntry[]> = {};
    for (const e of visible) {
      if (!e.start_at) continue;
      const k = String(e.start_at).slice(0, 10);
      (m[k] = m[k] ?? []).push(e);
    }
    return m;
  }, [visible]);

  const monthCells = useMemo(() => {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [anchor]);

  const weekCells = useMemo(() => {
    const start = new Date(anchor); start.setDate(anchor.getDate() - anchor.getDay());
    return Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [anchor]);

  const today = new Date();
  const runSync = async () => {
    setSyncBusy(true); setSyncMsg("");
    try {
      const r = await api.post<{ pulled: number; pushed: number; todos: number; errors: string[] }>("/api/dingtalk-sync/run");
      setSyncMsg(`同步完成：拉取 ${r.pulled} 条，推送 ${r.pushed} 条日程，${r.todos} 条审批待办${r.errors.length ? "。错误：" + r.errors.join("；") : ""}`);
      load(); loadSync();
    } catch (e) { setSyncMsg(errText(e)); }
    finally { setSyncBusy(false); }
  };
  const saveSync = async (patch: Partial<SyncState["settings"]>) => {
    if (!sync) return;
    const next = { ...sync.settings, ...patch };
    await api.post("/api/dingtalk-sync/settings", { calendarPull: next.calendar_pull, calendarPush: next.calendar_push, todoPush: next.todo_push });
    loadSync();
  };

  const dayEvents = dayDetail ? (byDay[fmtDay(dayDetail)] ?? []) : [];

  return (
    <div>
      <PageHead eyebrow="Calendar · 日程与业务推进" title="日程与业务推进" sub="月历/周视图 · CRM与钉钉日程 · 同步仅今天起（历史日程只读归档）"
        action={<div className="btn-group">
          <button className="btn" onClick={() => setShowSync(!showSync)}>钉钉同步配置</button>
          <button className="btn btn-primary" onClick={() => { setDayDetail(new Date()); setCreating(true); }}>+ 新建日程</button>
        </div>} />
      {error ? <ErrorNote text={error} /> : null}

      {showSync && (
        <section className="card">
          <h3 className="card-title">本人钉钉双向同步</h3>
          {!sync ? <Loading /> : (
            <>
              {!sync.linked && <div className="error-note">当前账号未绑定钉钉身份——请先退出后用钉钉扫码登录一次，再开启同步。</div>}
              {!sync.configured && <div className="error-note">服务端钉钉应用凭证未配置。</div>}
              <div className="filter-row" style={{ marginBottom: 8 }}>
                <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={sync.settings.calendar_pull} onChange={(e) => saveSync({ calendar_pull: e.target.checked })} />拉取钉钉日程→CRM</label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={sync.settings.calendar_push} onChange={(e) => saveSync({ calendar_push: e.target.checked })} />推送CRM日程→钉钉</label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" style={{ width: "auto" }} checked={sync.settings.todo_push} onChange={(e) => saveSync({ todo_push: e.target.checked })} />审批待办→钉钉</label>
                <button className="btn btn-primary btn-small" disabled={syncBusy || !sync.linked} onClick={runSync}>{syncBusy ? "同步中…" : "立即同步"}</button>
              </div>
              <p className="muted" style={{ fontSize: 12 }}>
                上次同步：{sync.settings.last_sync_at ? String(sync.settings.last_sync_at).slice(0, 19).replace("T", " ") : "从未"}
                {sync.settings.last_error ? ` · 错误：${sync.settings.last_error}` : ""}
              </p>
              <p className="muted" style={{ fontSize: 12 }}>范围：今天起至未来60天；今天之前的历史日程不新同步。钉钉待办完成不代表CRM审批通过。需应用开通日历读写与待办权限。</p>
              {syncMsg && <div className={syncMsg.startsWith("同步完成") ? "ok-note" : "error-note"}>{syncMsg}</div>}
            </>
          )}
        </section>
      )}

      <div className="cal-toolbar">
        <button className="btn btn-small" onClick={() => { const d = new Date(anchor); d.setMonth(d.getMonth() - (view === "month" ? 1 : 0)); d.setDate(d.getDate() - (view === "week" ? 7 : 0)); setAnchor(d); }}>上一{view === "month" ? "月" : "周"}</button>
        <button className="btn btn-small" onClick={() => setAnchor(new Date())}>今天</button>
        <button className="btn btn-small" onClick={() => { const d = new Date(anchor); d.setMonth(d.getMonth() + (view === "month" ? 1 : 0)); d.setDate(d.getDate() + (view === "week" ? 7 : 0)); setAnchor(d); }}>下一{view === "month" ? "月" : "周"}</button>
        <span className="cal-title">{anchor.getFullYear()}年{anchor.getMonth() + 1}月</span>
        <div className="btn-group">
          <button className={`chip ${view === "month" ? "active" : ""}`} onClick={() => setView("month")}>月历</button>
          <button className={`chip ${view === "week" ? "active" : ""}`} onClick={() => setView("week")}>周视图</button>
        </div>
        <select style={{ width: 110 }} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="all">全部来源</option><option value="crm">CRM</option><option value="dingtalk">钉钉</option>
        </select>
        <select style={{ width: 110 }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">全部状态</option><option value="confirmed">有效</option><option value="cancelled">已取消</option>
        </select>
        <input className="search" placeholder="搜索日程…" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
      </div>

      {!entries ? <Loading /> : view === "month" ? (
        <div className="cal-grid">
          {DOW.map((d) => <div className="cal-dow" key={d}>周{d}</div>)}
          {monthCells.map((d, i) => {
            const evs = byDay[fmtDay(d)] ?? [];
            const other = d.getMonth() !== anchor.getMonth();
            return (
              <div key={i} className={`cal-cell ${other ? "other" : ""} ${sameDay(d, today) ? "today" : ""}`} onClick={() => { setDayDetail(d); setCreating(false); }}>
                <span className="cal-day">{d.getDate()}</span>
                {evs.slice(0, 3).map((e) => (
                  <div key={e.id} className={`cal-ev ${e.source === "dingtalk" ? "dingtalk" : "crm"} ${e.status === "cancelled" ? "cancelled" : ""}`}>{e.title}</div>
                ))}
                {evs.length > 3 ? <div className="cal-more">+{evs.length - 3} 更多</div> : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="week-grid">
          {weekCells.map((d, i) => {
            const evs = byDay[fmtDay(d)] ?? [];
            return (
              <div key={i} className={`week-col ${sameDay(d, today) ? "today" : ""}`}>
                <div className="week-col-head">{d.getMonth() + 1}-{String(d.getDate()).padStart(2, "0")} 周{DOW[d.getDay()]}</div>
                {evs.map((e) => (
                  <div key={e.id} className={`week-ev ${e.source === "dingtalk" ? "dingtalk" : ""}`} onClick={() => { setDayDetail(d); setCreating(false); }}>
                    <div className="tm">{e.start_at ? String(e.start_at).slice(11, 16) : "全天"}</div>
                    <div>{e.title}</div>
                  </div>
                ))}
                {evs.length === 0 ? <div className="muted" style={{ fontSize: 11, textAlign: "center", marginTop: 20 }}>无日程</div> : null}
              </div>
            );
          })}
        </div>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>当前窗口共 {total} 条日程（按可见月份/周完整查询），筛选后 {visible.length} 条。蓝色=CRM，绿色=钉钉，划线=已取消。</p>

      {dayDetail && (
        <Drawer title={`${dayDetail.getFullYear()}年${dayDetail.getMonth() + 1}月${dayDetail.getDate()}日 · ${dayEvents.length}条日程`} onClose={() => { setDayDetail(null); setCreating(false); }}>
          <button className="btn btn-primary btn-small" style={{ marginBottom: 12 }} onClick={() => setCreating(true)}>+ 当日新建日程</button>
          {creating && <NewEventForm day={dayDetail} onDone={() => { setCreating(false); load(); }} onError={setError} />}
          {dayEvents.length === 0 ? <Empty text="当日无日程" /> : (
            <ul className="feed">
              {dayEvents.map((e) => (
                <li key={e.id}>
                  <div className="feed-meta">
                    <Badge tone={e.source === "dingtalk" ? "green" : "blue"}>{e.source === "dingtalk" ? "钉钉" : "CRM"}</Badge>
                    <span>{e.start_at ? String(e.start_at).slice(11, 16) : "全天"}{e.end_at ? `–${String(e.end_at).slice(11, 16)}` : ""}</span>
                    {e.status === "cancelled" && <Badge tone="gray">已取消</Badge>}
                    {e.external_id && <Badge tone="gray">已同步</Badge>}
                  </div>
                  <div className="feed-content"><b>{e.title}</b>{e.note ? `\n${e.note}` : ""}</div>
                </li>
              ))}
            </ul>
          )}
        </Drawer>
      )}
    </div>
  );
}

function NewEventForm({ day, onDone, onError }: { day: Date; onDone: () => void; onError: (s: string) => void }) {
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("10:00");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="card" style={{ marginBottom: 12 }} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      try {
        const startAt = `${fmtDay(day)}T${time}:00+08:00`;
        await api.post("/api/calendar", { title, startAt, note });
        onDone();
      } catch (err) { onError(errText(err)); setBusy(false); }
    }}>
      <Field label="标题 *"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <div className="btn-group">
        <Field label="时间"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 120 }} /></Field>
        <Field label="备注"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <button className="btn btn-primary btn-small" disabled={busy}>{busy ? "保存中…" : "保存日程"}</button>
    </form>
  );
}