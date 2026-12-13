// The catalogue marks on a card: its call number and the date on a stamp.

const VOWELS = /[AEIOUY]/;

/**
 * A card's call number: three letters from the project name, then the item number,
 * zero-padded to three digits ("source-feed", 31 gives "SRF 031"). The letters are the
 * initials of the name's words; a short name is filled out with consonants from its
 * first word. A name without letters gives "ITM".
 */
export function callNumber(projectName: string, itemId: number): string {
  const words = projectName
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .map((w) => w.toUpperCase());
  let letters = "ITM";
  if (words.length > 0) {
    const initials = words.slice(0, 3).map((w) => w[0]);
    const rest = [...words[0]!.slice(1)];
    const fill = rest.filter((c) => !VOWELS.test(c));
    const extra = rest.filter((c) => VOWELS.test(c));
    const head = [initials[0], ...fill, ...extra].slice(0, Math.max(1, 4 - initials.length));
    letters = [...head, ...initials.slice(1)].join("").slice(0, 3).padEnd(3, "X");
  }
  return `${letters} ${String(itemId).padStart(3, "0")}`;
}

/** The day on a reaction stamp, such as "29 NOV", in the given time zone (the reader's by default). */
export function stampDate(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone }).replace(".", "").toUpperCase();
}
