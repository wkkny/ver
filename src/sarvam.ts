export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ToolDefinition = { type: "function"; function: { name: string; description: string; parameters: object } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; tool_call_id: string };

export type ChatReply = { text: string; toolCalls: ToolCall[] };
export type Chat = (messages: ChatMessage[], options?: { tools?: ToolDefinition[]; signal?: AbortSignal }) => Promise<ChatReply>;

// The model thinks before it answers, and that counts towards max_tokens. Too low a limit gives empty replies.
const URL = "https://api.sarvam.ai/v2/chat/completions";

export class SarvamError extends Error {}

export function createSarvamChat(apiKey: string, fetchFn: typeof fetch = fetch, timeoutMs = 45_000): Chat {
  return async (messages, { tools, signal } = {}) => {
    let response: Response;
    let body: any;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      response = await fetchFn(URL, {
        method: "POST",
        headers: { "api-subscription-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "sarvam-105b", messages, max_tokens: 6000, temperature: 0.4, ...(tools?.length && { tools }) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      body = await response.json().catch(() => undefined);
    } catch (error) {
      throw new SarvamError(`Request failed: ${error instanceof Error ? error.name : "unknown"}`);
    }
    if (!response.ok) throw new SarvamError(`HTTP ${response.status}`);
    const message = body?.choices?.[0]?.message;
    const text = message?.content?.trim() ?? "";
    const toolCalls = message?.tool_calls ?? [];
    if (!text && !toolCalls.length) throw new SarvamError("Empty reply");
    return { text, toolCalls };
  };
}
