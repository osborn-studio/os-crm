export interface User { id: number; username: string; name: string; role: string; status?: string; created_at?: string; dept_id?: number | null; dept_name?: string; employee_no?: string; position?: string; default_scope?: string }
export interface Customer { id: number; name: string; source: string; note: string; owner_id: number; created_at: string; updated_at: string; code?: string; industry?: string; level?: string; pool_type?: string; status?: string; category?: string; channel_brand?: string; credit_code?: string; region?: string; short_name?: string; legal_person?: string; address?: string; tax_type?: string; currency?: string; yonyou_product?: string; yonyou_code?: string; yonyou_modules?: string; service_expiry?: string | null; protect_until?: string | null; last_follow_at?: string | null; contract_amount_cents?: number; owner?: { id: number; name: string } }
export interface Contact { id: number; customer_id: number; name: string; phone: string; title: string; note: string; email?: string; wechat?: string; decision_role?: string; is_primary?: boolean; birthday?: string; department?: string; customer?: { id: number; name: string } }
export interface FollowUp { id: number; customer_id: number; opportunity_id: number | null; user_id: number; kind: string; content: string; next_date: string | null; created_at: string; result?: string; next_action?: string; target_type?: string; author?: { id: number; name: string }; customer?: { id: number; name: string }; opportunity?: { id: number; title: string } | null }
export interface Opportunity { id: number; customer_id: number; title: string; amount_cents: number; stage: string; status?: string; expected_date: string | null; lost_reason: string; owner_id: number; updated_at: string; next_action?: string; customer?: { id: number; name: string }; owner?: { id: number; name: string } }
export interface Contract { id: number; customer_id: number; opportunity_id: number | null; code: string; title: string; amount_cents: number; sign_date: string | null; status: string; owner_id: number; tax_rate?: number | string; start_date?: string | null; end_date?: string | null; payment_terms?: string; customer?: { id: number; name: string }; owner?: { id: number; name: string }; received_cents?: number }
export interface Receipt { id: number; customer_id: number; contract_id: number | null; amount_cents: number; receipt_date: string; method: string; reference: string; note: string; source: string; created_at: string; customer?: { id: number; name: string; owner_id?: number }; contract?: { id: number; code: string; title: string } | null }
export interface ImportRow { line: number; ok: boolean; errors: string[]; data: unknown; preview: { customer: string; code: string; amount: string; date: string; method: string; reference: string } }
export interface Dashboard {
  customerCount: number; openCount: number; pipelineCents: number; wonCount: number; lostCount?: number; lostCents?: number; wonCents?: number;
  contractCount: number; contractCents: number; receivedCents: number; outstandingCents: number; periodActive?: boolean; receivedCount?: number;
  months: { month: string; cents: number }[];
  recentFollowUps: (FollowUp & { customer?: { id: number; name: string } })[];
  topOpportunities: Opportunity[];
}

export const STAGES: Record<string, string> = { lead: "初步接洽", quote: "方案报价", negotiation: "商务谈判", won: "成交", lost: "掉单" };
export const STAGE_ORDER = ["lead", "quote", "negotiation", "won", "lost"];
export const CONTRACT_STATUS: Record<string, string> = { draft: "草稿", signed: "已签约", completed: "已完成", terminated: "已终止" };
export const METHODS: Record<string, string> = { bank: "银行转账", cash: "现金", accept: "承兑", other: "其他" };
export const KINDS: Record<string, string> = { visit: "拜访", call: "电话", wechat: "微信", meeting: "会议", other: "其他" };

