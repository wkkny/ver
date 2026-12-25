import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer } from "../src/agent.ts";
import { createHandler, REPLIES, type Incoming } from "../src/handler.ts";
import type { ReadFiles } from "../src/documents.ts";
import type { Listen } from "../src/listen.ts";

const ALICE = "111111111111111111";
const BOB = "222222222222222222";
const STRANGER = "333333333333333333";
let nextId = 0;

function setup(answer: (userId: string, text: string) => Promise<Answer> = async (_, text) => `re: ${text}`, listen: Listen = async () => ({ text: "call *mom*" }), readFiles: ReadFiles = async () => ({ document: "a bill" })) {
  const sent: string[] = [];
  const asked: string[] = [];
  const handle = createHandler({
    invited: new Set([ALICE, BOB]),
    listen, readFiles,
    answer: (userId, text, { document } = {}) => (asked.push(document ? `${text} + ${document}` : text), answer(userId, text)),
    speak: async (_, text, { spoken, readAloud }) => {
      if (text === "unspeakable") throw new Error("down");
      return spoken || readAloud ? { audio: Buffer.from(text), seconds: 1, waveform: "" } : undefined;
    },
    postCard: async (_, card) => void sent.push(`card: ${card.text}`),
    logError: () => {},
  });
  const send = (text: string, extra: Partial<Incoming> = {}) =>
    handle({
      id: String(nextId++), userId: ALICE, isBot: false, isDM: true, text,
      reply: async (reply) => void sent.push(reply),
      react: async (emoji) => void sent.push(`react: ${emoji}`),
      sendVoice: async ({ audio }) => void sent.push(`voice: ${audio}`),
      typing: () => () => {},
      ...extra,
    });
  return { send, sent, asked };
}

test("answers an invited user", async () => {
  const { send, sent } = setup();
  await send("hi");
  assert.deepEqual(sent, ["re: hi"]);
});

test("turns away a stranger once and never asks the agent", async () => {
  const { send, sent, asked } = setup();
  await send("hi", { userId: STRANGER });
  await send("hello?", { userId: STRANGER });
  assert.deepEqual(sent, [REPLIES.notInvited]);
  assert.deepEqual(asked, []);
});

test("ignores servers, bots and repeated deliveries", async () => {
  const { send, sent } = setup();
  await send("in a server", { isDM: false });
  await send("from a bot", { isBot: true });
  await send("once", { id: "same" });
  await send("once", { id: "same" });
  assert.deepEqual(sent, ["re: once"]);
});

test("answers one user's messages in order without holding up others", async () => {
  const slow = Promise.withResolvers<void>();
  const { send, sent } = setup(async (_, text) => {
    if (text === "slow") await slow.promise;
    return text;
  });
  const first = send("slow");
  const second = send("quick");
  await send("bob", { userId: BOB });
  assert.deepEqual(sent, ["bob"]);
  slow.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(sent, ["bob", "slow", "quick"]);
});

test("explains a failure and keeps working", async () => {
  let fail = true;
  const { send, sent } = setup(async () => {
    if (fail) throw new Error("down");
    return "back";
  });
  await send("one");
  fail = false;
  await send("two");
  assert.deepEqual(sent, [REPLIES.unavailable, "back"]);
});

const files = [{ url: "https://cdn.discordapp.com/bill.pdf", name: "bill.pdf", type: "application/pdf", bytes: 10 }];

test("reads a document, with or without words", async () => {
  const { send, asked } = setup();
  await send("", { files });
  await send("when is it due?", { files });
  assert.deepEqual(asked, [" + a bill", "when is it due? + a bill"]);
});

test("says so when it can't read a document, without asking the agent", async () => {
  const failing = setup(undefined, undefined, async () => { throw new Error("down"); });
  await failing.send("", { files });
  const blurry = setup(undefined, undefined, async () => ({ problem: "too blurry" }));
  await blurry.send("what is this?", { files });
  assert.deepEqual([failing.sent, blurry.sent, failing.asked, blurry.asked], [[REPLIES.notRead], ["too blurry"], [], []]);
});

const audio = { url: "https://cdn.discordapp.com/voice.ogg", type: "audio/ogg", bytes: 10, seconds: 3 };

test("shows what it heard in a voice message, then answers it", async () => {
  const { send, sent, asked } = setup();
  await send("", { audio });
  await send("from my walk:", { audio });
  assert.deepEqual(asked, ["call *mom*", "from my walk:\n\ncall *mom*"]);
  assert.deepEqual(sent.slice(0, 3), ["-# 🎙️ call \\*mom\\*", "re: call *mom*", "voice: re: call *mom*"]);
});

test("says so when it can't listen, without asking the agent", async () => {
  const failing = setup(undefined, async () => { throw new Error("down"); });
  await failing.send("", { audio });
  const silent = setup(undefined, async () => ({ problem: "nothing" }));
  await silent.send("", { audio });
  assert.deepEqual([failing.sent, silent.sent, failing.asked, silent.asked], [[REPLIES.notHeard], ["nothing"], [], []]);
});

test("a long reply with controls keeps them on its last message", async () => {
  const { send, sent } = setup(async () => ({ text: `${"a".repeat(1500)}\n\n${"b".repeat(1500)}`, controls: { menus: [] } }));
  await send("list");
  assert.deepEqual(sent, ["a".repeat(1500), `card: ${"b".repeat(1500)}`]);
});

test("reacts to the message, and still replies when the reaction fails", async () => {
  const { send, sent } = setup(async () => ({ text: "Nice!", reaction: "🎉" }));
  await send("I shipped it");
  assert.deepEqual(sent, ["react: 🎉", "Nice!"]);
  await send("again", { react: async () => { throw new Error("blocked"); } });
  assert.deepEqual(sent.slice(2), ["Nice!"]);
});

test("reads a reply out when asked, and says so if it can't", async () => {
  let text = "a poem";
  const { send, sent } = setup(async () => ({ text, readAloud: true }));
  await send("read it to me");
  text = "unspeakable";
  await send("read it to me");
  assert.deepEqual(sent, ["a poem", "voice: a poem", "unspeakable", REPLIES.notSpoken]);
});

test("a failed audio reply to a voice message stays quiet, because the text already arrived", async () => {
  const { send, sent } = setup(async () => "unspeakable");
  await send("", { audio });
  assert.deepEqual(sent.slice(1), ["unspeakable"]);
});
