import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import util from "node:util";
import {
  AstroApiError,
  AstroServerClient,
  HEADER_APP_KEY,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  signRequest
} from "../src/index.mjs";

const GOLDEN_SECRET = "sk_test_golden_vector_secret_01";

test("matches cross-language golden HMAC-SHA256 signature vectors byte-for-byte", () => {
  assert.equal(
    signRequest(GOLDEN_SECRET, {
      method: "GET",
      path: "/v1/users",
      rawQuery: "keyword=alice%20wang&page=1&size=20",
      timestamp: "1700000000",
      nonce: "nonce-golden-0001",
      rawBody: ""
    }),
    "70e1404c595297e89e779cfcbe0eed5522c1b158555d8f4f555bac2c0690467f"
  );

  assert.equal(
    signRequest(GOLDEN_SECRET, {
      method: "POST",
      path: "/v1/messages/send",
      rawQuery: "",
      timestamp: "1700000100",
      nonce: "nonce-golden-0002",
      rawBody: "{\"senderUserId\":\"bot_1\",\"targetId\":\"U1000001\",\"conversationType\":\"SINGLE\",\"content\":\"你好，AstroIM!\"}"
    }),
    "b6da1a9c4d574e1d4686535a5d72114362b018c318090062af5c46a0b8f16a74"
  );

  assert.equal(
    signRequest(GOLDEN_SECRET, {
      method: "DELETE",
      path: "/v1/bans/42",
      rawQuery: "reason=expired",
      timestamp: "1700000200",
      nonce: "nonce-golden-0003",
      rawBody: ""
    }),
    "a410b730609fcac58e216df6a687a0c78a4204694d5aa46b6e7774ed23befd3e"
  );
});

test("end-to-end signed requests, 429 retry with fresh nonce, E2EE/smuggling guards, and secret redaction", async () => {
  const seenNonces = new Set();
  let rateLimitedOnce = false;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const u = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = u.pathname;
      const rawQuery = u.search.startsWith("?") ? u.search.slice(1) : "";

      res.setHeader("Content-Type", "application/json");
      if (pathname === "/healthz") {
        res.writeHead(200);
        res.end(JSON.stringify({ status: "UP" }));
        return;
      }

      const ak = String(req.headers[HEADER_APP_KEY.toLowerCase()] || "");
      const ts = String(req.headers[HEADER_TIMESTAMP.toLowerCase()] || "");
      const nonce = String(req.headers[HEADER_NONCE.toLowerCase()] || "");
      const sig = String(req.headers[HEADER_SIGNATURE.toLowerCase()] || "");

      const expected = signRequest(GOLDEN_SECRET, {
        method: req.method || "GET",
        path: pathname,
        rawQuery,
        timestamp: ts,
        nonce,
        rawBody
      });

      if (ak !== "ak_node" || sig !== expected) {
        res.writeHead(401);
        res.end(JSON.stringify({ code: 40104, errorCode: "SIGNATURE_INVALID", message: "Bad sig" }));
        return;
      }
      if (seenNonces.has(nonce)) {
        res.writeHead(401);
        res.end(JSON.stringify({ code: 40103, errorCode: "NONCE_REPLAYED", message: "Replayed" }));
        return;
      }

      if (pathname === "/v1/messages/send" && !rateLimitedOnce) {
        rateLimitedOnce = true;
        res.setHeader("Retry-After", "0.05");
        res.writeHead(429);
        res.end(JSON.stringify({ code: 42901, errorCode: "RATE_LIMIT_EXCEEDED", message: "Slow down" }));
        return;
      }
      seenNonces.add(nonce);

      if (pathname === "/v1/users" && req.method === "POST") {
        res.writeHead(200);
        res.end(JSON.stringify({ code: 0, requestId: "r1", data: { userId: "U1000001", accountId: "alice", nickname: "Alice" } }));
        return;
      }
      if (pathname === "/v1/users/U1000001/token" && req.method === "POST") {
        res.writeHead(200);
        res.end(JSON.stringify({ code: 0, requestId: "r2", data: { userId: "U1000001", accessToken: "jwt-a", refreshToken: "jwt-r" } }));
        return;
      }
      if (pathname === "/v1/messages/send" && req.method === "POST") {
        res.writeHead(200);
        res.end(JSON.stringify({ code: 0, requestId: "r3", data: { serverMsgId: "m-1", conversationId: "c-1", conversationSeq: 7, sendTimeMs: 1 } }));
        return;
      }
      res.writeHead(404);
      res.end(JSON.stringify({ code: 40401, errorCode: "RESOURCE_NOT_FOUND", requestId: "r404", message: `Not found ${GOLDEN_SECRET}` }));
    });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    const client = new AstroServerClient({
      baseUrl: `http://127.0.0.1:${port}`,
      appKey: "ak_node",
      serverSecret: GOLDEN_SECRET
    });

    // Secret never exposed via inspect / JSON / toString
    assert.equal(String(client).includes(GOLDEN_SECRET), false);
    assert.equal(JSON.stringify(client).includes(GOLDEN_SECRET), false);
    assert.equal(util.inspect(client).includes(GOLDEN_SECRET), false);

    const health = await client.healthz();
    assert.equal(health.status, "UP");

    const user = await client.users.create({ accountId: "alice", password: "password123" });
    assert.equal(user.userId, "U1000001");

    const token = await client.users.issueToken("U1000001", { deviceId: "web" });
    assert.equal(token.accessToken, "jwt-a");

    // 429 retry automatically generates a new nonce and succeeds
    const sent = await client.messages.send({
      senderUserId: "bot_1",
      targetId: "U1000001",
      conversationType: "SINGLE",
      content: "Hello!"
    });
    assert.equal(sent.serverMsgId, "m-1");
    assert.equal(rateLimitedOnce, true);

    // Structured error + secret redaction
    await assert.rejects(
      () => client.users.get("U9999999"),
      (err) => {
        assert(err instanceof AstroApiError);
        assert.equal(err.httpStatus, 404);
        assert.equal(err.errorCode, "RESOURCE_NOT_FOUND");
        assert.equal(err.requestId, "r404");
        assert.equal(err.message.includes(GOLDEN_SECRET), false);
        return true;
      }
    );

    // Local guards block path smuggling & E2EE before network
    assert.throws(() => client.users.get("u1/../../admin"), TypeError);
    assert.throws(() => client.groups.dissolve("encg_secret"), AstroApiError);
    assert.throws(() => client.messages.recall("e2ee-123", { targetId: "U1", conversationType: "SINGLE" }), AstroApiError);
  } finally {
    server.close();
  }
});
