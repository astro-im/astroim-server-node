# `@astroim/server-sdk` — AstroIM Node.js & TypeScript Server SDK

Official zero-dependency Server OpenAPI SDK for integrating [AstroIM](https://astro-talk.org) into Node.js and TypeScript backends (Node.js `>= 18`).

## Features

- **Zero runtime dependencies**: Built on standard `fetch` and `node:crypto`.
- **Automatic HMAC-SHA256 authentication**: Generates `X-Astro-App-Key`, `X-Astro-Timestamp`, `X-Astro-Nonce`, and `X-Astro-Signature` automatically.
- **Safe `429` rate-limit backoff**: Retries `429` responses respecting `Retry-After` with freshly generated nonces to avoid replay rejection.
- **Full TypeScript types**: Includes complete `.d.ts` definitions for Users, Tokens, Devices, Groups, Messages, and Bans.
- **Secret leak protection**: Private `#serverSecret` field is hidden from `console.log`, `JSON.stringify`, and error messages.

## Quick Start

```ts
import { AstroServerClient } from "@astroim/server-sdk";

const astro = new AstroServerClient({
  baseUrl: process.env.ASTRO_API_BASE,
  appKey: process.env.ASTRO_APP_KEY,
  serverSecret: process.env.ASTRO_SERVER_SECRET
});

const user = await astro.users.create({
  accountId: "user_1001",
  password: "InitialPassword123",
  nickname: "Alice"
});

const token = await astro.users.issueToken(user.userId, { deviceId: "web" });

await astro.messages.send({
  senderUserId: "system_bot",
  targetId: user.userId,
  conversationType: "SINGLE",
  content: "Welcome to AstroIM!"
});
```

## License

MIT
