// Shared pure text helpers (no side-effects).
// Keep these functions tiny and stable: they are used across Admin import flows.

export const normalizeCol = (s: string): string =>
  (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Normalize a person/team name for matching/deduplication.
// - Collapses whitespace
// - Trims
// - Lowercases
export const normalizeNameLower = (name: string): string =>
  (name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Normalize a person/team name while preserving case (useful for UI input).
// - Collapses whitespace
// - Trims
export const normalizeNamePreserveCase = (name: string): string =>
  (name || '').trim().replace(/\s+/g, ' ');

const SURNAME_PARTICLES = new Set([
  'da',
  'dal',
  'dalla',
  'de',
  'dei',
  'degli',
  'del',
  'della',
  'dello',
  'di',
  'du',
  'la',
  'le',
  'lo',
  'van',
  'von',
]);

export const buildCanonicalPlayerNameFromParts = (firstName: string, lastName: string): string =>
  normalizeNamePreserveCase([lastName, firstName].filter(Boolean).join(' '));

export const splitCanonicalPlayerName = (fullName: string): { firstName: string; lastName: string } => {
  const tokens = normalizeNamePreserveCase(fullName).split(' ').filter(Boolean);
  if (tokens.length === 0) return { firstName: '', lastName: '' };
  if (tokens.length === 1) return { firstName: tokens[0], lastName: '' };
  if (tokens.length === 2) return { firstName: tokens[1], lastName: tokens[0] };

  const lowered = tokens.map((token) => token.toLowerCase());
  let surnameTokenCount = 1;

  if (SURNAME_PARTICLES.has(lowered[0]) && tokens.length >= 3) {
    surnameTokenCount = 2;
  } else if (SURNAME_PARTICLES.has(lowered[1]) && tokens.length >= 4) {
    surnameTokenCount = 3;
  }

  return {
    firstName: tokens.slice(surnameTokenCount).join(' '),
    lastName: tokens.slice(0, surnameTokenCount).join(' '),
  };
};

// True when one player name is the other followed by a space and more words,
// i.e. the same name with and without a middle name:
// "Marsili Carlo" / "Marsili Carlo Narciso". The shorter one needs at least
// two words; identical names are false.
const isNormalizedMiddleNameVariant = (a: string, b: string): boolean => {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.includes(' ') && longer.startsWith(`${shorter} `);
};

export const isMiddleNameVariant = (left: string, right: string): boolean =>
  isNormalizedMiddleNameVariant(normalizeNameLower(left), normalizeNameLower(right));

// Keys of the names in `index` (name already normalized with normalizeNameLower
// -> player keys) that are a middle-name variant of `name`.
export const collectMiddleNameVariantKeys = (index: Map<string, Set<string>>, name: string): string[] => {
  const text = normalizeNameLower(name);
  const keys = new Set<string>();
  index.forEach((indexKeys, indexedName) => {
    if (isNormalizedMiddleNameVariant(text, indexedName)) indexKeys.forEach((key) => keys.add(key));
  });
  return Array.from(keys);
};

// Groups the given names so that middle-name variants end up together, shortest
// name first. Returns only groups with at least two names.
export const groupMiddleNameVariants = (names: string[]): string[][] => {
  const sorted = Array.from(new Set(names))
    .map((name) => ({ name, text: normalizeNameLower(name) }))
    .sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0));
  const groups: string[][] = [];
  let current: string[] = [];
  let base = '';
  sorted.forEach(({ name, text }) => {
    // Sorted text puts "marsili carlo narciso" right after "marsili carlo".
    if (base && (text === base || text.startsWith(`${base} `))) {
      current.push(name);
      return;
    }
    if (current.length > 1) groups.push(current);
    current = [name];
    base = text.includes(' ') ? text : '';
  });
  if (current.length > 1) groups.push(current);
  return groups;
};
