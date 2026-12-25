import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { createButtonHandler, createStartHandler } from "../src/buttons.ts";
import { optionIndex, withoutControls, type Card } from "../src/cards.ts";
import { createChatStore } from "../src/chat-store.ts";
import { parseControl, renderCard } from "../src/discord-cards.ts";
import { ResultWithControls } from "../src/tools.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

const card = (extra: Partial<Card> = {}): Card => ({
  title: "", lines: [], text: "Hello",
  buttons: [{ label: "Open", url: "https://a.b" }, { label: "Unmute", action: { type: "connect" } }],
  menus: [{ placeholder: "Pick", options: ["one", "two"].map((label) => ({ label, action: { type: "stop_watch", id: label } })) }],
  ...extra,
});
const render = (...args: Parameters<typeof renderCard>): any => JSON.parse(JSON.stringify(renderCard(...args)));

test("draws text with buttons and a menu, and IDs lead back to the control", () => {
  const message = render("7", card());
  assert.equal(message.content, "Hello");
  assert.equal(message.embeds, undefined);
  const [buttons, menu] = message.components.map((row: any) => row.components);
  assert.deepEqual(parseControl(buttons[1].custom_id), { cardId: "7", index: 1 });
  assert.deepEqual(parseControl(menu[0].custom_id, [menu[0].options[1].value]), { cardId: "7", index: optionIndex(0, 1) });
  assert.equal(parseControl("menu:7:0", ["x"]), undefined);
});

test("a list loses picked options, and a menu of alternatives goes away after one pick", () => {
  const menuOf = (message: any) => message.components[1]?.components[0];
  const list = render("7", card(), [optionIndex(0, 0)], "Stopped.");
  assert.equal(list.content, "Hello\n\n**Stopped.**");
  assert.deepEqual(menuOf(list).options.map((option: any) => option.label), ["two"]);
  assert.equal(menuOf(render("7", card(), [optionIndex(0, 0), optionIndex(0, 1)])), undefined);
  assert.equal(menuOf(render("7", card({ menus: [{ ...card().menus![0]!, once: true }] }), [optionIndex(0, 1)])), undefined);
});

test("used buttons go away, links stay, and one tap clears a card with a single choice", () => {
  const labels = (message: any) => message.components.flatMap((row: any) => row.components.map((item: any) => item.label ?? item.placeholder));
  assert.deepEqual(labels(render("7", card())), ["Open", "Unmute", "Pick"]);
  assert.deepEqual(labels(render("7", card(), [1])), ["Open", "Pick"]);
  assert.deepEqual(labels(render("7", card({ pickOne: true }), [1])), ["Open"]);
  assert.deepEqual(labels(render("7", withoutControls(card()), [], "Done! 🎉")), ["Open"]);
  assert.deepEqual(render("7", card({ buttons: [], menus: [] })).components, []); // Discord keeps old buttons unless it gets an empty list.
});

test("a reminder picked in one list also leaves the other", () => {
  const both = card({ buttons: [], menus: [
    { placeholder: "Done", options: ["1", "2"].map((id) => ({ label: id, action: { type: "reminder_done", id, due: "x" } })) },
    { placeholder: "Delete", options: ["1", "2"].map((id) => ({ label: id, action: { type: "reminder_delete", id } })) },
  ] });
  const left = render("7", both, [optionIndex(0, 0)]).components.map((row: any) => row.components[0].options.map((option: any) => option.label));
  assert.deepEqual(left, [["2"], ["2"]]);
});

test("stays within Discord's limits", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ label: `${i} ${"x".repeat(200)}`, description: "y".repeat(200), action: { type: "connect" as const } }));
  const message = render("7", card({ text: "z".repeat(3000), menus: [{ placeholder: "p".repeat(300), options: many }] }), [], "Done");
  assert.ok(message.content.length <= 2000 && message.content.endsWith("**Done**"));
  const menu = message.components[1].components[0];
  assert.equal(menu.options.length, 25);
  assert.ok(menu.options.every((option: any) => option.label.length <= 100 && option.description.length <= 100));
});

