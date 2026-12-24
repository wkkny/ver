export const DISCORD_LIMIT = 2000;

/** Splits text into messages Discord accepts, at a paragraph, line or space where possible. */
export function splitMessage(text: string, limit = DISCORD_LIMIT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1);
    const cut = ["\n\n", "\n", " "].map((mark) => window.lastIndexOf(mark)).find((at) => at > 0) ?? limit;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}
