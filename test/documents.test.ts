import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { createAgent } from "../src/agent.ts";
import { createChatStore } from "../src/chat-store.ts";
import { countPages, createDocumentReader, createExtractor, describeDocument, PROBLEMS, remindAt, type Details, type SentFile } from "../src/documents.ts";
import { createReminderTools } from "../src/reminders/tools.ts";
import { createSarvam, SarvamError, type ChatMessage } from "../src/sarvam.ts";
import { ALICE, openTestDatabase, setupGitHub } from "./support.ts";

const NOW = new Date("2026-12-25T12:00:00+05:30");
const BILL = {
  title: "Electricity Bill", from: "Suryodaya Electricity",
  to_dos: [
    { task: "Attend the meeting", date: "2027-01-09", time: "10:30", amount: null, kind: "event" },
    { task: "Pay the electricity bill", date: "2027-01-04", time: null, amount: 1846, kind: "deadline" },
    { task: "Do something", date: null }, { task: "Impossible", date: "2027-13-45" }, null,
  ],
  facts: [{ label: "Bill No", value: "SE/12" }, { label: "Empty", value: null }],
};
const DETAILS: Details = {
  title: "Electricity Bill", from: "Suryodaya Electricity",
  toDos: [
    { task: "Pay the electricity bill", date: "2027-01-04", event: false, amount: 1846 },
    { task: "Attend the meeting", date: "2027-01-09", event: true, time: "10:30" },
  ],
  facts: [{ label: "Bill No", value: "SE/12" }],
};

function setup(states: object[], result: unknown = BILL) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/extract")) return Response.json({ job_id: "job", status: "pending" }, { status: 201 });
    if (url.endsWith("/job/status")) return Response.json(states.length > 1 ? states.shift() : states[0]);
    if (url.endsWith("/job/results")) return Response.json({ type: "extract", result });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  let time = 0;
  return { calls, extract: createExtractor(createSarvam("key", fetchFn), { wait: async (ms) => void (time += ms), now: () => time }) };
}

test("a document is read as one job, and only complete dates are kept", async () => {
  const { calls, extract } = setup([{ status: "pending" }, { status: "running" }, { status: "completed" }]);
  assert.deepEqual(await extract([new File(["one"], "1.jpg"), new File(["two"], "2.jpg")]), DETAILS);
  const form = calls[0]!.init.body as FormData;
  assert.deepEqual([form.getAll("file").length, form.get("language"), JSON.parse(String(form.get("schema"))).type], [2, "indic", "object"]);
  assert.equal(calls.length, 5);
});

test("an unreadable document is not an error, but a failed or endless job is", async () => {
  const file = [new File(["x"], "x.jpg")];
  assert.equal(await setup([{ status: "failed", documents: [{ error: { code: "DOCUMENT_UNREADABLE" } }] }]).extract(file), undefined);
  await assert.rejects(setup([{ status: "failed", error: { code: "SERVICE_UNAVAILABLE" } }]).extract(file), SarvamError);
  await assert.rejects(setup([{ status: "running" }]).extract(file), /too long/);
});

test("a strange result becomes an empty one", async () => {
  for (const result of [null, {}, { to_dos: "none", facts: [1] }]) assert.deepEqual(await setup([{ status: "completed" }], result).extract([]), { toDos: [], facts: [] });
});

test("reminds the day before, or later when there is no time left", () => {
  const at = (toDo: object, now = NOW) => remindAt({ task: "x", date: "2027-01-04", event: false, ...toDo }, now)?.toISOString();
  const india = (text: string) => new Date(`${text}+05:30`).toISOString();
  assert.equal(at({}), india("2027-01-03T10:00"));
  assert.equal(at({ event: true, time: "10:30" }), india("2027-01-03T18:00"));
  assert.equal(at({ date: "2026-12-25" }), india("2026-12-25T18:00"));
  assert.equal(at({ date: "2026-12-26" }), india("2026-12-26T09:00"));
  assert.equal(at({ date: "2026-12-25", time: "16:00" }), india("2026-12-25T15:00"));
  assert.equal(at({ date: "2026-12-26", time: "08:00" }), india("2026-12-26T07:00"));
  assert.equal(at({ date: "2026-12-24" }), undefined);
});

test("the agent gets finished reminder texts and times", () => {
  const { to_dos } = JSON.parse(describeDocument({ ...DETAILS, toDos: [...DETAILS.toDos, { task: "Send the form", date: "2026-12-20", event: false }] }, NOW));
  assert.deepEqual(to_dos, [
    { reminder_text: "Pay the electricity bill (₹1,846, due Mon, 4 Jan)", remind_at: "2027-01-03T10:00", reminder_kind: "task" },
    { reminder_text: "Attend the meeting (on Sat, 9 Jan 10:30)", remind_at: "2027-01-08T18:00", reminder_kind: "event" },
    { task: "Send the form (due Sun, 20 Dec)", over: true },
  ]);
});

