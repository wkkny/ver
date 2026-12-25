import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { createButtonHandler } from "../src/buttons.ts";
import { createChatStore } from "../src/chat-store.ts";
import { createClaimReader } from "../src/claims.ts";
import { createDecider, type Decide } from "../src/decisions.ts";
import { createAlertTools, createTriage, releaseSummaries } from "../src/github/triage.ts";
import { createReplyReader } from "../src/reminders/replies.ts";
import { createReminderTools } from "../src/reminders/tools.ts";
import { createReminders } from "../src/reminders/reminders.ts";
import { SarvamError } from "../src/sarvam.ts";
import { createSettings } from "../src/settings.ts";
import { parseIndiaTime } from "../src/time.ts";
import { ALICE, openTestDatabase, setupGitHub } from "./support.ts";

const REPO = "alice/my-app";
const question = { ask: "Is it done?", yes: "Finished", no: "Not finished" };
const HOUR = 3_600_000;

test("asks Prism for a probability, and rejects an answer without one", async () => {
  let sent: any;
  const decide = createDecider(async (path, body) => (assert.equal(path, "/v2/systemone"), (sent = body), { answers: { done: { type: "noul", noul: 0.97 } } }));
  assert.deepEqual(await decide({ message: "ho gaya" }, { done: question }), { done: 0.97 });
  assert.deepEqual(sent, {
    model: "sarvam-prism", state: { message: "ho gaya" },
    questions: { done: { type: "noul", instructions: "Is it done?", criteria: { true: "Finished", false: "Not finished" } } },
  });
  await assert.rejects(createDecider(async () => ({ answers: {} }))({}, { done: question }), SarvamError);
});

/** Watches a PR of Alice's. `urgent` says how Prism answers, and `asked` holds what it was shown. */
async function setupTriage() {
  const asked: any[] = [];
  const state = { urgent: 0.1, down: false };
  const decide: Decide = async (shown, questions) => {
    asked.push(shown);
    if (state.down) throw new Error("down");
    return Object.fromEntries(Object.keys(questions).map((id) => [id, state.urgent])) as any;
  };
  let triage: ReturnType<typeof createTriage> | undefined;
  const kit = await setupGitHub({}, (...args) => triage!(...args));
  triage = createTriage(decide, kit.settings, () => {});
  const pr = kit.github.add(REPO, 7, "PullRequest", "alice", { title: "Fix login" });
  await kit.run("start_watching", { kind: "my_prs" });
  const summary = async (hours: number) => {
    await releaseSummaries(kit.transaction, kit.asUser, new Date(Date.now() + hours * HOUR));
    return kit.check();
  };
  return { ...kit, pr, asked, state, summary };
}

