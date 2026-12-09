// YYYY-MM-DD in the user's own time zone (toISOString would give the UTC date)
export function localDate(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// "13:05" as "1:05 PM". Anything else, such as "-----", is shown as it is.
export function formatTime(value: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '').trim());
  if (!match) return value || '';
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}
