# 伴圆CRM 云端数据字典（仅结构，无业务数据）

> 48表完整 DDL 见 schema.sql。数据库为平台 Supabase 兼容库（PolarDB PostgreSQL），仅服务端 REST 访问，无 RLS，权限在服务端按已验证会话强制。金额以「分」整数存储。本字典不含任何真实行数/客户/业务数据。

## 账号与组织
- **app_users**：账号。username/name/password_hash(scrypt)/role(admin/boss/manager/sales/member)/status/dept_id/dept_name/dingtalk_union_id(唯一)/dingtalk_open_id/avatar_url/default_scope(self/company 默认视角)/last_login_at。
- **app_sessions**：DB持久会话。id=sha256(token)/user_id/expires_at。
- **oauth_states**：钉钉OAuth state单次使用。id/expires_at。
- **departments**：部门字典。

## 客户经营
- **customers**：客户档案。name/code/source/note/owner_id/pool_type(公海/私海)/status/category(direct/channel)/channel_brand/credit_code/industry/region/short_name/legal_person/address/protect_until/is_prospect/is_trading/level/yonyou_product/yonyou_code/yonyou_modules/tax_type/service_expiry/currency/last_follow_at/contract_amount_cents/contract_count/external_key(唯一)/identity_status/src_id。
- **contacts**：联系人。customer_id/name/phone/title/decision_role/email/wechat/birthday/department/note/is_primary。
- **leads**：线索。name/contact_name/phone/source/status(new/contacted/converted/invalid)/owner_id/customer_id/note/code/demand/source_detail/external_key/src_id。
- **follow_ups**：跟进。customer_id/opportunity_id/user_id/kind/content/next_date/result/next_action/contact_id/target_type/target_id/external_key/source_fingerprint(唯一)/occurred_at/evidence(JSON)/src_id。
- **action_plans**：行动。customer_id/opportunity_id/title/content/owner_id/plan_date/status(open/done)/source/target_type/target_id/action_type/priority/completed_at/external_key(唯一)/source_fingerprint/assignee_name/src_id。
- **private_holdings**：私海保有。customer_id/claimed_at/protect_until。

## 销售
- **opportunities**：商机。customer_id/title/amount_cents/stage/status(open/won/lost)/expected_date/lost_reason/owner_id/next_action/src_id。
- **opportunity_stages**：可配置阶段（8阶段）。
- **opportunity_quotes**：报价版本。opportunity_id/version/amount_cents/note/items(JSON明细)/created_by/src_id。
- **products**：产品目录。name/spec/kind/price_cents(可空)/note/external_key(唯一)/code/category/unit/pricing_status(fixed/quote_required)/list_price_cents(可空)/tax_rate(可空)/description。

## 合同与订单
- **contracts**：合同。customer_id/opportunity_id/code(唯一)/title/amount_cents/sign_date/status(draft/signed/completed/terminated)/owner_id/note/signing_company/contract_type/category(business/software_commission)/total_invoiced_cents/total_received_cents/total_outstanding_cents/currency/classification_confirmed/classification_basis/start_date/end_date/payment_terms/tax_rate/amount_excl_tax_cents/tax_amount_cents/src_id。
- **contract_items**：合同明细行。contract_id/name/spec/quantity/unit_price_cents/amount_cents/note。
- **contract_changes**：合同变更/终止单。contract_id/change_type/status/request_key(唯一)/before/proposed/expected_updated_at/approval_id。
- **orders**：订单。contract_id/customer_id/code(唯一)/title/amount_cents/status/owner_id/order_date/note/project_id。
- **order_items**：订单明细。order_id/kind(product/implementation/service)/name/spec/quantity/unit_price_cents/amount_cents(可空=未拆分)/project_id/note。

## 财务（记账台账，不对接网银/税控/会计）
- **payment_plans**：收款计划。contract_id/customer_id/period_no/planned_amount_cents/planned_date/status(pending/completed/overdue/partial/cancelled)/note/plan_no/received_amount_cents/outstanding_amount_cents/overdue_days/invoice_required/invoice_id/trigger_condition/ratio/src_id。
- **invoices**：发票。contract_id/customer_id/invoice_no/amount_cents/tax_rate/tax_amount_cents/invoice_date/status(invoiced)/note/direction(output)/invoice_type/real_invoice_no/amount_excl_tax_cents/invoice_title/tax_no/content/src_id。
- **receipts**：回款。customer_id/contract_id/amount_cents/receipt_date/method/reference/note/source/fingerprint/batch_id/created_by/receipt_no(唯一)/ledger_managed/reference_key/allocated_amount_cents/unallocated_amount_cents/status(confirmed/draft/voided)/confirmed_by/confirmed_at/payer_name/bank_account/replaces_id/void_reason/src_id。
- **receipt_allocations**：核销。receipt_id/payment_plan_id/amount_cents/active/allocated_by/allocated_at/remark/reversed_at/reversed_by/reverse_reason。
- **receipt_vouchers**：回款替换链。reference_key/original_receipt_id/current_receipt_id。
- **finance_events**：财务事件审计。receipt_id/actor_id/kind/note/evidence。

## 项目交付
- **projects**：交付项目。contract_id/customer_id/name/status/manager_id/start_date/end_date/note/project_no/project_type/stage/actual_man_days/src_id。
- **project_tasks**：项目任务/工时。project_id/title/assignee_id/status/hours/due_date。
- **service_tickets**：售后工单。customer_id/title/content/status/assignee_id/resolution。

## 审批
- **approval_flows**：流程定义。name/biz_type/nodes(JSON)/form_fields。
- **approvals**：审批实例。flow_id/biz_type/biz_id/title/status/applicant_id。
- **approval_nodes**：节点。approval_id/approver_ids(JSON数组)/status/transfers(JSON历史)/dingtalk_todo_id。

## 知识资料
- **knowledge_entries**：source_key(唯一)/kind(product/price/project/meeting/outsourcing)/title/summary/customer_id/customer_key/evidence_status/sources(JSON)/content(JSON)/content_hash/version/activity_links(JSON)/created_by/updated_by。
- **source_archives**：历史原件归档。filename/sha256/size/row_count/summary/sheets/storage_path。
- **evidence_import_log**：导入逐条回执。batch_key/entity_type/source_key/entity_id/action/fingerprint/detail（batch+type+source_key唯一）。
- **integration_mappings**：钉钉/来源ID映射。

## AI与集成
- **agent_grants / agent_proposals / agent_executions**：智能体委托（提议→审批→执行）。
- **calendar_entries**：日程。user_id/title/start_at/end_at/source/note/status/external_id/sync_state。
- **dingtalk_sync_settings**：钉钉同步开关。user_id/calendar_pull/calendar_push/todo_push/last_sync_at。
- **notifications**：站内通知。user_id/title/content/read。
- **audit_logs**：全程操作审计。user_id/action/target/detail。
- **import_batches / import_receipts / record_import_log**：导入批次与回执。

## 关键口径
- 财务人员范围统一按 **合同负责人 contract.owner_id**（回款/计划/发票/账龄/工作台/回款分析/统计），与合同列表一致，保证 合同额=已收+应收。
- 客户列表/客户360 按 customer.owner_id；沟通跟进按客户负责人。
- 默认视角 default_scope：admin 可设 company（登录即看全公司）或 self。
