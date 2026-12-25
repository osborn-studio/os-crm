export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try { data = await response.json(); } catch { /* non-json */ }
  if (!response.ok) throw new ApiError(response.status, data?.error ?? "request_failed");
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export const ERROR_TEXT: Record<string, string> = {
  invalid_credentials: "用户名或密码错误",
  too_many_attempts: "尝试次数过多，请15分钟后再试",
  unauthorized: "登录已过期，请重新登录",
  csrf_header_required: "请求被拒绝，请刷新页面重试",
  admin_only: "仅管理员可操作",
  name_required: "请填写名称",
  username_taken: "用户名已存在",
  invalid_user_fields: "用户名需3-60位字母/数字，姓名必填，密码至少8位",
  password_too_short: "新密码至少8位",
  wrong_old_password: "原密码不正确",
  cannot_disable_self: "不能停用自己的账号",
  last_admin: "至少保留一名启用中的管理员",
  customer_not_found: "客户不存在或无权访问",
  not_found: "记录不存在或无权访问",
  content_required: "请填写跟进内容",
  invalid_date: "日期格式应为 YYYY-MM-DD",
  invalid_fields: "请完整填写必填项（金额需为非负数字）",
  invalid_amount: "金额无效",
  invalid_stage: "无效的阶段",
  invalid_status: "无效的状态",
  contract_code_taken: "合同编号已存在",
  contract_mismatch: "合同不属于该客户",
  empty_csv: "CSV为空或缺少数据行",
  too_many_rows: "单次导入不能超过2000行",
  missing_headers: "表头需包含：客户名称、金额(元)、收款日期",
  batch_not_found: "导入批次不存在或已提交",
  batch_expired: "预览已过期，请重新上传",
  database_unavailable: "数据库暂不可用，请稍后重试",
  body_too_large: "内容过大",
  storage_not_configured: "平台存储未配置，请稍后重试",
  storage_forbidden: "平台存储已禁用或额度不足",
  storage_rate_limited: "平台存储请求过频，请稍后重试",
  storage_disabled: "平台存储暂不可用",
  storage_api_failed: "平台存储接口异常，请稍后重试",
  storage_file_not_found: "存储中未找到该原件",
  storage_upload_failed: "原件上传失败，请重试",
  upload_not_found: "未收到上传字节，请先选择文件上传",
  hash_mismatch: "文件SHA256与归档记录不一致，请选择正确的原件",
  not_in_storage: "原件尚未入库，请先上传原件",
  invalid_allocation_fields: "分配参数无效（每批1-50个客户，需客户ID与版本）",
  allocation_batch_size: "每批选择1至50个客户",
  allocation_duplicate_ids: "客户不能重复",
  allocation_reason_required: "请填写分配原因（1-500字）",
  allocation_request_key_required: "缺少幂等键，请重新预览后提交",
  allocation_customer_not_found: "客户不存在或已被删除",
  allocation_version_conflict: "客户已被他人更新，请刷新后重新核对",
  allocation_related_business: "客户含关联销售业务，请使用「客户整体交接」入口",
  allocation_recipient_invalid: "接收人需为已启用、有部门的成员（销售）",
  allocation_already_owned: "客户已属于该销售",
  allocation_people_budget: "可分配人员超过200人预算",
  allocation_owners_budget: "人员超过500人查询预算",
  allocation_commit_failed: "分配未完成，已整体回滚，请重试",
  invalid_handover_fields: "交接参数无效（需客户、接收销售与版本信息）",
  handover_reason_required: "请填写交接原因（1-1000字）",
  handover_request_key_required: "缺少幂等键，请重新预检后提交",
  handover_customer_not_found: "客户不存在或不在交接范围",
  handover_recipient_invalid: "接收人需为已启用、有部门的成员（销售）",
  handover_pending_approval: "关联合同审批处理中，请先完成或撤回审批再交接",
  handover_version_conflict: "客户已被他人更新，请刷新后重新预检",
  handover_digest_conflict: "关联业务在预检后有变化，请重新预检交接范围",
  handover_already_owner: "接收人已是该客户负责人",
  handover_commit_failed: "交接未完成，已整体回滚，请重试",
  invalid_change_fields: "变更参数无效（需合同、变更类型与版本信息）",
  change_type_invalid: "不支持的变更类型或字段",
  change_amount_invalid: "新金额须为正数文本，最多两位小数",
  change_tax_rate_invalid: "税率需为0—100的数值文本",
  change_terms_invalid: "付款条款必填且不超过200字",
  change_schedule_empty: "至少设置一个合同日期",
  change_date_invalid: "日期需为有效的YYYY-MM-DD或空值",
  change_not_signed: "仅已签约的合同可变更",
  change_downstream_exists: "已有订单、项目、开票或核销，请先完成下游变更/冲销对账；本批不改写已执行业务",
  change_plan_executed: "当前回款计划已拆分或执行，需先完成财务对账",
  change_flow_required: "请先在审批设计器配置并发布「合同变更/终止」流程",
  change_self_approval: "申请人不能审批自己的合同变更",
  change_pending_exists: "该合同已有处理中的变更，请先完成或撤回",
  change_version_conflict: "源合同在审批期间已被更新，请撤回后重新预检",
  change_already_processed: "变更申请已处理或审批关联无效",
  change_contract_missing: "原合同不存在",
  change_apply_failed: "变更未完成，已整体回滚，请重试",
  change_request_failed: "变更申请未完成，已回滚，请重试",
  change_request_key_required: "缺少幂等键，请重新预检后提交",
  change_request_key_taken: "幂等键已被其他申请使用",
  change_reason_required: "请填写变更原因及凭据说明（1-3000字）",
  change_form_invalid: "自定义审批表单填写不完整或格式无效",
  change_form_field_invalid: "自定义字段定义无效",
  change_form_field_reserved: "amount/evidence 为系统保留字段编码，不能作为自定义字段",
  change_customer_total_overflow: "客户累计有效合同金额超出支持范围",
  change_use_contract_entry: "合同变更请从合同列表「变更/记录」入口发起",
  contract_terminated: "合同已终止，不能直接编辑",
  change_pending_downstream: "合同变更审批处理中，不能新建下游订单或项目",
  amount_exceeds_order: "明细金额合计超过订单总额，请调整",
  project_mismatch: "项目不属于该订单客户",
  invalid_object: "附件关联对象无效",
  sign_upload_failed: "获取上传签名失败，请重试",
  forbidden: "无权执行该操作",
  scope_requires_admin: "仅管理员/老板可设为默认看全公司",
};
export const errText = (e: unknown) => e instanceof ApiError ? (ERROR_TEXT[e.code] ?? `操作失败(${e.code})`) : "网络异常，请重试";

// 当前登录用户的默认数据视角（本人/全公司），登录时由后端 default_scope 下发；
// useFilters 据此初始化人员范围，使被授权"默认看全公司"的人登录即见全部。
export let defaultPersonRange = "self";
export function setDefaultPersonRange(v: string | undefined) { defaultPersonRange = v === "company" ? "company" : "self"; }