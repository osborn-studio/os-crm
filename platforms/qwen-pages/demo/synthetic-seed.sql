-- 合成的独立开发样例。仅用于 database/schema.sql 新建的空 schema。
-- 金额单位为分。示例合同 10000 元，已收 6000 元，待收 4000 元。
BEGIN;
SET LOCAL search_path TO crm_demo;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM app_users) THEN
    RAISE EXCEPTION 'Demo requires an empty crm_demo schema';
  END IF;
END $$;


-- 账号（password_hash 为占位符，非真实口令；生产用 scrypt 哈希）
INSERT INTO app_users (id, username, name, role, status, password_hash, default_scope, dept_id, dept_name)
VALUES
  (1, 'demo_admin', '测试用户甲', 'admin', 'active', 'synthetic$placeholder', 'company', 1, '示例部门'),
  (2, 'demo_sales', '测试用户乙', 'sales', 'active', 'synthetic$placeholder', 'self', 1, '示例部门');

INSERT INTO departments (id, name) VALUES (1, '示例部门');

-- 客户
INSERT INTO customers (id, name, code, owner_id, pool_type, status, category, source, note, short_name, contract_amount_cents, contract_count)
VALUES
  (1, '示例客户A', 'DEMO-A', 1, 'private', 'active', 'direct', '示例来源', '虚构样例客户', '示例A', 1000000, 1),
  (2, '示例客户B', 'DEMO-B', 2, 'private', 'active', 'direct', '示例来源', '虚构样例客户', '示例B', 0, 0);

INSERT INTO contacts (id, customer_id, name, phone, title, is_primary)
VALUES (1, 1, '示例联系人', '', '采购经理', true);

-- 产品
INSERT INTO products (id, name, code, category, unit, pricing_status, kind, price_cents, description)
VALUES (1, '示例产品', 'DEMO-PROD', 'service', '按范围', 'quote_required', 'service', NULL, '虚构样例产品');

-- 商机（成交）
INSERT INTO opportunities (id, customer_id, title, amount_cents, stage, status, owner_id, expected_date)
VALUES (1, 1, '示例客户A｜示例项目', 1000000, 'won', 'won', 1, '2026-01-15');

-- 合同（已签约，价税合计10000.00）
INSERT INTO contracts (id, customer_id, opportunity_id, code, title, amount_cents, sign_date, status, owner_id, category, total_received_cents, total_outstanding_cents, total_invoiced_cents, currency, tax_rate, amount_excl_tax_cents, tax_amount_cents)
VALUES (1, 1, 1, 'DEMO-HT-001', '示例客户A示例合同', 1000000, '2026-01-20', 'signed', 1, 'business', 600000, 400000, 600000, 'CNY', 6, 943396, 56604);

-- 收款计划（2期：第1期已收6000，第2期待收4000）
INSERT INTO payment_plans (id, contract_id, customer_id, period_no, planned_amount_cents, planned_date, status, received_amount_cents, outstanding_amount_cents)
VALUES
  (1, 1, 1, 1, 600000, '2026-02-01', 'completed', 600000, 0),
  (2, 1, 1, 2, 400000, '2026-06-01', 'pending', 0, 400000);

-- 发票（已开票6000）
INSERT INTO invoices (id, contract_id, customer_id, invoice_no, amount_cents, invoice_date, status, direction, tax_rate, amount_excl_tax_cents, tax_amount_cents)
VALUES (1, 1, 1, 'DEMO-FP-001', 600000, '2026-02-05', 'invoiced', 'output', '6%', 566038, 33962);

-- 回款（已复核6000，全额核销）
INSERT INTO receipts (id, customer_id, contract_id, amount_cents, receipt_date, method, status, receipt_no, allocated_amount_cents, unallocated_amount_cents, created_by, confirmed_by, source, fingerprint)
VALUES (1, 1, 1, 600000, '2026-02-10', 'bank_transfer', 'confirmed', 'DEMO-HK-001', 600000, 0, 2, 1, 'manual', 'demo-receipt-001');

UPDATE payment_plans SET invoice_id=1 WHERE id=1;

