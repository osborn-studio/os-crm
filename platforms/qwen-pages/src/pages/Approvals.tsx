import { useEffect, useState } from "react";
import { api, errText } from "../api";
import { Badge, DataTable, Empty, FormModal, Loading, Modal, PageHead, RecordPicker, REC, useList } from "../ui";
import { APPROVAL_STATUS, Approval, ApprovalFlow, ApprovalNode, ChangeFormField, User } from "../types";
import { ChangeComparison } from "./ContractChanges";

const tone = (s: string) => s === "approved" ? "green" : s === "rejected" ? "red" : s === "withdrawn" ? "gray" : "amber";
const BIZ_NAMES: Record<string, string> = { contract: "合同", contract_change: "合同变更", general: "通用" };

export function ApprovalsPage({ user }: { user: User }) {
  const { rows, error, reload } = useList<Approval>("/api/approvals");
  const [detail, setDetail] = useState<{ approval: Approval; nodes: ApprovalNode[] } | null>(null);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  const [designer, setDesigner] = useState(false);
  const [flows, setFlows] = useState<ApprovalFlow[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [transferNode, setTransferNode] = useState<ApprovalNode | null>(null);

  const openDetail = async (id: number) => {
    try { setDetail(await api.get(`/api/approvals/${id}`)); setComment(""); } catch (e) { setErr(errText(e)); }
  };
  const openDesigner = async () => {
    setDesigner(true);
    try {
      setFlows((await api.get<{ flows: ApprovalFlow[] }>("/api/approval-flows")).flows);
      setUsers((await api.get<{ users: User[] }>("/api/users")).users);
    } catch (e) { setErr(errText(e)); }
  };
  const decide = async (decision: string) => {
    if (!detail) return;
    try {
      await api.post(`/api/approvals/${detail.approval.id}/decide`, { decision, comment });
      setDetail(null); reload();
    } catch (e) { setErr(errText(e)); }
  };

  return (
    <div>
      <PageHead eyebrow="审批 · APPROVALS" title="审批中心" sub="顺序审批 · 或签/会签 · 合同审批通过自动签约"
        action={
          <div className="btn-group">
            {user.role === "admin" && <button className="btn" onClick={openDesigner}>审批设计器</button>}
            <button className="btn btn-primary" onClick={async () => {
              try {
                setFlows((await api.get<{ flows: ApprovalFlow[] }>("/api/approval-flows")).flows);
                setSubmitting(true);
              } catch (e) { setErr(errText(e)); }
            }}>+ 发起审批</button>
          </div>
        } />
      {error || err ? <div className="error-note">{error || err}</div> : null}
      {!rows ? <Loading /> : (
        <DataTable columns={[
          { key: "title", title: "审批事项", render: (a: Approval) => <span className="cell-main">{a.title}</span> },
          { key: "biz_type", title: "类型", render: (a: Approval) => BIZ_NAMES[a.biz_type] ?? a.biz_type },
          { key: "applicant", title: "申请人", render: (a: Approval) => a.applicant?.name ?? "—" },
          { key: "status", title: "状态", render: (a: Approval) => <Badge tone={tone(a.status)}>{APPROVAL_STATUS[a.status]}</Badge> },
          { key: "created_at", title: "发起时间", render: (a: Approval) => String(a.created_at).slice(0, 16).replace("T", " ") },
        ]} rows={rows} onRow={(a) => openDetail(a.id)} />
      )}

      {detail && (
        <Modal title={detail.approval.title} onClose={() => setDetail(null)} wide>
          <div className="detail-meta" style={{ marginBottom: 12 }}>
            <span>申请人 {detail.approval.applicant?.name}</span>
            <Badge tone={tone(detail.approval.status)}>{APPROVAL_STATUS[detail.approval.status]}</Badge>
          </div>
          {detail.approval.biz_type === "contract_change" && detail.approval.form?.before && detail.approval.form?.proposed ? (
            <div style={{ marginBottom: 12 }}>
              <div className="card-title">变更前后对照（服务端固定快照）</div>
              <ChangeComparison before={detail.approval.form.before as Record<string, unknown>} after={detail.approval.form.proposed as Record<string, unknown>} />
              {detail.approval.form.reason ? <p className="muted" style={{ marginTop: 6 }}>原因及凭据：{String(detail.approval.form.reason)}</p> : null}
            </div>
          ) : null}
          <div className="node-flow">
            {detail.nodes.map((n) => {
              const current = n.idx === detail.approval.current_node && detail.approval.status === "pending";
              const myTurn = current && n.approver_ids.includes(user.id) && n.decided_by !== user.id;
              const canTransfer = detail.approval.status === "pending" && n.status === "pending"
                && (user.role === "admin" || (current && n.approver_ids.includes(user.id) && user.id !== detail.approval.applicant_id));
              return (
                <div key={n.id} className={`node-item ${current ? "current" : ""}`}>
                  <div className="n">{n.idx + 1}. {n.name} <Badge tone={n.status === "approved" ? "green" : n.status === "rejected" ? "red" : n.status === "skipped" ? "gray" : current ? "amber" : "gray"}>{n.status === "approved" ? "已通过" : n.status === "rejected" ? "已驳回" : n.status === "skipped" ? "未审核·或签已结束" : current ? "审批中" : "待流转"}</Badge> <span className="muted" style={{ fontSize: 12 }}>{n.mode === "all" ? "会签（全员同意）" : "或签（任一同意）"}</span></div>
                  <div className="d">
                    {n.status === "skipped" ? "未审核（或签已结束，无需处理）" : n.decider ? `${n.decider.name} · ${String(n.decided_at ?? "").slice(0, 16).replace("T", " ")}${n.comment ? " · " + n.comment : ""}` : "等待处理"}
                  </div>
                  {(n.transfers ?? []).map((t, i) => (
                    <div key={i} className="d muted" style={{ fontSize: 12 }}>
                      已转交：{t.fromName} → {t.toName} · {String(t.at).slice(0, 16).replace("T", " ")} · {t.reason}{t.administratorRecovery ? "（管理员恢复）" : ""}
                    </div>
                  ))}
                  {myTurn && (
                    <div style={{ marginTop: 8 }}>
                      <textarea rows={2} placeholder="审批意见（可选）" value={comment} onChange={(e) => setComment(e.target.value)} />
                      <div className="btn-group" style={{ marginTop: 8 }}>
                        <button className="btn btn-primary btn-small" onClick={() => decide("approve")}>同意</button>
                        <button className="btn btn-danger btn-small" onClick={() => decide("reject")}>驳回</button>
                        {canTransfer && <button className="btn btn-small" onClick={() => setTransferNode(n)}>转审</button>}
                      </div>
                    </div>
                  )}
                  {!myTurn && canTransfer && (
                    <div className="btn-group" style={{ marginTop: 8 }}>
                      <button className="btn btn-small" onClick={() => setTransferNode(n)}>转审{current ? "" : "（管理员恢复后续节点）"}</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {detail.approval.status === "pending" && detail.approval.applicant_id === user.id && (
            <button className="btn btn-block" onClick={async () => { await api.post(`/api/approvals/${detail.approval.id}/withdraw`); setDetail(null); reload(); }}>撤回申请</button>
          )}
        </Modal>
      )}

      {detail && transferNode && (
        <TransferModal approval={detail.approval} node={transferNode} user={user}
          onClose={() => setTransferNode(null)}
          onDone={async () => { setTransferNode(null); await openDetail(detail.approval.id); reload(); }}
          onError={setErr} />
      )}
      {submitting && <SubmitApproval flows={flows} onClose={() => setSubmitting(false)} onDone={() => { setSubmitting(false); reload(); }} onError={setErr} />}
      {designer && <FlowDesigner flows={flows} users={users} onClose={() => setDesigner(false)} onChanged={openDesigner} onError={setErr} />}
    </div>
  );
}

function TransferModal({ approval, node, user, onClose, onDone, onError }: { approval: Approval; node: ApprovalNode; user: User; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const isAdmin = user.role === "admin";
  const members = node.approver_ids ?? [];
  const [people, setPeople] = useState<{ id: number; name: string }[] | null>(null);
  const [memberNames, setMemberNames] = useState<Record<number, string>>({});
  const [fromUserId, setFromUserId] = useState<number>(members.includes(user.id) ? user.id : (isAdmin && members.length === 1 ? members[0] : 0));
  const [targetUserId, setTargetUserId] = useState(0);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [localErr, setLocalErr] = useState("");
  const needSlotPick = isAdmin && members.length > 1 && !members.includes(user.id);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.get<{ people: { id: number; name: string }[] }>(`/api/approvals/${approval.id}/nodes/${node.id}/transfer-people`);
        if (!alive) return;
        setPeople(res.people);
        if (isAdmin && members.length > 1) {
          const us = (await api.get<{ users: User[] }>("/api/users")).users;
          if (alive) setMemberNames(Object.fromEntries(us.map((u) => [u.id, u.name])));
        }
      } catch (e) { if (alive) setLocalErr(errText(e)); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approval.id, node.id]);
  const submit = async () => {
    if (!targetUserId) { setLocalErr("请选择接收人"); return; }
    if (!reason.trim()) { setLocalErr("转审原因必填"); return; }
    if (needSlotPick && !fromUserId) { setLocalErr("请选择要转交的会签成员"); return; }
    setBusy(true); setLocalErr("");
    try {
      await api.post(`/api/approvals/${approval.id}/nodes/${node.id}/transfer`, {
        requestKey: crypto.randomUUID(), expectedUpdatedAt: approval.updated_at,
        targetUserId, reason: reason.trim(), ...(isAdmin && fromUserId ? { fromUserId } : {}),
      });
      onDone();
    } catch (e) { setLocalErr(errText(e)); onError(errText(e)); setBusy(false); }
  };
  return (
    <Modal title={`转审 · ${node.name}`} onClose={onClose}>
      <p className="muted" style={{ marginBottom: 8 }}>转审只改变后续处理人，不代表审批通过。{node.idx === approval.current_node ? "当前待审节点，接收人可立即处理。" : "后续节点，接收人需等流程轮到该节点才能处理。"}</p>
      {localErr ? <div className="error-note">{localErr}</div> : null}
      {isAdmin && members.length > 1 && (
        <label className="field"><span className="field-label">转交成员位{needSlotPick ? " *" : ""}</span>
          <select value={fromUserId} onChange={(e) => setFromUserId(Number(e.target.value))}>
            <option value={0}>选择要转交的会签成员</option>
            {members.map((id) => <option key={id} value={id}>{memberNames[id] ?? `成员${id}`}{id === user.id ? "（本人）" : ""}</option>)}
          </select>
        </label>
      )}
      <label className="field"><span className="field-label">接收人 *</span>
        <select value={targetUserId} onChange={(e) => setTargetUserId(Number(e.target.value))}>
          <option value={0}>{people ? "选择接收人" : "加载候选人员…"}</option>
          {(people ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {people && people.length === 0 ? <p className="muted" style={{ marginBottom: 8 }}>暂无符合条件的接收人（需启用账号、部门有效，且非申请人/本节点成员）。</p> : null}
      <label className="field"><span className="field-label">转审原因 *（1–1000字）</span>
        <textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="如：出差/调岗，请代为处理" />
      </label>
      <button className="btn btn-primary btn-block" disabled={busy || !people} onClick={submit}>{busy ? "转交中…" : "确认转审"}</button>
    </Modal>
  );
}

function SubmitApproval({ flows, onClose, onDone, onError }: { flows: ApprovalFlow[]; onClose: () => void; onDone: () => void; onError: (s: string) => void }) {
  const usable = flows.filter((f) => f.biz_type !== "contract_change");
  const [flowId, setFlowId] = useState(usable[0]?.id ?? 0);
  const [title, setTitle] = useState("");
  const [bizId, setBizId] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="发起审批" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try { await api.post("/api/approvals", { flowId, title, bizId: bizId ? Number(bizId) : undefined }); onDone(); }
        catch (err) { onError(errText(err)); setBusy(false); }
      }}>
        <label className="field"><span className="field-label">审批流程</span>
          <select value={flowId} onChange={(e) => setFlowId(Number(e.target.value))}>
            {usable.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className="field"><span className="field-label">审批标题 *</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：XX合同签约审批" /></label>
        <label className="field"><span className="field-label">关联合同（合同审批时选择）</span><RecordPicker source={REC.contracts} value={bizId} onChange={setBizId} /></label>
        <button className="btn btn-primary btn-block" disabled={busy || !usable.length}>{busy ? "提交中…" : "提交审批"}</button>
        {!usable.length ? <p className="muted" style={{ marginTop: 8 }}>暂无可用流程，请管理员先在审批设计器创建。</p> : null}
        <p className="muted" style={{ marginTop: 8 }}>「合同变更/终止」流程请从合同列表「变更/记录」入口发起。</p>
      </form>
    </Modal>
  );
}

function FlowDesigner({ flows, users, onClose, onChanged, onError }: { flows: ApprovalFlow[]; users: User[]; onClose: () => void; onChanged: () => void; onError: (s: string) => void }) {
  const [name, setName] = useState("");
  const [bizType, setBizType] = useState("contract");
  const [nodeName, setNodeName] = useState("");
  const [mode, setMode] = useState("any");
  const [approver, setApprover] = useState("");
  const [nodes, setNodes] = useState<{ name: string; mode: string; approverIds: number[] }[]>([]);
  const [fields, setFields] = useState<ChangeFormField[]>([]);
  const [fieldKey, setFieldKey] = useState("");
  const [fieldLabel, setFieldLabel] = useState("");
  const [fieldType, setFieldType] = useState<"text" | "number" | "date">("text");
  const [fieldRequired, setFieldRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const addNode = () => {
    if (!nodeName || !approver) return;
    setNodes([...nodes, { name: nodeName, mode, approverIds: [Number(approver)] }]);
    setNodeName("");
  };
  const addField = () => {
    const key = fieldKey.trim();
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) || !fieldLabel.trim()) { onError("字段编码需字母开头（字母/数字/下划线），名称必填"); return; }
    if (["amount", "evidence"].includes(key.toLowerCase())) { onError("amount/evidence 为系统保留字段编码"); return; }
    if (fields.some((f) => f.key === key)) { onError("字段编码不能重复"); return; }
    setFields([...fields, { key, label: fieldLabel.trim(), type: fieldType, required: fieldRequired }]);
    setFieldKey(""); setFieldLabel("");
  };
  return (
    <Modal title="审批设计器" onClose={onClose} wide>
      <h3 className="card-title">现有流程</h3>
      {flows.length === 0 ? <Empty text="暂无流程" /> : (
        <ul className="mini-list" style={{ marginBottom: 16 }}>
          {flows.map((f) => <li key={f.id}><span>{f.name}</span><span className="muted">{f.nodes.length}个节点 · {BIZ_NAMES[f.biz_type] ?? f.biz_type}{(f.form_fields?.length ?? 0) > 0 ? ` · ${f.form_fields!.length}个自定义字段` : ""} · {f.status === "active" ? "已发布" : "已停用"}</span></li>)}
        </ul>
      )}
      <h3 className="card-title">创建新流程</h3>
      <div className="grid-2">
        <label className="field"><span className="field-label">流程名称</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：合同变更/终止" /></label>
        <label className="field"><span className="field-label">业务类型</span>
          <select value={bizType} onChange={(e) => setBizType(e.target.value)}>
            <option value="contract">合同签约</option>
            <option value="contract_change">合同变更/终止</option>
            <option value="general">通用</option>
          </select>
        </label>
      </div>
      <div className="btn-group" style={{ marginBottom: 8 }}>
        <input style={{ width: 160 }} placeholder="节点名称" value={nodeName} onChange={(e) => setNodeName(e.target.value)} />
        <select style={{ width: 130 }} value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="any">或签</option><option value="all">会签</option>
        </select>
        <select style={{ width: 140 }} value={approver} onChange={(e) => setApprover(e.target.value)}>
          <option value="">选择审批人</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <button className="btn" onClick={addNode}>添加节点</button>
      </div>
      {nodes.map((n, i) => <div key={i} className="muted" style={{ fontSize: 13 }}>{i + 1}. {n.name}（{n.mode === "all" ? "会签" : "或签"}）</div>)}
      {bizType === "contract_change" && (
        <div style={{ marginTop: 12 }}>
          <h3 className="card-title">自定义必填字段（发起变更时出现；amount/evidence 为保留编码）</h3>
          <div className="btn-group" style={{ marginBottom: 8 }}>
            <input style={{ width: 130 }} placeholder="字段编码" value={fieldKey} onChange={(e) => setFieldKey(e.target.value)} />
            <input style={{ width: 140 }} placeholder="字段名称" value={fieldLabel} onChange={(e) => setFieldLabel(e.target.value)} />
            <select style={{ width: 100 }} value={fieldType} onChange={(e) => setFieldType(e.target.value as "text" | "number" | "date")}>
              <option value="text">文本</option><option value="number">数字</option><option value="date">日期</option>
            </select>
            <label className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={fieldRequired} onChange={(e) => setFieldRequired(e.target.checked)} />必填
            </label>
            <button className="btn" onClick={addField}>添加字段</button>
          </div>
          {fields.map((f, i) => (
            <div key={f.key} className="muted" style={{ fontSize: 13 }}>
              {i + 1}. {f.label}（{f.key} · {f.type === "number" ? "数字" : f.type === "date" ? "日期" : "文本"}{f.required ? " · 必填" : ""}）
              <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => setFields(fields.filter((x) => x.key !== f.key))}>移除</button>
            </div>
          ))}
        </div>
      )}
      <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} disabled={busy || !name || !nodes.length} onClick={async () => {
        setBusy(true);
        try { await api.post("/api/approval-flows", { name, bizType, nodes, formFields: bizType === "contract_change" ? fields : [] }); onChanged(); setName(""); setNodes([]); setFields([]); }
        catch (err) { onError(errText(err)); }
        finally { setBusy(false); }
      }}>{busy ? "保存中…" : "保存流程"}</button>
    </Modal>
  );
}