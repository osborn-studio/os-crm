-- 审批转审（对齐原版 approval.transfer 契约）：节点转交历史。
-- 云端 approval_nodes 为「每逻辑节点一行 + approver_ids 数组」模型，
-- 转交=原位替换成员 + transfers 追加历史（原审批人/原因/时间/操作者/管理员恢复标记，多次转交全保留）。
-- 幂等：仅新增列，不改既有数据。
ALTER TABLE approval_nodes ADD COLUMN IF NOT EXISTS transfers jsonb NOT NULL DEFAULT '[]'::jsonb;