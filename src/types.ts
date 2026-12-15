/** Discord Interaction Protocol Constants (API v10) */
export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
} as const;

export const InteractionResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE_WITH_SOURCE: 4,
  UPDATE_MESSAGE: 7,
} as const;

export const MessageFlags = {
  EPHEMERAL: 64,
} as const;

export interface SlashOption {
  name: string;
  value: string | number | boolean;
}

export interface DiscordUser {
  id: string;
  username: string;
}

export interface DiscordInteraction {
  id: string;
  type: 1 | 2 | 3;
  guild_id?: string;
  member?: { user: DiscordUser };
  user?: DiscordUser;
  data?: {
    name?: string;
    options?: SlashOption[];
    custom_id?: string;
  };
}

export interface DiscordEmbed {
  title: string;
  description: string;
  color?: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
}

export interface DiscordButtonComponent {
  type: 2; // Button
  style: 1 | 2 | 3; // Primary | Secondary | Success
  label: string;
  custom_id: string;
}

export interface DiscordActionRow {
  type: 1;
  components: DiscordButtonComponent[];
}

export interface DiscordInteractionResponse {
  type: 1 | 4 | 7;
  data?: {
    content?: string;
    embeds?: DiscordEmbed[];
    components?: DiscordActionRow[];
    flags?: number;
  };
}
