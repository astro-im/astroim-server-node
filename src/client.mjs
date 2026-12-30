import crypto from "node:crypto";
import {
  AstroApiError,
  HEADER_APP_KEY,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  signRequest,
  validateNonEncryptedGroupId,
  validateNonEncryptedMessageId,
  validateSafeId
} from "./signer.mjs";

const INSPECT_SYMBOL = Symbol.for("nodejs.util.inspect.custom");

export class AstroServerClient {
  #serverSecret;

  /**
   * @param {{
   *   baseUrl?: string,
   *   appKey?: string,
   *   serverSecret?: string,
   *   timeoutMs?: number,
   *   maxRetriesOn429?: number,
   *   maxRetryDelayMs?: number,
   *   fetchImpl?: typeof fetch
   * }} [options]
   */
  constructor(options = {}) {
    const baseUrl = (options.baseUrl ?? process.env.ASTRO_API_BASE ?? "").trim().replace(/\/+$/, "");
    const appKey = (options.appKey ?? process.env.ASTRO_APP_KEY ?? "").trim();
    const serverSecret = (options.serverSecret ?? process.env.ASTRO_SERVER_SECRET ?? "").trim();

    if (!baseUrl) {
      throw new TypeError("baseUrl (or ASTRO_API_BASE) is required");
    }
    if (!appKey) {
      throw new TypeError("appKey (or ASTRO_APP_KEY) is required");
    }
    if (!serverSecret) {
      throw new TypeError("serverSecret (or ASTRO_SERVER_SECRET) is required");
    }

    this.baseUrl = baseUrl;
    this.appKey = appKey;
    this.#serverSecret = serverSecret;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.maxRetriesOn429 = Math.max(0, options.maxRetriesOn429 ?? 2);
    this.maxRetryDelayMs = Math.max(50, options.maxRetryDelayMs ?? 5000);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;

    this.users = this.#buildUsersResource();
    this.bans = this.#buildBansResource();
    this.groups = this.#buildGroupsResource();
    this.messages = this.#buildMessagesResource();
  }

  toString() {
    return `AstroServerClient(baseUrl=${this.baseUrl}, appKey=${this.appKey}, serverSecret=***)`;
  }

  toJSON() {
    return { baseUrl: this.baseUrl, appKey: this.appKey, serverSecret: "***" };
  }

  [INSPECT_SYMBOL]() {
    return this.toString();
  }

  async healthz() {
    return this.#rawRequest({ method: "GET", path: "/healthz", authenticated: false, unwrapEnvelope: false });
  }

  async openApiSpec() {
    return this.#rawRequest({ method: "GET", path: "/v3/api-docs", authenticated: false, unwrapEnvelope: false });
  }

  #scrub(text) {
    let out = String(text ?? "");
    if (this.#serverSecret.length >= 4) {
      out = out.split(this.#serverSecret).join("[REDACTED]");
    }
    return out;
  }

