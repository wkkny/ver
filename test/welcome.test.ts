import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { REPLIES } from "../src/handler.ts";
import { createSendDM, createWelcomeHandler, WELCOME, type Message } from "../src/welcome.ts";

const ALICE = "111111111111111111";
const STRANGER = "333333333333333333";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const added = (id: string) => ({ type: 1, event: { type: "APPLICATION_AUTHORIZED", data: { integration_type: 1, user: { id } } } });

function request(payload: unknown, { age = 0, tamper = false } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const body = JSON.stringify(payload);
  const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");
  return new Request("https://ver.test/api/discord-events", {
    method: "POST",
    body: tamper ? body + " " : body,
    headers: { "x-signature-ed25519": signature, "x-signature-timestamp": timestamp },
  });
}

function setup(fail = false) {
  const sent: [string, Message][] = [];
  const handle = createWelcomeHandler({
    publicKey: publicHex,
    invited: new Set([ALICE]),
    sendDM: async (id, text) => {
      if (fail) throw new Error("down");
      sent.push([id, text]);
    },
  });
  return { handle, sent };
}

test("welcomes an invited user who adds Ver, and tells others it is invite-only", async () => {
  const { handle, sent } = setup();
  assert.equal((await handle(request(added(ALICE)))).status, 204);
  assert.equal((await handle(request(added(STRANGER)))).status, 204);
  assert.deepEqual(sent, [[ALICE, WELCOME], [STRANGER, { content: REPLIES.notInvited }]]);
});

test("answers Discord's ping and ignores other events", async () => {
  const { handle, sent } = setup();
  assert.equal((await handle(request({ type: 0 }))).status, 204);
  assert.equal((await handle(request({ type: 1, event: { type: "APPLICATION_DEAUTHORIZED", data: { user: { id: ALICE } } } }))).status, 204);
  assert.deepEqual(sent, []);
});

test("rejects requests that are changed, old or unsigned", async () => {
  const { handle, sent } = setup();
  assert.equal((await handle(request(added(ALICE), { tamper: true }))).status, 401);
  assert.equal((await handle(request(added(ALICE), { age: 3600 }))).status, 401);
  assert.equal((await handle(new Request("https://ver.test", { method: "POST", body: "{}" }))).status, 401);
  assert.deepEqual(sent, []);
});

test("asks Discord to retry when the DM fails", async () => {
  assert.equal((await setup(true).handle(request(added(ALICE)))).status, 500);
});

test("opens a DM and sends without allowing pings", async () => {
  const calls: { url: string; body: any }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    return Response.json({ id: "42" });
  }) as unknown as typeof fetch;
  await createSendDM("token", fake)(ALICE, { content: "hi" });
  assert.equal(calls[0]!.body.recipient_id, ALICE);
  assert.match(calls[1]!.url, /\/channels\/42\/messages$/);
  assert.deepEqual(calls[1]!.body.allowed_mentions, { parse: [] });
});
