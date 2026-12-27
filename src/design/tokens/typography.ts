import { Platform, type TextStyle } from 'react-native';

import { colors } from './colors';
import { getActiveFontRoles } from './fontConfig';

const fontRoles = getActiveFontRoles();

// System font (`undefined`) drives regular CJK UI and chat copy so native OS weights work cleanly
// without 20.6 MB CJK startup blocking; curated accent roles stay in fontConfig.ts.
const sansFontFamily = fontRoles.sans;
const sansMediumFontFamily = fontRoles.sansMedium;
const baseFontFamily = sansFontFamily;
const displayFontFamily = sansMediumFontFamily;
const brandFontFamily = sansMediumFontFamily;
const brandDisplayFontFamily = fontRoles.brandDisplay;
const galleryDisplayFontFamily = fontRoles.galleryDisplay;
const chatBodyFontFamily = fontRoles.chatBody;
const handwritingFontFamily = fontRoles.handwriting;
const statFontFamily = fontRoles.numericBold;

const monoFontFamily = fontRoles.numeric;
const monoBoldFontFamily = fontRoles.numericBold;
const editorialAccentFontFamily = fontRoles.editorialAccent;

const serifFontFamily = fontRoles.latinSerif;
const serifItalicFontFamily = fontRoles.latinSerifItalic;

const hasBundledSansMedium = Boolean(sansMediumFontFamily);
const mediumWeight = hasBundledSansMedium ? '400' : '500';
const semiboldWeight = hasBundledSansMedium ? '400' : '600';

// Strict ASCII/Latin whitelist (requires at least one Latin letter or digit; supports accents & common editorial punctuation)
const STRICT_LATIN_TITLE_REGEX = /^[A-Za-z0-9\u00C0-\u024F\s\-–—_.,'’"():;\[\]!&?/+·•~#@]+$/;
const HAS_LATIN_ALNUM_REGEX = /[A-Za-z0-9\u00C0-\u024F]/;
// Japanese Hiragana & Katakana: whole-line system font fallback (never split across typefaces).
const JAPANESE_KANA_REGEX = /[\u3040-\u30FF]/;

/**
 * Optical size compensation for PlayfairDisplay_400Regular, whose narrow stroke & smaller x-height
 * otherwise read visually lighter/smaller alongside native '600' CJK titles.
 */
export function resolveOpticalLatinTitleSize(baseFontSize: number): number {
  return baseFontSize <= 20 ? Number((baseFontSize + 1.5).toFixed(1)) : Math.round(baseFontSize + 2);
}

/**
 * Checks whether a display string consists strictly of Latin characters, digits, and safe ASCII/Latin punctuation
 * so pure-Latin gallery names route directly to frame-1 PlayfairDisplay (single-font-per-line rule).
 */
export function isPureLatinText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  return STRICT_LATIN_TITLE_REGEX.test(trimmed) && HAS_LATIN_ALNUM_REGEX.test(trimmed);
}

/**
 * Checks whether a title contains Japanese Hiragana/Katakana so it never splits across ZCOOLXiaoWei + fallback.
 */
export function hasJapaneseKana(text: string): boolean {
  return JAPANESE_KANA_REGEX.test(text);
}

/**
 * Single-font-per-line display title resolver (strictly zero glyph mixing, zero ugly CJK fallback):
 * - Unified across Home cards & Zine (`allowLatinSerif: true` default — Decision 1-A): pure-Latin/numeric
 *   titles (e.g. `chuxia`, `Elysia`) use crisp built-in `PlayfairDisplay_400Regular` instead of the
 *   user's Android system font; any CJK, Kana, or mixed title falls back whole-line to clean system font `'600'`.
 * - Callers may still opt out explicitly with `allowLatinSerif: false` when pure system UI style is required.
 */
export function resolveGalleryTitleFontStyle(
  text: string,
  fontSize = 20,
  options?: { forceReady?: boolean; allowLatinSerif?: boolean; disableOpticalBump?: boolean },
): TextStyle {
  const allowLatinSerif = options?.allowLatinSerif ?? true;
  if (allowLatinSerif && isPureLatinText(text)) {
    const opticalSize = options?.disableOpticalBump
      ? fontSize
      : resolveOpticalLatinTitleSize(fontSize);
    // Extra 1.32x lineHeight prevents Android descender clipping ('g', 'y', 'p') inside compact headers/cards
    const lockedLineHeight = Math.ceil(opticalSize * 1.32);
    return {
      fontFamily: serifFontFamily,
      fontSize: opticalSize,
      lineHeight: lockedLineHeight,
      fontWeight: '400',
      letterSpacing: -0.1,
      includeFontPadding: false,
    };
  }
  const lockedLineHeight = Math.ceil(fontSize * 1.28);
  return {
    fontFamily: sansMediumFontFamily,
    fontSize,
    lineHeight: lockedLineHeight,
    fontWeight: semiboldWeight,
    letterSpacing: -0.2,
    includeFontPadding: false,
  };
}