-- 核销（回款1 → 计划1，6000）
INSERT INTO receipt_allocations (id, receipt_id, payment_plan_id, amount_cents, active, allocated_by)
VALUES (1, 1, 1, 600000, true, 1);

-- 跟进 / 行动
INSERT INTO follow_ups (id, customer_id, user_id, kind, content, result, target_type, target_id)
VALUES (1, 1, 1, 'visit', '【虚构样例】拜访示例客户A，沟通示例项目需求。', '历史证据整理', 'customer', 1);

INSERT INTO action_plans (id, customer_id, title, content, owner_id, plan_date, status, priority, target_type, source, target_id)
VALUES (1, 1, '示例行动：跟进第2期回款', '虚构样例行动计划', 1, '2026-05-20', 'open', 'medium', 'customer', 'manual', 1);

-- 知识资料（产品类样例）
INSERT INTO knowledge_entries (id, source_key, kind, title, summary, customer_id, evidence_status, sources, content, content_hash, version)
VALUES (1, 'sample:product:demo', 'product', '示例产品知识', '虚构样例产品知识卡', NULL, 'verified_source', '[]'::jsonb, '{"说明":"完全合成样例"}'::jsonb, 'synthetic-hash', 1);

-- 订单（由合同生成）+ 明细
INSERT INTO orders (id, contract_id, customer_id, code, title, amount_cents, status, owner_id, order_date)
VALUES (1, 1, 1, 'DEMO-HT-001-DD', '示例客户A示例合同订单', 1000000, 'delivering', 1, '2026-01-20');

INSERT INTO order_items (id, order_id, kind, name, quantity, amount_cents, note)
VALUES
  (1, 1, 'product', '示例产品交付', 1, 600000, '虚构样例'),
  (2, 1, 'implementation', '示例实施服务', 1, 400000, '虚构样例');

SELECT setval('app_users_id_seq', (SELECT MAX(id) FROM app_users));
SELECT setval('departments_id_seq', (SELECT MAX(id) FROM departments));
SELECT setval('customers_id_seq', (SELECT MAX(id) FROM customers));
SELECT setval('contacts_id_seq', (SELECT MAX(id) FROM contacts));
SELECT setval('products_id_seq', (SELECT MAX(id) FROM products));
SELECT setval('opportunities_id_seq', (SELECT MAX(id) FROM opportunities));
SELECT setval('contracts_id_seq', (SELECT MAX(id) FROM contracts));
SELECT setval('payment_plans_id_seq', (SELECT MAX(id) FROM payment_plans));
SELECT setval('invoices_id_seq', (SELECT MAX(id) FROM invoices));
SELECT setval('receipts_id_seq', (SELECT MAX(id) FROM receipts));
SELECT setval('receipt_allocations_id_seq', (SELECT MAX(id) FROM receipt_allocations));
SELECT setval('follow_ups_id_seq', (SELECT MAX(id) FROM follow_ups));
SELECT setval('action_plans_id_seq', (SELECT MAX(id) FROM action_plans));
SELECT setval('knowledge_entries_id_seq', (SELECT MAX(id) FROM knowledge_entries));
SELECT setval('orders_id_seq', (SELECT MAX(id) FROM orders));
SELECT setval('order_items_id_seq', (SELECT MAX(id) FROM order_items));
DO $$ BEGIN
  IF (SELECT amount_cents FROM contracts WHERE id=1) IS DISTINCT FROM
       (SELECT SUM(planned_amount_cents) FROM payment_plans WHERE contract_id=1)
     OR (SELECT SUM(amount_cents) FROM receipts WHERE contract_id=1) IS DISTINCT FROM 600000
     OR (SELECT SUM(amount_cents) FROM receipt_allocations WHERE active) IS DISTINCT FROM 600000
     OR (SELECT SUM(outstanding_amount_cents) FROM payment_plans WHERE contract_id=1) IS DISTINCT FROM 400000
     OR (SELECT SUM(amount_cents) FROM order_items WHERE order_id=1) IS DISTINCT FROM 1000000 THEN
    RAISE EXCEPTION 'Invalid synthetic CRM totals';
  END IF;
END $$;
COMMIT;
