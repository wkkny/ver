export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type Chat = (messages: ChatMessage[]) => Promise<string>;

const URL = "https://api.sarvam.ai/v2/chat/completions";

export class SarvamError extends Error {}

export function createSarvamChat(apiKey: string, fetchFn: typeof fetch = fetch, timeoutMs = 45_000): Chat {
  return async (messages) => {
    let response: Response;
    let body: any;
    try {
      response = await fetchFn(URL, {
        method: "POST",
        headers: { "api-subscription-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "sarvam-105b", messages, max_tokens: 2048, temperature: 0.4 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json().catch(() => undefined);
    } catch (error) {
      throw new SarvamError(`Request failed: ${error instanceof Error ? error.name : "unknown"}`);
    }
    if (!response.ok) throw new SarvamError(`HTTP ${response.status}`);
    const text = body?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new SarvamError("Empty reply");
    return text;
  };
}
