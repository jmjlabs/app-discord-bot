import { BotCommandRouter } from "./commands";
import { verifyDiscordEd25519Request } from "./ed25519";
import type { DiscordInteraction } from "./types";

export interface DiscordWebhookAppOptions {
  /** 64-hex-char Ed25519 Discord Application Public Key */
  publicKeyHex: string;
  bucketCapacity?: number;
  refillPerSec?: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export class DiscordBotWebhookApp {
  public readonly router: BotCommandRouter;
  private readonly publicKeyHex: string;

  constructor(opts: DiscordWebhookAppOptions) {
    this.publicKeyHex = opts.publicKeyHex;
    this.router = new BotCommandRouter({
      bucketCapacity: opts.bucketCapacity,
      refillPerSec: opts.refillPerSec,
    });
  }

  public async handleRequest(req: Request, nowMs = Date.now()): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    if (pathname === "/health" && method === "GET") {
      return jsonResponse({ status: "ok", timestamp: nowMs });
    }

    if (
      (pathname === "/" || pathname === "/styles.css" || pathname === "/client.js") &&
      method === "GET"
    ) {
      const asset = pathname === "/" ? "index.html" : pathname.slice(1);
      const file = Bun.file(`dist/site/${asset}`);
      if (await file.exists()) {
        const mime = asset.endsWith(".css")
          ? "text/css; charset=utf-8"
          : asset.endsWith(".js")
            ? "application/javascript; charset=utf-8"
            : "text/html; charset=utf-8";
        return new Response(file, { headers: { "Content-Type": mime } });
      }
    }

    if (pathname === "/api/interactions" && method === "POST") {
      const rawBody = await req.text();
      const sig = req.headers.get("x-signature-ed25519");
      const ts = req.headers.get("x-signature-timestamp");

      const verified = verifyDiscordEd25519Request({
        publicKeyHex: this.publicKeyHex,
        signatureHex: sig,
        timestampHeader: ts,
        rawBody,
        nowSec: Math.floor(nowMs / 1000),
      });

      if (!verified) {
        return new Response("Invalid request signature", { status: 401 });
      }

      let interaction: DiscordInteraction;
      try {
        interaction = JSON.parse(rawBody) as DiscordInteraction;
      } catch {
        return jsonResponse({ error: "Malformed JSON interaction" }, 400);
      }

      const responsePayload = this.router.handleInteraction(interaction, nowMs);
      return jsonResponse(responsePayload, 200);
    }

    return jsonResponse({ error: "Route not found" }, 404);
  }
}