export function createControlLabelStyle(fontSize: number): TextStyle {
  return {
    ...(sansMediumFontFamily ? { fontFamily: sansMediumFontFamily } : null),
    fontSize,
    fontWeight: mediumWeight,
    lineHeight: Math.round(fontSize * 1.18),
    includeFontPadding: false,
    textAlignVertical: 'center',
    ...(Platform.OS === 'android' && sansMediumFontFamily && fontRoles.labelOffsetY !== 0
      ? { marginTop: fontRoles.labelOffsetY }
      : null),
  };
}

/**
 * Single-line TextInput style tuned for Android.
 * Deliberately omits explicit `lineHeight` to avoid cursor offset or residual
 * vertical scrolling on Chinese Android ROMs; relies on `includeFontPadding: false`,
 * `paddingVertical: 0`, and `textAlignVertical: 'center'` inside a fixed/min-height box.
 */
export function createSingleLineInputStyle(fontSize = 14): TextStyle {
  return {
    ...(sansFontFamily ? { fontFamily: sansFontFamily } : null),
    fontSize,
    includeFontPadding: false,
    paddingVertical: 0,
    textAlignVertical: 'center',
  };
}

type TextStyles = Record<
  | 'brandLogo'
  | 'brandWordmark'
  | 'brandSubtitle'
  | 'navTitle'
  | 'pageTitle'
  | 'heroTitle'
  | 'heroCaption'
  | 'sectionTitle'
  | 'cardTitle'
  | 'body'
  | 'bodyStrong'
  | 'chatProse'
  | 'imBubbleText'
  | 'caption'
  | 'micro'
  | 'statNumber'
  | 'statLabel'
  | 'emptyTitle'
  | 'emptyDescription'
  | 'navTab'
  | 'galleryTitle'
  | 'galleryDisplayTitle'
  | 'galleryMono'
  | 'editorialWatermark'
  | 'numericBadge'
  | 'controlLabel',
  TextStyle
>;

