import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

// Transpile the client-side writer so the exact shipped code is under test.
const sourceUrl = new URL("../src/xlsx.ts", import.meta.url);
const { readFile } = await import("node:fs/promises");
const source = await readFile(sourceUrl, "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const tempDir = await mkdtemp(join(tmpdir(), "crm-xlsx-test-"));
const modulePath = join(tempDir, "xlsx.mjs");
await writeFile(modulePath, outputText);
const { buildXlsx } = await import(`file://${modulePath}`);

// Minimal ZIP reader for store-only archives: EOCD -> central directory -> local entries.
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, "EOCD found");
  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    assert.equal(view.getUint32(ptr, true), 0x02014b50, "central header signature");
    const method = view.getUint16(ptr + 10, true);
    const crc = view.getUint32(ptr + 16, true);
    const size = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, "local header signature");
    assert.equal(method, 0, "store method");
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = bytes.subarray(dataStart, dataStart + size);
    // CRC check
    let c = 0xffffffff;
    for (const b of data) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    assert.equal((c ^ 0xffffffff) >>> 0, crc, `CRC32 of ${name}`);
    entries.set(name, new TextDecoder().decode(data));
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

test("buildXlsx emits a structurally valid workbook with escaped strings and numeric cells", () => {
  const bytes = buildXlsx("线索", ["名称", "金额", "备注"], [
    ["示例企业科技", 1234.5, 'a"b<c>&d\'e'],
    ["空值", 0, ""],
  ]);
  const entries = readZip(bytes);
  assert.deepEqual([...entries.keys()].sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);
  const sheet = entries.get("xl/worksheets/sheet1.xml");
  assert.match(sheet, /<row r="1">/);
  assert.match(sheet, /<row r="3">/);
  assert.match(sheet, /<c r="A1" t="inlineStr"><is><t xml:space="preserve">名称<\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="B2"><v>1234\.5<\/v><\/c>/);
  assert.match(sheet, /<c r="B3"><v>0<\/v><\/c>/);
  assert.ok(sheet.includes("a&quot;b&lt;c&gt;&amp;d&apos;e"), "XML special chars escaped");
  assert.ok(!sheet.includes('a"b<c>'), "raw specials absent");
  const workbook = entries.get("xl/workbook.xml");
  assert.match(workbook, /name="线索"/);
  assert.match(entries.get("[Content_Types].xml"), /spreadsheetml\.sheet\.main\+xml/);
});

test("buildXlsx sanitizes sheet names and supports columns beyond Z", () => {
  const longName = "a[b]c*d?e/f\\g:h" + "x".repeat(40);
  const headers = Array.from({ length: 28 }, (_, i) => `H${i}`);
  const bytes = buildXlsx(longName, headers, [headers.map((_, i) => i)]);
  const entries = readZip(bytes);
  const workbook = entries.get("xl/workbook.xml");
  const nameMatch = workbook.match(/name="([^"]*)"/);
  assert.ok(nameMatch, "sheet name present");
  assert.ok(nameMatch[1].length <= 31, "sheet name <= 31 chars");
  assert.ok(!/[[\]:*?/\\]/.test(nameMatch[1]), "invalid chars removed");
  const sheet = entries.get("xl/worksheets/sheet1.xml");
  assert.match(sheet, /<c r="Z1"/);
  assert.match(sheet, /<c r="AA1"/);
  assert.match(sheet, /<c r="AB1"/);
  assert.match(sheet, /<c r="AB2"><v>27<\/v><\/c>/);
});

test("buildXlsx strips XML-invalid control characters and keeps empty exports valid", () => {
  const bytes = buildXlsx("跟进记录", ["内容"], [["bad\u0000\u0007chars\u000bkept"]]);
  const sheet = readZip(bytes).get("xl/worksheets/sheet1.xml");
  assert.ok(sheet.includes("badcharskept"), "control chars stripped");
  const empty = readZip(buildXlsx("订单", ["编号"], []));
  assert.match(empty.get("xl/worksheets/sheet1.xml"), /<row r="1">/);
});

await rm(tempDir, { force: true, recursive: true });