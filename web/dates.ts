// Calendar dates as the page shows them. Edition dates are local calendar days
// ("2026-11-29"), so they are formatted at noon UTC to avoid shifting a day.
const day = (date: string) => new Date(`${date}T12:00:00Z`);

/** "Sunday 29 November" */
export function longDate(date: string): string {
  return day(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

/** "29 November" */
export function shortDate(date: string): string {
  return day(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

/** A moment as the reader's local time today, or a weekday and time otherwise: "08:00" or "Fri 08:00". */
export function clockTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString("en-GB", { weekday: "short" })} ${time}`;
}

/** Today's date in the reader's time zone, as "Sunday 29 November". */
export function todayLong(now = new Date()): string {
  return now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}