export const typography = {
  family: {
    sans: sansFontFamily,
    sansMedium: sansMediumFontFamily,
    base: baseFontFamily,
    display: displayFontFamily,
    brand: brandFontFamily,
    brandDisplay: brandDisplayFontFamily,
    galleryDisplay: galleryDisplayFontFamily,
    chatBody: chatBodyFontFamily,
    handwriting: handwritingFontFamily,
    stat: statFontFamily,
    mono: monoFontFamily,
    monoBold: monoBoldFontFamily,
    numeric: monoFontFamily,
    numericBold: monoBoldFontFamily,
    /**
     * Deprecated display serif-script role (no longer used on Zine covers, chapters, or colophons,
     * which now use `resolveGalleryTitleFontStyle` for strict zero glyph mixing).
     * NEVER use on buttons, filter pills, nav headers, or small body copy.
     */
    editorialAccent: editorialAccentFontFamily,
    serif: serifFontFamily,
    serifItalic: serifItalicFontFamily,
  },
  weight: {
    regular: '400',
    medium: '500',
    semibold: '600',
  },
  size: {
    brandLogo: 44,
    navTitle: 18,
    pageTitle: 24,
    heroTitle: 24,
    sectionTitle: 17,
    cardTitle: 22,
    body: 14,
    caption: 12,
    micro: 11,
    navTab: 11,
    statNumber: 20,
  },
  textStyles: {
    brandLogo: {
      fontFamily: brandFontFamily,
      fontSize: 44,
      lineHeight: 50,
      fontWeight: semiboldWeight,
      letterSpacing: 0,
      color: colors.text.heading,
    },
    brandWordmark: {
      fontFamily: brandDisplayFontFamily,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: '400',
      letterSpacing: -0.4,
      // Extra right pad + includeFontPadding:false prevents Android clipping italic 'y' overhang
      paddingRight: 3,
      includeFontPadding: false,
      color: colors.text.heading,
    },
    brandSubtitle: {
      fontFamily: sansMediumFontFamily,
      fontSize: 10,
      lineHeight: 14,
      fontWeight: mediumWeight,
      letterSpacing: 0,
      color: colors.text.secondary,
    },
    navTitle: {
      fontFamily: displayFontFamily,
      fontSize: 18,
      lineHeight: 25,
      fontWeight: semiboldWeight,
      letterSpacing: -0.2,
      color: colors.text.heading,
    },
    pageTitle: {
      fontFamily: displayFontFamily,
      fontSize: 24,
      lineHeight: 32,
      fontWeight: semiboldWeight,
      letterSpacing: 0,
      color: colors.text.heading,
    },
    heroTitle: {
      fontFamily: displayFontFamily,
      fontSize: 24,
      lineHeight: 32,
      fontWeight: semiboldWeight,
      letterSpacing: 0,
      color: colors.text.primary,
    },
    heroCaption: {
      fontFamily: baseFontFamily,
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '400',
      letterSpacing: 0,
      color: colors.text.secondary,
    },
    sectionTitle: {
      fontFamily: displayFontFamily,
      fontSize: 17,
      lineHeight: 24,
      fontWeight: semiboldWeight,
      letterSpacing: 0,
      color: colors.text.heading,
    },
    cardTitle: {
      fontFamily: displayFontFamily,
      fontSize: 22,
      lineHeight: 30,
      fontWeight: semiboldWeight,
      letterSpacing: 0,
      color: colors.text.heading,
    },
    body: {
      fontFamily: baseFontFamily,
      fontSize: 14,
      lineHeight: 22,
      fontWeight: '400',
      includeFontPadding: false,
      color: colors.text.body,
    },
    bodyStrong: {
      fontFamily: sansMediumFontFamily,
      fontSize: 14,
      lineHeight: 22,
      fontWeight: semiboldWeight,
      includeFontPadding: false,
      color: colors.text.body,
    },
    chatProse: {
      fontFamily: chatBodyFontFamily,
      fontSize: 15,
      lineHeight: 24.5,
      fontWeight: '400',
      letterSpacing: 0.2,
      includeFontPadding: false,
      color: '#26262B',
    },
    imBubbleText: {
      fontFamily: chatBodyFontFamily,
      fontSize: 15.5,
      lineHeight: 25,
      fontWeight: '400',
      letterSpacing: 0.2,
      includeFontPadding: false,
      color: '#26262B',
    },
    caption: {
      fontFamily: baseFontFamily,
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '400',
      includeFontPadding: false,
      color: colors.text.secondary,
    },
    micro: {
      fontFamily: baseFontFamily,
      fontSize: 11,
      lineHeight: 16,
      fontWeight: '400',
      includeFontPadding: false,
      color: colors.text.placeholder,
    },
    statNumber: {
      fontFamily: statFontFamily,
      fontSize: 20,
      lineHeight: 24,
      fontWeight: '400',
      fontVariant: ['tabular-nums'],
      color: colors.text.title,
    },
    statLabel: {
      fontFamily: baseFontFamily,
      fontSize: 11,
      lineHeight: 16,
      fontWeight: '400',
      color: colors.text.secondary,
    },
    emptyTitle: {
      fontFamily: sansMediumFontFamily,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: semiboldWeight,
      color: colors.text.title,
    },
    emptyDescription: {
      fontFamily: baseFontFamily,
      fontSize: 13,
      lineHeight: 21,
      fontWeight: '400',
      color: colors.text.secondary,
    },
    navTab: {
      fontFamily: sansMediumFontFamily,
      fontSize: 11,
      lineHeight: 14,
      fontWeight: mediumWeight,
      color: colors.text.secondary,
    },
    galleryTitle: {
      fontFamily: displayFontFamily,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: semiboldWeight,
      letterSpacing: -0.35,
      color: colors.gallery.inkPrimary,
    },
    galleryDisplayTitle: {
      fontFamily: galleryDisplayFontFamily,
      fontSize: 20,
      lineHeight: 25,
      fontWeight: '400',
      letterSpacing: 0.2,
      includeFontPadding: false,
      color: colors.gallery.inkPrimary,
    },
    editorialWatermark: {
      fontFamily: serifFontFamily,
      fontSize: 28,
      lineHeight: 34,
      fontWeight: '400',
      letterSpacing: 0.4,
      opacity: 0.18,
      color: colors.primary.light,
    },
    galleryMono: {
      fontFamily: monoFontFamily,
      fontSize: 11,
      lineHeight: 15,
      fontWeight: '400',
      letterSpacing: 0.2,
      fontVariant: ['tabular-nums'],
      color: colors.gallery.inkSecondary,
    },
    numericBadge: {
      fontFamily: monoBoldFontFamily,
      fontSize: 11,
      lineHeight: 15,
      fontWeight: '400',
      letterSpacing: 0.2,
      fontVariant: ['tabular-nums'],
      color: colors.gallery.inkPrimary,
    },
    controlLabel: createControlLabelStyle(12),
  } satisfies TextStyles,
  createControlLabelStyle,
  createSingleLineInputStyle,
  hasJapaneseKana,
  isPureLatinText,
  resolveGalleryTitleFontStyle,
  resolveOpticalLatinTitleSize,
} as const;
