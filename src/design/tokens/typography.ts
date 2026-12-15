import { Platform, type TextStyle } from 'react-native';

import { colors } from './colors';
import { getActiveFontRoles } from './fontConfig';

const fontRoles = getActiveFontRoles();

// Bundled modern CJK sans-serif (Regular + Medium) prevents Android user custom system fonts
// from bleeding into UI controls, titles, and captions. To swap fonts globally, edit fontConfig.ts.
const sansFontFamily = fontRoles.sans;
const sansMediumFontFamily = fontRoles.sansMedium;
const baseFontFamily = sansFontFamily;
const displayFontFamily = sansMediumFontFamily;
const brandFontFamily = sansMediumFontFamily;
const statFontFamily = fontRoles.numericBold;

const monoFontFamily = fontRoles.numeric;
const monoBoldFontFamily = fontRoles.numericBold;
const editorialAccentFontFamily = fontRoles.editorialAccent;

const serifFontFamily = fontRoles.latinSerif;
const serifItalicFontFamily = fontRoles.latinSerifItalic;

export function createControlLabelStyle(fontSize: number): TextStyle {
  return {
    fontFamily: sansMediumFontFamily,
    fontSize,
    lineHeight: Math.round(fontSize * 1.18),
    includeFontPadding: false,
    textAlignVertical: 'center',
    ...(Platform.OS === 'android' && fontRoles.labelOffsetY !== 0
      ? { marginTop: fontRoles.labelOffsetY }
      : null),
  };
}

/**
 * Single-line TextInput style tuned for bundled CJK fonts on Android.
 * Deliberately omits explicit `lineHeight` to avoid cursor offset or residual
 * vertical scrolling on Chinese Android ROMs; relies on `includeFontPadding: false`,
 * `paddingVertical: 0`, and `textAlignVertical: 'center'` inside a fixed/min-height box.
 */
export function createSingleLineInputStyle(fontSize = 14): TextStyle {
  return {
    fontFamily: sansFontFamily,
    fontSize,
    includeFontPadding: false,
    paddingVertical: 0,
    textAlignVertical: 'center',
  };
}

type TextStyles = Record<
  | 'brandLogo'
  | 'brandSubtitle'
  | 'navTitle'
  | 'pageTitle'
  | 'heroTitle'
  | 'heroCaption'
  | 'sectionTitle'
  | 'cardTitle'
  | 'body'
  | 'bodyStrong'
  | 'caption'
  | 'micro'
  | 'statNumber'
  | 'statLabel'
  | 'emptyTitle'
  | 'emptyDescription'
  | 'navTab'
  | 'galleryTitle'
  | 'galleryMono'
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
    stat: statFontFamily,
    mono: monoFontFamily,
    monoBold: monoBoldFontFamily,
    numeric: monoFontFamily,
    numericBold: monoBoldFontFamily,
    /**
     * Strictly reserved for Zine monograph covers & archival colophon large display accents.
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
      fontWeight: '400',
      letterSpacing: 0,
      color: colors.text.heading,
    },
    brandSubtitle: {
      fontFamily: sansMediumFontFamily,
      fontSize: 10,
      lineHeight: 14,
      fontWeight: '400',
      letterSpacing: 0,
      color: colors.text.secondary,
    },
    navTitle: {
      fontFamily: displayFontFamily,
      fontSize: 18,
      lineHeight: 25,
      fontWeight: '400',
      letterSpacing: -0.2,
      color: colors.text.heading,
    },
    pageTitle: {
      fontFamily: displayFontFamily,
      fontSize: 24,
      lineHeight: 32,
      fontWeight: '400',
      letterSpacing: 0,
      color: colors.text.heading,
    },
    heroTitle: {
      fontFamily: displayFontFamily,
      fontSize: 24,
      lineHeight: 32,
      fontWeight: '400',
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
      fontWeight: '400',
      letterSpacing: 0,
      color: colors.text.heading,
    },
    cardTitle: {
      fontFamily: displayFontFamily,
      fontSize: 22,
      lineHeight: 30,
      fontWeight: '400',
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
      fontWeight: '400',
      includeFontPadding: false,
      color: colors.text.body,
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
      fontWeight: '400',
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
      fontWeight: '400',
      color: colors.text.secondary,
    },
    galleryTitle: {
      fontFamily: displayFontFamily,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: '400',
      letterSpacing: -0.35,
      color: colors.gallery.inkPrimary,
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
} as const;
