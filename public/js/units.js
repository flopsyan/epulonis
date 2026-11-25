// Browser mirror of src/lib/units.js (+ formatAmount).
// Used for the live pantry match on the recipe page.

const SYNONYMS = {
  mg: 'mg', milligram: 'mg', milligrams: 'mg', milligramm: 'mg',
  g: 'g', gr: 'g', gram: 'g', grams: 'g', gramme: 'g', grammes: 'g', gramm: 'g',
  dag: 'dag',
  kg: 'kg', kilo: 'kg', kilogram: 'kg', kilograms: 'kg', kilogramm: 'kg',
  ml: 'ml', milliliter: 'ml', millilitre: 'ml', milliliters: 'ml', millilitres: 'ml',
  cl: 'cl',
  dl: 'dl',
  l: 'l', liter: 'l', litre: 'l', liters: 'l', litres: 'l', ltr: 'l',
  '': 'pcs', pc: 'pcs', pcs: 'pcs', piece: 'pcs', pieces: 'pcs', x: 'pcs',
  stk: 'pcs', 'stück': 'pcs', stck: 'pcs', st: 'pcs',
  el: 'el', essl: 'el', 'esslöffel': 'el', tbsp: 'el',
  tl: 'tl', teel: 'tl', 'teelöffel': 'tl', tsp: 'tl',
  prise: 'prise', prisen: 'prise', pinch: 'prise', pinches: 'prise',
  pck: 'pck', 'päckchen': 'pck', packung: 'pck', pkg: 'pck', packet: 'pck', packets: 'pck',
  zehe: 'zehe', zehen: 'zehe', clove: 'zehe', cloves: 'zehe',
  dose: 'dose', dosen: 'dose', can: 'dose', cans: 'dose',
  tasse: 'tasse', tassen: 'tasse', cup: 'tasse', cups: 'tasse',
  scheibe: 'scheibe', scheiben: 'scheibe', slice: 'scheibe', slices: 'scheibe',
  bund: 'bund', bunch: 'bund',
  glas: 'glas', 'gläser': 'glas',
};

const MASS = { mg: 0.001, g: 1, dag: 10, kg: 1000 };
const VOLUME = { ml: 1, cl: 10, dl: 100, l: 1000 };

export function normalizeUnit(unit) {
  let u = String(unit ?? '').trim().toLowerCase().replace(/\.+$/, '');
  return Object.prototype.hasOwnProperty.call(SYNONYMS, u) ? SYNONYMS[u] : u;
}

export function toBase(amount, unit) {
  const u = normalizeUnit(unit);
  const value = amount == null || amount === '' ? null : Number(amount);
  if (u in MASS) return { dimension: 'mass', value: value == null ? null : value * MASS[u] };
  if (u in VOLUME) return { dimension: 'volume', value: value == null ? null : value * VOLUME[u] };
  if (u === 'pcs') return { dimension: 'count', value };
  return { dimension: `other:${u}`, value };
}

export function baseToUnit(baseValue, unit) {
  const u = normalizeUnit(unit);
  if (u in MASS) return baseValue / MASS[u];
  if (u in VOLUME) return baseValue / VOLUME[u];
  return baseValue;
}

// Remaining pantry amount (in have's unit) after subtracting need, or null when
// not possible. Mirrors consumeAmount() in src/lib/units.js.
export function consumeAmount(have, need) {
  const needBase = toBase(need.amount, need.unit);
  const haveBase = toBase(have.amount, have.unit);
  if (needBase.value == null || needBase.value <= 0) return null;
  if (haveBase.value == null || needBase.dimension !== haveBase.dimension) return null;
  let remaining = baseToUnit(haveBase.value - needBase.value, have.unit);
  if (remaining < 0) remaining = 0;
  return Math.round(remaining * 1000) / 1000;
}

// Normalizes ingredient/pantry names for matching. English and German plurals
// fold onto one key (lemons/lemon, Eier/Ei, Zitronen/Zitrone, Zwiebeln/Zwiebel,
// Pilze/Pilz), so "1 Zitrone" in a recipe matches "Zitronen" in the pantry. The
// key is only ever compared with other keys, so a clipped stem like "zitron" is fine.
export function normalizeName(name) {
  let n = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (n.length > 4 && n.endsWith('ies')) n = n.slice(0, -3) + 'y'; // berries -> berry
  else if (n.length > 4 && n.endsWith('oes')) n = n.slice(0, -2); // tomatoes -> tomato
  else if (n.length > 3 && n.endsWith('s') && !n.endsWith('ss')) n = n.slice(0, -1); // eggs -> egg
  if (n.endsWith('eier')) return n.slice(0, -2); // Eier -> ei, Hühnereier -> hühnerei
  if (n.length > 4 && /[elr]n$/.test(n)) n = n.slice(0, -1); // Zitronen, Zwiebeln, Birnen
  if (n.length > 3 && n.endsWith('e')) n = n.slice(0, -1); // Zitrone, Pilze
  return n;
}

export function pantryStatus(need, have) {
  if (!have) return 'missing';
  const needBase = toBase(need.amount, need.unit);
  const haveBase = toBase(have.amount, have.unit);
  if (needBase.value == null) return 'available';
  if (needBase.dimension !== haveBase.dimension || haveBase.value == null) return 'unknown';
  if (haveBase.value >= needBase.value) return 'ok';
  if (haveBase.value > 0) return 'low';
  return 'missing';
}

export function formatAmount(value) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '';
  const rounded = Math.round(Number(value) * 100) / 100;
  return rounded.toLocaleString('de-DE', { maximumFractionDigits: 2, useGrouping: false });
}

// Mirror of formatDate in src/lib/format.js.
export function formatDate(iso) {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('de-DE', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}
