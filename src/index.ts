import { AttachmentBuilder, Client, Events, GatewayIntentBits, MessageFlags, Partials } from "discord.js";
import { createAgent } from "./agent.ts";
import { createClaimReader } from "./claims.ts";
import { createDecider } from "./decisions.ts";
import { createDocumentReader, createExtractor } from "./documents.ts";
import { createButtonHandler, createStartHandler, type StartChoice } from "./buttons.ts";
import { createOutbox, usersWithUnsentCards } from "./cards.ts";
import { createChatStore, deleteOldData } from "./chat-store.ts";
import { loadInvited, required } from "./config.ts";
import { createVault } from "./crypto.ts";
import { connect, createAsUser, migrate } from "./db.ts";
import { createEditCard, createSendCard, parseControl, renderCard } from "./discord-cards.ts";
import { createSignIn } from "./github/api.ts";
import { createConnections } from "./github/connection.ts";
import { createPoller } from "./github/poller.ts";
import { createAlertTools, createTriage, releaseSummaries } from "./github/triage.ts";
import { createGitHubTools } from "./github/tools.ts";
import { createHandler } from "./handler.ts";
import { createListener } from "./listen.ts";
import { createLanguageTools } from "./language-tools.ts";
import { localize } from "./phrases.ts";
import { createKeyedQueue } from "./queue.ts";
import { createReminders, usersWithDueReminders } from "./reminders/reminders.ts";
import { createReplyReader } from "./reminders/replies.ts";
import { createTidy } from "./reminders/tidy.ts";
import { createReminderTools } from "./reminders/tools.ts";
import { createChatWithBackup, createSarvam, createSarvamChat } from "./sarvam.ts";
import { createSettings } from "./settings.ts";
import { createTranscriber } from "./speech-to-text.ts";
import { createSpeaker } from "./text-to-speech.ts";
import { combineToolsets } from "./tools.ts";
import { createVoiceTools } from "./voice-tools.ts";
import { createLanguages, createTranslator } from "./translate.ts";
import { splitMessage, toDiscordMarkdown } from "./text.ts";

const CHECK_GITHUB_EVERY_MS = 60_000;
const CHECK_REMINDERS_EVERY_MS = 15_000;

// Log only the kind of error. Messages can contain private text.
const logError = (what: string, error: unknown) =>
  console.error(`[${what}]`, error instanceof Error ? `${error.constructor.name} ${"code" in error ? error.code : ""}` : "unknown");

const db = connect(required(process.env, "DATABASE_URL"), (error) => logError("database", error));
await migrate(db.transaction);

const cleanUp = () => deleteOldData(db.transaction).catch((error) => logError("cleanup", error));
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
const sarvam = createSarvam(required(process.env, "SARVAM_API_KEY"));
const chat = createChatWithBackup(createSarvamChat(sarvam), createSarvamChat(sarvam, { model: "gemma4" }), logError);
const asUser = createAsUser(db.transaction);
const store = createChatStore(asUser);
const settings = createSettings(asUser);
const translator = createTranslator(sarvam);
const decide = createDecider(sarvam);
const languages = createLanguages(translator, settings, logError);
const speak = createSpeaker(sarvam, (text, code) => translator.toScript(text, code, false));
/** The user's language, for text that Ver's code writes. */
const languageOf = (userId: string) => settings.get(userId).then(({ language }) => language, () => null);
const outbox = createOutbox(asUser, createSendCard(client, logError, languageOf));
const tidy = createTidy(asUser, createEditCard(client, languageOf), logError);
const exclusive = createKeyedQueue();
const connections = createConnections({
  asUser, outbox, logError,
  vault: createVault(required(process.env, "ENCRYPTION_KEY")),
  signIn: createSignIn(required(process.env, "GITHUB_APP_CLIENT_ID")),
  installUrl: `https://github.com/apps/${required(process.env, "GITHUB_APP_SLUG")}/installations/new`,
});
const github = createGitHubTools({ asUser, connections, outbox, exclusive });
const reminders = createReminders(asUser);
const tools = combineToolsets(github, createReminderTools(reminders, outbox), createVoiceTools(settings), createLanguageTools(settings, translator), createAlertTools(settings));
const poller = createPoller({ asUser, transaction: db.transaction, connections, outbox, exclusive, invited, logError, triage: createTriage(decide, settings, logError) });
const tapButton = createButtonHandler({ asUser, invited, connections, github, reminders, store, settings, chat, dailyLimit, exclusive, logError });
const tapStart = createStartHandler({ invited, store, connections, exclusive });
const handle = createHandler({
  invited, logError, postCard: outbox.post,
  listen: createListener({ transcribe: createTranscriber(sarvam), store, dailyLimit }),
  readFiles: createDocumentReader({ extract: createExtractor(sarvam), store, dailyLimit }),
  answer: createAgent({ chat, store, dailyLimit, tools, languages, readReply: createReplyReader(decide, reminders), readClaim: createClaimReader(decide), logError }),
  async speak(userId, text, { spoken, readAloud }) {
    const { voiceReplies, language } = await settings.get(userId);
    return readAloud || voiceReplies === "always" || (spoken && voiceReplies === "when_spoken") ? speak(text, language ?? undefined) : undefined;
  },
});

