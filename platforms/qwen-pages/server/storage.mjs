// Pure helpers for platform object-storage archive intake (server-only, no deps).
// Bytes never pass through these helpers; they only build paths and unwrap the
// platform storage API envelope. QW_STORAGE_* secrets stay in server.mjs.

export class StorageApiError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// logical_path is relative inside the app's isolated storage space. Strip
// control characters, path separators and traversal sequences from filenames
// so a DB filename can never escape the source-archives/<id>/ prefix.
export function sanitizeArchiveFilename(name) {
  const safe = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\/\\]/g, "_")
    .replace(/\.\./g, "_")
    .trim()
    .slice(0, 180);
  return safe || "file";
}

export function archiveLogicalPath(id, filename) {
  return `source-archives/${Number(id)}/${sanitizeArchiveFilename(filename)}`;
}

// Every platform storage API response is wrapped as { code: "ok", data: {...} }.
// Return only data (safe to hand to the browser); throw StorageApiError with the
// machine-readable body.code otherwise. Never include secrets in errors.
export function unwrapStorageEnvelope(body, status) {
  const httpStatus = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502;
  if (!body || typeof body !== "object") throw new StorageApiError("storage_bad_response", httpStatus);
  if (body.code !== "ok") throw new StorageApiError(String(body.code ?? "storage_api_failed").slice(0, 64), httpStatus);
  if (!body.data || typeof body.data !== "object") throw new StorageApiError("storage_bad_response", httpStatus);
  return body.data;
}