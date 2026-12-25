-- Empty, isolated PostgreSQL schema for local verification only.
BEGIN;
CREATE SCHEMA "crm_demo";
SET search_path TO "crm_demo";
CREATE SEQUENCE "action_plans_id_seq";
CREATE SEQUENCE "agent_executions_id_seq";
CREATE SEQUENCE "agent_grants_id_seq";
CREATE SEQUENCE "agent_proposals_id_seq";
CREATE SEQUENCE "app_users_id_seq";
CREATE SEQUENCE "approval_flows_id_seq";
CREATE SEQUENCE "approval_nodes_id_seq";
CREATE SEQUENCE "approvals_id_seq";
CREATE SEQUENCE "attachments_id_seq";
CREATE SEQUENCE "audit_logs_id_seq";
CREATE SEQUENCE "calendar_entries_id_seq";
CREATE SEQUENCE "collection_logs_id_seq";
CREATE SEQUENCE "contacts_id_seq";
CREATE SEQUENCE "contract_changes_id_seq";
CREATE SEQUENCE "contract_items_id_seq";
CREATE SEQUENCE "contracts_id_seq";
CREATE SEQUENCE "customer_banks_id_seq";
CREATE SEQUENCE "customers_id_seq";
CREATE SEQUENCE "departments_id_seq";
CREATE SEQUENCE "evidence_import_log_id_seq";
CREATE SEQUENCE "finance_events_id_seq";
CREATE SEQUENCE "follow_ups_id_seq";
CREATE SEQUENCE "import_receipts_id_seq";
CREATE SEQUENCE "integration_mappings_id_seq";
CREATE SEQUENCE "invoices_id_seq";
CREATE SEQUENCE "knowledge_entries_id_seq";
CREATE SEQUENCE "leads_id_seq";
CREATE SEQUENCE "notifications_id_seq";
CREATE SEQUENCE "opportunities_id_seq";
CREATE SEQUENCE "opportunity_quotes_id_seq";
CREATE SEQUENCE "opportunity_stages_id_seq";
CREATE SEQUENCE "order_items_id_seq";
CREATE SEQUENCE "orders_id_seq";
CREATE SEQUENCE "payment_plans_id_seq";
CREATE SEQUENCE "private_holdings_id_seq";
CREATE SEQUENCE "products_id_seq";
CREATE SEQUENCE "project_tasks_id_seq";
CREATE SEQUENCE "projects_id_seq";
CREATE SEQUENCE "receipt_allocations_id_seq";
CREATE SEQUENCE "receipts_id_seq";
CREATE SEQUENCE "record_import_log_id_seq";
CREATE SEQUENCE "service_tickets_id_seq";
CREATE SEQUENCE "source_archives_id_seq";
CREATE TABLE "crm_demo"."action_plans" (
    "id" bigint NOT NULL DEFAULT nextval('action_plans_id_seq'::regclass),
    "customer_id" bigint,
    "opportunity_id" bigint,
    "title" text NOT NULL,
    "content" text NOT NULL DEFAULT ''::text,
    "owner_id" bigint NOT NULL,
    "plan_date" date,
    "status" text NOT NULL DEFAULT 'open'::text,
    "source" text NOT NULL DEFAULT 'manual'::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "target_type" text NOT NULL DEFAULT 'customer'::text,
    "target_id" bigint,
    "action_type" text NOT NULL DEFAULT 'other'::text,
    "priority" text NOT NULL DEFAULT ''::text,
    "completed_at" timestamp with time zone,
    "src_id" bigint,
    "external_key" text,
    "source_fingerprint" text,
    "assignee_name" text
);
CREATE TABLE "crm_demo"."agent_executions" (
    "id" bigint NOT NULL DEFAULT nextval('agent_executions_id_seq'::regclass),
    "proposal_id" bigint NOT NULL,
    "grant_id" bigint NOT NULL,
    "request_key" text NOT NULL,
    "action_id" bigint,
    "receipt" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "status" text NOT NULL DEFAULT 'executed'::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."agent_grants" (
    "id" bigint NOT NULL DEFAULT nextval('agent_grants_id_seq'::regclass),
    "owner_id" bigint NOT NULL,
    "purpose" text NOT NULL DEFAULT ''::text,
    "capabilities" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "token_hash" text NOT NULL,
    "budget" integer NOT NULL DEFAULT 100,
    "admitted_calls" integer NOT NULL DEFAULT 0,
    "status" text NOT NULL DEFAULT 'active'::text,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."agent_proposals" (
    "id" bigint NOT NULL DEFAULT nextval('agent_proposals_id_seq'::regclass),
    "grant_id" bigint NOT NULL,
    "owner_id" bigint NOT NULL,
    "capability" text NOT NULL DEFAULT 'action.propose'::text,
    "title" text NOT NULL,
    "content" text NOT NULL DEFAULT ''::text,
    "customer_id" bigint,
    "customer_version" text NOT NULL DEFAULT ''::text,
    "plan_date" date,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "decided_by" bigint,
    "decided_at" timestamp with time zone,
    "decision_note" text NOT NULL DEFAULT ''::text,
    "request_key" text NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."app_sessions" (
    "id" text NOT NULL,
    "user_id" bigint NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."app_users" (
    "id" bigint NOT NULL DEFAULT nextval('app_users_id_seq'::regclass),
    "username" text NOT NULL,
    "name" text NOT NULL,
    "role" text NOT NULL DEFAULT 'member'::text,
    "password_hash" text NOT NULL,
    "status" text NOT NULL DEFAULT 'active'::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "dingtalk_union_id" text,
    "dingtalk_open_id" text,
    "avatar_url" text,
    "last_login_at" timestamp with time zone,
    "phone" text,
    "employee_no" text,
    "dept_name" text,
    "dept_id" bigint,
    "position" text NOT NULL DEFAULT ''::text,
    "default_scope" text NOT NULL DEFAULT 'self'::text
);
CREATE TABLE "crm_demo"."approval_flows" (
    "id" bigint NOT NULL DEFAULT nextval('approval_flows_id_seq'::regclass),
    "name" text NOT NULL,
    "biz_type" text NOT NULL DEFAULT 'contract'::text,
    "nodes" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "status" text NOT NULL DEFAULT 'active'::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "form_fields" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "version" integer NOT NULL DEFAULT 1
);
CREATE TABLE "crm_demo"."approval_nodes" (
    "id" bigint NOT NULL DEFAULT nextval('approval_nodes_id_seq'::regclass),
    "approval_id" bigint NOT NULL,
    "idx" integer NOT NULL,
    "name" text NOT NULL DEFAULT ''::text,
    "mode" text NOT NULL DEFAULT 'any'::text,
    "approver_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "decided_by" bigint,
    "decided_at" timestamp with time zone,
    "comment" text NOT NULL DEFAULT ''::text,
    "dingtalk_todo_id" text,
    "node_order" integer NOT NULL DEFAULT 1,
    "approver_id" bigint,
    "action" text NOT NULL DEFAULT ''::text,
    "acted_at" timestamp with time zone,
    "src_id" bigint,
    "transfers" jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE "crm_demo"."approvals" (
    "id" bigint NOT NULL DEFAULT nextval('approvals_id_seq'::regclass),
    "flow_id" bigint,
    "biz_type" text NOT NULL DEFAULT 'contract'::text,
    "biz_id" bigint,
    "title" text NOT NULL,
    "applicant_id" bigint NOT NULL,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "form" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "current_node" integer NOT NULL DEFAULT 0,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "approval_no" text NOT NULL DEFAULT ''::text,
    "started_at" timestamp with time zone,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."attachments" (
    "id" bigint NOT NULL DEFAULT nextval('attachments_id_seq'::regclass),
    "object_type" text NOT NULL,
    "object_id" bigint NOT NULL,
    "filename" text NOT NULL,
    "storage_path" text NOT NULL,
    "size_bytes" bigint,
    "content_type" text,
    "uploaded_by" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."audit_logs" (
    "id" bigint NOT NULL DEFAULT nextval('audit_logs_id_seq'::regclass),
    "user_id" bigint,
    "action" text NOT NULL,
    "target" text NOT NULL DEFAULT ''::text,
    "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."calendar_entries" (
    "id" bigint NOT NULL DEFAULT nextval('calendar_entries_id_seq'::regclass),
    "user_id" bigint NOT NULL,
    "title" text NOT NULL,
    "start_at" timestamp with time zone,
    "end_at" timestamp with time zone,
    "source" text NOT NULL DEFAULT 'crm'::text,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "external_id" text,
    "sync_state" text NOT NULL DEFAULT 'local'::text,
    "status" text NOT NULL DEFAULT 'confirmed'::text,
    "origin" text NOT NULL DEFAULT 'crm'::text,
    "location" text NOT NULL DEFAULT ''::text,
    "free_busy" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."collection_logs" (
    "id" bigint NOT NULL DEFAULT nextval('collection_logs_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "contract_id" bigint,
    "payment_plan_id" bigint,
    "action_type" text NOT NULL DEFAULT ''::text,
    "content" text NOT NULL DEFAULT ''::text,
    "result" text NOT NULL DEFAULT ''::text,
    "promised_date" date,
    "promised_amount_cents" bigint NOT NULL DEFAULT 0,
    "operator_id" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."contacts" (
    "id" bigint NOT NULL DEFAULT nextval('contacts_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "name" text NOT NULL,
    "phone" text NOT NULL DEFAULT ''::text,
    "title" text NOT NULL DEFAULT ''::text,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" bigint,
    "email" text NOT NULL DEFAULT ''::text,
    "wechat" text NOT NULL DEFAULT ''::text,
    "decision_role" text NOT NULL DEFAULT ''::text,
    "is_primary" boolean NOT NULL DEFAULT false,
    "birthday" text NOT NULL DEFAULT ''::text,
    "department" text NOT NULL DEFAULT ''::text
);
CREATE TABLE "crm_demo"."contract_changes" (
    "id" bigint NOT NULL DEFAULT nextval('contract_changes_id_seq'::regclass),
    "contract_id" bigint NOT NULL,
    "change_type" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "before_value" jsonb NOT NULL,
    "after_value" jsonb NOT NULL,
    "reason" text NOT NULL,
    "form" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "approval_id" bigint,
    "requested_by" bigint NOT NULL,
    "approved_by" bigint,
    "approved_at" timestamp with time zone,
    "request_key" text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."contract_items" (
    "id" bigint NOT NULL DEFAULT nextval('contract_items_id_seq'::regclass),
    "contract_id" bigint NOT NULL,
    "name" text NOT NULL DEFAULT ''::text,
    "spec" text NOT NULL DEFAULT ''::text,
    "quantity" text NOT NULL DEFAULT ''::text,
    "unit_price_cents" bigint NOT NULL DEFAULT 0,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "note" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."contracts" (
    "id" bigint NOT NULL DEFAULT nextval('contracts_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "opportunity_id" bigint,
    "code" text NOT NULL,
    "title" text NOT NULL,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "sign_date" date,
    "status" text NOT NULL DEFAULT 'draft'::text,
    "owner_id" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "note" text,
    "signing_company" text,
    "contract_type" text,
    "category" text NOT NULL DEFAULT 'business'::text,
    "total_invoiced_cents" bigint NOT NULL DEFAULT 0,
    "total_received_cents" bigint NOT NULL DEFAULT 0,
    "total_outstanding_cents" bigint NOT NULL DEFAULT 0,
    "currency" text NOT NULL DEFAULT 'CNY'::text,
    "classification_confirmed" boolean NOT NULL DEFAULT false,
    "classification_basis" text NOT NULL DEFAULT ''::text,
    "start_date" date,
    "end_date" date,
    "payment_terms" text NOT NULL DEFAULT ''::text,
    "src_id" bigint,
    "tax_rate" numeric(5,2) NOT NULL DEFAULT 13,
    "amount_excl_tax_cents" bigint NOT NULL DEFAULT 0,
    "tax_amount_cents" bigint NOT NULL DEFAULT 0
);
CREATE TABLE "crm_demo"."customer_banks" (
    "id" bigint NOT NULL DEFAULT nextval('customer_banks_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "bank_name" text NOT NULL DEFAULT ''::text,
    "bank_account" text NOT NULL DEFAULT ''::text,
    "account_name" text NOT NULL DEFAULT ''::text,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" bigint
);
CREATE TABLE "crm_demo"."customers" (
    "id" bigint NOT NULL DEFAULT nextval('customers_id_seq'::regclass),
    "name" text NOT NULL,
    "source" text NOT NULL DEFAULT ''::text,
    "note" text NOT NULL DEFAULT ''::text,
    "owner_id" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "pool_type" text NOT NULL DEFAULT 'private'::text,
    "code" text,
    "status" text NOT NULL DEFAULT 'active'::text,
    "category" text,
    "channel_brand" text,
    "credit_code" text,
    "industry" text,
    "region" text,
    "short_name" text NOT NULL DEFAULT ''::text,
    "legal_person" text NOT NULL DEFAULT ''::text,
    "address" text NOT NULL DEFAULT ''::text,
    "protect_until" timestamp with time zone,
    "is_prospect" boolean NOT NULL DEFAULT false,
    "is_trading" boolean NOT NULL DEFAULT false,
    "src_id" bigint,
    "level" text NOT NULL DEFAULT ''::text,
    "yonyou_product" text NOT NULL DEFAULT ''::text,
    "yonyou_code" text NOT NULL DEFAULT ''::text,
    "yonyou_modules" text NOT NULL DEFAULT ''::text,
    "tax_type" text NOT NULL DEFAULT ''::text,
    "service_expiry" date,
    "currency" text NOT NULL DEFAULT 'CNY'::text,
    "last_follow_at" timestamp with time zone,
    "contract_amount_cents" bigint NOT NULL DEFAULT 0,
    "contract_count" integer NOT NULL DEFAULT 0,
    "external_key" text,
    "identity_status" text
);
CREATE TABLE "crm_demo"."departments" (
    "id" bigint NOT NULL DEFAULT nextval('departments_id_seq'::regclass),
    "name" text NOT NULL,
    "parent_id" bigint,
    "sort_order" integer NOT NULL DEFAULT 0,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."dingtalk_sync_settings" (
    "user_id" bigint NOT NULL,
    "calendar_pull" boolean NOT NULL DEFAULT false,
    "calendar_push" boolean NOT NULL DEFAULT false,
    "todo_push" boolean NOT NULL DEFAULT false,
    "last_sync_at" timestamp with time zone,
    "last_error" text NOT NULL DEFAULT ''::text,
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."evidence_import_log" (
    "id" bigint NOT NULL DEFAULT nextval('evidence_import_log_id_seq'::regclass),
    "batch_key" text NOT NULL,
    "entity_type" text NOT NULL,
    "source_key" text NOT NULL,
    "entity_id" bigint,
    "action" text NOT NULL,
    "fingerprint" text,
    "detail" jsonb,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."finance_events" (
    "id" bigint NOT NULL DEFAULT nextval('finance_events_id_seq'::regclass),
    "receipt_id" bigint NOT NULL,
    "actor_id" bigint,
    "kind" text NOT NULL,
    "note" text NOT NULL DEFAULT ''::text,
    "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" bigint
);
CREATE TABLE "crm_demo"."follow_ups" (
    "id" bigint NOT NULL DEFAULT nextval('follow_ups_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "opportunity_id" bigint,
    "user_id" bigint NOT NULL,
    "kind" text NOT NULL DEFAULT 'other'::text,
    "content" text NOT NULL,
    "next_date" date,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "target_type" text NOT NULL DEFAULT 'customer'::text,
    "target_id" bigint,
    "result" text NOT NULL DEFAULT ''::text,
    "next_action" text NOT NULL DEFAULT ''::text,
    "contact_id" bigint,
    "src_id" bigint,
    "external_key" text,
    "source_fingerprint" text,
    "occurred_at" timestamp with time zone,
    "evidence" jsonb
);
CREATE TABLE "crm_demo"."import_batches" (
    "id" text NOT NULL,
    "status" text NOT NULL DEFAULT 'preview'::text,
    "filename" text NOT NULL DEFAULT ''::text,
    "row_count" integer NOT NULL DEFAULT 0,
    "valid_count" integer NOT NULL DEFAULT 0,
    "inserted_count" integer NOT NULL DEFAULT 0,
    "payload" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "created_by" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "expires_at" timestamp with time zone NOT NULL
);
CREATE TABLE "crm_demo"."import_receipts" (
    "id" bigint NOT NULL DEFAULT nextval('import_receipts_id_seq'::regclass),
    "request_key" text NOT NULL,
    "manifest_hash" text NOT NULL DEFAULT ''::text,
    "status" text NOT NULL DEFAULT 'preview'::text,
    "counts" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "totals" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "finished_at" timestamp with time zone
);
CREATE TABLE "crm_demo"."integration_mappings" (
    "id" bigint NOT NULL DEFAULT nextval('integration_mappings_id_seq'::regclass),
    "provider" text NOT NULL DEFAULT ''::text,
    "kind" text NOT NULL DEFAULT ''::text,
    "source_key" text NOT NULL DEFAULT ''::text,
    "object_type" text NOT NULL DEFAULT ''::text,
    "object_id" bigint,
    "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" text
);
CREATE TABLE "crm_demo"."invoices" (
    "id" bigint NOT NULL DEFAULT nextval('invoices_id_seq'::regclass),
    "contract_id" bigint,
    "customer_id" bigint NOT NULL,
    "invoice_no" text NOT NULL DEFAULT ''::text,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "tax_rate" text NOT NULL DEFAULT ''::text,
    "tax_amount_cents" bigint NOT NULL DEFAULT 0,
    "invoice_date" date,
    "status" text NOT NULL DEFAULT 'issued'::text,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "direction" text NOT NULL DEFAULT 'output'::text,
    "invoice_type" text NOT NULL DEFAULT ''::text,
    "real_invoice_no" text NOT NULL DEFAULT ''::text,
    "amount_excl_tax_cents" bigint NOT NULL DEFAULT 0,
    "invoice_title" text NOT NULL DEFAULT ''::text,
    "tax_no" text NOT NULL DEFAULT ''::text,
    "content" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."knowledge_entries" (
    "id" bigint NOT NULL DEFAULT nextval('knowledge_entries_id_seq'::regclass),
    "source_key" text NOT NULL,
    "kind" text NOT NULL,
    "title" text NOT NULL,
    "summary" text,
    "customer_id" bigint,
    "customer_key" text,
    "evidence_status" text,
    "sources" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "content" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "content_hash" text,
    "version" integer NOT NULL DEFAULT 1,
    "activity_links" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "created_by" bigint,
    "updated_by" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."leads" (
    "id" bigint NOT NULL DEFAULT nextval('leads_id_seq'::regclass),
    "name" text NOT NULL,
    "contact_name" text NOT NULL DEFAULT ''::text,
    "phone" text NOT NULL DEFAULT ''::text,
    "source" text NOT NULL DEFAULT ''::text,
    "status" text NOT NULL DEFAULT 'new'::text,
    "owner_id" bigint NOT NULL,
    "customer_id" bigint,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "code" text NOT NULL DEFAULT ''::text,
    "demand" text NOT NULL DEFAULT ''::text,
    "source_detail" text NOT NULL DEFAULT ''::text,
    "src_id" bigint,
    "external_key" text
);
CREATE TABLE "crm_demo"."notifications" (
    "id" bigint NOT NULL DEFAULT nextval('notifications_id_seq'::regclass),
    "user_id" bigint NOT NULL,
    "title" text NOT NULL,
    "content" text NOT NULL DEFAULT ''::text,
    "kind" text NOT NULL DEFAULT 'info'::text,
    "read" boolean NOT NULL DEFAULT false,
    "biz_type" text NOT NULL DEFAULT ''::text,
    "biz_id" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."oauth_states" (
    "id" text NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);
CREATE TABLE "crm_demo"."opportunities" (
    "id" bigint NOT NULL DEFAULT nextval('opportunities_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "title" text NOT NULL,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "stage" text NOT NULL DEFAULT 'lead'::text,
    "expected_date" date,
    "lost_reason" text NOT NULL DEFAULT ''::text,
    "owner_id" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "note" text,
    "code" text,
    "weighted_amount_cents" bigint NOT NULL DEFAULT 0,
    "demand_summary" text NOT NULL DEFAULT ''::text,
    "win_date" date,
    "closed_at" timestamp with time zone,
    "next_action" text NOT NULL DEFAULT ''::text,
    "next_action_date" date,
    "follow_count" integer NOT NULL DEFAULT 0,
    "source" text NOT NULL DEFAULT ''::text,
    "priority" text NOT NULL DEFAULT ''::text,
    "is_key" boolean NOT NULL DEFAULT false,
    "stage_history" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "src_id" bigint,
    "status" text NOT NULL DEFAULT 'open'::text,
    "lead_id" bigint
);
CREATE TABLE "crm_demo"."opportunity_quotes" (
    "id" bigint NOT NULL DEFAULT nextval('opportunity_quotes_id_seq'::regclass),
    "opportunity_id" bigint NOT NULL,
    "version" integer NOT NULL DEFAULT 1,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "note" text NOT NULL DEFAULT ''::text,
    "created_by" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" bigint,
    "items" jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE "crm_demo"."opportunity_stages" (
    "id" bigint NOT NULL DEFAULT nextval('opportunity_stages_id_seq'::regclass),
    "code" text NOT NULL,
    "name" text NOT NULL,
    "sort_order" integer NOT NULL DEFAULT 0,
    "probability" integer NOT NULL DEFAULT 0,
    "is_won" boolean NOT NULL DEFAULT false,
    "is_lost" boolean NOT NULL DEFAULT false,
    "is_active" boolean NOT NULL DEFAULT true,
    "stall_threshold_days" integer NOT NULL DEFAULT 30,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."order_items" (
    "id" bigint NOT NULL DEFAULT nextval('order_items_id_seq'::regclass),
    "order_id" bigint NOT NULL,
    "kind" text NOT NULL DEFAULT 'product'::text,
    "name" text NOT NULL,
    "spec" text,
    "quantity" numeric,
    "unit_price_cents" bigint,
    "amount_cents" bigint,
    "project_id" bigint,
    "note" text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."orders" (
    "id" bigint NOT NULL DEFAULT nextval('orders_id_seq'::regclass),
    "contract_id" bigint,
    "customer_id" bigint NOT NULL,
    "code" text NOT NULL,
    "title" text NOT NULL,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "owner_id" bigint NOT NULL,
    "order_date" date,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "project_id" bigint
);
CREATE TABLE "crm_demo"."payment_plans" (
    "id" bigint NOT NULL DEFAULT nextval('payment_plans_id_seq'::regclass),
    "contract_id" bigint NOT NULL,
    "customer_id" bigint NOT NULL,
    "period_no" integer NOT NULL DEFAULT 1,
    "planned_amount_cents" bigint NOT NULL DEFAULT 0,
    "planned_date" date,
    "status" text NOT NULL DEFAULT 'planned'::text,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "plan_no" text,
    "received_amount_cents" bigint NOT NULL DEFAULT 0,
    "outstanding_amount_cents" bigint NOT NULL DEFAULT 0,
    "overdue_days" integer NOT NULL DEFAULT 0,
    "invoice_required" boolean NOT NULL DEFAULT false,
    "invoice_id" bigint,
    "trigger_condition" text NOT NULL DEFAULT ''::text,
    "ratio" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."private_holdings" (
    "id" bigint NOT NULL DEFAULT nextval('private_holdings_id_seq'::regclass),
    "user_id" bigint NOT NULL,
    "customer_id" bigint NOT NULL,
    "claimed_at" timestamp with time zone,
    "protect_until" timestamp with time zone,
    "last_follow_at" timestamp with time zone,
    "follow_count" integer NOT NULL DEFAULT 0,
    "is_expired" boolean NOT NULL DEFAULT false,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" bigint
);
CREATE TABLE "crm_demo"."products" (
    "id" bigint NOT NULL DEFAULT nextval('products_id_seq'::regclass),
    "name" text NOT NULL,
    "spec" text NOT NULL DEFAULT ''::text,
    "kind" text NOT NULL DEFAULT 'standard'::text,
    "price_cents" bigint DEFAULT 0,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "external_key" text,
    "code" text,
    "category" text,
    "unit" text,
    "pricing_status" text,
    "list_price_cents" bigint,
    "tax_rate" numeric,
    "description" text
);
CREATE TABLE "crm_demo"."project_tasks" (
    "id" bigint NOT NULL DEFAULT nextval('project_tasks_id_seq'::regclass),
    "project_id" bigint NOT NULL,
    "title" text NOT NULL,
    "assignee_id" bigint,
    "status" text NOT NULL DEFAULT 'pending'::text,
    "hours" numeric NOT NULL DEFAULT 0,
    "due_date" date,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."projects" (
    "id" bigint NOT NULL DEFAULT nextval('projects_id_seq'::regclass),
    "contract_id" bigint,
    "customer_id" bigint NOT NULL,
    "name" text NOT NULL,
    "status" text NOT NULL DEFAULT 'planning'::text,
    "manager_id" bigint,
    "start_date" date,
    "end_date" date,
    "note" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "project_no" text NOT NULL DEFAULT ''::text,
    "project_type" text NOT NULL DEFAULT ''::text,
    "stage" text NOT NULL DEFAULT ''::text,
    "actual_man_days" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."receipt_allocations" (
    "id" bigint NOT NULL DEFAULT nextval('receipt_allocations_id_seq'::regclass),
    "receipt_id" bigint NOT NULL,
    "payment_plan_id" bigint NOT NULL,
    "amount_cents" bigint NOT NULL DEFAULT 0,
    "active" boolean NOT NULL DEFAULT true,
    "allocated_by" bigint,
    "allocated_at" timestamp with time zone NOT NULL DEFAULT now(),
    "remark" text NOT NULL DEFAULT ''::text,
    "reversed_at" timestamp with time zone,
    "reversed_by" bigint,
    "reverse_reason" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."receipt_vouchers" (
    "reference_key" text NOT NULL,
    "original_receipt_id" bigint NOT NULL,
    "current_receipt_id" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."receipts" (
    "id" bigint NOT NULL DEFAULT nextval('receipts_id_seq'::regclass),
    "customer_id" bigint NOT NULL,
    "contract_id" bigint,
    "amount_cents" bigint NOT NULL,
    "receipt_date" date NOT NULL,
    "method" text NOT NULL DEFAULT 'bank'::text,
    "reference" text NOT NULL DEFAULT ''::text,
    "note" text NOT NULL DEFAULT ''::text,
    "source" text NOT NULL DEFAULT 'manual'::text,
    "fingerprint" text NOT NULL,
    "batch_id" text,
    "created_by" bigint NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "receipt_no" text,
    "ledger_managed" boolean NOT NULL DEFAULT false,
    "reference_key" text,
    "allocated_amount_cents" bigint NOT NULL DEFAULT 0,
    "unallocated_amount_cents" bigint NOT NULL DEFAULT 0,
    "status" text NOT NULL DEFAULT 'confirmed'::text,
    "confirmed_by" bigint,
    "confirmed_at" timestamp with time zone,
    "payer_name" text NOT NULL DEFAULT ''::text,
    "bank_account" text NOT NULL DEFAULT ''::text,
    "replaces_id" bigint,
    "void_reason" text NOT NULL DEFAULT ''::text,
    "src_id" bigint
);
CREATE TABLE "crm_demo"."record_import_log" (
    "id" bigint NOT NULL DEFAULT nextval('record_import_log_id_seq'::regclass),
    "batch_key" text NOT NULL,
    "object_type" text NOT NULL,
    "source_id" text,
    "cloud_id" bigint,
    "action" text NOT NULL,
    "reason" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."service_tickets" (
    "id" bigint NOT NULL DEFAULT nextval('service_tickets_id_seq'::regclass),
    "project_id" bigint,
    "customer_id" bigint NOT NULL,
    "title" text NOT NULL,
    "content" text NOT NULL DEFAULT ''::text,
    "status" text NOT NULL DEFAULT 'open'::text,
    "assignee_id" bigint,
    "created_by" bigint NOT NULL,
    "resolution" text NOT NULL DEFAULT ''::text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE "crm_demo"."source_archives" (
    "id" bigint NOT NULL DEFAULT nextval('source_archives_id_seq'::regclass),
    "filename" text NOT NULL,
    "sha256" text NOT NULL,
    "size" bigint NOT NULL DEFAULT 0,
    "storage_path" text NOT NULL DEFAULT ''::text,
    "sheets" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "row_count" integer NOT NULL DEFAULT 0,
    "summary" text NOT NULL DEFAULT ''::text,
    "created_by" bigint,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    "src_id" text
);
ALTER TABLE "crm_demo"."action_plans" ADD CONSTRAINT "action_plans_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."action_plans" ADD CONSTRAINT "action_plans_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'done'::text])));
ALTER TABLE "crm_demo"."agent_executions" ADD CONSTRAINT "agent_executions_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."agent_executions" ADD CONSTRAINT "agent_executions_request_key_key" UNIQUE (request_key);
ALTER TABLE "crm_demo"."agent_grants" ADD CONSTRAINT "agent_grants_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."agent_grants" ADD CONSTRAINT "agent_grants_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'expired'::text])));
ALTER TABLE "crm_demo"."agent_grants" ADD CONSTRAINT "agent_grants_token_hash_key" UNIQUE (token_hash);
ALTER TABLE "crm_demo"."agent_proposals" ADD CONSTRAINT "agent_proposals_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."agent_proposals" ADD CONSTRAINT "agent_proposals_request_key_key" UNIQUE (request_key);
ALTER TABLE "crm_demo"."agent_proposals" ADD CONSTRAINT "agent_proposals_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'executed'::text, 'cancelled'::text])));
ALTER TABLE "crm_demo"."app_sessions" ADD CONSTRAINT "app_sessions_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."app_users" ADD CONSTRAINT "app_users_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."app_users" ADD CONSTRAINT "app_users_role_check" CHECK ((role = ANY (ARRAY['admin'::text, 'boss'::text, 'manager'::text, 'sales'::text, 'member'::text])));
ALTER TABLE "crm_demo"."app_users" ADD CONSTRAINT "app_users_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])));
ALTER TABLE "crm_demo"."app_users" ADD CONSTRAINT "app_users_username_key" UNIQUE (username);
ALTER TABLE "crm_demo"."approval_flows" ADD CONSTRAINT "approval_flows_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."approval_flows" ADD CONSTRAINT "approval_flows_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])));
ALTER TABLE "crm_demo"."approval_nodes" ADD CONSTRAINT "approval_nodes_mode_check" CHECK ((mode = ANY (ARRAY['any'::text, 'all'::text])));
ALTER TABLE "crm_demo"."approval_nodes" ADD CONSTRAINT "approval_nodes_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."approval_nodes" ADD CONSTRAINT "approval_nodes_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text])));
ALTER TABLE "crm_demo"."approvals" ADD CONSTRAINT "approvals_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."approvals" ADD CONSTRAINT "approvals_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])));
ALTER TABLE "crm_demo"."attachments" ADD CONSTRAINT "attachments_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."audit_logs" ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."calendar_entries" ADD CONSTRAINT "calendar_entries_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."collection_logs" ADD CONSTRAINT "collection_logs_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."contacts" ADD CONSTRAINT "contacts_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_change_type_check" CHECK ((change_type = ANY (ARRAY['amount'::text, 'schedule'::text, 'terms'::text, 'terminate'::text])));
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])));
ALTER TABLE "crm_demo"."contract_items" ADD CONSTRAINT "contract_items_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_amount_cents_check" CHECK ((amount_cents >= 0));
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_code_key" UNIQUE (code);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'signed'::text, 'completed'::text, 'terminated'::text])));
ALTER TABLE "crm_demo"."customer_banks" ADD CONSTRAINT "customer_banks_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."customers" ADD CONSTRAINT "customers_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."departments" ADD CONSTRAINT "departments_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."dingtalk_sync_settings" ADD CONSTRAINT "dingtalk_sync_settings_pkey" PRIMARY KEY (user_id);
ALTER TABLE "crm_demo"."evidence_import_log" ADD CONSTRAINT "evidence_import_log_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."finance_events" ADD CONSTRAINT "finance_events_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."follow_ups" ADD CONSTRAINT "follow_ups_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."import_batches" ADD CONSTRAINT "import_batches_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."import_batches" ADD CONSTRAINT "import_batches_status_check" CHECK ((status = ANY (ARRAY['preview'::text, 'committed'::text])));
ALTER TABLE "crm_demo"."import_receipts" ADD CONSTRAINT "import_receipts_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."import_receipts" ADD CONSTRAINT "import_receipts_request_key_key" UNIQUE (request_key);
ALTER TABLE "crm_demo"."integration_mappings" ADD CONSTRAINT "integration_mappings_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."invoices" ADD CONSTRAINT "invoices_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."knowledge_entries" ADD CONSTRAINT "knowledge_entries_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."knowledge_entries" ADD CONSTRAINT "knowledge_entries_source_key_key" UNIQUE (source_key);
ALTER TABLE "crm_demo"."leads" ADD CONSTRAINT "leads_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."leads" ADD CONSTRAINT "leads_status_check" CHECK ((status = ANY (ARRAY['new'::text, 'assigned'::text, 'contacted'::text, 'converted'::text, 'invalid'::text])));
ALTER TABLE "crm_demo"."notifications" ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."oauth_states" ADD CONSTRAINT "oauth_states_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."opportunities" ADD CONSTRAINT "opportunities_amount_cents_check" CHECK ((amount_cents >= 0));
ALTER TABLE "crm_demo"."opportunities" ADD CONSTRAINT "opportunities_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."opportunity_quotes" ADD CONSTRAINT "opportunity_quotes_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."opportunity_stages" ADD CONSTRAINT "opportunity_stages_code_key" UNIQUE (code);
ALTER TABLE "crm_demo"."opportunity_stages" ADD CONSTRAINT "opportunity_stages_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."order_items" ADD CONSTRAINT "order_items_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_code_key" UNIQUE (code);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'delivering'::text, 'completed'::text, 'cancelled'::text])));
ALTER TABLE "crm_demo"."payment_plans" ADD CONSTRAINT "payment_plans_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."payment_plans" ADD CONSTRAINT "payment_plans_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'partial'::text, 'completed'::text, 'overdue'::text, 'cancelled'::text, 'planned'::text, 'received'::text])));
ALTER TABLE "crm_demo"."private_holdings" ADD CONSTRAINT "private_holdings_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."products" ADD CONSTRAINT "products_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."project_tasks" ADD CONSTRAINT "project_tasks_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."project_tasks" ADD CONSTRAINT "project_tasks_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'doing'::text, 'done'::text])));
ALTER TABLE "crm_demo"."projects" ADD CONSTRAINT "projects_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."projects" ADD CONSTRAINT "projects_status_check" CHECK ((status = ANY (ARRAY['planning'::text, 'active'::text, 'delivered'::text, 'accepted'::text, 'closed'::text])));
ALTER TABLE "crm_demo"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."receipt_vouchers" ADD CONSTRAINT "receipt_vouchers_current_receipt_id_key" UNIQUE (current_receipt_id);
ALTER TABLE "crm_demo"."receipt_vouchers" ADD CONSTRAINT "receipt_vouchers_pkey" PRIMARY KEY (reference_key);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_amount_cents_check" CHECK ((amount_cents > 0));
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_fingerprint_key" UNIQUE (fingerprint);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text])));
ALTER TABLE "crm_demo"."record_import_log" ADD CONSTRAINT "record_import_log_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_pkey" PRIMARY KEY (id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'processing'::text, 'resolved'::text, 'closed'::text])));
ALTER TABLE "crm_demo"."source_archives" ADD CONSTRAINT "source_archives_pkey" PRIMARY KEY (id);
CREATE INDEX idx_actions_owner ON "crm_demo".action_plans USING btree (owner_id);
CREATE UNIQUE INDEX ux_actions_external_key ON "crm_demo".action_plans USING btree (external_key) WHERE (external_key IS NOT NULL);
CREATE INDEX idx_sessions_user ON "crm_demo".app_sessions USING btree (user_id);
CREATE UNIQUE INDEX idx_users_dingtalk_union ON "crm_demo".app_users USING btree (dingtalk_union_id);
CREATE INDEX idx_anodes_approval ON "crm_demo".approval_nodes USING btree (approval_id);
CREATE INDEX idx_attachments_object ON "crm_demo".attachments USING btree (object_type, object_id);
CREATE INDEX idx_audit_user ON "crm_demo".audit_logs USING btree (user_id);
CREATE INDEX idx_cal_external ON "crm_demo".calendar_entries USING btree (external_id);
CREATE INDEX idx_calendar_user ON "crm_demo".calendar_entries USING btree (user_id);
CREATE INDEX idx_contacts_customer ON "crm_demo".contacts USING btree (customer_id);
CREATE UNIQUE INDEX uq_contract_changes_request_key ON "crm_demo".contract_changes USING btree (request_key) WHERE (request_key IS NOT NULL);
CREATE INDEX idx_contract_changes_contract ON "crm_demo".contract_changes USING btree (contract_id);
CREATE UNIQUE INDEX uq_contract_changes_pending ON "crm_demo".contract_changes USING btree (contract_id) WHERE (status = 'pending'::text);
CREATE INDEX idx_contract_changes_approval ON "crm_demo".contract_changes USING btree (approval_id);
CREATE INDEX idx_contracts_customer ON "crm_demo".contracts USING btree (customer_id);
CREATE INDEX idx_contracts_owner ON "crm_demo".contracts USING btree (owner_id);
CREATE INDEX idx_customers_pool ON "crm_demo".customers USING btree (pool_type);
CREATE UNIQUE INDEX ux_customers_external_key ON "crm_demo".customers USING btree (external_key) WHERE (external_key IS NOT NULL);
CREATE INDEX idx_customers_owner ON "crm_demo".customers USING btree (owner_id);
CREATE UNIQUE INDEX ux_evidence_import ON "crm_demo".evidence_import_log USING btree (batch_key, entity_type, source_key);
CREATE INDEX idx_finev_receipt ON "crm_demo".finance_events USING btree (receipt_id);
CREATE UNIQUE INDEX ux_followups_fingerprint ON "crm_demo".follow_ups USING btree (source_fingerprint) WHERE (source_fingerprint IS NOT NULL);
CREATE INDEX idx_fu_customer ON "crm_demo".follow_ups USING btree (customer_id);
CREATE INDEX idx_intmap_obj ON "crm_demo".integration_mappings USING btree (object_type, object_id);
CREATE INDEX idx_invoices_contract ON "crm_demo".invoices USING btree (contract_id);
CREATE INDEX idx_knowledge_kind ON "crm_demo".knowledge_entries USING btree (kind);
CREATE INDEX idx_knowledge_customer ON "crm_demo".knowledge_entries USING btree (customer_id);
CREATE INDEX idx_leads_owner ON "crm_demo".leads USING btree (owner_id);
CREATE INDEX idx_notif_user ON "crm_demo".notifications USING btree (user_id);
CREATE INDEX idx_opp_owner ON "crm_demo".opportunities USING btree (owner_id);
CREATE INDEX idx_opp_customer ON "crm_demo".opportunities USING btree (customer_id);
CREATE INDEX idx_quotes_opp ON "crm_demo".opportunity_quotes USING btree (opportunity_id);
CREATE INDEX idx_order_items_order ON "crm_demo".order_items USING btree (order_id);
CREATE UNIQUE INDEX idx_plans_no ON "crm_demo".payment_plans USING btree (plan_no);
CREATE INDEX idx_plans_contract ON "crm_demo".payment_plans USING btree (contract_id);
CREATE UNIQUE INDEX ux_products_external_key ON "crm_demo".products USING btree (external_key) WHERE (external_key IS NOT NULL);
CREATE INDEX idx_tasks_project ON "crm_demo".project_tasks USING btree (project_id);
CREATE INDEX idx_alloc_plan ON "crm_demo".receipt_allocations USING btree (payment_plan_id);
CREATE INDEX idx_alloc_receipt ON "crm_demo".receipt_allocations USING btree (receipt_id);
CREATE INDEX idx_receipts_customer ON "crm_demo".receipts USING btree (customer_id);
CREATE INDEX idx_receipts_contract ON "crm_demo".receipts USING btree (contract_id);
CREATE UNIQUE INDEX idx_receipts_no ON "crm_demo".receipts USING btree (receipt_no);
CREATE UNIQUE INDEX idx_receipts_refkey ON "crm_demo".receipts USING btree (reference_key);
CREATE INDEX idx_receipts_date ON "crm_demo".receipts USING btree (receipt_date);
CREATE INDEX idx_reclog_batch ON "crm_demo".record_import_log USING btree (batch_key, object_type);
ALTER TABLE "crm_demo"."action_plans" ADD CONSTRAINT "action_plans_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."action_plans" ADD CONSTRAINT "action_plans_opportunity_id_fkey" FOREIGN KEY (opportunity_id) REFERENCES opportunities(id);
ALTER TABLE "crm_demo"."action_plans" ADD CONSTRAINT "action_plans_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."agent_executions" ADD CONSTRAINT "agent_executions_proposal_id_fkey" FOREIGN KEY (proposal_id) REFERENCES agent_proposals(id);
ALTER TABLE "crm_demo"."agent_grants" ADD CONSTRAINT "agent_grants_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."agent_proposals" ADD CONSTRAINT "agent_proposals_grant_id_fkey" FOREIGN KEY (grant_id) REFERENCES agent_grants(id);
ALTER TABLE "crm_demo"."agent_proposals" ADD CONSTRAINT "agent_proposals_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."app_sessions" ADD CONSTRAINT "app_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."approval_nodes" ADD CONSTRAINT "approval_nodes_approval_id_fkey" FOREIGN KEY (approval_id) REFERENCES approvals(id);
ALTER TABLE "crm_demo"."approval_nodes" ADD CONSTRAINT "approval_nodes_decided_by_fkey" FOREIGN KEY (decided_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."approvals" ADD CONSTRAINT "approvals_applicant_id_fkey" FOREIGN KEY (applicant_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."approvals" ADD CONSTRAINT "approvals_flow_id_fkey" FOREIGN KEY (flow_id) REFERENCES approval_flows(id);
ALTER TABLE "crm_demo"."attachments" ADD CONSTRAINT "attachments_uploaded_by_fkey" FOREIGN KEY (uploaded_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."calendar_entries" ADD CONSTRAINT "calendar_entries_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."collection_logs" ADD CONSTRAINT "collection_logs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."contacts" ADD CONSTRAINT "contacts_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_approval_id_fkey" FOREIGN KEY (approval_id) REFERENCES approvals(id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_approved_by_fkey" FOREIGN KEY (approved_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."contract_changes" ADD CONSTRAINT "contract_changes_requested_by_fkey" FOREIGN KEY (requested_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."contract_items" ADD CONSTRAINT "contract_items_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_opportunity_id_fkey" FOREIGN KEY (opportunity_id) REFERENCES opportunities(id);
ALTER TABLE "crm_demo"."contracts" ADD CONSTRAINT "contracts_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."customer_banks" ADD CONSTRAINT "customer_banks_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."customers" ADD CONSTRAINT "customers_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."dingtalk_sync_settings" ADD CONSTRAINT "dingtalk_sync_settings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."finance_events" ADD CONSTRAINT "finance_events_receipt_id_fkey" FOREIGN KEY (receipt_id) REFERENCES receipts(id);
ALTER TABLE "crm_demo"."follow_ups" ADD CONSTRAINT "follow_ups_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."follow_ups" ADD CONSTRAINT "follow_ups_opportunity_id_fkey" FOREIGN KEY (opportunity_id) REFERENCES opportunities(id);
ALTER TABLE "crm_demo"."follow_ups" ADD CONSTRAINT "follow_ups_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."import_batches" ADD CONSTRAINT "import_batches_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."invoices" ADD CONSTRAINT "invoices_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."knowledge_entries" ADD CONSTRAINT "knowledge_entries_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."leads" ADD CONSTRAINT "leads_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."leads" ADD CONSTRAINT "leads_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."opportunities" ADD CONSTRAINT "opportunities_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."opportunities" ADD CONSTRAINT "opportunities_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."opportunity_quotes" ADD CONSTRAINT "opportunity_quotes_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."opportunity_quotes" ADD CONSTRAINT "opportunity_quotes_opportunity_id_fkey" FOREIGN KEY (opportunity_id) REFERENCES opportunities(id);
ALTER TABLE "crm_demo"."order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE "crm_demo"."order_items" ADD CONSTRAINT "order_items_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."orders" ADD CONSTRAINT "orders_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE "crm_demo"."payment_plans" ADD CONSTRAINT "payment_plans_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."payment_plans" ADD CONSTRAINT "payment_plans_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."private_holdings" ADD CONSTRAINT "private_holdings_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."private_holdings" ADD CONSTRAINT "private_holdings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."project_tasks" ADD CONSTRAINT "project_tasks_assignee_id_fkey" FOREIGN KEY (assignee_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."project_tasks" ADD CONSTRAINT "project_tasks_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE "crm_demo"."projects" ADD CONSTRAINT "projects_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."projects" ADD CONSTRAINT "projects_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."projects" ADD CONSTRAINT "projects_manager_id_fkey" FOREIGN KEY (manager_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_payment_plan_id_fkey" FOREIGN KEY (payment_plan_id) REFERENCES payment_plans(id);
ALTER TABLE "crm_demo"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_receipt_id_fkey" FOREIGN KEY (receipt_id) REFERENCES receipts(id);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."receipts" ADD CONSTRAINT "receipts_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_assignee_id_fkey" FOREIGN KEY (assignee_id) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE "crm_demo"."service_tickets" ADD CONSTRAINT "service_tickets_project_id_fkey" FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER SEQUENCE "action_plans_id_seq" OWNED BY "action_plans".id;
ALTER SEQUENCE "agent_executions_id_seq" OWNED BY "agent_executions".id;
ALTER SEQUENCE "agent_grants_id_seq" OWNED BY "agent_grants".id;
ALTER SEQUENCE "agent_proposals_id_seq" OWNED BY "agent_proposals".id;
ALTER SEQUENCE "app_users_id_seq" OWNED BY "app_users".id;
ALTER SEQUENCE "approval_flows_id_seq" OWNED BY "approval_flows".id;
ALTER SEQUENCE "approval_nodes_id_seq" OWNED BY "approval_nodes".id;
ALTER SEQUENCE "approvals_id_seq" OWNED BY "approvals".id;
ALTER SEQUENCE "attachments_id_seq" OWNED BY "attachments".id;
ALTER SEQUENCE "audit_logs_id_seq" OWNED BY "audit_logs".id;
ALTER SEQUENCE "calendar_entries_id_seq" OWNED BY "calendar_entries".id;
ALTER SEQUENCE "collection_logs_id_seq" OWNED BY "collection_logs".id;
ALTER SEQUENCE "contacts_id_seq" OWNED BY "contacts".id;
ALTER SEQUENCE "contract_changes_id_seq" OWNED BY "contract_changes".id;
ALTER SEQUENCE "contract_items_id_seq" OWNED BY "contract_items".id;
ALTER SEQUENCE "contracts_id_seq" OWNED BY "contracts".id;
ALTER SEQUENCE "customer_banks_id_seq" OWNED BY "customer_banks".id;
ALTER SEQUENCE "customers_id_seq" OWNED BY "customers".id;
ALTER SEQUENCE "departments_id_seq" OWNED BY "departments".id;
ALTER SEQUENCE "evidence_import_log_id_seq" OWNED BY "evidence_import_log".id;
ALTER SEQUENCE "finance_events_id_seq" OWNED BY "finance_events".id;
ALTER SEQUENCE "follow_ups_id_seq" OWNED BY "follow_ups".id;
ALTER SEQUENCE "import_receipts_id_seq" OWNED BY "import_receipts".id;
ALTER SEQUENCE "integration_mappings_id_seq" OWNED BY "integration_mappings".id;
ALTER SEQUENCE "invoices_id_seq" OWNED BY "invoices".id;
ALTER SEQUENCE "knowledge_entries_id_seq" OWNED BY "knowledge_entries".id;
ALTER SEQUENCE "leads_id_seq" OWNED BY "leads".id;
ALTER SEQUENCE "notifications_id_seq" OWNED BY "notifications".id;
ALTER SEQUENCE "opportunities_id_seq" OWNED BY "opportunities".id;
ALTER SEQUENCE "opportunity_quotes_id_seq" OWNED BY "opportunity_quotes".id;
ALTER SEQUENCE "opportunity_stages_id_seq" OWNED BY "opportunity_stages".id;
ALTER SEQUENCE "order_items_id_seq" OWNED BY "order_items".id;
ALTER SEQUENCE "orders_id_seq" OWNED BY "orders".id;
ALTER SEQUENCE "payment_plans_id_seq" OWNED BY "payment_plans".id;
ALTER SEQUENCE "private_holdings_id_seq" OWNED BY "private_holdings".id;
ALTER SEQUENCE "products_id_seq" OWNED BY "products".id;
ALTER SEQUENCE "project_tasks_id_seq" OWNED BY "project_tasks".id;
ALTER SEQUENCE "projects_id_seq" OWNED BY "projects".id;
ALTER SEQUENCE "receipt_allocations_id_seq" OWNED BY "receipt_allocations".id;
ALTER SEQUENCE "receipts_id_seq" OWNED BY "receipts".id;
ALTER SEQUENCE "record_import_log_id_seq" OWNED BY "record_import_log".id;
ALTER SEQUENCE "service_tickets_id_seq" OWNED BY "service_tickets".id;
ALTER SEQUENCE "source_archives_id_seq" OWNED BY "source_archives".id;
COMMIT;
