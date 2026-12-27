import { memo } from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

import { typography } from '../design/tokens';

/**
 * Matches atomic ASCII numeric/unit/date tokens so sizes & dates NEVER split digits from units
 * (e.g. `1150.2 MB`, `0 B`, `12/16`, `2026-12-20`, `58` stay intact inside JetBrainsMono runs).
 */
const ATOMIC_NUMERIC_TOKEN_REGEX =
  /(\d+(?:[.,:/-]\d+)*(?:\s?(?:TB|GB|MB|KB|B|PX|px|%))?)/g;

export interface MetaTextSegment {
  text: string;
  isMono: boolean;
}

export function splitArchivalMetaSegments(input: string): MetaTextSegment[] {
  if (!input) return [];
  const parts = input.split(ATOMIC_NUMERIC_TOKEN_REGEX);
  const out: MetaTextSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    ATOMIC_NUMERIC_TOKEN_REGEX.lastIndex = 0;
    const isMono = ATOMIC_NUMERIC_TOKEN_REGEX.test(part);
    out.push({ text: part, isMono });
  }
  return out;
}

export function formatArchivalCompactSize(sizeInBytes: number): string {
  if (!Number.isFinite(sizeInBytes) || sizeInBytes <= 0) {
    return '0 B';
  }
  if (sizeInBytes < 1024) {
    return `${Math.round(sizeInBytes)} B`;
  }
  if (sizeInBytes < 1024 * 1024) {
    return `${(sizeInBytes / 1024).toFixed(1)} KB`;
  }
  const mb = sizeInBytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(1)} GB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export function formatArchivalShortDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return '--/--';
  }
  const now = new Date();
  if (
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate()
  ) {
    return 'TODAY';
  }
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

export interface ArchivalMetaTextProps {
  text: string;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  monoStyle?: StyleProp<TextStyle>;
}

/**
 * Renders mixed CJK + numeric metadata with strict single-run font boundaries:
 * - Numeric/size/date tokens (`58`, `1150.2 MB`, `0 B`, `12/16`) -> `JetBrainsMono_400Regular` + `tabular-nums`
 * - CJK labels/units (`项`, `张图片`, `个视频`, `更新`) -> system font
 * Both runs enforce `includeFontPadding: false` for crisp optical baseline alignment.
 */
export const ArchivalMetaText = memo(function ArchivalMetaText({
  text,
  numberOfLines = 1,
  style,
  monoStyle,
}: ArchivalMetaTextProps) {
  const segments = splitArchivalMetaSegments(text);
  return (
    <Text numberOfLines={numberOfLines} style={[styles.baseCjk, style]}>
      {segments.map((seg, idx) =>
        seg.isMono ? (
          <Text key={`m-${idx}`} style={[styles.monoToken, monoStyle]}>
            {seg.text}
          </Text>
        ) : (
          seg.text
        ),
      )}
    </Text>
  );
});

const styles = StyleSheet.create({
  baseCjk: {
    fontFamily: typography.family.sans,
    includeFontPadding: false,
  },
  monoToken: {
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    includeFontPadding: false,
  },
});