test("an important alert arrives at once, and the rest in one summary", async () => {
  const { github, pr, asked, state, check, summary } = await setupTriage();
  github.event(pr, "IssueComment", "bob", { bodyText: "Nice work!" });
  assert.deepEqual(await check(), []);
  assert.deepEqual(asked[0], { item: 'Pull request "Fix login". The user opened it.', update: ["💬 bob commented"], comments: ["Nice work!"] });
  github.event(pr, "PullRequestReview", "carol", { verdict: "APPROVED" });
  assert.deepEqual(await check(), []);
  state.urgent = 0.9;
  github.event(pr, "IssueComment", "bob", { bodyText: "Wait, is this safe to deploy?" });
  assert.deepEqual((await check()).map((card) => card.title), ['💬 bob commented on #7 "Fix login"']);
  assert.deepEqual(await summary(2), []);
  const [card, ...others] = await summary(4);
  assert.equal(others.length, 0);
  assert.equal(card!.title, "☕ 2 GitHub updates that could wait");
  assert.match(card!.lines.join("\n"), /\[💬 bob commented on #7 "Fix login"\]\(https:.*\)\n\[✅ carol approved #7/);
  assert.deepEqual(await summary(9), []);
});

test("one alert that waited is sent as itself", async () => {
  const { github, pr, check, summary } = await setupTriage();
  github.event(pr, "IssueComment", "bob");
  await check();
  assert.deepEqual((await summary(4)).map((card) => card.title), ['💬 bob commented on #7 "Fix login"']);
});

test("nothing is held back when Prism is down, or when the user wants everything", async () => {
  const { github, pr, asked, state, check, settings } = await setupTriage();
  state.down = true;
  github.event(pr, "IssueComment", "bob");
  assert.equal((await check()).length, 1);
  state.down = false;
  await createAlertTools(settings).run(ALICE, "set_alert_style", { style: "everything" });
  github.event(pr, "IssueComment", "bob");
  assert.equal((await check()).length, 1);
  assert.equal(asked.length, 1);
});

/** Alice has reminders that were just sent. `finished` and `more` are Prism's answers for each reminder's text. */
async function setupReplies(texts: string[], repeat: "none" | "daily" = "none") {
  const kit = await setupGitHub();
  let now = parseIndiaTime("2026-12-25T09:00")!;
  const reminders = createReminders(kit.asUser, () => now);
  for (const text of texts) await reminders.create(ALICE, { text, at: now, repeat, followUp: { minutes: 60, times: 3 } });
  await reminders.sendDue(ALICE);
  const answers = { finished: {} as Record<string, number>, more: 0, all: 0, named: 0 };
  let verSaid: unknown;
  const decide: Decide = async ({ reminder, ver_said }: any) => (ver_said && (verSaid = ver_said), { all: answers.all, named: answers.named, finished: answers.finished[reminder] ?? 0, more: answers.more }) as any;
  let modelCalls = 0;
  const answer = createAgent({
    store: createChatStore(kit.asUser), dailyLimit: () => 99, readReply: createReplyReader(decide, reminders, () => now),
    chat: async () => (modelCalls++, { text: "model", toolCalls: [] }),
  });
  const tap = createButtonHandler({
    ...kit, reminders, github: kit.tools, store: createChatStore(kit.asUser), settings: createSettings(kit.asUser),
    invited: new Set([ALICE]), dailyLimit: () => 9, chat: async () => assert.fail(), logError: (_, error) => assert.fail(String(error)),
  });
  return {
    ...kit, reminders, answers, tap, modelCalls: () => modelCalls, verSaid: () => verSaid, later: (hours: number) => void (now = new Date(now.getTime() + hours * HOUR)),
    say: async (text: string): Promise<any> => answer(ALICE, text),
  };
}

test("saying it's done finishes the reminder at once, and it can be undone", async () => {
  const { say, answers, reminders, modelCalls, outbox, sent, tap } = await setupReplies(["Pay the *bill*", "Call mom"]);
  answers.finished = { "Pay the *bill*": 0.95 };
  const reply = await say("paid it");
  assert.equal(reply.text, "✅ Done! **Pay the \\*bill\\***");
  assert.equal(modelCalls(), 0);
  assert.deepEqual((await reminders.list(ALICE)).map(({ text }) => text), ["Call mom"]);
  await outbox.post(ALICE, { title: "", lines: [], text: reply.text, ...reply.controls });
  const results: unknown[] = [];
  await tap({ userId: ALICE, cardId: sent.at(-1)!.id, index: 0, update: async (_, __, result) => void results.push(result), reply: async () => {} });
  assert.match(String(results[0]), /remind you Fri, 25 Dec, 10:00 am/);
  assert.equal((await reminders.list(ALICE)).length, 2);
});

test("anything less than a clear answer goes to the agent", async () => {
  const { say, answers, reminders, modelCalls, later } = await setupReplies(["Pay the bill", "Call mom"]);
  const cases: [Record<string, number>, number][] = [
    [{ "Pay the bill": 0.6 }, 0], // Not sure.
    [{ "Pay the bill": 0.95, "Call mom": 0.95 }, 0], // Fits both.
    [{ "Pay the bill": 0.95 }, 0.9], // Asks for something else too.
  ];
  for (const [finished, more] of cases) {
    Object.assign(answers, { finished, more });
    assert.equal(await say("done"), "model");
  }
  later(13);
  Object.assign(answers, { finished: { "Pay the bill": 0.95 }, more: 0 });
  assert.equal(await say("done"), "model"); // The reminder was sent long ago.
  assert.equal(modelCalls(), 4);
  assert.equal((await reminders.list(ALICE)).length, 2);
});

test("finishing a repeating reminder keeps the next one, and undo only works until it is sent", async () => {
  const { say, answers, reminders, later } = await setupReplies(["Plan my day"], "daily");
  const [{ id, dueAt }] = (await reminders.list(ALICE)) as [any];
  answers.finished = { "Plan my day": 0.95 };
  assert.match((await say("ho gaya")).text, /Next: Sat, 26 Dec, 9:00 am/);
  assert.ok(await reminders.reopen(ALICE, id, dueAt.toISOString()));
  assert.equal(await reminders.reopen(ALICE, id, dueAt.toISOString()), undefined);
  await say("ho gaya");
  later(25);
  await reminders.sendDue(ALICE);
  assert.equal(await reminders.reopen(ALICE, id, dueAt.toISOString()), undefined);
});

test("spots a reply that claims something was done, in any language", async () => {
  const asked: object[] = [];
  const reader = (action: number, lookup = 0) => createClaimReader((async (state: object) => (asked.push(state), { action, lookup })) as Decide);
  assert.equal(await reader(0)("Reminder set for 9!"), true);
  assert.equal(await reader(0)("Kal yaad ho gaya"), true);
  assert.deepEqual(asked, []);
  assert.equal(await reader(0.9)("மாற்றிவிட்டேன்."), true);
  assert.equal(await reader(0.1, 0.9)("आपके पास 2 PR हैं।"), true);
  assert.equal(await reader(0.1, 0.3)("வணக்கம்!"), false);
  assert.equal(asked.length, 3);
});

test("a claim that can't be checked goes back to the model once", async () => {
  const { asUser } = await openTestDatabase();
  let calls = 0;
  const answer = createAgent({
    store: createChatStore(asUser), dailyLimit: () => 9,
    tools: { definitions: [], describe: async () => "", run: async () => ({}) },
    chat: async () => ({ text: `draft ${++calls}`, toolCalls: [] }),
    readClaim: async () => { throw new Error("down"); },
  });
  assert.equal(await answer(ALICE, "hi"), "draft 2");
});

test("the agent knows which reminders are waiting, so it can finish one when Prism isn't sure", async () => {
  const { reminders, outbox } = await setupReplies(["Walk my dog"]);
  await reminders.create(ALICE, { text: "Call mom", at: new Date("2027-01-01T09:00:00+05:30"), repeat: "none", followUp: { minutes: 60, times: 3 } });
  const tools = createReminderTools(reminders, outbox, () => parseIndiaTime("2026-12-25T09:05")!);
  const [dog] = await reminders.list(ALICE);
  const state = await tools.expect!(ALICE);
  assert.match(state, new RegExp(`"id":"${dog!.id}","text":"Walk my dog"`));
  assert.doesNotMatch(state, /Call mom/);
  await tools.run(ALICE, "finish_reminders", { ids: [dog!.id] });
  assert.equal(await tools.expect!(ALICE), "");
});

test("a casual ho gaya is sure enough", async () => {
  const { say, answers, reminders } = await setupReplies(["Walk my dog"]);
  answers.finished = { "Walk my dog": 0.74 };
  assert.match((await say("ho gaya")).text, /Done!/);
  assert.deepEqual(await reminders.list(ALICE), []);
});

test("both finishes both, after Ver asked which one, and each can be undone", async () => {
  const { say, answers, reminders, outbox, sent, tap, verSaid } = await setupReplies(["Walk my dog", "Call mom"]);
  answers.finished = { "Walk my dog": 0.95, "Call mom": 0.95 };
  answers.all = 0.95;
  assert.equal(await say("done"), "model"); // It doesn't say that it means all of them.
  assert.equal((await reminders.list(ALICE)).length, 2);
  answers.named = 0.95;
  const reply = await say("both");
  assert.equal(verSaid(), "model");
  assert.equal(reply.text, "✅ Done!\n- **Walk my dog**\n- **Call mom**");
  assert.deepEqual(await reminders.list(ALICE), []);
  await outbox.post(ALICE, { title: "", lines: [], text: reply.text, ...reply.controls });
  await tap({ userId: ALICE, cardId: sent.at(-1)!.id, index: 101, update: async () => {}, reply: async () => {} });
  assert.deepEqual((await reminders.list(ALICE)).map(({ text }) => text), ["Call mom"]);
});
