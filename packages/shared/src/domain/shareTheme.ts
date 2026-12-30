export interface ShareVisitorPalette {
  readonly id: string;
  readonly accent: string;
  readonly accentStrong: string;
  readonly accentSoft: string;
}

export const SHARE_VISITOR_PALETTES: readonly ShareVisitorPalette[] = [
  {
    id: 'lavender',
    accent: '#7287fd',
    accentStrong: '#5669d4',
    accentSoft: 'rgba(114, 135, 253, 0.14)',
  },
  {
    id: 'mauve',
    accent: '#8839ef',
    accentStrong: '#722cd1',
    accentSoft: 'rgba(136, 57, 239, 0.13)',
  },
  {
    id: 'sapphire',
    accent: '#209fb5',
    accentStrong: '#178296',
    accentSoft: 'rgba(32, 159, 181, 0.14)',
  },
  {
    id: 'teal',
    accent: '#179299',
    accentStrong: '#0e7278',
    accentSoft: 'rgba(23, 146, 153, 0.14)',
  },
  {
    id: 'pink',
    accent: '#d65db1',
    accentStrong: '#b84294',
    accentSoft: 'rgba(214, 93, 177, 0.14)',
  },
  {
    id: 'peach',
    accent: '#e07a5f',
    accentStrong: '#c45d42',
    accentSoft: 'rgba(224, 122, 95, 0.15)',
  },
  {
    id: 'sage',
    accent: '#4d9a6a',
    accentStrong: '#3a7d53',
    accentSoft: 'rgba(77, 154, 106, 0.14)',
  },
  {
    id: 'blue',
    accent: '#4f7ef2',
    accentStrong: '#3964d6',
    accentSoft: 'rgba(79, 126, 242, 0.14)',
  },
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const SHARE_AUTHOR_ADJECTIVES = [
  '晴空',
  '微风',
  '海盐',
  '薄荷',
  '松果',
  '云朵',
  '星河',
  '暖阳',
  '白桃',
  '青柠',
  '暮色',
  '初雪',
  '琥珀',
  '琉璃',
  '月光',
  '山岚',
] as const;

const SHARE_AUTHOR_NOUNS = [
  '狐狸',
  '水獭',
  '松鼠',
  '企鹅',
  '小鹿',
  '海豚',
  '鲸鱼',
  '刺猬',
  '熊猫',
  '柴犬',
  '白猫',
  '海鸥',
  '仓鼠',
  '浣熊',
  '雨燕',
  '考拉',
] as const;

const PASSCODE_CHARSET = 'abcdefghjkmnpqrstuvwxyz23456789';

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function randomInt(maxExclusive: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0]! % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

export function pickShareVisitorPalette(seed: string): ShareVisitorPalette {
  const idx = fnv1aHash(seed || 'izzy') % SHARE_VISITOR_PALETTES.length;
  return SHARE_VISITOR_PALETTES[idx]!;
}

export function resolveShareVisitorPalette(
  colorOrSeed?: string | null,
  fallbackSeed = '',
): ShareVisitorPalette {
  const trimmed = colorOrSeed?.trim() ?? '';
  if (trimmed && HEX_COLOR_RE.test(trimmed)) {
    const lower = trimmed.toLowerCase();
    const matched = SHARE_VISITOR_PALETTES.find((p) => p.accent.toLowerCase() === lower);
    if (matched) return matched;
    return {
      id: 'custom',
      accent: lower,
      accentStrong: lower,
      accentSoft: hexToRgba(lower, 0.14),
    };
  }
  return pickShareVisitorPalette(fallbackSeed || trimmed);
}

export function normalizeShareVisitorColor(
  rawColor: string | undefined | null,
  fallbackSeed: string,
): string {
  return resolveShareVisitorPalette(rawColor, fallbackSeed).accent.toLowerCase();
}

export function generateRandomShareAuthorName(): string {
  const adj = SHARE_AUTHOR_ADJECTIVES[randomInt(SHARE_AUTHOR_ADJECTIVES.length)]!;
  const noun = SHARE_AUTHOR_NOUNS[randomInt(SHARE_AUTHOR_NOUNS.length)]!;
  return `${adj}${noun}`;
}

export function generateRandomSharePasscode(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += PASSCODE_CHARSET[randomInt(PASSCODE_CHARSET.length)]!;
  }
  return out;
}
