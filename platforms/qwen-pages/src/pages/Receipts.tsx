import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import { Contract, Customer, ImportRow, METHODS, Receipt, User, money, today } from "../types";
import { Badge, DataTable, Empty, ErrorNote, ExportButton, Field, FilterBar, Loading, Modal, PageHead, useFilters } from "../ui";

export function Receipts({ user }: { user: User }) {
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const isAdmin = user.role === "admin";
  const { filters, set, qs } = useFilters("receipt_date");

  const load = useCallback(() => {
    api.get<{ receipts: Receipt[] }>(`/api/receipts?${qs}`).then((r) => setRows(r.receipts)).catch((e) => setError(errText(e)));
  }, [qs]);
  useEffect(() => { load(); }, [load]);

  const total = (rows ?? []).reduce((s, r) => s + r.amount_cents, 0);

  return (
    <div>
      <PageHead title="回款台账" sub={`仅手工登记与导入的记账数据 · 不对接银行/税务 · 合计 ${money(total)}`}
        action={
          <div className="btn-group">
            <ExportButton type="receipts" qs={qs} />
            {isAdmin && <button className="btn" onClick={() => setImporting(true)}>CSV导入</button>}
            <button className="btn btn-primary" onClick={() => setAdding(true)}>+ 登记回款</button>
          </div>
        } />
      <FilterBar filters={filters} set={set}
        sortFields={[{ key: "receipt_date", label: "收款日期" }, { key: "amount_cents", label: "金额" }, { key: "created_at", label: "登记时间" }]}
        note="按收款日期筛选 · 台账数据不对接银行" />
      <ErrorNote text={error} />
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "customer", title: "客户 / 合同", render: (r: Receipt) => <div><div className="cell-main">{r.customer?.name ?? "未知客户"}</div><div className="cell-sub">{r.contract?.code ?? "未关联合同"}</div></div> },
          { key: "amount_cents", title: "金额", render: (r: Receipt) => <span className="num money ok">+{money(r.amount_cents)}</span> },
          { key: "receipt_date", title: "收款日期" },
          { key: "method", title: "方式", render: (r: Receipt) => METHODS[r.method] ?? r.method },
          { key: "reference", title: "流水号", render: (r: Receipt) => <span className="muted">{r.reference || "—"}</span> },
          { key: "source", title: "来源", render: (r: Receipt) => <Badge tone={r.source === "import" ? "gray" : "blue"}>{r.source === "import" ? "导入" : "手工"}</Badge> },
        ]} rows={rows} empty="暂无回款记录" />
      )}
      {adding && <ReceiptForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} onError={setError} />}
      {importing && <ImportWizard onClose={() => setImporting(false)} onDone={() => { setImporting(false); load(); }} onError={setError} />}
    </div>
  );
}

function ReceiptForm({ onClose, onDone, onError }: { onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [customerId, setCustomerId] = useState(0);
  const [contractId, setContractId] = useState(0);
  const [amount, setAmount] = useState("");
  const [receiptDate, setReceiptDate] = useState(today());
  const [method, setMethod] = useState("bank");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ customers: Customer[] }>("/api/customers").then((r) => setCustomers(r.customers)).catch(() => {});
    api.get<{ contracts: Contract[] }>("/api/contracts").then((r) => setContracts(r.contracts)).catch(() => {});
  }, []);
  const customerContracts = contracts.filter((c) => c.customer_id === customerId);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api.post("/api/receipts", { customerId, contractId: contractId || undefined, amount, receiptDate, method, reference, note });
      onDone();
    } catch (err) { onError(errText(err)); setBusy(false); }
  };

  return (
    <Modal title="登记回款" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="客户 *">
          <select value={customerId} onChange={(e) => { setCustomerId(Number(e.target.value)); setContractId(0); }}>
            <option value={0}>请选择客户</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="关联合同（可选）">
          <select value={contractId} onChange={(e) => setContractId(Number(e.target.value))}>
            <option value={0}>不关联合同</option>
            {customerContracts.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
          </select>
        </Field>
        <Field label="金额（元）*"><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="如 30000.00" /></Field>
        <Field label="收款日期 *"><input type="date" value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} /></Field>
        <Field label="收款方式">
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="银行流水号"><input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="用于去重，建议填写" /></Field>
        <Field label="备注"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
      </form>
    </Modal>
  );
}

function ImportWizard({ onClose, onDone, onError }: { onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const [preview, setPreview] = useState<{ batchId: string; total: number; valid: number; rows: ImportRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true); setLocalError("");
    try {
      const csv = await file.text();
      const r = await api.post<typeof preview>("/api/receipts/import/preview", { csv, filename: file.name });
      setPreview(r);
    } catch (err) { setLocalError(errText(err)); }
    finally { setBusy(false); }
  };

  const commit = async () => {
    if (!preview) return;
    setBusy(true); setLocalError("");
    try {
      const r = await api.post<{ inserted: number; skipped: number }>("/api/receipts/import/commit", { batchId: preview.batchId });
      onDone();
      onError("");
      alert(`导入完成：新增 ${r.inserted} 条，跳过重复 ${r.skipped} 条`);
    } catch (err) { setLocalError(errText(err)); setBusy(false); }
  };

  return (
    <Modal title="CSV导入回款" onClose={onClose} wide>
      {!preview ? (
        <div>
          <p className="muted">表头需包含：客户名称、合同编号（可选）、金额(元)、收款日期、收款方式、银行流水号、备注。客户须已存在；同流水号/同金额日期自动去重。单次最多2000行。</p>
          <div className="btn-group" style={{ margin: "12px 0" }}>
            <a className="btn" href="/api/receipts/import/template" download="回款导入模板.csv">下载模板</a>
            <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? "解析中…" : "选择CSV文件"}</button>
          </div>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
          <ErrorNote text={localError} />
        </div>
      ) : (
        <div>
          <p className="muted">共 {preview.total} 行，可导入 <b className="ok">{preview.valid}</b> 行，问题 {preview.total - preview.valid} 行。预览30分钟内有效。</p>
          <ErrorNote text={localError} />
          <div className="import-table-wrap">
            <table className="import-table">
              <thead><tr><th>行</th><th>客户</th><th>合同</th><th>金额</th><th>日期</th><th>结果</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className={r.ok ? "" : "bad-row"}>
                    <td>{r.line}</td><td>{r.preview.customer}</td><td>{r.preview.code || "—"}</td>
                    <td>{r.preview.amount}</td><td>{r.preview.date}</td>
                    <td>{r.ok ? <Badge tone="green">可导入</Badge> : <span className="err-text">{r.errors.join("；")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="btn-group" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setPreview(null)}>重新选择</button>
            <button className="btn btn-primary" onClick={commit} disabled={busy || preview.valid === 0}>{busy ? "导入中…" : `确认导入 ${preview.valid} 条`}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}