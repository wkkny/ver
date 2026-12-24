import assert from "node:assert/strict";
import { test } from "node:test";
import { createButtonHandler } from "../src/buttons.ts";
import { optionIndex, type Card } from "../src/cards.ts";
import { createChatStore } from "../src/chat-store.ts";
import { createReminders, usersWithDueReminders } from "../src/reminders/reminders.ts";
import { createReminderTools } from "../src/reminders/tools.ts";
import { ResultWithControls } from "../src/tools.ts";
import { nextRepeat, parseIndiaTime } from "../src/time.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

const india = (text: string) => parseIndiaTime(text)!;

/** Starts on Friday 25 December 2026 at 8am in India. */
async function setup() {
  const kit = await setupGitHub();
  const { asUser, outbox, sent, transaction } = kit;
  let now = india("2026-12-25T08:00");
  const clock = () => now;
  const make = () => {
    const reminders = createReminders(asUser, clock);
    return { reminders, tools: createReminderTools(reminders, outbox, clock) };
  };
  let { reminders, tools } = make();
  const results: (string | undefined)[] = [];
  return {
    ...kit, results,
    run: (name: string, args: Record<string, unknown> = {}, userId = ALICE): Promise<any> => tools.run(userId, name, args).then((result) => (result instanceof ResultWithControls ? result.result : result)),
    runRaw: (name: string) => tools.run(ALICE, name, {}),
    /** Moves the clock and returns the cards that were sent. */
    async at(time: string) {
      now = india(time);
      sent.length = 0;
      for (const userId of await usersWithDueReminders(transaction, now)) {
        await reminders.sendDue(userId);
        await outbox.flush(userId);
      }
      return sent.map(({ card }) => card);
    },
    restart: () => void ({ reminders, tools } = make()),
    async tap(label: string, entry = sent.at(-1)!, userId = ALICE) {
      const handler = createButtonHandler({
        ...kit, github: kit.tools, reminders, store: createChatStore(asUser), invited: new Set([ALICE, BOB]), dailyLimit: () => 5,
        chat: async () => ({ text: "", toolCalls: [] }), logError: (_, error) => assert.fail(String(error)),
      });
      const before = results.length;
      let index = entry.card.buttons?.findIndex((button) => button.label === label) ?? -1;
      entry.card.menus?.forEach((menu, at) => {
        const option = menu.options.findIndex((candidate) => candidate.label === label);
        if (index < 0 && option >= 0) index = optionIndex(at, option);
      });
      assert.ok(index >= 0, `no button ${label}`);
      await handler({ userId, cardId: entry.id, index, update: async (_, __, result) => void results.push(result), reply: async () => {} });
      return results.slice(before)[0];
    },
  };
}

const labels = (card: Card) => card.buttons?.map((button) => button.label);
const choices = (card: Card) => card.menus?.map((menu) => menu.options.map((option) => option.label));
const bill = { text: "Pay the *bill*", at: "2026-12-26T09:00", kind: "task" };

test("confirms a reminder with a suggestion, and a tap changes it", async () => {
  const { run, sent, tap } = await setup();
  await run("create_reminder", bill);
  assert.match(JSON.stringify(await run("create_reminder", { ...bill, text: "pay the *bill*" })), /already exists/);
  assert.equal(sent.length, 1);
  const { card } = sent[0]!;
  assert.deepEqual(card.lines, ["**Pay the \\*bill\\***", "Sat, 26 Dec, 9:00 am",
    "If you don't tap Done, I'll remind you every hour, up to 3 more times. That's my suggestion."]);
  assert.deepEqual(labels(card), ["Delete"]);
  assert.deepEqual(choices(card), [["Every 10 minutes", "Every 30 minutes", "Every day", "Just once"]]);
  assert.equal(await tap("Every 10 minutes"), "I'll remind you every 10 minutes, up to 3 more times.");
  assert.equal(await tap("Just once"), undefined);
  assert.equal((await run("list_reminders")).reminders[0].follow_ups, "every 10 minutes, up to 3 more times");
});

test("follow-ups the user chose are used without offering others", async () => {
  const { run, sent } = await setup();
  await run("create_reminder", { ...bill, follow_up_minutes: 30, follow_up_times: 1 });
  assert.equal(sent[0]!.card.menus, undefined);
  assert.match((await run("create_reminder", { ...bill, follow_up_minutes: 1 })).problem, /5 minutes to 7 days/);
});

