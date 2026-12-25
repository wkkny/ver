import { inflateSync } from "node:zlib";
import { limitReached, type ChatStore } from "./chat-store.ts";
import { SarvamError, type SarvamRequest } from "./sarvam.ts";
import { inIndia, parseIndiaTime } from "./time.ts";

/** A file the user sent. The link comes from Discord. */
export type SentFile = { url: string; name: string; type: string; bytes: number };
export type ToDo = { task: string; date: string; time?: string; amount?: number; event: boolean };
export type Details = { title?: string; from?: string; toDos: ToDo[]; facts: { label: string; value: string }[] };
export type Extract = (files: File[]) => Promise<Details | undefined>;
/** `document` is what the agent sees. */
export type ReadFiles = (userId: string, files: SentFile[]) => Promise<{ document: string } | { problem: string }>;

const JOBS = "/doc-ai/v1/job";
const READ_LIMIT_MS = 90_000;
const MAX_FILES = 5;
const MAX_PAGES = 10; // Each page costs credits, and one job can take 500.
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TO_DOS = 10;
const MAX_FACTS = 30;
const DAY_MS = 86_400_000;
const TYPES = ["application/pdf", "image/jpeg", "image/png"];

export const PROBLEMS = {
  type: "I can only read text, audio, PDFs, and JPG or PNG photos.",
  tooLong: `That's too much for me to read. Could you send up to ${MAX_FILES} files, with ${MAX_PAGES} pages in all?`,
  unreadable: "I couldn't read that. Could you try a sharper, brighter photo?",
};

const field = (type: string, description: string, more: object = {}) => ({ type, description, ...more });
const list = (description: string, properties: object) => field("array", description, { items: { type: "object", properties } });
const SCHEMA = {
  type: "object",
  properties: {
    title: field("string", "The title or heading, as printed"),
    from: field("string", "The company, school, office or person that sent this, as printed"),
    to_dos: list("Everything the reader has to do, pay, attend or prepare for, with its date. One entry for each thing: if it has several dates, use the first. Leave out issue dates, past periods, and what happens if the reader is late.", {
      task: field("string", "What the reader has to do, in English, starting with a verb, such as: Pay the electricity bill"),
      date: field("string", "The date as YYYY-MM-DD. Null if any part is missing"),
      time: field("string", "The time it starts or ends, as 24-hour HH:MM. Null if no time is printed"),
      amount: field("number", "The amount to pay in INR, digits only. Null if there is nothing to pay"),
      kind: field("string", "deadline: must be done by this date. event: happens on this date, such as a meeting or a power cut", { enum: ["deadline", "event"] }),
    }),
    facts: list("Other facts the reader may ask about, such as account numbers, amounts, places, end times, contacts, late fees and what to bring", {
      label: field("string", "A short name in English"),
      value: field("string", "The value, as printed"),
    }),
  },
};

const clean = (value: unknown, limit = 200) => (typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, limit) : "");

function toDetails(result: any): Details {
  const rows = (value: unknown): any[] => (Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : []);
  const [title, from] = [clean(result?.title), clean(result?.from)];
  return {
    ...(title && { title }), ...(from && { from }),
    toDos: rows(result?.to_dos).flatMap((row) => {
      const [task, date] = [clean(row.task), clean(row.date)];
      if (!task || !/^\d{4}-\d\d-\d\d$/.test(date) || !parseIndiaTime(date)) return [];
      return [{
        task, date, event: row.kind === "event",
        ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(clean(row.time)) && { time: clean(row.time) }),
        ...(Number(row.amount) > 0 && { amount: Number(row.amount) }),
      }];
    }).sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_TO_DOS),
    facts: rows(result?.facts).map((row) => ({ label: clean(row.label), value: clean(row.value) })).filter(({ label, value }) => label && value).slice(0, MAX_FACTS),
  };
}

type Options = { wait?: (ms: number) => Promise<void>; now?: () => number };

/** Reads dates, amounts and other facts from documents with Sarvam Document AI. Several files are read as one document. */
export function createExtractor(request: SarvamRequest, { wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now }: Options = {}): Extract {
  return async (files) => {
    const form = new FormData();
    for (const file of files) form.append("file", file);
    form.set("schema", JSON.stringify(SCHEMA));
    // "indic" reads every Indian language, and English too.
    form.set("language", "indic");
    const deadline = now() + READ_LIMIT_MS;
    const { job_id } = await request(`${JOBS}/extract`, form, { timeoutMs: 60_000 });
    for (;;) {
      await wait(1_500);
      const { status, error, documents } = await request(`${JOBS}/${job_id}/status`);
      if (status === "completed" || status === "partially_completed") return toDetails((await request(`${JOBS}/${job_id}/results`))?.result);
      if (status === "failed" || status === "rejected") {
        const code = error?.code ?? documents?.[0]?.error?.code;
        if (["DOCUMENT_UNREADABLE", "OCR_FAILED"].includes(code)) return undefined;
        throw new SarvamError(`Document job: ${status}`);
      }
      if (now() > deadline) throw new SarvamError("Document job took too long");
    }
  };
}

