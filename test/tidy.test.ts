import assert from "node:assert/strict";
import { test } from "node:test";
import { createButtonHandler } from "../src/buttons.ts";
import type { EditCard } from "../src/cards.ts";
import { createChatStore } from "../src/chat-store.ts";
import { createReminders, createdCard } from "../src/reminders/reminders.ts";
import { createTidy } from "../src/reminders/tidy.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

async function setup() {
  const kit = await setupGitHub();
  let now = new Date("2026-12-25T09:00:00+05:30");
  const reminders = createReminders(kit.asUser, () => now);
  const edits: [string, string | undefined, number][] = [];
  let broken = false;
  const edit: EditCard = async (_, messageId, __, card, result) => {
    if (broken) throw new Error("Discord is down");
    edits.push([messageId, result, (card.buttons?.length ?? 0) + (card.menus?.length ?? 0)]);
  };
  const tidy = createTidy(kit.asUser, edit, () => {});
  await createChatStore(kit.asUser).ensureUser(ALICE);
  const add = async (text: string, repeat: "none" | "daily" = "none") => {
    const reminder = (await reminders.create(ALICE, { text, at: now, repeat, followUp: { minutes: 60, times: 3 } }))!;
    await kit.outbox.post(ALICE, createdCard(reminder, true));
    return reminder;
  };
  const send = async () => {
    await reminders.sendDue(ALICE);
    await kit.outbox.flush(ALICE);
  };
  return { ...kit, reminders, tidy, edits, add, send, later: (hours: number) => void (now = new Date(now.getTime() + hours * 3_600_000)), setBroken: (value: boolean) => void (broken = value) };
}

test("finishing by typing clears the buttons on the reminder's cards, once", async () => {
  const { reminders, tidy, edits, add, send } = await setup();
  const { id } = await add("Walk my dog");
  await tidy(ALICE);
  assert.deepEqual(edits, []); // Nothing to clear while the reminder is waiting.
  await send();
  await tidy(ALICE);
  assert.deepEqual(edits, [["m1", undefined, 0]]); // The new card has the buttons now.
  await reminders.finish(ALICE, id);
  await tidy(BOB);
  await tidy(ALICE);
  await tidy(ALICE);
  assert.deepEqual(edits.slice(1), [["m2", "Done! 🎉", 0]]);
});

test("a follow-up clears the older card, and a deleted reminder clears them all", async () => {
  const { reminders, tidy, edits, add, send, later } = await setup();
  const { id } = await add("Drink water", "daily");
  await send();
  later(1);
  await send();
  await tidy(ALICE);
  assert.deepEqual(edits, [["m2", undefined, 0]]); // The first card can still delete a repeating reminder.
  await reminders.remove(ALICE, [id]);
  await tidy(ALICE);
  assert.deepEqual(edits.slice(1), [["m3", "Reminder deleted.", 0], ["m1", "Reminder deleted.", 0]]);
});

test("an edit that fails is tried again", async () => {
  const { reminders, tidy, edits, add, setBroken } = await setup();
  await reminders.remove(ALICE, [(await add("Call mom")).id]);
  setBroken(true);
  await tidy(ALICE);
  setBroken(false);
  await tidy(ALICE);
  assert.deepEqual(edits, [["m1", "Reminder deleted.", 0]]);
});

test("a tapped card is cleared by the tap itself, and only once", async () => {
  const kit = await setup();
  await kit.add("Walk my dog");
  await kit.send();
  await kit.tidy(ALICE);
  const tap = createButtonHandler({
    ...kit, github: kit.tools, store: createChatStore(kit.asUser), invited: new Set([ALICE]), dailyLimit: () => 5,
    chat: async () => assert.fail(), logError: (_, error) => assert.fail(String(error)),
  });
  const shown: unknown[] = [];
  await tap({ userId: ALICE, cardId: "2", index: 0, update: async (card, _, result) => void shown.push([card.buttons, card.menus, result]), reply: async () => {} });
  assert.deepEqual(shown, [[[], [], "Done! 🎉"]]);
  await kit.tidy(ALICE);
  assert.equal(kit.edits.length, 1);
});