test("only the last tool's controls reach the reply, and the model never sees them", async () => {
  const { asUser } = await setupGitHub();
  const seen: string[] = [];
  const run = (names: string[]) => {
    let step = 0;
    return createAgent({
      store: createChatStore(asUser), dailyLimit: () => 9,
      tools: {
        definitions: [], describe: async () => "",
        run: async (_, name) => (name === "list" ? new ResultWithControls({ items: 1 }, { menus: [] }) : { changed: true }),
      },
      chat: async (messages) => {
        seen.push(JSON.stringify(messages));
        const name = names[step++];
        return { text: name ? "" : "ok", toolCalls: name ? [{ id: "1", type: "function", function: { name, arguments: "{}" } }] : [] };
      },
    });
  };
  assert.deepEqual(await run(["list"])(ALICE, "list"), { text: "ok", controls: { menus: [] } });
  assert.equal(await run(["list", "change"])(ALICE, "change"), "ok");
  assert.ok(seen.every((messages) => !messages.includes('\\"menus')));
});

test("watch, mute and failed-check controls work from a reply", async () => {
  const kit = await setupGitHub();
  const pr = kit.github.add("alice/my-app", 42, "PullRequest", "alice");
  kit.github.checks(pr, { test: "FAILURE" });
  await kit.run("start_watching", { kind: "repo", repo: "my-app" });
  const results: (string | undefined)[] = [];
  const replies: string[] = [];
  const tap = createButtonHandler({
    ...kit, github: kit.tools, store: createChatStore(kit.asUser), invited: new Set([ALICE]), dailyLimit: () => 5,
    chat: async () => ({ text: "because", toolCalls: [] }), logError: (_, error) => assert.fail(String(error)),
  });
  const press = async (controls: object, index: number) => {
    await kit.outbox.post(ALICE, { title: "", lines: [], text: "x", ...controls });
    await tap({ userId: ALICE, cardId: kit.sent.at(-1)!.id, index, update: async (_, __, result) => void results.push(result), reply: async (text) => void replies.push(text) });
  };
  const controls = async (name: string, args = {}) => ((await kit.run(name, args)) as ResultWithControls).controls;
  await press(await controls("what_needs_me"), optionIndex(0, 0));
  assert.match(replies[0]!, /^\*\*Why checks failed on #42\*\*/);
  await press(await controls("mute_alerts", { repo: "my-app", until: new Date(Date.now() + 3_600_000).toISOString() }), 0);
  assert.match(results.at(-1)!, /^Unmuted/);
  await press(await controls("list_watches"), optionIndex(0, 0));
  assert.equal(results.at(-1), "Stopped watching.");
  assert.deepEqual(await kit.run("list_watches"), { watches: [], muted: [] });
});

test("welcome buttons work for an invited user with no record yet", async () => {
  const kit = await setupGitHub({ start: async () => ({ deviceCode: "d", userCode: "ABCD-1234", url: "https://github.com/login/device", intervalMs: 1 }), poll: async () => "ended" });
  const CAROL = "444444444444444444";
  const replies: string[] = [];
  const start = createStartHandler({ ...kit, store: createChatStore(kit.asUser), invited: new Set([CAROL]) });
  await start(BOB, "connect", async (text) => void replies.push(text));
  assert.equal(kit.sent.length, 0);
  await start(CAROL, "connect", async () => {});
  assert.match(kit.sent[0]!.card.lines[0]!, /ABCD-1234/);
  await start(CAROL, "reminder", async (text) => void replies.push(text));
  assert.match(replies[0]!, /What should I remind you about/);
});

test("a reply about GitHub gets a Connect button only while it isn't connected", async () => {
  const { asUser, tools, connections } = await setupGitHub();
  const answer = createAgent({ store: createChatStore(asUser), dailyLimit: () => 9, tools, chat: async (messages) => ({ text: messages.at(-2)!.content, toolCalls: [] }) });
  assert.equal(await answer(ALICE, "about GitHub"), "about GitHub");
  await connections.disconnect(ALICE);
  const reply = await answer(ALICE, "about GitHub");
  assert.ok(typeof reply !== "string" && reply.controls?.buttons?.[0]?.label === "Connect GitHub");
  assert.equal(await answer(ALICE, "hello"), "hello");
});
