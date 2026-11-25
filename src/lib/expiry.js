// Best-before window shared by the pantry page and the JSON API.
export const EXPIRY_WINDOW_DAYS = 7;

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysUntil(iso, today) {
  return Math.round((Date.parse(iso) - Date.parse(today)) / 86400000);
}

export function addDays(iso, n) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}

export function expiryOf(iso, today) {
  if (!iso) return null;
  const days = daysUntil(iso, today);
  return days < 0 ? 'expired' : days <= EXPIRY_WINDOW_DAYS ? 'soon' : null;
}
