import { SarvamError, type SarvamRequest } from "./sarvam.ts";

/** `language` is a code such as "ta-IN", if Saaras could tell. */
export type Transcript = { text: string; language?: string };
export type Transcribe = (audio: Blob, seconds?: number) => Promise<Transcript>;

const QUICK_LIMIT_SECONDS = 30;
const BATCH_LIMIT_MS = 120_000;
const JOBS = "/speech-to-text/job/v1";

// "codemix" writes each language in its own script and keeps English words in Latin letters, so "PR" and "bill" stay readable.
const OPTIONS = { model: "saaras:v4", mode: "codemix", language_code: "unknown" };
const KEYTERMS = ["Ver", "GitHub", "PR", "PRs", "issue", "reminder"];

type Options = { fetchFn?: typeof fetch; wait?: (ms: number) => Promise<void>; now?: () => number };

/** Turns speech into text with Saaras. Up to 30 seconds is answered at once. Longer audio goes through a batch job. */
export function createTranscriber(request: SarvamRequest, {
  fetchFn = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now,
}: Options = {}): Transcribe {
  async function quick(audio: Blob) {
    const form = new FormData();
    form.set("file", audio, "audio");
    for (const [name, value] of Object.entries(OPTIONS)) form.set(name, value);
    form.set("keyterms", JSON.stringify(KEYTERMS));
    return toTranscript(await request("/speech-to-text", form));
  }

  /** Reads or writes a file in the job's storage. The link itself gives access, so no key is sent. */
  async function storage(url: unknown, init: RequestInit = {}) {
    if (typeof url !== "string") throw new SarvamError("No storage link");
    const response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(30_000) })
      .catch((error) => { throw new SarvamError(`Storage failed: ${error?.name}`); });
    if (!response.ok) throw new SarvamError(`Storage returned HTTP ${response.status}`);
    return response;
  }

  async function batch(audio: Blob) {
    const deadline = now() + BATCH_LIMIT_MS;
    const { job_id } = await request(JOBS, { job_parameters: { ...OPTIONS, keyterms: KEYTERMS } });
    const { upload_urls } = await request(`${JOBS}/upload-files`, { job_id, files: ["audio"] });
    await storage(upload_urls?.audio?.file_url, {
      method: "PUT", body: audio, headers: { "Content-Type": audio.type || "application/octet-stream", "x-ms-blob-type": "BlockBlob" },
    });
    await request(`${JOBS}/${job_id}/start`, {});
    for (;;) {
      await wait(2_000);
      const { job_state, job_details } = await request(`${JOBS}/${job_id}/status`);
      if (job_state === "Completed") {
        const name = job_details?.[0]?.outputs?.[0]?.file_name;
        const { download_urls } = await request(`${JOBS}/download-files`, { job_id, files: [name] });
        return toTranscript(await (await storage(download_urls?.[name]?.file_url)).json());
      }
      if (job_state === "Failed" || job_state === "PartiallyCompleted") throw new SarvamError(`Batch job: ${job_state}`);
      if (now() > deadline) throw new SarvamError("Batch job took too long");
    }
  }

  return async (audio, seconds = 0) => {
    if (seconds > QUICK_LIMIT_SECONDS) return batch(audio);
    try {
      return await quick(audio);
    } catch (error) {
      // Audio files don't say how long they are. Saaras answers 400 if one is too long for the quick way.
      if (error instanceof SarvamError && error.status === 400) return batch(audio);
      throw error;
    }
  };
}

const toTranscript = (result: any): Transcript => ({
  text: String(result?.transcript ?? "").trim(),
  ...(result?.language_code && { language: result.language_code }),
});