export function money(cents: number | undefined | null): string {
  const v = Number(cents ?? 0) / 100;
  return "¥" + v.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function shortMoney(cents: number): string {
  const v = Number(cents ?? 0) / 100;
  if (Math.abs(v) >= 10000) return "¥" + (v / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "万";
  return money(cents);
}
export const today = () => new Date().toISOString().slice(0, 10);

export const ENUM_CN: Record<string, string> = {
  internal_capacity_shortage: "我方人员不足，技术团队无法承接，主动放弃",
  price_factor: "价格因素", competitor: "竞品因素", resource_window: "资源窗口因素",
  historical_intake: "历史资料整理", review: "资料审阅", manual: "手工录入", import: "历史导入",
  direct: "直销", channel: "渠道", crm_plan: "AI推进计划", dingtalk: "钉钉日程", crm: "CRM",
  bank_transfer: "银行转账", bank: "银行转账", cash: "现金", check: "支票", online: "在线支付", bill: "承兑",
  visit: "拜访", call: "电话", wechat: "微信", meeting: "会议", other: "其他",
};
export const enumLabel = (v: string | null | undefined) => (v ? (ENUM_CN[v] ?? v) : "—");

export interface Lead { id: number; name: string; contact_name: string; phone: string; source: string; status: string; owner_id: number; customer_id: number | null; note: string; demand?: string; source_detail?: string; code?: string; updated_at: string; owner?: { id: number; name: string }; customer?: { id: number; name: string } | null }
export interface Quote { id: number; opportunity_id: number; version: number; amount_cents: number; note: string; created_at: string; author?: { id: number; name: string } }
export interface Order { id: number; contract_id: number | null; customer_id: number; code: string; title: string; amount_cents: number; status: string; order_date: string | null; note: string; project_id?: number | null; customer?: { id: number; name: string }; contract?: { id: number; code: string; title?: string; amount_cents?: number; sign_date?: string | null; contract_type?: string } | null; project?: { id: number; name: string; stage?: string; status?: string } | null; owner?: { id: number; name: string } }
export interface OrderItem { id: number; order_id: number; kind: string; name: string; spec: string | null; quantity: number | null; unit_price_cents: number | null; amount_cents: number | null; project_id: number | null; note: string | null; project?: { id: number; name: string } | null }
export interface Attachment { id: number; object_type: string; object_id: number; filename: string; storage_path: string; size_bytes: number | null; content_type: string | null; uploaded_by: number | null; created_at: string; uploader?: { id: number; name: string } | null }
export const ORDER_ITEM_KIND: Record<string, string> = { product: "产品", implementation: "实施", service: "服务" };
export interface Project { id: number; contract_id: number | null; customer_id: number; name: string; status: string; stage?: string; manager_id: number | null; start_date: string | null; end_date: string | null; note: string; customer?: { id: number; name: string }; manager?: { id: number; name: string } | null }
export interface ProjectTask { id: number; project_id: number; title: string; assignee_id: number | null; status: string; hours: number; due_date: string | null; note: string; assignee?: { id: number; name: string } | null }
export interface Ticket { id: number; project_id: number | null; customer_id: number; title: string; content: string; status: string; assignee_id: number | null; created_by: number; resolution: string; created_at: string; customer?: { id: number; name: string }; assignee?: { id: number; name: string } | null }
export interface ApprovalFlow { id: number; name: string; biz_type: string; nodes: { name: string; mode: string; approverIds: number[] }[]; status: string; form_fields?: ChangeFormField[] }
export interface ChangeFormField { key: string; label: string; type: "text" | "number" | "date"; required: boolean }
export interface ContractChange {
  id: number; changeType: string; status: string; reason: string;
  before: Record<string, unknown>; after: Record<string, unknown>; form: Record<string, unknown>;
  approvalId: number | null; requestedBy: string; approvedBy: string | null; createdAt: string;
}
export interface ChangePreview {
  contractId: number; expectedUpdatedAt: string;
  before: Record<string, unknown>; proposed: Record<string, unknown>;
  formFields: ChangeFormField[]; flowName: string; impact: string;
}
export const CHANGE_TYPE_NAMES: Record<string, string> = { amount: "金额/税率", schedule: "日期", terms: "付款条款", terminate: "终止" };
export const CHANGE_STATUS: Record<string, string> = { pending: "审批中", approved: "已批准", rejected: "已驳回", withdrawn: "已撤回" };
export interface Approval { id: number; flow_id: number; biz_type: string; biz_id: number | null; title: string; applicant_id: number; status: string; form: Record<string, unknown>; current_node: number; created_at: string; updated_at: string; applicant?: { id: number; name: string } }
export interface ApprovalTransfer { fromUserId: number; fromName: string; toUserId: number; toName: string; reason: string; byUserId: number; byName: string; at: string; administratorRecovery: boolean }
export interface ApprovalNode { id: number; approval_id: number; idx: number; name: string; mode: string; approver_ids: number[]; status: string; decided_by: number | null; decided_at: string | null; comment: string; transfers?: ApprovalTransfer[]; decider?: { id: number; name: string } | null }
export interface PaymentPlan { id: number; contract_id: number; customer_id: number; period_no: number; planned_amount_cents: number; planned_date: string | null; status: string; note: string; contract?: { id: number; code: string; title: string }; customer?: { id: number; name: string } }
export interface Invoice { id: number; contract_id: number | null; customer_id: number; invoice_no: string; amount_cents: number; tax_rate: string; tax_amount_cents: number; invoice_date: string | null; status: string; note: string; contract?: { id: number; code: string; title: string } | null; customer?: { id: number; name: string } }
export interface ActionPlan { id: number; customer_id: number | null; opportunity_id: number | null; title: string; content: string; owner_id: number; plan_date: string | null; status: string; source: string; priority?: string; customer?: { id: number; name: string } | null; owner?: { id: number; name: string } }
export interface CalendarEntry { id: number; user_id: number; title: string; start_at: string | null; end_at: string | null; source: string; note: string; status?: string; external_id?: string | null }
export interface Notification { id: number; user_id: number; title: string; content: string; kind: string; read: boolean; biz_type: string; biz_id: number | null; created_at: string }
export interface Product { id: number; name: string; spec: string; kind: string; price_cents: number | null; note: string; external_key?: string | null; code?: string | null; category?: string | null; unit?: string | null; pricing_status?: string | null; list_price_cents?: number | null; tax_rate?: number | null; description?: string | null }
export interface Analytics {
  contractCount: number; contractCents: number; receivedCents: number; outstandingCents: number; invoicedCents: number;
  overdueCount: number; overdueCents: number; year: number;
  matrix: { month: string; planned: number; received: number }[];
  funnel: { stage: string; count: number; cents: number }[];
}

export const LEAD_STATUS: Record<string, string> = { new: "新建", contacted: "已联系", converted: "已转化", invalid: "无效" };
export const ORDER_STATUS: Record<string, string> = { pending: "待确认", confirmed: "已确认", delivering: "交付中", completed: "已完成", cancelled: "已取消" };
export const PROJECT_STATUS: Record<string, string> = { planning: "规划中", active: "进行中", delivered: "已交付", accepted: "已验收", closed: "已关闭" };
export const TASK_STATUS: Record<string, string> = { pending: "待开始", doing: "进行中", done: "已完成" };
export const TICKET_STATUS: Record<string, string> = { open: "待处理", processing: "处理中", resolved: "已解决", closed: "已关闭" };
export const APPROVAL_STATUS: Record<string, string> = { pending: "审批中", approved: "已通过", rejected: "已驳回", withdrawn: "已撤回" };
export const PLAN_STATUS: Record<string, string> = { pending: "待收", planned: "待收", completed: "已收", received: "已收", overdue: "逾期", partial: "部分收款", cancelled: "已取消" };
export const PLAN_STATUS_EDIT = [["pending", "待收"], ["completed", "已收"], ["overdue", "逾期"], ["partial", "部分收款"], ["cancelled", "已取消"]];
export const INVOICE_STATUS: Record<string, string> = { invoiced: "已开票", pending: "待开票", cancelled: "已作废" };