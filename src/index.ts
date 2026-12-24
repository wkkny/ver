import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from "discord.js";
import { createAgent } from "./agent.ts";
import { createButtonHandler } from "./buttons.ts";
import { createOutbox, usersWithUnsentCards } from "./cards.ts";
import { createChatStore, deleteOldMessages } from "./chat-store.ts";
import { loadInvited, required } from "./config.ts";
import { createVault } from "./crypto.ts";
import { connect, createAsUser, migrate } from "./db.ts";
import { createSendCard, parseButtonId, renderCard } from "./discord-cards.ts";
import { createSignIn } from "./github/api.ts";
import { createConnections } from "./github/connection.ts";
import { createPoller } from "./github/poller.ts";
import { createGitHubTools } from "./github/tools.ts";
import { createHandler } from "./handler.ts";
import { createKeyedQueue } from "./queue.ts";
import { createSarvamChat } from "./sarvam.ts";
import { splitMessage, toDiscordMarkdown } from "./text.ts";

const CHECK_EVERY_MS = 60_000;

// Log only the kind of error. Messages can contain private text.
const logError = (what: string, error: unknown) =>
  console.error(`[${what}]`, error instanceof Error ? `${error.constructor.name} ${"code" in error ? error.code : ""}` : "unknown");

const db = connect(required(process.env, "DATABASE_URL"), (error) => logError("database", error));
await migrate(db.transaction);

const cleanUp = () => deleteOldMessages(db.transaction).catch((error) => logError("cleanup", error));
await cleanUp();
setInterval(cleanUp, 24 * 60 * 60 * 1000).unref();

const client = new Client({
  intents: [GatewayIntentBits.DirectMessages],
  partials: [Partials.Channel],
  allowedMentions: { parse: [] },
});

const ownerId = required(process.env, "OWNER_DISCORD_ID");
const invited = loadInvited(process.env);
const dailyLimit = (userId: string) => (userId === ownerId ? 300 : 50);
const chat = createSarvamChat(required(process.env, "SARVAM_API_KEY"));
const asUser = createAsUser(db.transaction);
const store = createChatStore(asUser);
const outbox = createOutbox(asUser, createSendCard(client, logError));
const exclusive = createKeyedQueue();
const connections = createConnections({
  asUser, outbox, logError,
  vault: createVault(required(process.env, "ENCRYPTION_KEY")),
  signIn: createSignIn(required(process.env, "GITHUB_APP_CLIENT_ID")),
  installUrl: `https://github.com/apps/${required(process.env, "GITHUB_APP_SLUG")}/installations/new`,
});
const tools = createGitHubTools({ asUser, connections, outbox, exclusive });
const poller = createPoller({ asUser, transaction: db.transaction, connections, outbox, exclusive, invited, logError });
const tapButton = createButtonHandler({ asUser, invited, connections, github: tools, outbox, store, chat, dailyLimit, exclusive, logError });
const handle = createHandler({ invited, answer: createAgent({ chat, store, dailyLimit, tools, logError }), logError });

let checking: NodeJS.Timeout | undefined;
async function checkGitHub() {
  try {
    await poller.run();
    for (const userId of await usersWithUnsentCards(db.transaction)) {
      if (invited.has(userId)) await outbox.flush(userId).catch((error) => logError("card", error));
    }
  } catch (error) {
    logError("watch", error);
  }
  checking = setTimeout(checkGitHub, CHECK_EVERY_MS);
}

client.once(Events.ClientReady, () => {
  console.log("Ver is online");
  void checkGitHub();
});
client.on(Events.Error, (error) => logError("discord", error));
client.on(Events.MessageCreate, (message) => {
  const channel = message.channel;
  handle({
    id: message.id,
    userId: message.author.id,
    isBot: message.author.bot,
    isDM: channel.isDMBased(),
    isVoice: message.flags.has(MessageFlags.IsVoiceMessage),
    hasAttachment: message.attachments.size > 0,
    text: message.content,
    reply: async (text) => {
      if (channel.isSendable()) await channel.send({ content: text, flags: MessageFlags.SuppressEmbeds });
    },
    typing: () => {
      const show = () => void (channel.isSendable() && channel.sendTyping().catch(() => {}));
      show();
      const timer = setInterval(show, 8_000);
      return () => clearInterval(timer);
    },
  }).catch((error) => logError("message", error));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton()) return;
  const button = parseButtonId(interaction.customId);
  if (!button) return;
  try {
    await interaction.deferUpdate();
    await tapButton({
      userId: interaction.user.id,
      ...button,
      update: async (card, used, result) => void (await interaction.editReply(renderCard(button.cardId, card, used, result))),
      reply: async (text) => {
        for (const part of splitMessage(toDiscordMarkdown(text))) await interaction.user.send({ content: part, flags: MessageFlags.SuppressEmbeds });
      },
    });
  } catch (error) {
    logError("button", error);
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    clearTimeout(checking);
    void Promise.allSettled([client.destroy(), db.close()]).then(() => process.exit(0));
  });
}

await client.login(required(process.env, "DISCORD_BOT_TOKEN"));