const plainPdf = (pages: number) => Buffer.from(`%PDF-1.4\n<< /Type /Pages /Count ${pages} >>\n${"<< /Type /Page /Parent 1 0 R >>\n".repeat(pages)}`);

test("counts the pages of a PDF, also inside compressed parts", () => {
  assert.equal(countPages(plainPdf(3)), 3);
  const packed = Buffer.concat([Buffer.from("%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /Filter /FlateDecode >>\nstream\r\n"), deflateSync(plainPdf(12)), Buffer.from("\nendstream")]);
  assert.equal(countPages(packed), 12);
  assert.equal(countPages(Buffer.from("not a pdf")), 0);
});

test("turns down files it can't read before they cost anything", async () => {
  const { asUser } = await openTestDatabase();
  const store = createChatStore(asUser);
  let read = 0;
  const reader = (data: Buffer | string, dailyLimit = 9) => createDocumentReader({
    store, dailyLimit: () => dailyLimit, clock: () => NOW, extract: async () => (read++, DETAILS),
    fetchFn: async () => new Response(new Uint8Array(Buffer.from(data))),
  });
  const pdf: SentFile = { url: "https://cdn.test/a", name: "a.pdf", type: "application/pdf", bytes: 100 };
  const problem = async (files: SentFile[], data: Buffer | string = plainPdf(1), limit?: number) => {
    const result = await reader(data, limit)(ALICE, files);
    return "problem" in result ? result.problem : undefined;
  };
  assert.equal(await problem([{ ...pdf, type: "application/zip" }]), PROBLEMS.type);
  assert.equal(await problem([{ ...pdf, bytes: 11 * 1024 * 1024 }]), PROBLEMS.tooLong);
  assert.equal(await problem(Array(6).fill(pdf)), PROBLEMS.tooLong);
  assert.equal(await problem([pdf, pdf], plainPdf(6)), PROBLEMS.tooLong);
  assert.equal(await problem([pdf], "encrypted"), PROBLEMS.unreadable);
  await store.start(ALICE, 1);
  assert.match((await problem([pdf], plainPdf(1), 1))!, /used all 1/);
  assert.equal(read, 0);
  assert.equal(await problem([pdf]), undefined);
  assert.equal(read, 1);
});

test("a document sent without words becomes reminders, and can be asked about later", async () => {
  const kit = await setupGitHub();
  const seen: ChatMessage[][] = [];
  const document = describeDocument(DETAILS, NOW);
  const [first] = JSON.parse(document).to_dos;
  const answer = createAgent({
    store: createChatStore(kit.asUser), dailyLimit: () => 9, clock: () => NOW,
    tools: createReminderTools(kit.reminders, kit.outbox, () => NOW),
    chat: async (messages) => {
      seen.push([...messages]);
      return seen.length === 1
        ? { text: "", toolCalls: [{ id: "1", type: "function", function: { name: "create_reminder", arguments: JSON.stringify({ text: first.reminder_text, at: first.remind_at, kind: first.reminder_kind }) } }] }
        : { text: "An electricity bill. I'll remind you.", toolCalls: [] };
    },
    readReply: async () => assert.fail("a document is never a reply to a reminder"),
  });
  await answer(ALICE, "", { document });
  const [reminder] = await kit.reminders.list(ALICE);
  assert.deepEqual([reminder?.text, reminder?.dueAt.toISOString()], [first.reminder_text, "2027-01-03T04:30:00.000Z"]);
  assert.match(seen[0]!.at(-1)!.content, /just sent a document without a word/);
  await createAgent({ store: createChatStore(kit.asUser), dailyLimit: () => 9, chat: async (messages) => (seen.push([...messages]), { text: "SE/12", toolCalls: [] }) })(ALICE, "what was the bill number?");
  assert.match(JSON.stringify(seen.at(-1)), /SE\/12/);
  assert.doesNotMatch(seen.at(-1)!.at(-1)!.content, /just sent a document/);
  await createAgent({ store: createChatStore(kit.asUser), dailyLimit: () => 9, chat: async (messages) => (seen.push([...messages]), { text: "A bill", toolCalls: [] }) })(ALICE, "what is this?", { document });
  assert.match(seen.at(-1)!.at(-1)!.content, /Do only what the message asks/);
});
