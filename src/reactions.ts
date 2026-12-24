/** The only emojis Ver reacts with. None of them claims that something was done. */
const REACTIONS = ["❤️", "😂", "🎉", "🔥", "💪", "👍", "👀", "😮", "😢"];

/** Asks for a reaction inside the normal reply, so it needs no extra request to the model. */
export const REACTION_REMINDER =
  `You can also react to the user's latest message with one emoji, like a friend would. To react, start your reply with [react: emoji], using one of ${REACTIONS.join(" ")}. ` +
  "React when the message has good or bad news, a win, thanks, a joke, a feeling, or something they are about to do themselves. " +
  "Don't react to greetings, questions, or requests for you to do something, such as setting or deleting a reminder. Still write your normal reply after it, and never mention the reaction.";

const plain = (emoji: string) => emoji.replaceAll("\uFE0F", "").trim();

/** Takes the reaction out of a reply. Anything outside the list is dropped, so it never reaches the user. */
export function takeReaction(reply: string): { text: string; reaction?: string } {
  let reaction: string | undefined;
  const text = reply.replace(/[ \t]*\[react(?:ion)?:([^\]\n]*)\][ \t]*/gi, (_, emoji: string) => {
    reaction ??= REACTIONS.find((known) => plain(known) === plain(emoji));
    return " ";
  });
  return { text: text === reply ? reply : text.trim(), ...(reaction && { reaction }) };
}
