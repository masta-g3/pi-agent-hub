/** The Later choices, in the order both surfaces list them. */
export const SNOOZE_PRESETS = [
  { id: "30m", label: "30 minutes" },
  { id: "2h", label: "2 hours" },
  { id: "tomorrow", label: "Tomorrow at 9 AM" },
] as const;
export type SnoozePreset = typeof SNOOZE_PRESETS[number]["id"];

export const isSnoozePreset = (value: unknown): value is SnoozePreset => SNOOZE_PRESETS.some((preset) => preset.id === value);

/**
 * When a Later choice ends, on this host's calendar: the next day's local 09:00 keeps its wall time across a DST change.
 * The host computes it once, so every surface shows the same deadline.
 */
export function snoozeUntil(preset: SnoozePreset, now: number): number {
  if (preset === "30m") return now + 30 * 60_000;
  if (preset === "2h") return now + 2 * 3_600_000;
  const date = new Date(now);
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

const pad = (value: number) => String(value).padStart(2, "0");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `14:30` today, else `Tue 09:00` within a week, else `Jan 5 09:00`, in this host's local time. */
export function wakeTime(until: number, now: number): string {
  const at = new Date(until);
  const today = new Date(now);
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (at.toDateString() === today.toDateString()) return clock;
  if (until > now && until - now < 6 * 86_400_000) return `${DAYS[at.getDay()]} ${clock}`;
  return `${at.toLocaleString("en-US", { month: "short" })} ${at.getDate()} ${clock}`;
}
