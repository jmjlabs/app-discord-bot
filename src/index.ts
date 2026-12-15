import { generateKeyPairSync } from "node:crypto";
import { DiscordBotWebhookApp } from "./app";

const port = Number.parseInt(process.env.PORT ?? "3005", 10) || 3005;

let publicKeyHex = process.env.DISCORD_PUBLIC_KEY ?? "";
if (!publicKeyHex) {
  // Generate ephemeral Ed25519 dev keypair if DISCORD_PUBLIC_KEY env var is unset
  const { publicKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ type: "spki", format: "der" });
  publicKeyHex = Buffer.from(der).subarray(12).toString("hex");
  console.log(`Generated ephemeral dev DISCORD_PUBLIC_KEY=${publicKeyHex}`);
}

const app = new DiscordBotWebhookApp({ publicKeyHex });

const server = Bun.serve({
  port,
  fetch: (req) => app.handleRequest(req),
});

console.log(`app-discord-bot interactions endpoint listening on http://localhost:${server.port}/api/interactions`);
