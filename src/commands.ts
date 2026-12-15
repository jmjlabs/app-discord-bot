import {
  type DiscordInteraction,
  type DiscordInteractionResponse,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
} from "./types";

interface PollState {
  id: string;
  question: string;
  options: string[];
  votesByUser: Map<string, number>;
}

interface TokenBucket {
  tokens: number;
  lastRefillMs: number;
}

/**
 * Safe recursive-descent arithmetic evaluator for `/calc` (`+`, `-`, `*`, `/`, `%`, `^`, parentheses)
 * — zero `eval()` or `Function()` code-injection surface.
 */
export function evaluateSafeMathExpression(expr: string): number {
  const tokens = expr.match(/\d+(?:\.\d+)?|[()+\-*/%^]/g);
  if (!tokens || tokens.join("") !== expr.replace(/\s+/g, "")) {
    throw new Error("Unsupported characters in arithmetic expression");
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAddSub(): number {
    let val = parseMulDiv();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const rhs = parseMulDiv();
      val = op === "+" ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseMulDiv(): number {
    let val = parseUnary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const rhs = parseUnary();
      if ((op === "/" || op === "%") && rhs === 0) {
        throw new Error("Division by zero");
      }
      if (op === "*") val *= rhs;
      else if (op === "/") val /= rhs;
      else val %= rhs;
    }
    return val;
  }

  function parseUnary(): number {
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (peek() === "^") {
      consume();
      return Math.pow(base, parseUnary());
    }
    return base;
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of expression");
    if (tok === "(") {
      consume();
      const inner = parseAddSub();
      if (consume() !== ")") throw new Error("Unclosed parenthesis");
      return inner;
    }
    consume();
    const num = Number(tok);
    if (!Number.isFinite(num)) throw new Error(`Invalid number '${tok}'`);
    return num;
  }

  const res = parseAddSub();
  if (pos !== tokens.length) {
    throw new Error(`Unexpected trailing token '${tokens[pos]}'`);
  }
  return Number(res.toFixed(8));
}

/**
 * Isomorphic Discord Interaction Router executing PING handshakes, 5 built-in slash commands
 * (`/ping`, `/calc`, `/roll`, `/kv`, `/poll`), live button poll voting, and per-user token-bucket rate limiting.
 */
export class BotCommandRouter {
  private readonly kvByGuild = new Map<string, Map<string, string>>();
  private readonly polls = new Map<string, PollState>();
  private readonly rateBuckets = new Map<string, TokenBucket>();
  private readonly bucketCapacity: number;
  private readonly refillPerSec: number;
  private pollSeq = 1;

  constructor(opts: { bucketCapacity?: number; refillPerSec?: number } = {}) {
    this.bucketCapacity = opts.bucketCapacity ?? 8;
    this.refillPerSec = opts.refillPerSec ?? 1;
  }

  private consumeRateLimit(userId: string, nowMs: number): boolean {
    let bucket = this.rateBuckets.get(userId);
    if (!bucket) {
      bucket = { tokens: this.bucketCapacity, lastRefillMs: nowMs };
      this.rateBuckets.set(userId, bucket);
    } else {
      const elapsedSec = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
      bucket.tokens = Math.min(
        this.bucketCapacity,
        bucket.tokens + elapsedSec * this.refillPerSec
      );
      bucket.lastRefillMs = nowMs;
    }

    if (bucket.tokens < 1) {
      return false;
    }
    bucket.tokens -= 1;
    return true;
  }

  public handleInteraction(
    interaction: DiscordInteraction,
    nowMs = Date.now(),
    rng: () => number = Math.random
  ): DiscordInteractionResponse {
    // 1. Discord Endpoint Verification Handshake: PING (1) -> PONG (1)
    if (interaction.type === InteractionType.PING) {
      return { type: InteractionResponseType.PONG };
    }

    const user = interaction.member?.user ?? interaction.user ?? { id: "anon", username: "Guest" };
    const guildId = interaction.guild_id ?? "global";

    if (!this.consumeRateLimit(user.id, nowMs)) {
      return {
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          content: `Rate limit exceeded for @${user.username}. Please wait a moment before sending more commands.`,
          flags: MessageFlags.EPHEMERAL,
        },
      };
    }

    // 2. Interactive Button Component Click (`poll:<pollId>:<optionIdx>`)
    if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
      const customId = interaction.data?.custom_id ?? "";
      if (customId.startsWith("poll:")) {
        const [, pollId, optStr] = customId.split(":");
        const poll = pollId ? this.polls.get(pollId) : undefined;
        const optIdx = Number.parseInt(optStr ?? "", 10);
        if (!poll || Number.isNaN(optIdx) || optIdx < 0 || optIdx >= poll.options.length) {
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: { content: "Poll has expired or is invalid.", flags: MessageFlags.EPHEMERAL },
          };
        }

        poll.votesByUser.set(user.id, optIdx);
        return this.renderPollResponse(poll, InteractionResponseType.UPDATE_MESSAGE);
      }
    }

    // 3. Slash Commands (`APPLICATION_COMMAND`)
    const cmdName = (interaction.data?.name ?? "").toLowerCase();
    const opts = new Map<string, string | number | boolean>();
    for (const o of interaction.data?.options ?? []) {
      opts.set(o.name, o.value);
    }

    switch (cmdName) {
      case "ping":
        return {
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            embeds: [
              {
                title: "Pong · Telemetry Active",
                description: `Gateway ack for **@${user.username}** at \`${new Date(nowMs).toISOString()}\`.`,
                color: 0x1b634b,
              },
            ],
          },
        };

      case "calc": {
        const expr = String(opts.get("expression") ?? "").trim();
        try {
          const result = evaluateSafeMathExpression(expr);
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: { content: `\`${expr}\` = **${result}**` },
          };
        } catch (err) {
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `Math error: ${err instanceof Error ? err.message : "Invalid syntax"}`,
              flags: MessageFlags.EPHEMERAL,
            },
          };
        }
      }

      case "roll": {
        const notation = String(opts.get("dice") ?? "1d20").trim().toLowerCase();
        const match = /^(\d{1,2})d(\d{1,3})$/.exec(notation);
        if (!match) {
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: "Invalid dice notation; expected NdM (e.g., `2d6`, `1d20`).",
              flags: MessageFlags.EPHEMERAL,
            },
          };
        }
        const count = Math.max(1, Math.min(20, Number(match[1])));
        const sides = Math.max(2, Math.min(100, Number(match[2])));
        const rolls: number[] = [];
        for (let i = 0; i < count; i++) {
          rolls.push(Math.floor(rng() * sides) + 1);
        }
        const sum = rolls.reduce((a, b) => a + b, 0);
        return {
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: `🎲 **${notation}** -> [${rolls.join(", ")}] = **${sum}**`,
          },
        };
      }

      case "kv": {
        const action = String(opts.get("action") ?? "list").toLowerCase();
        const key = String(opts.get("key") ?? "").trim();
        const value = String(opts.get("value") ?? "");
        let store = this.kvByGuild.get(guildId);
        if (!store) {
          store = new Map();
          this.kvByGuild.set(guildId, store);
        }

        if (action === "set" && key) {
          store.set(key, value);
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: { content: `Stored \`${key}\` = \`${value}\` in guild \`${guildId}\`.` },
          };
        }
        if (action === "get" && key) {
          const v = store.get(key);
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: v !== undefined ? `\`${key}\` => \`${v}\`` : `Key \`${key}\` not found.`,
            },
          };
        }
        if (action === "del" && key) {
          const existed = store.delete(key);
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: { content: existed ? `Deleted \`${key}\`.` : `Key \`${key}\` did not exist.` },
          };
        }

        const entries = Array.from(store.entries());
        return {
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content:
              entries.length === 0
                ? "Guild KV store is empty."
                : entries.map(([k, v]) => `• \`${k}\`: \`${v}\``).join("\n"),
          },
        };
      }

      case "poll": {
        const question = String(opts.get("question") ?? "Architecture Poll").trim();
        const rawChoices = String(opts.get("choices") ?? "Rust, Go, TypeScript");
        const choices = rawChoices
          .split(",")
          .map((c) => c.trim())
          .filter((c) => c.length > 0)
          .slice(0, 5);

        if (choices.length < 2) {
          return {
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: "Provide at least 2 comma-separated choices for `/poll`.",
              flags: MessageFlags.EPHEMERAL,
            },
          };
        }

        const id = `p${this.pollSeq++}`;
        const poll: PollState = {
          id,
          question,
          options: choices,
          votesByUser: new Map(),
        };
        this.polls.set(id, poll);
        return this.renderPollResponse(poll, InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
      }

      default:
        return {
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: `Unknown slash command \`/${cmdName}\`. Supported: \`/ping\`, \`/calc\`, \`/roll\`, \`/kv\`, \`/poll\`.`,
            flags: MessageFlags.EPHEMERAL,
          },
        };
    }
  }

  private renderPollResponse(
    poll: PollState,
    responseType: 4 | 7
  ): DiscordInteractionResponse {
    const counts = new Array<number>(poll.options.length).fill(0);
    for (const choiceIdx of poll.votesByUser.values()) {
      counts[choiceIdx] = (counts[choiceIdx] ?? 0) + 1;
    }
    const total = poll.votesByUser.size;

    const fields = poll.options.map((label, idx) => {
      const cnt = counts[idx] ?? 0;
      const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
      const bars = "█".repeat(Math.round(pct / 10)) + "░".repeat(10 - Math.round(pct / 10));
      return {
        name: `${idx + 1}. ${label}`,
        value: `\`${bars}\` **${cnt}** (${pct}%)`,
        inline: false,
      };
    });

    return {
      type: responseType,
      data: {
        embeds: [
          {
            title: `📊 ${poll.question}`,
            description: `Total unique voters: **${total}** (click a button below to cast or switch your vote)`,
            color: 0x1b634b,
            fields,
          },
        ],
        components: [
          {
            type: 1,
            components: poll.options.map((label, idx) => ({
              type: 2,
              style: 1,
              label: `${label} (${counts[idx]})`,
              custom_id: `poll:${poll.id}:${idx}`,
            })),
          },
        ],
      },
    };
  }
}