/** Counts the pages of a PDF. Many PDFs list their pages inside compressed parts, so those are opened too. */
export function countPages(pdf: Buffer): number {
  const raw = pdf.toString("latin1");
  const count = (text: string) => text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  let pages = count(raw);
  for (const match of raw.matchAll(/\/ObjStm\b[\s\S]{0,300}?stream\r?\n/g)) {
    try {
      pages += count(inflateSync(pdf.subarray(match.index + match[0].length), { maxOutputLength: 20_000_000 }).toString("latin1"));
    } catch {
      // Damaged or encrypted. If no pages are found at all, the file is turned down.
    }
  }
  return pages;
}

/** Picks when to remind: the day before if there's time, or else on the day. Nothing if it's over. */
export function remindAt({ date, time, event }: ToDo, now: Date): Date | undefined {
  const at = (clock: string, daysBefore = 0) => new Date(parseIndiaTime(`${date}T${clock}`)!.getTime() - daysBefore * DAY_MS);
  const end = at(time ?? "23:59");
  const choices = [event ? at("18:00", 1) : at("10:00", 1), at("09:00"), ...(time ? [new Date(end.getTime() - 3_600_000)] : [at("18:00")])];
  return choices.find((choice) => choice > now && choice < end);
}

const toLocalTime = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16);

/** Writes the facts for the agent. The times are worked out here, because the model gets dates wrong. */
export function describeDocument({ title, from, toDos, facts }: Details, now: Date): string {
  const day = (date: string) => inIndia(parseIndiaTime(date)!).split(/,? \d+:/)[0]!.replace(/,? at$/, "");
  return JSON.stringify({
    title, from,
    to_dos: toDos.map((toDo) => {
      const remind = remindAt(toDo, now);
      const about = [toDo.amount && `₹${toDo.amount.toLocaleString("en-IN")}`, `${toDo.event ? "on" : "due"} ${day(toDo.date)}${toDo.time ? ` ${toDo.time}` : ""}`].filter(Boolean).join(", ");
      return remind
        ? { reminder_text: `${toDo.task} (${about})`, remind_at: toLocalTime(remind), reminder_kind: toDo.event ? "event" : "task" }
        : { task: `${toDo.task} (${about})`, over: true };
    }),
    facts,
  });
}

type ReaderOptions = { extract: Extract; store: ChatStore; dailyLimit: (userId: string) => number; fetchFn?: typeof fetch; clock?: () => Date };

/** Reads the photos and PDFs a user sent. Ver never saves the files. */
export function createDocumentReader({ extract, store, dailyLimit, fetchFn = fetch, clock = () => new Date() }: ReaderOptions): ReadFiles {
  return async (userId, files) => {
    if (files.some(({ type }) => !TYPES.includes(type.split(";")[0]!))) return { problem: PROBLEMS.type };
    if (files.length > MAX_FILES || files.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_BYTES) return { problem: PROBLEMS.tooLong };
    // Checked first, because reading costs credits too.
    const limit = dailyLimit(userId);
    if (!(await store.hasRequestsLeft(userId, limit))) return { problem: limitReached(limit) };
    let pages = 0;
    const downloaded = await Promise.all(files.map(async ({ url, name, type }) => {
      const response = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error("Discord did not return the file");
      const data = Buffer.from(await response.arrayBuffer());
      const count = type.startsWith("application/pdf") ? countPages(data) : 1;
      pages += count;
      return { data, name, type, count };
    }));
    if (downloaded.some(({ count }) => !count)) return { problem: PROBLEMS.unreadable };
    if (pages > MAX_PAGES) return { problem: PROBLEMS.tooLong };
    const details = await extract(downloaded.map(({ data, name, type }) => new File([data], name, { type })));
    if (!details || !(details.title || details.from || details.toDos.length || details.facts.length)) return { problem: PROBLEMS.unreadable };
    return { document: describeDocument(details, clock()) };
  };
}
