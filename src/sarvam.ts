import { randomUUID } from "node:crypto";

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ToolDefinition = { type: "function"; function: { name: string; description: string; parameters: object } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; tool_call_id: string };

export type ChatReply = { text: string; toolCalls: ToolCall[] };
export type Chat = (messages: ChatMessage[], options?: { tools?: ToolDefinition[]; signal?: AbortSignal }) => Promise<ChatReply>;

/** Holds the HTTP status at most. Never the key, what was sent, or what came back. */
export class SarvamError extends Error {
  status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export type SarvamRequest = (path: string, body?: object | FormData, options?: { timeoutMs?: number; signal?: AbortSignal | undefined }) => Promise<any>;

/** Calls any Sarvam endpoint and returns its JSON. Without a body, it's a GET. */
export function createSarvam(apiKey: string, fetchFn: typeof fetch = fetch): SarvamRequest {
  return async (path, body, { timeoutMs = 30_000, signal } = {}) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const isForm = body instanceof FormData;
    let response: Response;
    let result: any;
    try {
      response = await fetchFn(`https://api.sarvam.ai${path}`, {
        method: body ? "POST" : "GET",
        headers: { "api-subscription-key": apiKey, ...(body && !isForm && { "Content-Type": "application/json" }) },
        ...(body && { body: isForm ? body : JSON.stringify(body) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      result = await response.json().catch(() => undefined);
    } catch (error) {
      throw new SarvamError(`Request failed: ${error instanceof Error ? error.name : "unknown"}`);
    }
    if (!response.ok) throw new SarvamError(`HTTP ${response.status}`, response.status);
    return result;
  };
}

/** Now and then the model writes a tool call into its reply instead of making it. The user must not see it, and it still has to run. */
function takeWrittenCalls(content: string, tools: ToolDefinition[]): { text: string; written: ToolCall[] } {
  const written: ToolCall[] = [];
  const text = content
    .replace(/<\|tool_calls?_[\s\S]*$/, "")
    .replace(/<function=(\w+)>([\s\S]*?)(?:<\/function>|$)/g, (_, name: string, args: string) => {
      if (tools.some((tool) => tool.function.name === name)) {
        written.push({ id: `written-${randomUUID()}`, type: "function", function: { name, arguments: args.trim() || "{}" } });
      }
      return "";
    });
  return { text: text.trim(), written };
}

type ChatOptions = { model?: string; effort?: string | undefined; timeoutMs?: number };

/** Chats with one model. Every model that Sarvam hosts takes the same request. */
export function createSarvamChat(request: SarvamRequest, { model = "sarvam-105b", effort, timeoutMs = 25_000 }: ChatOptions = {}): Chat {
  return async (messages, { tools, signal } = {}) => {
    // The model thinks before it answers, and that counts towards max_tokens. Too low a limit gives empty replies.
    const body = await request("/v2/chat/completions",
      { model, messages, max_tokens: 6000, temperature: 0.4, ...(effort && { reasoning_effort: effort }), ...(tools?.length && { tools }) }, { timeoutMs, signal });
    const message = body?.choices?.[0]?.message;
    const { text, written } = takeWrittenCalls(message?.content ?? "", tools ?? []);
    const toolCalls: ToolCall[] = message?.tool_calls?.length ? message.tool_calls : written;
    if (!text && !toolCalls.length) throw new SarvamError("Empty reply");
    return { text, toolCalls };
  };
}

// A wrong key or no credits left. Every model would refuse.
const ACCOUNT_PROBLEMS = [401, 402, 403];
const REST_MS = 60_000;

/** Asks the backup model when the main one fails. After an outage, the main model gets a minute's rest, so nobody waits for it again. */
export function createChatWithBackup(main: Chat, backup: Chat, logError: (what: string, error: unknown) => void, now: () => number = Date.now): Chat {
  let restingUntil = 0;
  return async (messages, options) => {
    if (now() < restingUntil) return backup(messages, options);
    try {
      return await main(messages, options);
    } catch (error) {
      const status = error instanceof SarvamError ? error.status : undefined;
      if (options?.signal?.aborted || (status && ACCOUNT_PROBLEMS.includes(status))) throw error;
      logError("backup model", error);
      // An empty reply or a refused request is about this message, not an outage.
      const outage = error instanceof SarvamError && (status ? status === 429 || status >= 500 : error.message !== "Empty reply");
      if (outage) restingUntil = now() + REST_MS;
      return backup(messages, options);
    }
  };
}
