-- 合同变更/终止（二期③，对齐原 CODEX 版 contract.change.* 契约）
-- 幂等、仅结构变更：新增列带默认值，不改写既有业务行。
-- 云端映射：原版 signed/executing 可变更 → 云端 signed（导入时 executing 已并入 signed）；
--          原版 terminated 状态 → 扩展 contracts 状态约束；金额以「分」整数。

ALTER TABLE contracts ADD COLUMN IF NOT EXISTS tax_rate numeric(5,2) NOT NULL DEFAULT 13;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS amount_excl_tax_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS tax_amount_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS contract_count integer NOT NULL DEFAULT 0;
ALTER TABLE approval_flows ADD COLUMN IF NOT EXISTS form_fields jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_status_check;
ALTER TABLE contracts ADD CONSTRAINT contracts_status_check
  CHECK (status IN ('draft','signed','completed','terminated'));

CREATE TABLE IF NOT EXISTS contract_changes (
  id bigserial PRIMARY KEY,
  contract_id bigint NOT NULL REFERENCES contracts(id),
  change_type text NOT NULL CHECK (change_type IN ('amount','schedule','terms','terminate')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
  before_value jsonb NOT NULL,
  after_value jsonb NOT NULL,
  reason text NOT NULL,
  form jsonb NOT NULL DEFAULT '{}'::jsonb,
  approval_id bigint REFERENCES approvals(id),
  requested_by bigint NOT NULL REFERENCES app_users(id),
  approved_by bigint REFERENCES app_users(id),
  approved_at timestamptz,
  request_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 一个合同不能同时有两项待处理变更（原版约束，DB 层兜底）
CREATE UNIQUE INDEX IF NOT EXISTS uq_contract_changes_pending
  ON contract_changes(contract_id) WHERE status = 'pending';
-- 幂等键重放直接返回原结果
CREATE UNIQUE INDEX IF NOT EXISTS uq_contract_changes_request_key
  ON contract_changes(request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contract_changes_contract ON contract_changes(contract_id);
CREATE INDEX IF NOT EXISTS idx_contract_changes_approval ON contract_changes(approval_id);