test("follows up until the limit, says so, and stays on the list", async () => {
  const { run, at, restart } = await setup();
  await run("create_reminder", { ...bill, follow_up_minutes: 60, follow_up_times: 2 });
  assert.deepEqual(await at("2026-12-26T08:59"), []);
  const [first] = await at("2026-12-26T09:00");
  assert.equal(first!.title, "⏰ Pay the \\*bill\\*");
  assert.deepEqual(labels(first!), ["Done", "In 1 hour"]);
  assert.deepEqual(choices(first!), [["In 10 minutes", "In 3 hours", "Tomorrow", "In a week"]]);
  restart();
  assert.deepEqual(await at("2026-12-26T09:59"), []);
  const [second] = await at("2026-12-26T10:00");
  assert.equal(second!.title, "⏰ Still waiting: Pay the \\*bill\\*");
  assert.deepEqual(second!.lines, ["Reminder 2 of 3"]);
  assert.match((await at("2026-12-26T11:00"))[0]!.lines[1]!, /won't remind you again/);
  assert.deepEqual(await at("2026-12-28T11:00"), []);
  assert.equal((await run("list_reminders")).reminders[0].overdue, true);
});

test("Done stops follow-ups, acts once, and works only for its owner", async () => {
  const { run, at, tap, sent, results } = await setup();
  await run("create_reminder", bill);
  await at("2026-12-26T09:00");
  const entry = sent[0]!;
  await tap("Done", entry, BOB);
  assert.deepEqual(results, []);
  assert.equal(await tap("Done", entry), "Done! 🎉");
  assert.equal(await tap("Done", entry), undefined);
  assert.deepEqual(await at("2026-12-26T10:00"), []);
  assert.deepEqual((await run("list_reminders")).reminders, []);
});

test("snoozing starts the follow-ups again, and Tomorrow keeps the time of day", async () => {
  const { run, at, tap } = await setup();
  await run("create_reminder", bill);
  await at("2026-12-26T09:00");
  await at("2026-12-26T10:00");
  assert.equal(await tap("In 1 hour"), "I'll remind you Sat, 26 Dec, 11:00 am.");
  assert.deepEqual(await at("2026-12-26T10:59"), []);
  assert.equal((await at("2026-12-26T11:00"))[0]!.title, "⏰ Pay the \\*bill\\*");
  assert.equal(await tap("Tomorrow"), "I'll remind you Sun, 27 Dec, 9:00 am.");
  await at("2026-12-27T09:00");
  assert.equal(await tap("In a week"), "I'll remind you Sun, 3 Jan, 9:00 am.");
});

test("a repeating reminder starts fresh, and an old card can't finish the new one", async () => {
  const { run, at, tap, sent } = await setup();
  await run("create_reminder", { text: "Plan my day", at: "2026-12-26T09:00", repeat: "daily", kind: "big_task" });
  assert.equal((await at("2026-12-26T09:00"))[0]!.title, "⏰ Plan my day");
  const old = sent[0]!;
  const [next] = await at("2026-12-27T09:00");
  assert.deepEqual([next!.title, next!.lines], ["⏰ Plan my day", []]);
  const current = sent[0]!;
  assert.match((await tap("Done", old))!, /already finished, deleted or replaced/);
  assert.equal(await tap("Done", current), "Done! Next: Mon, 28 Dec, 9:00 am.");
  const { results } = await run("finish_reminders", { ids: [(await run("list_reminders")).reminders[0].id] });
  assert.match(results[0].already_done_until, /Mon, 28 Dec/);
  assert.equal((await at("2026-12-28T09:00")).length, 1);
});

test("after being offline, one late message covers several missed repeats", async () => {
  const { run, at } = await setup();
  await run("create_reminder", { text: "Plan my day", at: "2026-12-26T09:00", repeat: "daily", kind: "task" });
  const cards = await at("2026-12-29T09:30");
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0]!.lines, ["I was offline. This was due Tue, 29 Dec, 9:00 am."]);
  assert.deepEqual(await at("2026-12-29T09:31"), []);
  assert.deepEqual((await at("2026-12-29T10:30"))[0]!.lines, ["Reminder 2 of 4"]);
});

