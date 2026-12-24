import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from "discord.js";
import { createAgent } from "./agent.ts";
import { loadInvited, required } from "./config.ts";
import { createHandler } from "./handler.ts";
import { createSarvamChat } from "./sarvam.ts";

// Log only the kind of error. Messages can contain private text.
const logError = (what: string, error: unknown) =>
  console.error(`[${what}]`, error instanceof Error ? `${error.constructor.name} ${"code" in error ? error.code : ""}` : "unknown");

const handle = createHandler({
  invited: loadInvited(process.env),
  answer: createAgent(createSarvamChat(required(process.env, "SARVAM_API_KEY"))),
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
  process.once(signal, () => void client.destroy().finally(() => process.exit(0)));
}

await client.login(required(process.env, "DISCORD_BOT_TOKEN"));
