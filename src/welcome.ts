import { createPublicKey, verify } from "node:crypto";
import { REPLIES } from "./handler.ts";

export type Message = { content: string; components?: object[] };

const button = (label: string, custom_id: string, style: number) => ({ type: 2, label, custom_id, style });

export const WELCOME: Message = {
  content: `**Hi, I'm Ver.** I help you stop putting things off, in English, Hinglish or 10 Indian languages. Type or send a voice message.

- ⏰ I remind you until it's done
- 📄 Send me a photo or PDF of a bill or notice, and I'll set the reminders
- 👀 I watch your GitHub PRs and issues
- 🔍 I explain why checks failed
- ✍️ I break tasks into small steps and write drafts

Email is coming soon. So, what have you been avoiding?`,
  // The bot handles these buttons, so they work while it is running.
  components: [{ type: 1, components: [button("Set a reminder", "start:reminder", 1), button("Connect GitHub", "start:connect", 2)] }],
};

const MAX_AGE_SECONDS = 15 * 60; // Discord retries failed events for up to 10 minutes.
const ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

type Options = {
  publicKey: string;
  invited: ReadonlySet<string>;
  sendDM: (userId: string, message: Message) => Promise<void>;
  now?: () => number;
};

function isFromDiscord(headers: Headers, body: string, publicKey: string, now: number) {
  const signature = headers.get("x-signature-ed25519") ?? "";
  const timestamp = headers.get("x-signature-timestamp") ?? "";
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  const key = createPublicKey({
    key: Buffer.concat([ED25519_PREFIX, Buffer.from(publicKey, "hex")]),
    format: "der",
    type: "spki",
  });
  return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, "hex"));
}

/** Handles Discord's webhook events: sends the first DM when someone adds Ver. */
export function createWelcomeHandler({ publicKey, invited, sendDM, now = Date.now }: Options) {
  return async (request: Request): Promise<Response> => {
    const body = await request.text();
    if (!isFromDiscord(request.headers, body, publicKey, now())) return new Response(null, { status: 401 });

    const payload = JSON.parse(body);
    const userId = payload.event?.data?.user?.id;
    if (payload.type === 1 && payload.event?.type === "APPLICATION_AUTHORIZED" && userId) {
      try {
        await sendDM(userId, invited.has(userId) ? WELCOME : { content: REPLIES.notInvited });
      } catch {
        return new Response(null, { status: 500 }); // Discord will retry.
      }
    }
    return new Response(null, { status: 204 });
  };
}

export function createSendDM(token: string, fetchFn: typeof fetch = fetch) {
  const post = async (path: string, body: unknown) => {
    const response = await fetchFn(`https://discord.com/api/v10${path}`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1_400), // Two calls must fit in Discord's 3-second limit.
    });
    if (!response.ok) throw new Error(`Discord returned HTTP ${response.status}`);
    return response.json();
  };
  return async (userId: string, message: Message) => {
    const channel = await post("/users/@me/channels", { recipient_id: userId });
    await post(`/channels/${channel.id}/messages`, { ...message, allowed_mentions: { parse: [] } });
  };
}
