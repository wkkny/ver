import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { createChatStore } from "../src/chat-store.ts";
import { takeReaction } from "../src/reactions.ts";
import { ALICE, setupGitHub } from "./support.ts";

test("takes the reaction out of a reply and keeps the rest", () => {
  assert.deepEqual(takeReaction("[react: 🎉]\nNice work!"), { text: "Nice work!", reaction: "🎉" });
  assert.deepEqual(takeReaction("Welcome. [react: ❤]"), { text: "Welcome.", reaction: "❤️" });
  assert.deepEqual(takeReaction("[react: 🔥]"), { text: "", reaction: "🔥" });
});

test("hides a reaction that isn't on the list", () => {
  assert.deepEqual(takeReaction("[react: ✅] Hello"), { text: "Hello" });
  assert.deepEqual(takeReaction("[react: none]\nHello"), { text: "Hello" });
  assert.deepEqual(takeReaction("- a\n  - b\n"), { text: "- a\n  - b\n" });
});

test("reacts to chat, but not to a request that ran a tool", async () => {
  const { asUser, tools } = await setupGitHub();
  let useTool = false;
  const answer = createAgent({
    store: createChatStore(asUser), dailyLimit: () => 9, tools,
    chat: async () => {
      if (!useTool) return { text: "[react: 🎉] Nice", toolCalls: [] };
      useTool = false;
      return { text: "", toolCalls: [{ id: "1", type: "function", function: { name: "list_watches", arguments: "{}" } }] };
    },
  });
  assert.deepEqual(await answer(ALICE, "I passed!"), { text: "Nice", reaction: "🎉" });
  useTool = true;
  const reply = await answer(ALICE, "what am I watching?");
  assert.equal(typeof reply === "string" ? undefined : reply.reaction, undefined);
});
