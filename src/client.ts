import { BotCommandRouter } from "./commands";
import {
  type DiscordInteraction,
  type DiscordInteractionResponse,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  type SlashOption,
} from "./types";

interface RenderedMessage {
  id: string;
  actor: string;
  commandText: string;
  response: DiscordInteractionResponse;
}

function parseCliLineToInteraction(
  rawLine: string,
  user: { id: string; username: string },
  seq: number
): DiscordInteraction {
  const trimmed = rawLine.trim().replace(/^\//, "");
  const spaceIdx = trimmed.indexOf(" ");
  const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();

  const options: SlashOption[] = [];
  if (cmd === "calc") {
    options.push({ name: "expression", value: rest || "0" });
  } else if (cmd === "roll") {
    options.push({ name: "dice", value: rest || "1d20" });
  } else if (cmd === "poll") {
    const [q, choices] = rest.split("|");
    options.push({ name: "question", value: (q ?? "Team Poll").trim() });
    options.push({ name: "choices", value: (choices ?? "Yes, No").trim() });
  } else if (cmd === "kv") {
    const parts = rest.split(/\s+/);
    options.push({ name: "action", value: parts[0] || "list" });
    if (parts[1]) options.push({ name: "key", value: parts[1] });
    if (parts.length > 2) options.push({ name: "value", value: parts.slice(2).join(" ") });
  }

  return {
    id: `int_${seq}`,
    type: InteractionType.APPLICATION_COMMAND,
    guild_id: "jmjlabs-guild",
    member: { user },
    data: { name: cmd, options },
  };
}

function formatMdLite(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br/>");
}

function bootstrap(): void {
  const router = new BotCommandRouter();
  const messages: RenderedMessage[] = [];
  let seq = 1;

  const userSelect = document.getElementById("user-select") as HTMLSelectElement | null;
  const presetBtns = document.getElementById("preset-btns");
  const feed = document.getElementById("message-feed");
  const form = document.getElementById("slash-form") as HTMLFormElement | null;
  const input = document.getElementById("slash-input") as HTMLInputElement | null;

  const currentUser = (): { id: string; username: string } => {
    const [id, username] = (userSelect?.value ?? "u_jinto|jinto").split("|");
    return { id: id!, username: username! };
  };

  const renderFeed = (): void => {
    if (!feed) return;
    feed.innerHTML = messages
      .map((m) => {
        const d = m.response.data;
        const isEphemeral = ((d?.flags ?? 0) & MessageFlags.EPHEMERAL) !== 0;
        const contentHtml = d?.content ? `<div>${formatMdLite(d.content)}</div>` : "";
        const embedsHtml = (d?.embeds ?? [])
          .map(
            (emb) => `<div class="embed-box">
              <div class="embed-title">${formatMdLite(emb.title)}</div>
              <div style="font-size:0.84rem">${formatMdLite(emb.description)}</div>
              ${(emb.fields ?? [])
                .map(
                  (f) => `<div class="embed-field"><strong>${formatMdLite(f.name)}</strong><br/>${formatMdLite(f.value)}</div>`
                )
                .join("")}
            </div>`
          )
          .join("");

        const compsHtml = (d?.components ?? [])
          .map(
            (row) => `<div class="btn-row">${row.components
              .map(
                (btn) =>
                  `<button type="button" class="comp-btn" data-msg-id="${m.id}" data-custom-id="${btn.custom_id}">${btn.label.replace(/</g, "&lt;")}</button>`
              )
              .join("")}</div>`
          )
          .join("");

        return `<article class="msg-card ${isEphemeral ? "msg-ephemeral" : ""}">
          <div class="msg-meta">@${m.actor} invoked <code>${m.commandText.replace(/</g, "&lt;")}</code>${isEphemeral ? " · (Ephemeral — visible only to caller)" : ""}</div>
          ${contentHtml}
          ${embedsHtml}
          ${compsHtml}
        </article>`;
      })
      .join("");
    feed.scrollTop = feed.scrollHeight;
  };

  const dispatchCommandLine = (line: string): void => {
    const user = currentUser();
    const interaction = parseCliLineToInteraction(line, user, seq++);
    const response = router.handleInteraction(interaction);
    messages.push({
      id: `msg_${seq}`,
      actor: user.username,
      commandText: line,
      response,
    });
    renderFeed();
  };

  feed?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-custom-id]");
    if (!btn || !btn.dataset.customId || !btn.dataset.msgId) return;

    const user = currentUser();
    const res = router.handleInteraction({
      id: `comp_${seq++}`,
      type: InteractionType.MESSAGE_COMPONENT,
      guild_id: "jmjlabs-guild",
      member: { user },
      data: { custom_id: btn.dataset.customId },
    });

    if (res.type === InteractionResponseType.UPDATE_MESSAGE) {
      const targetMsg = messages.find((m) => m.id === btn.dataset.msgId);
      if (targetMsg) targetMsg.response = res;
    } else {
      messages.push({
        id: `msg_${seq}`,
        actor: user.username,
        commandText: `[Button ${btn.dataset.customId}]`,
        response: res,
      });
    }
    renderFeed();
  });

  presetBtns?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-cmd]");
    if (!btn || !btn.dataset.cmd) return;
    dispatchCommandLine(btn.dataset.cmd);
  });

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!input || !input.value.trim()) return;
    dispatchCommandLine(input.value.trim());
    input.value = "";
  });

  // Seed initial live poll & telemetry messages on load
  dispatchCommandLine("/ping");
  dispatchCommandLine("/poll Preferred Systems Stack? | Rust 2024, Go 1.27, Java 25");
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  bootstrap();
}
