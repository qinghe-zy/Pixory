import { srgbToOklab, type OklabColor } from './oklabColor';

export interface PigmentFootnoteEntry {
  name: string;
  hex: string;
}

export interface PigmentFootnoteMatch {
  name: string;
  hex: string;
  deltaE: number;
}

interface CompiledPigmentEntry extends PigmentFootnoteEntry {
  lab: OklabColor;
}

const RAW_PIGMENT_ENTRIES: ReadonlyArray<PigmentFootnoteEntry> = [
  // Achromatic / Paper / Ink
  { name: '精白', hex: '#F7F7F5' },
  { name: '素白', hex: '#ECEAE4' },
  { name: '月白', hex: '#D6ECF0' },
  { name: '银灰', hex: '#C6C8C5' },
  { name: '铅灰', hex: '#8F9396' },
  { name: '松烟', hex: '#585A5C' },
  { name: '炭黑', hex: '#282A2C' },
  { name: '玄墨', hex: '#141517' },

  // Reds / Earths
  { name: '朱砂', hex: '#D93B2B' },
  { name: '朱磦', hex: '#E35D43' },
  { name: '银红', hex: '#F0908D' },
  { name: '绯红', hex: '#C83C4D' },
  { name: '胭脂', hex: '#9E2A3B' },
  { name: '绛紫', hex: '#6F2C3E' },
  { name: '酡颜', hex: '#E8A89A' },
  { name: '珊瑚', hex: '#EA705B' },
  { name: '赭石', hex: '#9A5438' },
  { name: '栗壳', hex: '#643627' },
  { name: '檀棕', hex: '#7E5A44' },
  { name: '驼绒', hex: '#B89B7A' },

  // Oranges / Yellows
  { name: '橘红', hex: '#E8743B' },
  { name: '杏黄', hex: '#F2A950' },
  { name: '琥珀', hex: '#C97B2E' },
  { name: '藤黄', hex: '#F2C94C' },
  { name: '鹅黄', hex: '#F7E08B' },
  { name: '米黄', hex: '#E8DEC3' },
  { name: '秋香', hex: '#B39B4C' },
  { name: '姜黄', hex: '#D4A537' },
  { name: '茶褐', hex: '#6E5A3A' },

  // Greens
  { name: '柳绿', hex: '#A4C658' },
  { name: '嫩竹', hex: '#87B57E' },
  { name: '豆绿', hex: '#9BB88C' },
  { name: '松花', hex: '#C8D08B' },
  { name: '青瓷', hex: '#88AEA3' },
  { name: '石绿', hex: '#538E6B' },
  { name: '竹青', hex: '#5D8768' },
  { name: '翠微', hex: '#3B7A5E' },
  { name: '苍绿', hex: '#3E5E4B' },
  { name: '墨绿', hex: '#233D32' },
  { name: '苔绿', hex: '#687948' },

  // Cyans / Blues
  { name: '天青', hex: '#8FB2C9' },
  { name: '湖蓝', hex: '#4FA4C4' },
  { name: '碧蓝', hex: '#2B8FB5' },
  { name: '蔚蓝', hex: '#3B74B8' },
  { name: '钴蓝', hex: '#2555A8' },
  { name: '群青', hex: '#2F4D9B' },
  { name: '靛蓝', hex: '#27406B' },
  { name: '黛蓝', hex: '#3A536B' },
  { name: '藏青', hex: '#1E2D45' },
  { name: '鸦青', hex: '#2A3642' },
  { name: '石青', hex: '#4E7996' },
  { name: '雾蓝', hex: '#A3B8C8' },

  // Purples / Magentas
  { name: '丁香', hex: '#C6B4D1' },
  { name: '雪青', hex: '#9E93C4' },
  { name: '紫棠', hex: '#664B7A' },
  { name: '暮紫', hex: '#7D638C' },
  { name: '青莲', hex: '#6B4899' },
  { name: '紫檀', hex: '#4A2B3C' },
  { name: '藕荷', hex: '#D9BCC5' },
  { name: '梅红', hex: '#B84A76' },
];

function parseHexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  return {
    r: Number.parseInt(cleaned.slice(0, 2), 16),
    g: Number.parseInt(cleaned.slice(2, 4), 16),
    b: Number.parseInt(cleaned.slice(4, 6), 16),
  };
}

const COMPILED_PIGMENTS: ReadonlyArray<CompiledPigmentEntry> = RAW_PIGMENT_ENTRIES.map((entry) => {
  const rgb = parseHexToRgb(entry.hex) ?? { r: 128, g: 128, b: 128 };
  return {
    ...entry,
    lab: srgbToOklab(rgb.r, rgb.g, rgb.b),
  };
});

/**
 * Matches a HEX color to a concise archival pigment footnote using OKLab distance.
 * Designed as an optional subtle footnote next to HEX codes on museum placards.
 */
export function matchPigmentFootnote(hex: string | null | undefined): PigmentFootnoteMatch | null {
  if (!hex) return null;
  const rgb = parseHexToRgb(hex);
  if (!rgb) return null;

  const target = srgbToOklab(rgb.r, rgb.g, rgb.b);
  let best: CompiledPigmentEntry = COMPILED_PIGMENTS[0];
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < COMPILED_PIGMENTS.length; i += 1) {
    const candidate = COMPILED_PIGMENTS[i];
    const dl = target.l - candidate.lab.l;
    const da = target.a - candidate.lab.a;
    const db = target.b - candidate.lab.b;
    const distSq = dl * dl + da * da + db * db;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = candidate;
    }
  }

  return {
    name: best.name,
    hex: best.hex,
    deltaE: Math.sqrt(bestDistSq),
  };
}