test("repeats keep their day: weekends are skipped and the 31st doesn't slide", () => {
  const next = (first: string, repeat: "weekdays" | "weekly" | "monthly", after: string) =>
    nextRepeat(india(first), repeat, india(after))!.toISOString();
  assert.equal(next("2026-12-24T09:00", "weekdays", "2026-12-25T09:00"), india("2026-12-28T09:00").toISOString());
  assert.equal(next("2026-12-25T09:00", "weekly", "2027-01-02T09:00"), india("2027-01-08T09:00").toISOString());
  assert.equal(next("2026-12-31T02:00", "monthly", "2027-01-31T02:00"), india("2027-02-28T02:00").toISOString());
  assert.equal(next("2026-12-31T02:00", "monthly", "2027-02-28T02:00"), india("2027-03-31T02:00").toISOString());
});

test("changes, refuses past times, and deletes", async () => {
  const { run, at, sent } = await setup();
  assert.match((await run("create_reminder", { ...bill, at: "2026-12-25T07:00" })).problem, /has passed/);
  assert.equal((await run("create_reminder", { text: "x", kind: "task" })).problem, "Ask when.");
  await run("create_reminder", { text: "Stretch", in_minutes: 20, kind: "event" });
  assert.equal(sent[0]!.card.lines[1], "Fri, 25 Dec, 8:20 am");
  const { id } = (await run("list_reminders")).reminders[0];
  assert.match((await run("change_reminder", { id, at: "2026-12-26T18:00" })).changed.when, /^Sat, 26 Dec, 6:00 pm$/);
  assert.deepEqual(await at("2026-12-25T08:20"), []);
  // The 26th is a Saturday.
  assert.match((await run("change_reminder", { id, repeat: "weekdays" })).changed.when, /^Mon, 28 Dec, 6:00 pm, then every weekday$/);
  // Overdue, then made one-time: it moves to the next time instead of firing at once.
  await at("2026-12-28T18:00");
  assert.match((await run("change_reminder", { id, repeat: "none" })).changed.when, /^Tue, 29 Dec, 6:00 pm$/);
  assert.match((await run("change_reminder", { id }, BOB)).problem, /No active reminder/);
  assert.match((await run("delete_reminders", { ids: [id] }, BOB)).problem, /Nothing was deleted/);
  assert.deepEqual(await run("delete_reminders", { ids: [id] }), { deleted: ["Stretch"] });
});

test("disconnecting GitHub leaves reminders and their buttons alone", async () => {
  const { run, at, tap, connections } = await setup();
  await run("create_reminder", bill);
  await at("2026-12-26T09:00");
  await connections.disconnect(ALICE);
  assert.equal(await tap("Done"), "Done! 🎉");
});

test("reminders wait while the user blocks DMs", async () => {
  const { run, at, asUser } = await setup();
  await run("create_reminder", bill);
  await asUser(ALICE, (query) => query("update users set dm_failures = 3"));
  assert.deepEqual(await at("2026-12-26T09:00"), []);
  await createChatStore(asUser).start(ALICE, 5);
  assert.equal((await at("2026-12-26T09:10")).length, 1);
});

test("the list has menus to finish or delete several, and leaves out repeats that aren't due", async () => {
  const { run, runRaw, tap, outbox, sent } = await setup();
  await run("create_reminder", { ...bill, text: "Bill" });
  await run("create_reminder", { ...bill, text: "Call mom" });
  await run("create_reminder", { ...bill, text: "Plan my day", repeat: "daily" });
  const { controls } = (await runRaw("list_reminders")) as ResultWithControls;
  assert.deepEqual(choices(controls as Card), [["Bill", "Call mom"], ["Bill", "Call mom", "Plan my day"]]);
  await outbox.post(ALICE, { title: "", lines: [], text: "Your reminders", ...controls });
  const entry = sent.at(-1)!;
  assert.equal(await tap("Bill", entry), "Done! 🎉");
  assert.equal(await tap("Bill", entry), undefined);
  assert.equal(await tap("Call mom", entry), "Done! 🎉");
  assert.equal(await tap("Plan my day", entry), "Reminder deleted.");
  assert.deepEqual((await run("list_reminders")).reminders, []);
});
