import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
function index(rows, key = 'externalKey') {
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 2);
  const result = new Map();
  for (const row of rows) {
    assert.match(row[key], /^demo-[a-z]+-[ab]$/);
    assert.ok(!result.has(row[key]), 'duplicate ' + row[key]);
    result.set(row[key], row);
  }
  return result;
}

test('synthetic evidence links customers, products, knowledge, follow-ups, actions and one new lead', () => {
  const customers = index(load('customers-all-current.json'));
  const products = index(load('products-catalogue.json'));
  const knowledge = index(load('knowledge-portable.json').entries, 'key');
  const projects = index(load('projects.json'), 'case_key');
  const followups = index(load('history-followups.json'));
  const actions = index(load('action-ledger.json'));
  const delta = load('business-delta-20261116.json');

  assert.deepEqual(new Set([...customers.values()].map(c => c.name)), new Set(['示例甲', '示例乙']));
  assert.equal(new Set([...products.values()].map(p => p.code)).size, products.size);
  assert.ok(projects.has(delta.newCaseKey));
  const fingerprints = new Set();
  const covered = new Set();
  for (const f of followups.values()) {
    const customer = customers.get(f.customerKey);
    assert.ok(customer);
    covered.add(f.customerKey);
    assert.equal(f.targetType, 'customer');
    assert.equal(f.evidence.synthetic, true);
    const entry = knowledge.get(f.evidence.knowledgeKey);
    assert.equal(entry.customerKey, customer.externalKey);
    assert.equal(entry.content.customerKey, customer.externalKey);
    assert.equal(entry.content.synthetic, true);
    assert.equal(entry.summary, f.content);
    assert.equal(entry.content.result, f.result);
    assert.equal(entry.content.caseKey, f.evidence.caseKey);
    assert.equal(entry.content.productKey, f.evidence.productKey);
    const project = projects.get(f.evidence.caseKey);
    assert.equal(project.customer_key, customer.externalKey);
    assert.equal(project.customer, customer.name);
    const product = products.get(f.evidence.productKey);
    assert.equal(project.project, product.name);
    assert.ok(product.specification.trim());
    assert.ok(Number.isSafeInteger(product.listPrice * 100) && product.listPrice > 0);
    assert.equal(project.action, f.nextAction);
    assert.ok(Date.parse(f.nextFollowAt) > Date.parse(f.occurredAt));
    const [action] = [...actions.values()].filter(a => a.customerKey === customer.externalKey);
    assert.equal(action.title, f.nextAction);
    assert.equal(action.plannedDate, f.nextFollowAt.slice(0, 10));
    assert.ok(['pending', 'done'].includes(action.status));
    const hashInput = JSON.stringify([f.customerKey, f.occurredAt, f.content]);
    assert.equal(f.sourceFingerprint, createHash('sha256').update(hashInput).digest('hex'));
    fingerprints.add(f.sourceFingerprint);
  }
  assert.equal(fingerprints.size, followups.size);
  assert.equal(covered.size, customers.size);
});
