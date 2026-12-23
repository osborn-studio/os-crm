-- 伴圆CRM 云端证据导入结构迁移（已应用到线上，幂等）
-- 1) 客户外部键
ALTER TABLE customers ADD COLUMN IF NOT EXISTS external_key TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS identity_status TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_external_key ON customers(external_key) WHERE external_key IS NOT NULL;
-- 2) 产品扩展（可空价/税）
ALTER TABLE products ADD COLUMN IF NOT EXISTS external_key TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS pricing_status TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS list_price_cents BIGINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS tax_rate NUMERIC;
ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE products ALTER COLUMN price_cents DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_products_external_key ON products(external_key) WHERE external_key IS NOT NULL;
-- 3) 知识资料表
CREATE TABLE IF NOT EXISTS knowledge_entries (
  id BIGSERIAL PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  customer_id BIGINT,
  customer_key TEXT,
  evidence_status TEXT,
  sources JSONB NOT NULL DEFAULT '[]',
  content JSONB NOT NULL DEFAULT '{}',
  content_hash TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  activity_links JSONB NOT NULL DEFAULT '[]',
  created_by BIGINT,
  updated_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_knowledge_kind ON knowledge_entries(kind);
CREATE INDEX IF NOT EXISTS idx_knowledge_customer ON knowledge_entries(customer_id);
-- 4) 跟进去重字段
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS external_key TEXT;
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS source_fingerprint TEXT;
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMPTZ;
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS evidence JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS ux_followups_fingerprint ON follow_ups(source_fingerprint) WHERE source_fingerprint IS NOT NULL;
-- 5) 行动去重字段
ALTER TABLE action_plans ADD COLUMN IF NOT EXISTS external_key TEXT;
ALTER TABLE action_plans ADD COLUMN IF NOT EXISTS source_fingerprint TEXT;
ALTER TABLE action_plans ADD COLUMN IF NOT EXISTS assignee_name TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_actions_external_key ON action_plans(external_key) WHERE external_key IS NOT NULL;
-- 6) 线索外部键
ALTER TABLE leads ADD COLUMN IF NOT EXISTS external_key TEXT;
-- 7) 导入回执表
CREATE TABLE IF NOT EXISTS evidence_import_log (
  id BIGSERIAL PRIMARY KEY,
  batch_key TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  source_key TEXT NOT NULL,
  entity_id BIGINT,
  action TEXT NOT NULL,
  fingerprint TEXT,
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_evidence_import ON evidence_import_log(batch_key, entity_type, source_key);
-- 8) 外键（嵌入查询必需；注意 pg_constraint 检查须限定本 schema，避免被其他租户同名约束误判）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname=current_schema() AND c.conname='knowledge_entries_customer_id_fkey') THEN
    ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id);
  END IF;
END $$;
