import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { DiscordBotWebhookApp } from "../src/app";
import { BotCommandRouter, evaluateSafeMathExpression } from "../src/commands";
import { InteractionResponseType, InteractionType, MessageFlags } from "../src/types";

function createTestKeyPair(): { publicKeyHex: string; signPayload: (ts: string, body: string) => string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  // Last 32 bytes of RFC 8410 Ed25519 SPKI DER are the raw public key bytes
  const publicKeyHex = Buffer.from(spkiDer).subarray(12).toString("hex");

  return {
    publicKeyHex,
    signPayload: (ts: string, body: string) =>
      sign(null, Buffer.from(ts + body, "utf8"), privateKey).toString("hex"),
  };
}

describe("Ed25519 Discord Webhook Signature Verification & PING Handshake", () => {
  test("verifies valid Ed25519 signatures (PONG=1) and rejects forged or timestamp-replayed webhooks (401)", async () => {
    const keys = createTestKeyPair();
    const app = new DiscordBotWebhookApp({ publicKeyHex: keys.publicKeyHex });

    const body = JSON.stringify({ id: "1", type: InteractionType.PING });
    const nowMs = 1_760_000_000_000;
    const ts = "1760000000";
    const validSig = keys.signPayload(ts, body);

    // 1. Valid Ed25519 signed PING -> 200 OK with { type: 1 } PONG
    const okRes = await app.handleRequest(
      new Request("http://bot.local/api/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Signature-Ed25519": validSig,
          "X-Signature-Timestamp": ts,
        },
        body,
      }),
      nowMs
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ type: InteractionResponseType.PONG });

    // 2. Tampered body with same signature -> 401 Unauthorized
    const tamperedRes = await app.handleRequest(
      new Request("http://bot.local/api/interactions", {
        method: "POST",
        headers: {
          "X-Signature-Ed25519": validSig,
          "X-Signature-Timestamp": ts,
        },
        body: JSON.stringify({ id: "2", type: InteractionType.PING }),
      }),
      nowMs
    );
    expect(tamperedRes.status).toBe(401);

    // 3. Replayed valid signature 15 minutes later (> 300s skew limit) -> 401 Unauthorized
    const replayRes = await app.handleRequest(
      new Request("http://bot.local/api/interactions", {
        method: "POST",
        headers: {
          "X-Signature-Ed25519": validSig,
          "X-Signature-Timestamp": ts,
        },
        body,
      }),
      nowMs + 900_000
    );
    expect(replayRes.status).toBe(401);
  });
});

describe("BotCommandRouter Slash Commands, Interactive Polls & Token-Bucket Limiter", () => {
  test("evaluates safe math expressions, deduplicates multi-user button poll votes, and enforces rate limits", () => {
    expect(evaluateSafeMathExpression("(2^10 - 24) / 5")).toBe(200);
    expect(() => evaluateSafeMathExpression("process.exit(1)")).toThrow();
    expect(() => evaluateSafeMathExpression("10 / 0")).toThrow(/Division by zero/);

    const router = new BotCommandRouter({ bucketCapacity: 4, refillPerSec: 1 });

    // 1. Create interactive poll with 3 choices
    const pollCreated = router.handleInteraction(
      {
        id: "i1",
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: "g1",
        user: { id: "u_alice", username: "alice" },
        data: {
          name: "poll",
          options: [
            { name: "question", value: "Runtime?" },
            { name: "choices", value: "Bun, Deno, Node" },
          ],
        },
      },
      1000
    );
    expect(pollCreated.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    const btn0Id = pollCreated.data?.components?.[0]?.components[0]?.custom_id!;
    const btn1Id = pollCreated.data?.components?.[0]?.components[1]?.custom_id!;
    expect(btn0Id).toBe("poll:p1:0");

    // 2. Alice votes option 0 ("Bun"), then switches vote to option 1 ("Deno") -> total unique voters stays 1!
    router.handleInteraction(
      {
        id: "i2",
        type: InteractionType.MESSAGE_COMPONENT,
        user: { id: "u_alice", username: "alice" },
        data: { custom_id: btn0Id },
      },
      1010
    );
    const switched = router.handleInteraction(
      {
        id: "i3",
        type: InteractionType.MESSAGE_COMPONENT,
        user: { id: "u_alice", username: "alice" },
        data: { custom_id: btn1Id },
      },
      1020
    );
    expect(switched.type).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(switched.data?.components?.[0]?.components[0]?.label).toBe("Bun (0)");
    expect(switched.data?.components?.[0]?.components[1]?.label).toBe("Deno (1)");

    // 3. Exhaust Alice's 4-token burst capacity (3 used above + 1 more = 4, 5th triggers ephemeral rate limit!)
    router.handleInteraction(
      { id: "i4", type: InteractionType.APPLICATION_COMMAND, user: { id: "u_alice", username: "alice" }, data: { name: "ping" } },
      1030
    );
    const limited = router.handleInteraction(
      { id: "i5", type: InteractionType.APPLICATION_COMMAND, user: { id: "u_alice", username: "alice" }, data: { name: "ping" } },
      1040
    );
    expect(limited.data?.flags).toBe(MessageFlags.EPHEMERAL);
    expect(limited.data?.content).toContain("Rate limit exceeded");
  });
});
