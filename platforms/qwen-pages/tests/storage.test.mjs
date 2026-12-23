import assert from "node:assert/strict";
import test from "node:test";
import { archiveLogicalPath, sanitizeArchiveFilename, unwrapStorageEnvelope, StorageApiError } from "../server/storage.mjs";

test("sanitizeArchiveFilename keeps CJK/spaces/parens, strips separators and traversal", () => {
  assert.equal(sanitizeArchiveFilename("销售合同档案 (1).xlsx"), "销售合同档案 (1).xlsx");
  assert.equal(sanitizeArchiveFilename("本年开票列表查询 (1).xlsx"), "本年开票列表查询 (1).xlsx");
  assert.equal(sanitizeArchiveFilename("../../etc/passwd"), "____etc_passwd");
  assert.equal(sanitizeArchiveFilename("a/b\\c.xlsx"), "a_b_c.xlsx");
  assert.equal(sanitizeArchiveFilename("bad\u0000name\u001f.xlsx"), "badname.xlsx");
  assert.equal(sanitizeArchiveFilename("   "), "file");
  assert.equal(sanitizeArchiveFilename(""), "file");
  assert.equal(sanitizeArchiveFilename("x".repeat(300)).length, 180);
});

test("archiveLogicalPath stays inside the per-archive prefix", () => {
  assert.equal(archiveLogicalPath(7, "客商信息.xlsx"), "source-archives/7/客商信息.xlsx");
  const p = archiveLogicalPath(3, "../escape.xlsx");
  assert.ok(p.startsWith("source-archives/3/"));
  assert.ok(!p.includes(".."));
});

test("unwrapStorageEnvelope returns data only and never leaks the envelope", () => {
  const data = { method: "PUT", url: "https://oss.example/x", headers: { "x-cb": "1" }, expiration: 123 };
  assert.deepEqual(unwrapStorageEnvelope({ code: "ok", data }, 200), data);
});

test("unwrapStorageEnvelope throws StorageApiError with body.code and upstream status", () => {
  for (const [body, status, code, wantStatus] of [
    [{ code: "storage-file-not-found" }, 404, "storage-file-not-found", 404],
    [{ code: "storage-upload-forbidden" }, 403, "storage-upload-forbidden", 403],
    [{ code: "rate-limited" }, 429, "rate-limited", 429],
    [{ code: "storage-disabled" }, 503, "storage-disabled", 503],
    [null, 200, "storage_bad_response", 502],
    [{ code: "ok" }, 200, "storage_bad_response", 502],
    [{ code: "ok", data: null }, 200, "storage_bad_response", 502],
  ]) {
    assert.throws(() => unwrapStorageEnvelope(body, status), (e) => {
      assert.ok(e instanceof StorageApiError);
      assert.equal(e.code, code);
      assert.equal(e.status, wantStatus);
      return true;
    });
  }
});