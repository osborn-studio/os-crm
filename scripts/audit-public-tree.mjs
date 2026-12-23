/** Public-tree guard: no business installation, private exports, or unreviewed data packs. */
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { exportData } from '../demo/tianyu/generate.mjs';
import { buildWorkflow } from '../demo/tianyu/ai-workflow/generate.mjs';
const candidates = [
  ...new Set(
    execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean),
  ),
].filter(existsSync);
// Pin only manually reviewed Qwen DDL, sample data and the empty configuration template.
// No other platform gets an exception to the root data-file rules.
const qwenRoot = 'platforms/qwen-pages/';
const reviewed = JSON.parse(readFileSync('scripts/qwen-public-files.json', 'utf8'));
const pending = new Set(Object.keys(reviewed));
let bytes = 0;
for (const file of candidates) {
  assert(!lstatSync(file).isSymbolicLink(), 'Review symlink before publishing: ' + file);
  assert(
    !file
      .split('/')
      .some((p) =>
        [
          '.local',
          '.artifacts',
          'node_modules',
          'reference',
          'backups',
          'production-data',
          'imports',
          'uploads',
          '.git',
        ].includes(p),
      ),
    'Private path: ' + file,
  );
  const relative = file.startsWith(qwenRoot) ? file.slice(qwenRoot.length) : null;
  const qwenReviewed = relative !== null && Object.hasOwn(reviewed, relative);
  if (qwenReviewed) {
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), reviewed[relative], 'Review changes: ' + file);
    pending.delete(relative);
  }
  if (relative !== null) {
    const isSource = /\.(?:ts|tsx|mjs|css|html|md)$/.test(relative);
    const isConfig = ['package.json', 'package-lock.json', 'tsconfig.json', '.gitignore'].includes(relative);
    assert(isSource || isConfig || qwenReviewed, 'Unreviewed Qwen file: ' + file);
  }
  assert(!/(?:^|\/)\.env(?:$|\.)/.test(file) || file === '.env.example' || (relative === '.env.example' && qwenReviewed), 'Environment file: ' + file);
  assert(!/\.(?:crmbackup|pem|key|dump|sqlite3?|xlsx?|zip|sql\.gz)$/i.test(file), 'Private/data archive: ' + file);
  if (file.endsWith('.sql'))
    assert(file.startsWith('packages/database/prisma/migrations/') || qwenReviewed, 'Unreviewed SQL: ' + file);
  if (file.endsWith('.jsonl.gz')) assert.equal(file, 'demo/tianyu/data.jsonl.gz');
  if (file.endsWith('.tar.gz'))
    assert(
      ['scripts/fixtures/upgrade/agent.tar.gz', 'scripts/fixtures/upgrade/receipt.tar.gz'].includes(file),
      'Unreviewed archive',
    );
  const data = readFileSync(file);
  bytes += data.length;
  if (relative !== null || /\.(?:ts|tsx|mjs|py|json|jsonl|md|html|yml|yaml|txt|example)$/.test(file)) {
    const text = data.toString('utf8');
    assert(!/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text), 'Private key marker: ' + file);
    assert(!/\bsk-[A-Za-z0-9_-]{24,}\b/.test(text), 'API credential-like content: ' + file);
    assert(!/\/Users\/(?!example\b|YOUR_USER\b)[a-zA-Z][^\s"<>]+/.test(text), 'Machine-specific home path: ' + file);
  }
}
assert.deepEqual([...pending], [], 'Reviewed Qwen assets missing from tree');
const scratch = mkdtempSync(join(tmpdir(), 'crm-public-audit-'));
try {
  const expected = exportData(scratch),
    actual = JSON.parse(readFileSync('demo/tianyu/manifest.json'));
  assert.equal(actual.fictional, true);
  assert.equal(actual.companyCode, 'TIANYU');
  const published = readFileSync('demo/tianyu/data.jsonl.gz');
  // zlib versions and OS headers may differ; verify the shipped archive against
  // its own manifest, then compare every uncompressed source byte across hosts.
  assert.equal(createHash('sha256').update(published).digest('hex'), actual.sha256);
  assert.deepEqual(gunzipSync(published), gunzipSync(readFileSync(join(scratch, 'data.jsonl.gz'))));
  assert.deepEqual(actual.counts, expected.counts);
  assert.equal(actual.version, expected.version);
  assert(actual.counts.customer <= 15000 && actual.counts.opportunity <= 2400);
  const pack = JSON.parse(readFileSync('demo/tianyu/ai-workflow/workflow.json'));
  assert.deepEqual(pack, buildWorkflow());
  assert.equal(pack.containsRealCompanyData, false);
  assert.equal(JSON.parse(readFileSync('demo/tianyu/approval-scenarios.json')).fictional, true);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  JSON.stringify({
    status: 'PASS',
    files: candidates.length,
    bytes,
    publicBusinessData: 'TIANYU and Qwen synthetic examples only',
    machineConfigurationIncluded: false,
    privateExportsIncluded: false,
  }),
);
