import { ActionRowBuilder, ButtonBuilder, ButtonStyle, DiscordAPIError, EmbedBuilder, MessageFlags, StringSelectMenuBuilder, type Client } from "discord.js";
import { isUsed, optionIndex, type Card, type EditCard, type SendCard, type Tone } from "./cards.ts";
import { localize, localizeCard } from "./phrases.ts";
import { DISCORD_LIMIT } from "./text.ts";

const COLOURS: Record<Tone, number> = { good: 0x2da44e, bad: 0xd1242f, warning: 0xbf8700 };
const DEFAULT_COLOUR = 0x5865f2;
const BUTTON_STYLES = { normal: ButtonStyle.Secondary, main: ButtonStyle.Primary, good: ButtonStyle.Success, danger: ButtonStyle.Danger };

const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

/** `tapped` holds the controls that were used. They are removed. */
export function renderCard(cardId: string, original: Card, tapped: number[] = [], result?: string, language?: string | null) {
  const card = localizeCard(original, language);
  const outcome = result ? [`**${localize(result, language)}**`] : [];
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  const buttons = (card.buttons ?? []).slice(0, 5).flatMap((button, i) =>
    "url" in button || !isUsed(card, i, tapped) ? [{ button, i }] : []).map(({ button, i }) =>
    "url" in button
      ? new ButtonBuilder().setLabel(clip(button.label, 80)).setStyle(ButtonStyle.Link).setURL(button.url)
      : new ButtonBuilder().setLabel(clip(button.label, 80)).setStyle(BUTTON_STYLES[button.style ?? "normal"])
        .setCustomId(`card:${cardId}:${i}`));
  if (buttons.length) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  (card.menus ?? []).slice(0, 4).forEach((menu, at) => {
    const left = menu.options.slice(0, 25).map((option, i) => ({ ...option, index: optionIndex(at, i) })).filter(({ index }) => !isUsed(card, index, tapped));
    if (!left.length) return;
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`menu:${cardId}:${at}`).setPlaceholder(clip(menu.placeholder, 150))
        .addOptions(left.map(({ label, description, index }) => ({
          label: clip(label, 100), value: String(index), ...(description && { description: clip(description, 100) }),
        })))));
  });
  if (card.text !== undefined) {
    const extra = outcome.length ? `\n\n${outcome[0]}` : "";
    return { content: clip(card.text, DISCORD_LIMIT - extra.length) + extra, components: rows };
  }

  const embed = new EmbedBuilder().setTitle(clip(card.title, 256)).setColor(card.tone ? COLOURS[card.tone] : DEFAULT_COLOUR);
  const text = card.quote === undefined ? [...card.lines, ...outcome].join("\n") : [card.lines.join("\n"), card.quote, ...outcome].join("\n\n");
  if (text) embed.setDescription(clip(text, 4096));
  if (card.url) embed.setURL(card.url);
  if (card.footer) embed.setFooter({ text: clip(card.footer, 2048) });
  return { embeds: [embed], components: rows };
}

/** Reads which button was tapped, or which option was picked. */
export function parseControl(customId: string, values: string[] = []) {
  const match = /^(card|menu):(\d{1,18}):(\d{1,2})$/.exec(customId);
  if (!match) return undefined;
  if (match[1] === "card") return { cardId: match[2]!, index: Number(match[3]) };
  return /^\d{3}$/.test(values[0] ?? "") ? { cardId: match[2]!, index: Number(values[0]) } : undefined;
}

const CANNOT_DM = 50007;

export const createSendCard = (client: Client, logError: (what: string, error: unknown) => void, languageOf: (userId: string) => Promise<string | null>): SendCard => async (userId, cardId, card) => {
  try {
    // Discord drops a second message with the same nonce, in case Ver stopped before noting that this one was sent.
    const message = await client.users.send(userId, {
      ...renderCard(cardId, card, [], undefined, await languageOf(userId)), ...(card.text !== undefined && { flags: MessageFlags.SuppressEmbeds }), nonce: `card-${cardId}`, enforceNonce: true,
    });
    return { messageId: message.id };
  } catch (error) {
    if (!(error instanceof DiscordAPIError)) throw error;
    if (error.code === CANNOT_DM) return "blocked";
    if (error.status !== 400) throw error;
    logError("card", error);
    return "rejected";
  }
};

export const createEditCard = (client: Client, languageOf: (userId: string) => Promise<string | null>): EditCard => async (userId, messageId, cardId, card, result) => {
  try {
    const channel = await client.users.createDM(userId);
    await channel.messages.edit(messageId, renderCard(cardId, card, [], result, await languageOf(userId)));
  } catch (error) {
    // The message was deleted, or Discord will never accept this edit. Trying again wouldn't help.
    if (error instanceof DiscordAPIError && error.status >= 400 && error.status < 500 && error.status !== 429) return;
    throw error;
  }
};
