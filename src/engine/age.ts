/** Short age label for an item: "35m", "14h", "3d", then "6mo" from 60 days and "3y" from two years. */
export function formatAge(publishedAt: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - publishedAt.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days}d`;
  if (days < 730) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}
