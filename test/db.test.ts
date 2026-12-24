import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createAgent } from "../src/agent.ts";
import { createChatStore, deleteOldMessages } from "../src/chat-store.ts";
import { createAsUser, migrate, type Transaction } from "../src/db.ts";
import { SarvamError, type Chat, type ChatMessage } from "../src/sarvam.ts";

const ALICE = "111111111111111111";
const BOB = "222222222222222222";

/** A real Postgres running inside the test. */
async function setup() {
  const lite = new PGlite();
  const transaction: Transaction = (run) =>
    lite.transaction((tx) =>
      run(async (sql, params) => (params ? (await tx.query(sql, params)).rows : ((await tx.exec(sql)).at(-1)?.rows ?? []))),
    ) as Promise<any>;
  await migrate(transaction);
  const asUser = createAsUser(transaction);
  return { transaction, asUser, store: createChatStore(asUser) };
}

function recorder(reply: (count: number) => string = () => "ok") {
  const calls: ChatMessage[][] = [];
  const chat: Chat = async (messages) => (calls.push(messages), reply(calls.length));
  return { calls, chat };
}

test("migrating again changes nothing", async () => {
  const { transaction, store } = await setup();
  await store.start(ALICE, 5);
  await store.save(ALICE, "hi", "hello");
  await migrate(transaction);
  assert.equal((await store.start(ALICE, 5))?.length, 2);
});

test("the database hides and protects other users' rows, even from a query with no filter", async () => {
  const { transaction, asUser, store } = await setup();
  for (const id of [ALICE, BOB]) {
    await store.start(id, 5);
    await store.save(id, `secret of ${id}`, "ok");
  }
  await asUser(ALICE, async (query) => {
    assert.deepEqual(await query("select distinct user_id from messages"), [{ user_id: ALICE }]);
    assert.deepEqual(await query("select id from users"), [{ id: ALICE }]);
    await query("update usage set requests = 99");
  });
  assert.deepEqual(await transaction((query) => query("select requests from usage where user_id = $1", [BOB])), [{ requests: 1 }]);
  await assert.rejects(
    asUser(ALICE, (query) => query("insert into messages (user_id, role, content) values ($1, 'user', 'fake')", [BOB])),
    /row-level security/,
  );
});

test("a user's access ends with their transaction", async () => {
  const { transaction, asUser } = await setup();
  await asUser(ALICE, (query) => query("select 1"));
  const [row] = await transaction((query) =>
    query("select current_user <> 'ver_app' as reset, coalesce(current_setting('ver.user_id', true), '') as id"));
  assert.deepEqual(row, { reset: true, id: "" });
});

test("a conversation survives a restart and stays separate for each user", async () => {
  const { store } = await setup();
  const { calls, chat } = recorder();
  const start = () => createAgent({ chat, store, dailyLimit: () => 5 });
  await start()(ALICE, "my secret");
  await start()(BOB, "hello");
  await start()(ALICE, "again");
  assert.doesNotMatch(JSON.stringify(calls[1]), /my secret/);
  assert.deepEqual(calls[2]!.slice(1).map((message) => message.content), ["my secret", "ok", "again"]);
});

test("a failed request is not added to the conversation", async () => {
  const { store } = await setup();
  const { calls, chat } = recorder((count) => {
    if (count === 1) throw new SarvamError("down");
    return "ok";
  });
  const answer = createAgent({ chat, store, dailyLimit: () => 5 });
  await assert.rejects(answer(ALICE, "lost"));
  await answer(ALICE, "next");
  assert.doesNotMatch(JSON.stringify(calls[1]), /lost/);
});

test("stops at the daily limit, for that user only, until the next day", async () => {
  const { transaction, store } = await setup();
  const { calls, chat } = recorder();
  const answer = createAgent({ chat, store, dailyLimit: (id) => (id === ALICE ? 1 : 2) });
  await answer(ALICE, "one");
  assert.match(await answer(ALICE, "two"), /all 1 of today's messages/);
  assert.equal(await answer(BOB, "one"), "ok");
  assert.equal(calls.length, 2);
  await transaction((query) => query("update usage set day = day - 1"));
  assert.equal(await answer(ALICE, "three"), "ok");
});

test("deletes messages after 30 days", async () => {
  const { transaction, store } = await setup();
  await store.start(ALICE, 5);
  await store.save(ALICE, "old", "old");
  await transaction((query) => query("update messages set created_at = now() - interval '31 days'"));
  await store.save(ALICE, "new", "new");
  await deleteOldMessages(transaction);
  assert.deepEqual(await transaction((query) => query("select distinct content from messages")), [{ content: "new" }]);
});