async function checkGitHub() {
  await poller.run();
  await releaseSummaries(db.transaction, asUser);
  for (const userId of await usersWithUnsentCards(db.transaction)) {
    if (invited.has(userId)) await outbox.flush(userId).catch((error) => logError("card", error));
  }
}

async function checkReminders() {
  for (const userId of await usersWithDueReminders(db.transaction)) {
    if (!invited.has(userId)) continue;
    await reminders.sendDue(userId).then(() => outbox.flush(userId)).then(() => tidy(userId)).catch((error) => logError("reminder", error));
  }
}

const timers = new Map<string, NodeJS.Timeout>();
/** Runs a check now and again after each pause. One check never overlaps itself or holds up another. */
async function repeatCheck(name: string, check: () => Promise<void>, pauseMs: number) {
  await check().catch((error) => logError(name, error));
  timers.set(name, setTimeout(() => void repeatCheck(name, check, pauseMs), pauseMs));
}

client.once(Events.ClientReady, () => {
  console.log("Ver is online");
  void repeatCheck("watch", checkGitHub, CHECK_GITHUB_EVERY_MS);
  void repeatCheck("reminders", checkReminders, CHECK_REMINDERS_EVERY_MS);
});
client.on(Events.Error, (error) => logError("discord", error));
client.on(Events.MessageCreate, (message) => {
  const channel = message.channel;
  const audio = message.attachments.find((file) => message.flags.has(MessageFlags.IsVoiceMessage) || file.contentType?.startsWith("audio/"));
  handle({
    id: message.id,
    userId: message.author.id,
    isBot: message.author.bot,
    isDM: channel.isDMBased(),
    audio: audio && { url: audio.url, type: audio.contentType ?? "audio/ogg", bytes: audio.size, seconds: audio.duration ?? undefined },
    files: audio ? [] : message.attachments.map((file) => ({ url: file.url, name: file.name, type: file.contentType ?? "", bytes: file.size })),
    text: message.content,
    reply: async (text) => {
      if (channel.isSendable()) await channel.send({ content: localize(text, await languageOf(message.author.id)), flags: MessageFlags.SuppressEmbeds });
    },
    sendVoice: async ({ audio, seconds, waveform }) => {
      if (!channel.isSendable()) return;
      const file = new AttachmentBuilder(audio, { name: "voice-message.ogg" }).setDuration(seconds).setWaveform(waveform);
      await channel.send({ files: [file], flags: MessageFlags.IsVoiceMessage });
    },
    react: async (emoji) => void (await message.react(emoji)),
    typing: () => {
      const show = () => void (channel.isSendable() && channel.sendTyping().catch(() => {}));
      show();
      const timer = setInterval(show, 8_000);
      return () => clearInterval(timer);
    },
  }).then(() => (invited.has(message.author.id) ? tidy(message.author.id) : undefined)).catch((error) => logError("message", error));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
  const start = /^start:(connect|reminder)$/.exec(interaction.customId)?.[1] as StartChoice | undefined;
  const control = parseControl(interaction.customId, interaction.isStringSelectMenu() ? interaction.values : []);
  if (!start && !control) return;
  const reply = async (text: string) => {
    for (const part of splitMessage(toDiscordMarkdown(localize(text, await languageOf(interaction.user.id))))) await interaction.user.send({ content: part, flags: MessageFlags.SuppressEmbeds });
  };
  try {
    await interaction.deferUpdate();
    if (start) return await tapStart(interaction.user.id, start, reply);
    await tapButton({
      userId: interaction.user.id,
      ...control!,
      update: async (card, used, result) => void (await interaction.editReply(renderCard(control!.cardId, card, used, result, await languageOf(interaction.user.id)))),
      reply,
    });
    if (invited.has(interaction.user.id)) await tidy(interaction.user.id);
  } catch (error) {
    logError("button", error);
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    for (const timer of timers.values()) clearTimeout(timer);
    void Promise.allSettled([client.destroy(), db.close()]).then(() => process.exit(0));
  });
}

await client.login(required(process.env, "DISCORD_BOT_TOKEN"));
