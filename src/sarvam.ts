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

export function createSarvamChat(request: SarvamRequest, timeoutMs = 45_000): Chat {
  return async (messages, { tools, signal } = {}) => {
    // The model thinks before it answers, and that counts towards max_tokens. Too low a limit gives empty replies.
    const body = await request("/v2/chat/completions",
      { model: "sarvam-105b", messages, max_tokens: 6000, temperature: 0.4, ...(tools?.length && { tools }) }, { timeoutMs, signal });
    const message = body?.choices?.[0]?.message;
    // Without tools to call, the model sometimes writes a tool call into its reply.
    const text = (message?.content ?? "").replace(/<\|tool_calls?_[\s\S]*$/, "").trim();
    const toolCalls = message?.tool_calls ?? [];
    if (!text && !toolCalls.length) throw new SarvamError("Empty reply");
    return { text, toolCalls };
  };
}
