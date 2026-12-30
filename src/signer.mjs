import crypto from "node:crypto";

export const HEADER_APP_KEY = "X-Astro-App-Key";
export const HEADER_TIMESTAMP = "X-Astro-Timestamp";
export const HEADER_NONCE = "X-Astro-Nonce";
export const HEADER_SIGNATURE = "X-Astro-Signature";

export class AstroApiError extends Error {
  /**
   * @param {{
   *   httpStatus: number,
   *   code: number,
   *   errorCode?: string | null,
   *   message: string,
   *   requestId?: string | null
   * }} opts
   */
  constructor(opts) {
    super(opts.message);
    this.name = "AstroApiError";
    this.httpStatus = opts.httpStatus;
    this.code = opts.code;
    this.errorCode = opts.errorCode ?? null;
    this.requestId = opts.requestId ?? null;
  }
}

export function sha256Hex(body) {
  const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body ?? []);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function buildCanonicalString({ method, path, rawQuery = "", timestamp, nonce, rawBody = "" }) {
  return [
    String(method || "").trim().toUpperCase(),
    String(path || "/").trim(),
    rawQuery ? String(rawQuery) : "",
    String(timestamp),
    String(nonce),
    sha256Hex(rawBody)
  ].join("\n");
}

export function signRequest(serverSecret, params) {
  if (!serverSecret || typeof serverSecret !== "string") {
    throw new TypeError("serverSecret is required");
  }
  const canonical = buildCanonicalString(params);
  return crypto.createHmac("sha256", Buffer.from(serverSecret, "utf8"))
    .update(canonical, "utf8")
    .digest("hex");
}

export function validateSafeId(value, fieldName) {
  if (value === undefined || value === null) {
    throw new TypeError(`${fieldName} is required`);
  }
  const trimmed = String(value).trim();
  if (!trimmed) {
    throw new TypeError(`${fieldName} cannot be empty`);
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    const ch = trimmed[i];
    if (
      code <= 0x1f ||
      code === 0x7f ||
      ch === "/" ||
      ch === "\\" ||
      ch === "+" ||
      ch === "#" ||
      ch === "?" ||
      ch === "%" ||
      /\s/.test(ch)
    ) {
      throw new TypeError(`${fieldName} contains illegal route character`);
    }
  }
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) {
    throw new TypeError(`${fieldName} contains illegal path segment`);
  }
  return trimmed;
}

export function validateNonEncryptedGroupId(groupId, fieldName = "groupId") {
  const safe = validateSafeId(groupId, fieldName);
  if (safe.startsWith("encg_")) {
    throw new AstroApiError({
      httpStatus: 400,
      code: 40003,
      errorCode: "E2EE_OPERATION_FORBIDDEN",
      message: "End-to-end encrypted groups (encg_*) cannot be operated via Server OpenAPI"
    });
  }
  return safe;
}

export function validateNonEncryptedMessageId(messageId, fieldName = "messageId") {
  const safe = validateSafeId(messageId, fieldName);
  if (safe.startsWith("e2ee-") || safe.startsWith("e2eeg-")) {
    throw new AstroApiError({
      httpStatus: 400,
      code: 40003,
      errorCode: "E2EE_OPERATION_FORBIDDEN",
      message: "End-to-end encrypted messages cannot be recalled via Server OpenAPI"
    });
  }
  return safe;
}
