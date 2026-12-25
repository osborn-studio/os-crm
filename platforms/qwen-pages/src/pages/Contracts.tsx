import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { Contract, Customer, CONTRACT_STATUS, User, money } from "../types";
import { Badge, DataTable, ErrorNote, ExportButton, Field, FilterBar, Loading, Modal, PageHead, useFilters } from "../ui";
import { ContractDrawer } from "./ContractDrawer";
import { ContractChangesModal } from "./ContractChanges";

export function Contracts({ user, contractId: routeContractId }: { user: User; contractId?: string | null }) {
  const [rows, setRows] = useState<Contract[] | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Contract | "new" | null>(null);
  const [changing, setChanging] = useState<Contract | null>(null);
  const [drawerId, setDrawerId] = useState<number | null>(routeContractId ? Number(routeContractId) : null);
  useEffect(() => { if (routeContractId) setDrawerId(Number(routeContractId)); }, [routeContractId]);
  const { filters, set, qs } = useFilters("sign_date");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => { if (user.role === "admin") api.get<{ users: { id: number; name: string }[] }>("/api/users").then((r) => setUsers(r.users)).catch(() => {}); }, [user.role]);
  const load = useCallback(() => {
    api.get<{ contracts: Contract[] }>(`/api/contracts?status=${status}&${qs}`)
      .then((r) => setRows(r.contracts)).catch((e) => setError(errText(e)));
  }, [status, qs]);
  useEffect(() => { load(); }, [load]);

  const allTotal = (rows ?? []).reduce((s, c) => s + c.amount_cents, 0);
  const draftTotal = (rows ?? []).filter((c) => c.status === "draft").reduce((s, c) => s + c.amount_cents, 0);
  const effRows = (rows ?? []).filter((c) => c.status !== "draft");
  const total = effRows.reduce((s, c) => s + c.amount_cents, 0);
  const received = effRows.reduce((s, c) => s + (c.received_cents ?? 0), 0);

  return (
    <div>
      <PageHead eyebrow="Contracts · 合同管理" title="合同管理" sub={`有效合同 ${money(total)} · 已回 ${money(received)} · 有效待收 ${money(Math.max(0, total - received))}${draftTotal > 0 ? ` · 草稿拟签 ${money(draftTotal)}（不计应收）` : ""} · 点击合同穿透分期/发票/回款核销`}
        action={<div className="btn-group"><ExportButton type="contracts" qs={qs} /><button className="btn btn-primary" onClick={() => setEditing("new")}>+ 新建合同</button></div>} />
      <FilterBar filters={filters} set={set} users={user.role === "admin" ? users : undefined}
        sortFields={[{ key: "sign_date", label: "签约日期" }, { key: "amount_cents", label: "合同金额" }, { key: "code", label: "合同编号" }, { key: "created_at", label: "创建时间" }]} />
      <div className="toolbar chips">
        <button className={`chip ${status === "" ? "active" : ""}`} onClick={() => setStatus("")}>全部</button>
        {Object.entries(CONTRACT_STATUS).map(([k, v]) => (
          <button key={k} className={`chip ${status === k ? "active" : ""}`} onClick={() => setStatus(k)}>{v}</button>
        ))}
      </div>
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "code", title: "合同", render: (c: Contract) => <div><div className="cell-main link-cell" onClick={(e) => { e.stopPropagation(); setDrawerId(c.id); }}>{c.code}</div><div className="cell-sub">{c.title} · {c.customer?.name ?? ""}</div></div> },
          { key: "amount_cents", title: "合同金额", render: (c: Contract) => <span className="num money">{money(c.amount_cents)}</span> },
          { key: "received", title: "已回 / 待收", render: (c: Contract) => {
            if (c.status === "draft") return <span className="muted">— / 草稿拟签</span>;
            const outstanding = Math.max(0, c.amount_cents - (c.received_cents ?? 0));
            return <span className="num">{money(c.received_cents ?? 0)} / <b className={outstanding > 0 ? "warn" : "ok"}>{money(outstanding)}</b></span>;
          } },
          { key: "sign_date", title: "签约日期", render: (c: Contract) => c.sign_date ?? "—" },
          { key: "status", title: "状态", render: (c: Contract) => <Badge tone={c.status === "draft" ? "gray" : c.status === "terminated" ? "red" : "green"}>{CONTRACT_STATUS[c.status] ?? c.status}</Badge> },
          { key: "owner", title: "负责人", render: (c: Contract) => c.owner?.name ?? "—" },
          { key: "_a", title: "操作", render: (c: Contract) => (
            <div className="btn-group" onClick={(e) => e.stopPropagation()}>
              <button className="btn btn-small" onClick={() => setDrawerId(c.id)}>详情</button>
              <button className="btn btn-small" onClick={() => setEditing(c)}>编辑</button>
              <button className="btn btn-small" onClick={() => setChanging(c)}>变更/记录</button>
            </div>
          ) },
        ]} rows={rows} onRow={(c) => setDrawerId(c.id)} empty="暂无合同" />
      )}
      {editing && <ContractForm contract={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} onError={setError} />}
      {changing && <ContractChangesModal contract={changing} user={user} onClose={() => setChanging(null)} onChanged={load} />}
      {drawerId !== null && <ContractDrawer contractId={drawerId} onClose={() => setDrawerId(null)} />}
    </div>
  );
}

function ContractForm({ contract, onClose, onDone, onError }: { contract: Contract | null; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState(contract?.customer_id ?? 0);
  const [code, setCode] = useState(contract?.code ?? "");
  const [title, setTitle] = useState(contract?.title ?? "");
  const [amount, setAmount] = useState(contract ? String(contract.amount_cents / 100) : "");
  const [signDate, setSignDate] = useState(contract?.sign_date ?? "");
  const [status, setStatus] = useState(contract?.status ?? "draft");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<{ customers: Customer[] }>("/api/customers").then((r) => setCustomers(r.customers)).catch(() => {}); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      if (contract) await api.patch(`/api/contracts/${contract.id}`, { title, amount, signDate, status });
      else await api.post("/api/contracts", { customerId, code, title, amount, signDate, status });
      onDone();
    } catch (err) { onError(errText(err)); setBusy(false); }
  };
  return (
    <Modal title={contract ? "编辑合同" : "新建合同"} onClose={onClose}>
      <form onSubmit={submit}>
        {!contract && (
          <>
            <Field label="客户 *">
              <select value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
                <option value={0}>请选择客户</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="合同编号 *"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="如 HT-2026-001" /></Field>
          </>
        )}
        <Field label="合同名称 *"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="合同金额（元）*"><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>
        <Field label="签约日期"><input type="date" value={signDate} onChange={(e) => setSignDate(e.target.value)} /></Field>
        <Field label="状态">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries(CONTRACT_STATUS).filter(([k]) => k !== "terminated").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}