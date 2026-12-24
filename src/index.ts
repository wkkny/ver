import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from "discord.js";
import { createAgent } from "./agent.ts";
import { createChatStore, deleteOldMessages } from "./chat-store.ts";
import { loadInvited, required } from "./config.ts";
import { connect, createAsUser, migrate } from "./db.ts";
import { createHandler } from "./handler.ts";
import { createSarvamChat } from "./sarvam.ts";

// Log only the kind of error. Messages can contain private text.
const logError = (what: string, error: unknown) =>
  console.error(`[${what}]`, error instanceof Error ? `${error.constructor.name} ${"code" in error ? error.code : ""}` : "unknown");

const db = connect(required(process.env, "DATABASE_URL"), (error) => logError("database", error));
await migrate(db.transaction);

const cleanUp = () => deleteOldMessages(db.transaction).catch((error) => logError("cleanup", error));
await cleanUp();
setInterval(cleanUp, 24 * 60 * 60 * 1000).unref();

const ownerId = required(process.env, "OWNER_DISCORD_ID");
const handle = createHandler({
  invited: loadInvited(process.env),
  answer: createAgent({
    chat: createSarvamChat(required(process.env, "SARVAM_API_KEY")),
    store: createChatStore(createAsUser(db.transaction)),
    dailyLimit: (userId) => (userId === ownerId ? 300 : 50),
  }),
  logError,
});

const client = new Client({
  intents: [GatewayIntentBits.DirectMessages],
  partials: [Partials.Channel],
  allowedMentions: { parse: [] },
});

client.once(Events.ClientReady, () => console.log("Ver is online"));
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
      if (channel.isSendable()) await channel.send(text);
    },
    typing: () => {
      const show = () => void (channel.isSendable() && channel.sendTyping().catch(() => {}));
      show();
      const timer = setInterval(show, 8_000);
      return () => clearInterval(timer);
    },
  }).catch((error) => logError("message", error));
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void Promise.allSettled([client.destroy(), db.close()]).then(() => process.exit(0)));
}

await client.login(required(process.env, "DISCORD_BOT_TOKEN"));
