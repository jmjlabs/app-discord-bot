# app-discord-bot

Discord Interactions API v10 HTTP webhook server and slash-command bot engine built with strict TypeScript and `Bun.serve`, featuring native RFC 8410 **Ed25519** cryptographic request signature & replay-skew verification, interactive message-component button polls, a zero-`eval` recursive-descent `/calc` solver, guild-scoped `/kv` storage, per-user token-bucket rate limiting, and a Universal GitHub Pages **Interactive Discord Guild Simulator**.

Live Demo (Interactive Slash-Command & Poll Guild Simulator): `https://jmjlabs.github.io/app-discord-bot/`

---

## System Intention & Functional Specification

The engineering goal of `app-discord-bot` is to implement Discord's modern serverless-friendly **HTTP Interactions Webhook** protocol (`POST /api/interactions`) without third-party gateway bloat (`discord.js`), while compiling the exact same `BotCommandRouter` into a static browser guild simulator:

1. **Ed25519 Signature & Timestamp Replay Guard (`src/ed25519.ts`):** Validates `X-Signature-Ed25519` and `X-Signature-Timestamp` headers over `timestamp + rawBody` using ASN.1 DER SubjectPublicKeyInfo (`302a300506032b6570032100`) wrapping and rejects forged or stale (`> 300s` clock skew) payloads with `401 Unauthorized` (required by Discord's automated endpoint security validator).
2. **Protocol Handshake & Built-In Slash Commands (`type: 1` & `type: 2`):** Answers `PING` (`type: 1`) with `PONG` (`{ type: 1 }`), and executes `/ping`, `/calc <expr>` (recursive-descent math parser), `/roll <NdM>` (dice parser), `/kv <set|get|del|list>` (guild-isolated key-value store), and `/poll <question> | <choices>`.
3. **Stateful Button Component Interactions (`type: 3` $	o$ `UPDATE_MESSAGE: 7`):** Renders interactive Discord ActionRow buttons (`poll:<id>:<choiceIdx>`) that deduplicate votes per `user.id`, allowing guild members to switch votes dynamically while updating live ASCII progress bars in place.
4. **Per-User Token-Bucket Rate Limiter & Ephemeral Error Isolation:** Throttles command floods per `user.id` and marks validation/rate-limit notices with `MessageFlags.EPHEMERAL (64)` so error responses never spam shared guild channels.

---

## Architecture & Data Flow

```text
+-----------------------------------+    +-----------------------------------+
|  Discord API v10 Webhook Ingress  |    |   GitHub Pages Guild Simulator    |
|  POST /api/interactions           |    |   (Actor Switcher + Button UI)    |
+-----------------+-----------------+    +-----------------+-----------------+
                  |                                        |
                  v                                        |
+-----------------------------------+                      |
|  Ed25519 Signature & Skew Guard   |                      |
| - SPKI DER wrap + crypto.verify() |                      |
| - |now - timestamp| <= 300s check |                      |
+-----------------+-----------------+                      |
                  | Verified JSON                          | Direct In-Memory
                  +-------------------+--------------------+
                                      |
                                      v
+----------------------------------------------------------------------------+
|                    BotCommandRouter (Isomorphic Core)                      |
|  - PING (1) -> PONG (1)                                                    |
|  - Per-user Token Bucket Rate Limiter -> Ephemeral (flags: 64) guard       |
|  - Slash Commands: /ping, /calc (AST), /roll, /kv (Guild-Scoped), /poll    |
|  - Component Clicks (3) -> Vote Deduplication -> UPDATE_MESSAGE (7)        |
+----------------------------------------------------------------------------+
```

---

## Module Responsibilities

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Discord v10 Types** | `src/types.ts` | Official Discord Interaction/Response opcodes (`1`, `2`, `3`, `4`, `7`), `MessageFlags.EPHEMERAL`, Embeds, and ActionRow Buttons. |
| **Ed25519 Verifier** | `src/ed25519.ts` | Zero-dependency RFC 8410 SPKI DER public-key wrapper, `node:crypto` `verify(null, ...)` check, and 5-minute replay guard. |
| **Command & Poll Router** | `src/commands.ts` | Isomorphic interaction dispatcher, recursive-descent `/calc` parser, deduplicated button poll engine, guild `/kv`, and token bucket. |
| **Webhook HTTP App** | `src/app.ts`, `src/index.ts` | `Bun.serve` HTTP router enforcing raw-body signature verification before JSON parsing. |
| **Pages Guild Simulator** | `src/client.ts`, `public/*` | Multi-actor Discord channel UI rendering rich embeds, ephemeral notices, and clickable live poll buttons on GitHub Pages. |

---

## Design Decisions & Trade-offs

1. **HTTP Interactions Webhook Architecture vs. Persistent Gateway WebSocket Shards**
   - *Decision:* Implement Discord's outgoing HTTP Interactions model (`POST /api/interactions`) rather than holding open a `wss://gateway.discord.gg` heartbeat connection.
   - *Trade-off:* Eliminates idle memory/heartbeat overhead, scales horizontally behind standard HTTP load balancers, and returns interaction responses directly in the HTTP `200 OK` body in `< 1 ms`.
2. **ASN.1 SPKI DER Wrapping Over `node:crypto` vs. External `tweetnacl` Dependency**
   - *Decision:* Prepend the fixed 12-byte RFC 8410 Ed25519 SPKI header (`302a300506032b6570032100`) to Discord's 32-byte raw public key and verify signatures via native OpenSSL/BoringSSL `crypto.verify`.
   - *Trade-off:* Zero npm dependencies and hardware-accelerated C/assembly Ed25519 verification.

---

## Time & Space Complexity

| Operation | Time Complexity | Space Complexity | Notes |
| :--- | :---: | :---: | :--- |
| Ed25519 Signature Verify | $O(B)$ | $O(B)$ | Single SHA-512 + Curve25519 point check over $B$ body bytes. |
| Token-Bucket Rate Check | $O(1)$ | $O(U)$ | Constant-time refill math per active user $U$. |
| `/calc` Expression Eval | $O(L)$ | $O(D)$ | Recursive descent over $L$ tokens, parenthesis depth $D$. |
| Poll Button Vote Update | $O(V + C)$ | $O(V)$ | $V =$ unique voters in poll, $C \le 5$ choices. |

---

## Edge Cases Handled

- **Signature Verification on Parsed/Re-Serialized JSON:** Discord signs the *exact* raw HTTP payload bytes (`timestamp + rawBody`); `handleRequest` reads `await req.text()` and verifies the Ed25519 signature *before* `JSON.parse`, preventing whitespace differences from invalidating authentic requests.
- **Replay Attacks With Captured Valid Signatures:** Enforces `|nowSec - timestamp| <= 300s` so intercepted webhook payloads cannot be replayed indefinitely.
- **Code Injection in `/calc`:** Uses a strict arithmetic tokenizer + recursive-descent parser rather than `eval()` or `new Function()`, neutralizing arbitrary JS execution attempts.
- **Double-Voting on Interactive Polls:** Stores votes in `Map<userId, optionIndex>` so clicking a second button cleanly moves the user's vote rather than inflating vote totals.

---

## Usage & Verification Commands

```bash
# Install dependencies
bun install

# Typecheck & lint strict TypeScript
make lint

# Run Ed25519 cryptographic signature, replay, math, poll, and rate-limit tests
make test

# Build Bun webhook server (./dist/server) & GitHub Pages Guild Simulator (./dist/site)
make build

# Run webhook server locally on http://localhost:3005
make dev
```

---

## Key Engineering Learnings

- **Discord Security Checks Require Deliberate `401` Testing:** When registering an Interactions Endpoint URL in the Discord Developer Portal, Discord sends *both* a signed `PING` (expecting `200` `{ "type": 1 }`) and an intentionally invalid-signature probe (expecting `401`); failing either check blocks registration.
- **Isomorphic Routers Make Headless Bots Portfolio-Demonstrable:** Keeping `BotCommandRouter` free of `node:crypto` lets visitors on static GitHub Pages switch simulated `@users`, cast competing poll votes, and trigger ephemeral rate-limit responses right in the browser.

---

## License

MIT License © 2026 Jinto Josan / jmjlabs
