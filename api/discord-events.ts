import { loadInvited, required } from "../src/config.ts";
import { createSendDM, createWelcomeHandler } from "../src/welcome.ts";

export const POST = createWelcomeHandler({
  publicKey: required(process.env, "DISCORD_PUBLIC_KEY"),
  invited: loadInvited(process.env),
  sendDM: createSendDM(required(process.env, "DISCORD_BOT_TOKEN")),
});