  async #rawRequest({ method, path, query, body, authenticated = true, unwrapEnvelope = true }) {
    const upperMethod = method.toUpperCase();
    const params = new URLSearchParams();
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && String(v) !== "") {
          params.append(k, String(v));
        }
      }
    }
    const rawQuery = params.toString();
    const rawBody = body !== undefined ? JSON.stringify(body) : "";
    const url = `${this.baseUrl}${path}${rawQuery ? `?${rawQuery}` : ""}`;

    let attempt = 0;
    while (true) {
      /** @type {Record<string, string>} */
      const headers = { Accept: "application/json" };
      if (rawBody) {
        headers["Content-Type"] = "application/json";
      }
      if (authenticated) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const nonce = `sdk-${crypto.randomUUID()}`;
        const signature = signRequest(this.#serverSecret, {
          method: upperMethod,
          path,
          rawQuery,
          timestamp,
          nonce,
          rawBody
        });
        headers[HEADER_APP_KEY] = this.appKey;
        headers[HEADER_TIMESTAMP] = timestamp;
        headers[HEADER_NONCE] = nonce;
        headers[HEADER_SIGNATURE] = signature;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res;
      let text;
      try {
        res = await this.fetchImpl(url, {
          method: upperMethod,
          headers,
          body: rawBody || undefined,
          signal: controller.signal
        });
        text = await res.text();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new AstroApiError({
          httpStatus: 0,
          code: 50401,
          errorCode: "NETWORK_OR_TIMEOUT",
          message: `Request ${upperMethod} ${path} failed: ${this.#scrub(msg)}`
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 429 && attempt < this.maxRetriesOn429) {
        attempt++;
        const retryHeader = Number.parseFloat(res.headers.get("retry-after") || "1");
        const delayMs = Math.min(
          this.maxRetryDelayMs,
          Math.max(50, Number.isFinite(retryHeader) ? retryHeader * 1000 : 500)
        );
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      let payload;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        throw new AstroApiError({
          httpStatus: res.status,
          code: res.status,
          errorCode: "INVALID_JSON_RESPONSE",
          message: this.#scrub(text || `HTTP ${res.status}`)
        });
      }

      if (!unwrapEnvelope) {
        if (!res.ok) {
          throw new AstroApiError({
            httpStatus: res.status,
            code: payload.code ?? res.status,
            errorCode: payload.errorCode ?? null,
            message: this.#scrub(payload.message ?? `HTTP ${res.status}`),
            requestId: payload.requestId ?? res.headers.get("x-request-id")
          });
        }
        return payload;
      }

      if (!res.ok || (payload.code !== undefined && payload.code !== 0)) {
        throw new AstroApiError({
          httpStatus: res.status,
          code: payload.code ?? res.status,
          errorCode: payload.errorCode ?? null,
          message: this.#scrub(payload.message ?? `HTTP ${res.status}`),
          requestId: payload.requestId ?? res.headers.get("x-request-id")
        });
      }
      return payload.data;
    }
  }

  #buildUsersResource() {
    return {
      create: (req) => {
        const accountId = validateSafeId(req?.accountId, "accountId");
        return this.#rawRequest({ method: "POST", path: "/v1/users", body: { ...req, accountId } });
      },
      list: ({ keyword, page = 1, size = 20 } = {}) =>
        this.#rawRequest({ method: "GET", path: "/v1/users", query: { keyword, page, size } }),
      get: (userId) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({ method: "GET", path: `/v1/users/${encodeURIComponent(uid)}` });
      },
      updateProfile: (userId, req) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({ method: "PATCH", path: `/v1/users/${encodeURIComponent(uid)}`, body: req });
      },
      resetPassword: (userId, req) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/users/${encodeURIComponent(uid)}/password-reset`,
          body: req
        });
      },
      issueToken: (userId, req = {}) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/users/${encodeURIComponent(uid)}/token`,
          body: req
        });
      },
      refreshToken: (refreshToken) =>
        this.#rawRequest({ method: "POST", path: "/v1/users/token/refresh", body: { refreshToken } }),
      logout: (accessToken) =>
        this.#rawRequest({ method: "POST", path: "/v1/users/logout", body: { accessToken } }),
      listDevices: (userId) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({ method: "GET", path: `/v1/users/${encodeURIComponent(uid)}/devices` });
      },
      kickDevice: (userId, deviceId) => {
        const uid = validateSafeId(userId, "userId");
        const did = validateSafeId(deviceId, "deviceId");
        return this.#rawRequest({
          method: "DELETE",
          path: `/v1/users/${encodeURIComponent(uid)}/devices/${encodeURIComponent(did)}`
        });
      }
    };
  }

  #buildBansResource() {
    return {
      create: (req) => this.#rawRequest({ method: "POST", path: "/v1/bans", body: req }),
      list: ({ userId, page = 1, size = 20 } = {}) =>
        this.#rawRequest({ method: "GET", path: "/v1/bans", query: { userId, page, size } }),
      revoke: (banId, reason) => {
        const bid = validateSafeId(banId, "banId");
        return this.#rawRequest({
          method: "DELETE",
          path: `/v1/bans/${encodeURIComponent(bid)}`,
          query: { reason }
        });
      },
      muteUser: (userId, req) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/users/${encodeURIComponent(uid)}/mute`,
          body: req
        });
      },
      unmuteUser: (userId, { reason, operatorId } = {}) => {
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "DELETE",
          path: `/v1/users/${encodeURIComponent(uid)}/mute`,
          query: { reason, operatorId }
        });
      }
    };
  }

  #buildGroupsResource() {
    return {
      create: (req) => {
        const ownerUserId = validateSafeId(req?.ownerUserId, "ownerUserId");
        const customGroupId = req?.customGroupId
          ? validateNonEncryptedGroupId(req.customGroupId, "customGroupId")
          : undefined;
        return this.#rawRequest({
          method: "POST",
          path: "/v1/groups",
          body: { ...req, ownerUserId, customGroupId }
        });
      },
      list: ({ keyword, page = 1, size = 20 } = {}) =>
        this.#rawRequest({ method: "GET", path: "/v1/groups", query: { keyword, page, size } }),
      get: (groupId) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({ method: "GET", path: `/v1/groups/${encodeURIComponent(gid)}` });
      },
      update: (groupId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({ method: "PATCH", path: `/v1/groups/${encodeURIComponent(gid)}`, body: req });
      },
      dissolve: (groupId, reason) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({
          method: "DELETE",
          path: `/v1/groups/${encodeURIComponent(gid)}`,
          query: { reason }
        });
      },
      listMembers: (groupId, { page = 1, size = 20 } = {}) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({
          method: "GET",
          path: `/v1/groups/${encodeURIComponent(gid)}/members`,
          query: { page, size }
        });
      },
      addMembers: (groupId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({
          method: "POST",
          path: `/v1/groups/${encodeURIComponent(gid)}/members`,
          body: req
        });
      },
      removeMember: (groupId, userId, reason) => {
        const gid = validateNonEncryptedGroupId(groupId);
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "DELETE",
          path: `/v1/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(uid)}`,
          query: { reason }
        });
      },
      muteAll: (groupId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        return this.#rawRequest({
          method: "POST",
          path: `/v1/groups/${encodeURIComponent(gid)}/mute-all`,
          body: req
        });
      },
      muteMember: (groupId, userId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(uid)}/mute`,
          body: req
        });
      },
      transferOwner: (groupId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        const newOwnerUserId = validateSafeId(req?.newOwnerUserId, "newOwnerUserId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/groups/${encodeURIComponent(gid)}/transfer-owner`,
          body: { ...req, newOwnerUserId }
        });
      },
      setMemberRole: (groupId, userId, req) => {
        const gid = validateNonEncryptedGroupId(groupId);
        const uid = validateSafeId(userId, "userId");
        return this.#rawRequest({
          method: "PUT",
          path: `/v1/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(uid)}/role`,
          body: req
        });
      }
    };
  }

  #buildMessagesResource() {
    return {
      send: (req) => {
        const senderUserId = validateSafeId(req?.senderUserId, "senderUserId");
        const isGroup = String(req?.conversationType || "").toUpperCase() === "GROUP";
        const targetId = isGroup
          ? validateNonEncryptedGroupId(req?.targetId, "targetId")
          : validateSafeId(req?.targetId, "targetId");
        return this.#rawRequest({
          method: "POST",
          path: "/v1/messages/send",
          body: { ...req, senderUserId, targetId }
        });
      },
      recall: (messageId, req) => {
        const mid = validateNonEncryptedMessageId(messageId);
        const isGroup = String(req?.conversationType || "").toUpperCase() === "GROUP";
        const targetId = isGroup
          ? validateNonEncryptedGroupId(req?.targetId, "targetId")
          : validateSafeId(req?.targetId, "targetId");
        return this.#rawRequest({
          method: "POST",
          path: `/v1/messages/${encodeURIComponent(mid)}/recall`,
          body: { ...req, targetId }
        });
      }
    };
  }
}
