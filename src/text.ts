export const DISCORD_LIMIT = 2000;

const FENCE = /^\s*(```|~~~)/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim());

/** Rewrites Markdown that Discord shows as raw symbols: tables, deep headings, rules, images and HTML line breaks. */
export function toDiscordMarkdown(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) inCode = !inCode;
    if (inCode || FENCE.test(line)) {
      output.push(line);
      continue;
    }
    if (line.includes("|") && lines[i + 1]?.includes("|") && TABLE_RULE.test(lines[i + 1]!)) {
      const names = cells(line);
      for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) {
        const [first, ...rest] = cells(lines[i]!);
        const details = rest.map((cell, at) => cell && (names[at + 1] ? `${names[at + 1]}: ${cell}` : cell)).filter(Boolean);
        output.push(`- ${first && !first.includes("**") ? `**${first}**` : first}${details.length ? ` · ${details.join(" · ")}` : ""}`);
      }
      i--;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    output.push(line
      .replace(/^#{1,6}\s+(.*?)\s*#*$/, (_, title: string) => `**${title.replaceAll("**", "")}**`)
      .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, label: string, url: string) => `[${label || "Image"}](${url})`)
      .replace(/<br\s*\/?>/gi, "\n"));
  }
  // Collapse the gaps left by removed lines, but leave code alone.
  return output.join("\n").split(/(```[\s\S]*?(?:```|$))/)
    .map((part, i) => (i % 2 ? part : part.replace(/\n{3,}/g, "\n\n"))).join("").trim();
}

/** Splits text into messages Discord accepts, at a paragraph, line or space where possible. Code blocks stay code blocks. */
export function splitMessage(text: string, limit = DISCORD_LIMIT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const room = rest.includes("```") ? limit - 4 : limit; // Leave space to close a code block.
    const window = rest.slice(0, room + 1);
    const cut = ["\n\n", "\n", " "].map((mark) => window.lastIndexOf(mark)).find((at) => at > 0) ?? room;
    const part = rest.slice(0, cut).trimEnd();
    const open = openFence(part);
    // Keep indentation when the cut is inside code.
    rest = open === undefined ? rest.slice(cut).trimStart() : rest.slice(cut).replace(/^\n+/, "");
    // Reopening only makes sense if it leaves less text than before.
    if (open !== undefined && part.length > open.length + 1) {
      parts.push(`${part}\n\`\`\``);
      rest = `${open}\n${rest}`;
    } else parts.push(part);
  }
  if (rest) parts.push(rest);
  return parts;
}

/** The opening line of a code block that is still open at the end of the text. */
function openFence(text: string): string | undefined {
  const fences = text.split("\n").filter((line) => line.startsWith("```") && !line.slice(3).includes("```"));
  return fences.length % 2 ? fences.at(-1)!.slice(0, 20) : undefined;
}

/** Shows text exactly as written, on one line. */
export const escapeMarkdown = (text: string) => text.replace(/[\\*_~|`<>[\]()]/g, "\\$&").replace(/\s+/g, " ");
