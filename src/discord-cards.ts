import { ActionRowBuilder, ButtonBuilder, ButtonStyle, DiscordAPIError, EmbedBuilder, type Client } from "discord.js";
import type { Card, SendCard, Tone } from "./cards.ts";

const COLOURS: Record<Tone, number> = { good: 0x2da44e, bad: 0xd1242f, warning: 0xbf8700 };
const DEFAULT_COLOUR = 0x5865f2;

const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

/** `used` holds the positions of buttons that can't be tapped any more. */
export function renderCard(cardId: string, card: Card, used: number[] = [], result?: string) {
  const embed = new EmbedBuilder().setTitle(clip(card.title, 256)).setColor(card.tone ? COLOURS[card.tone] : DEFAULT_COLOUR);
  const text = [...card.lines, ...(result ? [`**${result}**`] : [])].join("\n");
  if (text) embed.setDescription(clip(text, 4096));
  if (card.url) embed.setURL(card.url);
  if (card.footer) embed.setFooter({ text: clip(card.footer, 2048) });
  const buttons = (card.buttons ?? []).map((button, i) =>
    "url" in button
      ? new ButtonBuilder().setLabel(clip(button.label, 80)).setStyle(ButtonStyle.Link).setURL(button.url)
      : new ButtonBuilder().setLabel(clip(button.label, 80)).setStyle(ButtonStyle.Secondary).setCustomId(`card:${cardId}:${i}`).setDisabled(used.includes(i)));
  return { embeds: [embed], components: buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [] };
}

export function parseButtonId(customId: string) {
  const match = /^card:(\d{1,18}):(\d)$/.exec(customId);
  return match && { cardId: match[1]!, index: Number(match[2]) };
}

const CANNOT_DM = 50007;

export const createSendCard = (client: Client, logError: (what: string, error: unknown) => void): SendCard => async (userId, cardId, card) => {
  try {
    // Discord drops a second message with the same nonce, in case Ver stopped before noting that this one was sent.
    await client.users.send(userId, { ...renderCard(cardId, card), nonce: `card-${cardId}`, enforceNonce: true });
    return "sent";
  } catch (error) {
    if (!(error instanceof DiscordAPIError)) throw error;
    if (error.code === CANNOT_DM) return "blocked";
    if (error.status !== 400) throw error;
    logError("card", error);
    return "rejected";
  }
};
