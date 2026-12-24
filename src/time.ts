const INDIA_OFFSET_MS = 330 * 60_000; // India has no daylight saving time.
const DAY_MS = 86_400_000;

export const inIndia = (date: Date) =>
  date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Reads a time as India time, unless it names another offset. A day without a time means 9am. */
export function parseIndiaTime(text: string): Date | undefined {
  const match = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::\d\d(?:\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/.exec(text.trim());
  if (!match) return undefined;
  const date = new Date(`${match[1]}T${match[2] ?? "09:00"}:00${match[3] ?? "+05:30"}`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const REPEATS = ["none", "daily", "weekdays", "weekly", "monthly"] as const;
export type Repeat = (typeof REPEATS)[number];

/** The first repeat after a time. Repeats keep their time of day and count from `first`, which is itself never returned. */
export function nextRepeat(first: Date, repeat: Repeat, after: Date): Date | undefined {
  if (repeat === "none") return undefined;
  if (repeat === "monthly") {
    // Counting from the first date keeps the 31st from sliding to the 28th for good.
    const start = new Date(first.getTime() + INDIA_OFFSET_MS);
    const [year, month, day] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
    const timeOfDay = start.getTime() % DAY_MS;
    for (let count = 1; ; count++) {
      const lastDay = new Date(Date.UTC(year, month + count + 1, 0)).getUTCDate();
      const next = new Date(Date.UTC(year, month + count, Math.min(day, lastDay)) + timeOfDay - INDIA_OFFSET_MS);
      if (next > after) return next;
    }
  }
  const step = repeat === "weekly" ? 7 * DAY_MS : DAY_MS;
  const steps = Math.max(1, Math.floor((after.getTime() - first.getTime()) / step) + 1);
  let next = new Date(first.getTime() + steps * step);
  while (repeat === "weekdays" && isWeekend(next)) next = new Date(next.getTime() + DAY_MS);
  return next;
}

export function isWeekend(date: Date) {
  const day = new Date(date.getTime() + INDIA_OFFSET_MS).getUTCDay();
  return day === 0 || day === 6;
}
