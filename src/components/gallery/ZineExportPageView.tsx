import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import {
  computePostcardLayout,
  type PostcardColorRole,
} from '../../utils/postcardLayoutEngine';
import {
  getPostcardStyleById,
  resolveDefaultEditorialArchitectureForPage,
  type ZineBook,
  type ZineImageAsset,
  type ZinePage,
} from '../../utils/zineLayoutEngine';
import {
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  PASSE_PARTOUT_SPEC,
  PLATE_MARK_SPEC,
  resolveEffectivePaperTexture,
  resolveFinishCraftVisualSpec,
  resolveLayoutCraftCapabilities,
  type ZinePhysicalCraftConfig,
} from '../../utils/zinePhysicalCraft';
import { resolveEditorialArtworkTitle } from '../../utils/zineSpreadPixelLayout';
import { SecureImage } from '../SecureImage';
import { ZinePaperTextureLayer } from './ZineCompositionalPrimitives';
import type { ZinePaperTheme } from './ZinePageRenderer';
import {
  ArchivalCornersOverlay,
  CopperplateImpressionOverlay,
  GalleryFloatShadowUnderlay,
  PassePartoutBevelOverlay,
} from './ZinePaperMaterialLayers';
import {
  resolveCraftBorderContentScale,
  ZinePageCraftBorderOverlay,
} from './ZinePageCraftBorderOverlay';

export interface ZineExportPageViewProps {
  page: ZinePage;
  book: ZineBook;
  title?: string;
  dedication?: string | null;
  theme: ZinePaperTheme;
  craftConfig?: ZinePhysicalCraftConfig;
  pageWidth: number;
  pageHeight: number;
  space: PixorySpace;
  isPreview?: boolean;
  onImageSettled?: () => void;
}

const DEDICATED_SPECIAL_TEMPLATES = new Set([
  'chapter-opener',
  'colophon-end',
  'colophon-cover',
  'cover-centered',
  'contact-sheet',
  'detail-study',
  'full-bleed-edge',
]);

function resolveImageUri(img: ZineImageAsset, preferThumb: boolean): string {
  if (preferThumb) {
    return img.thumbnailFileUri || img.coverThumbnailFileUri || img.originalFileUri || '';
  }
  return img.originalFileUri || img.coverThumbnailFileUri || img.thumbnailFileUri || '';
}

function fitBox(
  img: Pick<ZineImageAsset, 'width' | 'height'>,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const w = img.width && img.width > 0 ? img.width : 1000;
  const h = img.height && img.height > 0 ? img.height : 1000;
  const ratio = Math.max(0.35, Math.min(2.8, w / h));
  let outW = maxW;
  let outH = outW / ratio;
  if (outH > maxH) {
    outH = maxH;
    outW = outH * ratio;
  }
  return {
    width: Math.max(20, Math.round(outW)),
    height: Math.max(20, Math.round(outH)),
  };
}

function formatAspect(width?: number | null, height?: number | null): string {
  if (!width || !height || width <= 0 || height <= 0) return 'ARCHIVE';
  const r = width / height;
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(r - 3 / 2) < 0.06) return '3:2';
  if (Math.abs(r - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(r - 1) < 0.06) return '1:1';
  if (Math.abs(r - 4 / 5) < 0.06) return '4:5';
  if (Math.abs(r - 2 / 3) < 0.06) return '2:3';
  if (Math.abs(r - 9 / 16) < 0.06) return '9:16';
  return `${width}×${height}`;
}

function hasResolvableUri(img: ZineImageAsset): boolean {
  return Boolean(img.originalFileUri || img.coverThumbnailFileUri || img.thumbnailFileUri);
}

/**
 * Computes exact number of `<SecureImage>` elements mounted by `ZineExportPageView`
 * so offscreen high-res `captureRef` waits reliably until all bitmaps settle.
 */
export function countExportPageImageSlots(page: ZinePage): number {
  const valid = page.images.filter(hasResolvableUri);
  if (page.template === 'colophon-end') return 0;
  if (page.template === 'chapter-opener') return Math.min(4, valid.length);
  if (page.template === 'contact-sheet') return valid.length >= 4 ? Math.min(6, valid.length) : 0;
  if (page.template === 'detail-study') return valid.length > 0 ? 2 : 0;
  if (
    page.template === 'colophon-cover' ||
    page.template === 'cover-centered' ||
    page.template === 'full-bleed-edge'
  ) {
    return valid.length > 0 ? 1 : 0;
  }
  if (valid.length >= 4) return Math.min(6, valid.length);
  return Math.min(3, valid.length);
}

/**
 * Pure non-interactive Zine page renderer for Long-Scroll PNG export and A5 PDF live mini-previews.
 * Mirrors `ZinePageRenderer` 1:1 across all editorial architectures, special templates,
 * per-page paper colors, textures, mounts, and kept user text/image edits.
 */
export const ZineExportPageView = memo(function ZineExportPageView({
  page,
  book,
  title,
  dedication,
  theme,
  craftConfig = DEFAULT_ZINE_PHYSICAL_CRAFT,
  pageWidth,
  pageHeight,
  space,
  isPreview = false,
  onImageSettled,
}: ZineExportPageViewProps) {
  const scale = Number.isFinite(pageWidth) && pageWidth > 0 ? pageWidth / 340 : 1;
  const bookTitle = title?.trim() || book.ipName;
  const isSpecialTemplate = DEDICATED_SPECIAL_TEMPLATES.has(page.template);
  const effectivePaperTexture = resolveEffectivePaperTexture({
    override: craftConfig.paperTexture,
    editionTexture: page.composition?.paperTexture ?? 'none',
    isDarkPaper: theme.isDark,
    paperFinish: theme.id,
  });
  const craftCaps = resolveLayoutCraftCapabilities(craftConfig.frameMount, {
    template: page.template,
    imageCount: page.images.length,
  });
  const activeMount = craftCaps.activeMount;
  const activeMountMode = craftCaps.activeMountMode;
  const finishSpec = useMemo(
    () => resolveFinishCraftVisualSpec(craftConfig.finishCraft, theme.isDark),
    [craftConfig.finishCraft, theme.isDark],
  );

  const architecturalLayout = useMemo(() => {
    if (isSpecialTemplate || page.images.length === 0) return null;
    const arch = resolveDefaultEditorialArchitectureForPage(page);
    const baseSpec = getPostcardStyleById('current-spread');
    const themedSpec = {
      ...baseSpec,
      architecture: arch,
      paperBg: theme.bg,
      inkPrimary: theme.inkPrimary,
      inkSecondary: theme.inkSecondary,
      inkMuted: theme.inkMuted,
      borderColor: theme.hairline,
      isDark: theme.isDark,
    };
    return computePostcardLayout({
      page: { ...page, editorialArchitecture: arch },
      styleSpec: themedSpec,
      ipName: bookTitle,
      showPlateCode: true,
      cardWidth: pageWidth,
      cardHeight: pageHeight,
      mode: 'spread',
      textOverrides: page.textOverrides,
    });
  }, [
    bookTitle,
    isSpecialTemplate,
    page,
    pageHeight,
    pageWidth,
    theme.bg,
    theme.hairline,
    theme.inkMuted,
    theme.inkPrimary,
    theme.inkSecondary,
    theme.isDark,
  ]);

  const renderMountedImage = (
    img: ZineImageAsset,
    w: number,
    h: number,
    contentFit: 'contain' | 'cover' = 'contain',
  ) => {
    const effMount =
      activeMountMode === 'group-plate' || activeMountMode === 'unsupported' ? 'none' : activeMount;
    const isCompact = activeMountMode === 'compact' || pageWidth < 180;
    const matPal = theme.isDark ? PASSE_PARTOUT_SPEC.dark : PASSE_PARTOUT_SPEC.light;
    const matPad =
      effMount === 'passe-partout'
        ? Math.max(
            2,
            Math.round(
              Math.min(w, h) *
                (isCompact ? PASSE_PARTOUT_SPEC.compactPadRatio : PASSE_PARTOUT_SPEC.fullPadRatio),
            ),
          )
        : effMount === 'plate-mark'
          ? Math.max(2, Math.round(Math.min(w, h) * PLATE_MARK_SPEC.padRatio))
          : 0;
    const innerW = Math.max(12, w - matPad * 2);
    const innerH = Math.max(12, h - matPad * 2);
    const uri = resolveImageUri(img, isPreview);

    return (
      <View
        style={{
          alignItems: 'center',
          backgroundColor: effMount === 'passe-partout' ? matPal.matBg : 'transparent',
          borderColor: effMount === 'passe-partout' ? matPal.outerBorder : 'transparent',
          borderWidth: effMount === 'passe-partout' ? StyleSheet.hairlineWidth : 0,
          height: h,
          justifyContent: 'center',
          overflow: 'visible',
          position: 'relative',
          width: w,
        }}
      >
        {(effMount === 'gallery-float' || effMount === 'passe-partout') && pageWidth >= 140 ? (
          <GalleryFloatShadowUnderlay
            borderRadius={1.5}
            height={h}
            isDarkPaper={theme.isDark}
            width={w}
          />
        ) : null}
        {effMount === 'plate-mark' && pageWidth >= 140 ? (
          <CopperplateImpressionOverlay height={h} isDarkPaper={theme.isDark} width={w} />
        ) : null}
        <View style={{ height: innerH, overflow: 'hidden', position: 'relative', width: innerW }}>
          {uri ? (
            <SecureImage
              allowDownscaling={isPreview}
              contentFit={contentFit}
              onError={onImageSettled}
              onLoad={onImageSettled}
              space={space}
              style={StyleSheet.absoluteFill}
              transition={0}
              uri={uri}
            />
          ) : null}
          {effMount === 'passe-partout' && pageWidth >= 140 ? (
            <PassePartoutBevelOverlay
              innerHeight={innerH}
              innerWidth={innerW}
              isDarkPaper={theme.isDark}
            />
          ) : null}
        </View>
        {effMount === 'archival-corners' && pageWidth >= 140 ? (
          <ArchivalCornersOverlay
            compact={isCompact}
            height={h}
            isDarkPaper={theme.isDark}
            width={w}
          />
        ) : null}
      </View>
    );
  };

  const renderContent = () => {
    const primary = page.images[0];
    const padX = Math.round(pageWidth * 0.08);
    const padY = Math.round(pageHeight * 0.07);
    const innerW = pageWidth - padX * 2;
    const innerH = pageHeight - padY * 2;
    const monoSz = Math.max(5.5, Number((8.5 * scale).toFixed(1)));

    // 1. Cover Centered
    if (page.template === 'cover-centered' && primary) {
      const box = fitBox(primary, Math.round(innerW * 0.82), Math.round(innerH * 0.56));
      const coverTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : bookTitle;
      const customPlate =
        page.textOverrides?.plateLabel !== undefined ? page.textOverrides.plateLabel.trim() : null;
      const customSub =
        page.textOverrides?.subtitle !== undefined ? page.textOverrides.subtitle.trim() : null;
      const eyebrow =
        customPlate !== null
          ? [customPlate, customSub !== null ? customSub : book.dateRangeLabel]
              .filter((v): v is string => Boolean(v))
              .join(' · ')
          : [`PIXORY EDITION · VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`, customSub !== null ? customSub : book.dateRangeLabel]
              .filter((v): v is string => Boolean(v))
              .join(' · ');
      return (
        <View
          style={{
            alignItems: 'center',
            flex: 1,
            justifyContent: 'space-between',
            paddingHorizontal: padX,
            paddingVertical: padY,
          }}
        >
          {eyebrow ? (
            <Text
              numberOfLines={1}
              style={{
                color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted,
                fontFamily: typography.family.mono,
                fontSize: monoSz,
                letterSpacing: 1.1 * scale,
              }}
            >
              {eyebrow}
            </Text>
          ) : (
            <View />
          )}
          {renderMountedImage(primary, box.width, box.height, 'contain')}
          <View style={{ alignItems: 'center', gap: Math.max(3, Math.round(6 * scale)) }}>
            {coverTitle ? (
              <Text
                numberOfLines={2}
                style={{
                  color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary,
                  fontFamily: typography.isPureLatinText(coverTitle)
                    ? typography.family.serif
                    : typography.family.sansMedium,
                  fontSize: Math.max(10, Math.round(22 * scale)),
                  textAlign: 'center',
                }}
              >
                {coverTitle}
              </Text>
            ) : null}
            {dedication ? (
              <Text
                numberOfLines={2}
                style={{
                  color: theme.inkSecondary,
                  fontSize: Math.max(6, Math.round(9.5 * scale)),
                  textAlign: 'center',
                }}
              >
                {dedication}
              </Text>
            ) : null}
            <View style={{ alignItems: 'center', flexDirection: 'row', gap: Math.max(3, Math.round(6 * scale)) }}>
              <View style={{ flexDirection: 'row', gap: Math.max(1.5, Math.round(3 * scale)) }}>
                {page.accentHexes.slice(0, 5).map((hex, i) => (
                  <View
                    key={`${hex}-${i}`}
                    style={{
                      backgroundColor: hex,
                      borderRadius: 99,
                      height: Math.max(3, Math.round(5 * scale)),
                      width: Math.max(3, Math.round(5 * scale)),
                    }}
                  />
                ))}
              </View>
              <Text
                style={{
                  color: theme.inkSecondary,
                  fontFamily: typography.family.mono,
                  fontSize: monoSz,
                }}
              >
                {`${String(book.volumeImageCount).padStart(2, '0')} PLATES`}
              </Text>
            </View>
          </View>
        </View>
      );
    }

    // 2. Colophon Cover
    if (page.template === 'colophon-cover' && primary) {
      const box = fitBox(primary, Math.round(innerW * 0.8), Math.round(innerH * 0.56));
      const coverTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : bookTitle;
      const leftMeta =
        page.textOverrides?.plateLabel !== undefined
          ? page.textOverrides.plateLabel.trim()
          : `PIXORY MONOGRAPH · VOL.${String(book.volumeIndex + 1).padStart(2, '0')}`;
      const rightMeta =
        page.textOverrides?.subtitle !== undefined
          ? page.textOverrides.subtitle.trim()
          : book.dateRangeLabel;
      return (
        <View
          style={{
            flex: 1,
            justifyContent: 'space-between',
            paddingHorizontal: padX,
            paddingVertical: padY,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
            <Text
              numberOfLines={1}
              style={{
                color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkMuted,
                flexShrink: 1,
                fontFamily: typography.family.mono,
                fontSize: monoSz,
              }}
            >
              {leftMeta}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color: theme.inkMuted,
                fontFamily: typography.family.mono,
                fontSize: monoSz,
              }}
            >
              {rightMeta}
            </Text>
          </View>

          <View style={{ alignItems: 'flex-end' }}>
            {renderMountedImage(primary, box.width, box.height, 'contain')}
          </View>

          <View style={{ gap: Math.max(3, Math.round(6 * scale)) }}>
            {coverTitle ? (
              <Text
                numberOfLines={2}
                style={{
                  color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary,
                  fontFamily: typography.isPureLatinText(coverTitle)
                    ? typography.family.serif
                    : typography.family.sansMedium,
                  fontSize: Math.max(10, Math.round(24 * scale)),
                }}
              >
                {coverTitle}
              </Text>
            ) : null}
            {dedication ? (
              <Text
                numberOfLines={2}
                style={{
                  color: theme.inkSecondary,
                  fontSize: Math.max(6, Math.round(9.5 * scale)),
                }}
              >
                {dedication}
              </Text>
            ) : null}
            <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text
                style={{
                  color: theme.inkSecondary,
                  fontFamily: typography.family.mono,
                  fontSize: monoSz,
                }}
              >
                {`${String(book.volumeImageCount).padStart(2, '0')} PLATES`}
              </Text>
              <View style={{ flexDirection: 'row', gap: Math.max(1.5, Math.round(3 * scale)) }}>
                {page.accentHexes.slice(0, 5).map((hex, i) => (
                  <View
                    key={`${hex}-${i}`}
                    style={{
                      backgroundColor: hex,
                      borderRadius: 1,
                      height: Math.max(2.5, Math.round(4 * scale)),
                      width: Math.max(6, Math.round(12 * scale)),
                    }}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>
      );
    }

    // 3. Chapter Opener
    if (page.template === 'chapter-opener') {
      const meta = page.composition?.chapterMeta;
      const swatches = meta?.swatchHexes ?? page.accentHexes;
      const chapterTitle = meta?.title ?? bookTitle;
      const previews = page.images.slice(0, 4);
      const thumbW = Math.max(16, Math.round(42 * scale));
      const thumbH = Math.max(20, Math.round(52 * scale));
      return (
        <View
          style={{
            alignItems: 'center',
            flex: 1,
            gap: Math.max(4, Math.round(10 * scale)),
            justifyContent: 'center',
            paddingHorizontal: padX,
          }}
        >
          <Text
            style={{
              color: theme.inkMuted,
              fontFamily: typography.family.mono,
              fontSize: monoSz,
              letterSpacing: 1.1 * scale,
            }}
          >
            {meta?.subtitle ?? `${page.plateLabel} · MONOGRAPH CHAPTER`}
          </Text>
          <Text
            style={{
              color: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary,
              fontFamily: typography.family.serif,
              fontSize: Math.max(18, Math.round(46 * scale)),
            }}
          >
            {meta?.ordinal ?? String(page.pageNumber).padStart(2, '0')}
          </Text>
          <Text
            numberOfLines={2}
            style={{
              color: theme.inkPrimary,
              fontFamily: typography.family.sansMedium,
              fontSize: Math.max(9, Math.round(20 * scale)),
              textAlign: 'center',
            }}
          >
            {chapterTitle}
          </Text>
          <View
            style={{
              backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
              height: Math.max(0.5, StyleSheet.hairlineWidth * scale),
              width: Math.round(innerW * 0.28),
            }}
          />
          {swatches.length > 0 ? (
            <View style={{ flexDirection: 'row', height: Math.max(2, Math.round(4 * scale)), width: Math.round(innerW * 0.45) }}>
              {swatches.slice(0, 5).map((hex, i) => (
                <View key={`${hex}-${i}`} style={{ backgroundColor: hex, flex: 1 }} />
              ))}
            </View>
          ) : null}
          {previews.length > 0 ? (
            <View style={{ flexDirection: 'row', gap: Math.max(3, Math.round(6 * scale)), marginTop: Math.round(6 * scale) }}>
              {previews.map((img) => {
                const uri = resolveImageUri(img, isPreview);
                return (
                  <View
                    key={img.id}
                    style={{
                      borderColor: theme.hairline,
                      borderWidth: StyleSheet.hairlineWidth,
                      height: thumbH,
                      overflow: 'hidden',
                      width: thumbW,
                    }}
                  >
                    {uri ? (
                      <SecureImage
                        allowDownscaling={isPreview}
                        contentFit="cover"
                        onError={onImageSettled}
                        onLoad={onImageSettled}
                        space={space}
                        style={StyleSheet.absoluteFill}
                        transition={0}
                        uri={uri}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      );
    }

    // 4. Full-Bleed Edge
    if (page.template === 'full-bleed-edge' && primary) {
      const box = fitBox(primary, pageWidth, Math.round(pageHeight * 0.84));
      const plateTxt =
        page.textOverrides?.plateLabel !== undefined
          ? page.textOverrides.plateLabel.trim()
          : page.plateLabel;
      const titleTxt =
        page.textOverrides?.title !== undefined
          ? page.textOverrides.title.trim()
          : (resolveEditorialArtworkTitle(primary.originalFilename) ?? '');
      const subTxt =
        page.textOverrides?.subtitle !== undefined
          ? page.textOverrides.subtitle.trim()
          : '';
      const fullBleedUri = resolveImageUri(primary, isPreview);
      return (
        <View style={{ alignItems: 'center', flex: 1, justifyContent: 'center' }}>
          <View style={{ height: box.height, overflow: 'hidden', width: box.width }}>
            {fullBleedUri ? (
              <SecureImage
                allowDownscaling={isPreview}
                contentFit="contain"
                onError={onImageSettled}
                onLoad={onImageSettled}
                space={space}
                style={StyleSheet.absoluteFill}
                transition={0}
                uri={fullBleedUri}
              />
            ) : null}
          </View>
          {plateTxt || titleTxt || subTxt ? (
            <View
              style={{
                backgroundColor: theme.bg,
                borderColor: theme.hairline,
                borderWidth: StyleSheet.hairlineWidth,
                bottom: Math.round(pageHeight * 0.055),
                left: Math.round(pageWidth * 0.055),
                paddingHorizontal: Math.max(4, Math.round(8 * scale)),
                paddingVertical: Math.max(2, Math.round(5 * scale)),
                position: 'absolute',
              }}
            >
              {plateTxt ? (
                <Text
                  style={{
                    color: theme.inkPrimary,
                    fontFamily: typography.family.mono,
                    fontSize: monoSz,
                  }}
                >
                  {plateTxt}
                </Text>
              ) : null}
              {titleTxt ? (
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.inkSecondary,
                    fontSize: Math.max(6, Math.round(9.5 * scale)),
                  }}
                >
                  {titleTxt}
                </Text>
              ) : null}
              {subTxt ? (
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.inkMuted,
                    fontFamily: typography.family.mono,
                    fontSize: Math.max(5, Number((7.5 * scale).toFixed(1))),
                  }}
                >
                  {subTxt}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    }

    // 5. Detail Study (full artwork + 1:1 magnified detail slice)
    if (page.template === 'detail-study' && primary) {
      const mainBox = fitBox(primary, innerW, Math.round(innerH * 0.52));
      const detailSize = Math.max(
        34,
        Math.min(Math.round(innerW * 0.44), Math.round(innerH * 0.30)),
      );
      const anchor = page.composition?.detailCropAnchor ?? { fx: 0.5, fy: 0.42, zoom: 2.2 };
      const cropShiftX = (0.5 - anchor.fx) * detailSize * (anchor.zoom - 1);
      const cropShiftY = (0.5 - anchor.fy) * detailSize * (anchor.zoom - 1);
      const detailTitle =
        page.textOverrides?.title !== undefined
          ? page.textOverrides.title.trim()
          : (resolveEditorialArtworkTitle(primary.originalFilename) ?? '');
      const detailPlate =
        page.textOverrides?.plateLabel !== undefined
          ? page.textOverrides.plateLabel.trim()
          : page.plateLabel;
      const detailSub =
        page.textOverrides?.subtitle !== undefined
          ? page.textOverrides.subtitle.trim()
          : formatAspect(primary.width, primary.height);
      const uri = resolveImageUri(primary, isPreview);

      return (
        <View
          style={{
            alignItems: 'center',
            flex: 1,
            gap: Math.max(6, Math.round(14 * scale)),
            justifyContent: 'center',
            paddingHorizontal: padX,
            paddingVertical: padY,
          }}
        >
          {renderMountedImage(primary, mainBox.width, mainBox.height, 'contain')}
          <View
            style={{
              alignItems: 'center',
              flexDirection: 'row',
              gap: Math.max(6, Math.round(12 * scale)),
              width: innerW,
            }}
          >
            <View
              style={{
                borderColor: theme.hairline,
                borderWidth: StyleSheet.hairlineWidth,
                height: detailSize,
                overflow: 'hidden',
                width: detailSize,
              }}
            >
              <View
                style={{
                  height: detailSize,
                  transform: [
                    { translateX: cropShiftX },
                    { translateY: cropShiftY },
                    { scale: anchor.zoom },
                  ],
                  width: detailSize,
                }}
              >
                {uri ? (
                  <SecureImage
                    allowDownscaling={isPreview}
                    contentFit="cover"
                    onError={onImageSettled}
                    onLoad={onImageSettled}
                    space={space}
                    style={StyleSheet.absoluteFill}
                    transition={0}
                    uri={uri}
                  />
                ) : null}
              </View>
            </View>
            <View style={{ flex: 1, gap: Math.max(2, Math.round(4 * scale)) }}>
              <Text
                style={{
                  color: theme.inkMuted,
                  fontFamily: typography.family.mono,
                  fontSize: monoSz,
                }}
              >
                {`DETAIL 1:1 · ${anchor.zoom.toFixed(1)}×`}
              </Text>
              {detailTitle ? (
                <Text
                  numberOfLines={2}
                  style={{
                    color: theme.inkPrimary,
                    fontFamily: typography.family.sansMedium,
                    fontSize: Math.max(7, Math.round(11 * scale)),
                  }}
                >
                  {detailTitle}
                </Text>
              ) : null}
              {[detailPlate, detailSub].filter(Boolean).length > 0 ? (
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.inkSecondary,
                    fontFamily: typography.family.mono,
                    fontSize: monoSz,
                  }}
                >
                  {[detailPlate, detailSub].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              <View style={{ flexDirection: 'row', gap: Math.max(2, Math.round(3.5 * scale)) }}>
                {page.accentHexes.slice(0, 5).map((hex, i) => (
                  <View
                    key={`${hex}-${i}`}
                    style={{
                      backgroundColor: hex,
                      borderRadius: 99,
                      height: Math.max(3, Math.round(5 * scale)),
                      width: Math.max(3, Math.round(5 * scale)),
                    }}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>
      );
    }

    // 6. Contact Sheet (4-6 frames in 2x2 / 2x3 grid)
    if (page.template === 'contact-sheet' && page.images.length >= 4) {
      const frames = page.images.slice(0, 6);
      const cols = 2;
      const rows = Math.ceil(frames.length / cols);
      const gap = Math.max(3, Math.round(8 * scale));
      const cellW = Math.floor((innerW - gap * (cols - 1)) / cols);
      const cellH = Math.floor((innerH * 0.80 - gap * (rows - 1)) / rows);
      const imgPad = Math.max(2, Math.round(4 * scale));
      const labelH = Math.max(8, Math.round(14 * scale));
      const contactTitle =
        page.textOverrides?.title !== undefined ? page.textOverrides.title.trim() : null;
      const contactPlate =
        page.textOverrides?.plateLabel !== undefined ? page.textOverrides.plateLabel.trim() : null;
      const contactSub =
        page.textOverrides?.subtitle !== undefined ? page.textOverrides.subtitle.trim() : null;
      const contactLeftHeader =
        contactTitle !== null || contactPlate !== null
          ? [contactPlate !== null ? contactPlate : page.plateLabel, contactTitle]
              .filter((v): v is string => Boolean(v))
              .join(' · ')
          : `CONTACT SHEET · ${bookTitle.toUpperCase()}`;
      const contactRightHeader =
        contactSub !== null ? contactSub : `${String(frames.length).padStart(2, '0')} FRAMES`;
      return (
        <View
          style={{
            flex: 1,
            gap: Math.max(5, Math.round(10 * scale)),
            justifyContent: 'center',
            paddingHorizontal: padX,
            paddingVertical: padY,
          }}
        >
          {contactLeftHeader || contactRightHeader ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              {contactLeftHeader ? (
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.inkMuted,
                    flex: 1,
                    fontFamily: typography.family.mono,
                    fontSize: monoSz,
                  }}
                >
                  {contactLeftHeader}
                </Text>
              ) : (
                <View style={{ flex: 1 }} />
              )}
              {contactRightHeader ? (
                <Text
                  style={{
                    color: theme.inkMuted,
                    fontFamily: typography.family.mono,
                    fontSize: monoSz,
                  }}
                >
                  {contactRightHeader}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
            {frames.map((img, idx) => (
              <View
                key={`${img.id}-${idx}`}
                style={{
                  alignItems: 'center',
                  backgroundColor: theme.cardBg,
                  borderColor: theme.hairline,
                  borderWidth: StyleSheet.hairlineWidth,
                  height: cellH,
                  justifyContent: 'space-between',
                  padding: imgPad,
                  width: cellW,
                }}
              >
                <View
                  style={{
                    height: Math.max(12, cellH - labelH - imgPad * 2),
                    overflow: 'hidden',
                    width: Math.max(12, cellW - imgPad * 2),
                  }}
                >
                  {(() => {
                    const frameUri = resolveImageUri(img, isPreview);
                    return frameUri ? (
                      <SecureImage
                        allowDownscaling={isPreview}
                        contentFit="contain"
                        onError={onImageSettled}
                        onLoad={onImageSettled}
                        space={space}
                        style={StyleSheet.absoluteFill}
                        transition={0}
                        uri={frameUri}
                      />
                    ) : null;
                  })()}
                </View>
                <Text
                  style={{
                    color: theme.inkMuted,
                    fontFamily: typography.family.mono,
                    fontSize: Math.max(5, Number((7.5 * scale).toFixed(1))),
                  }}
                >
                  {`${String(idx + 1).padStart(2, '0')}A`}
                </Text>
              </View>
            ))}
          </View>
        </View>
      );
    }

    // 7. Colophon End
    if (page.template === 'colophon-end') {
      return (
        <View
          style={{
            alignItems: 'center',
            flex: 1,
            gap: Math.max(5, Math.round(12 * scale)),
            justifyContent: 'center',
            paddingHorizontal: padX,
          }}
        >
          <Text
            style={{
              color: theme.inkMuted,
              fontFamily: typography.family.mono,
              fontSize: monoSz,
              letterSpacing: 1.2 * scale,
            }}
          >
            END OF EDITION
          </Text>
          <Text
            numberOfLines={2}
            style={{
              color: theme.inkPrimary,
              fontFamily: typography.isPureLatinText(bookTitle)
                ? typography.family.serif
                : typography.family.sansMedium,
              fontSize: Math.max(10, Math.round(22 * scale)),
              textAlign: 'center',
            }}
          >
            {bookTitle}
          </Text>
          {dedication ? (
            <Text
              numberOfLines={2}
              style={{
                color: theme.inkSecondary,
                fontSize: Math.max(6, Math.round(9.5 * scale)),
                textAlign: 'center',
              }}
            >
              {dedication}
            </Text>
          ) : null}
          <View
            style={{
              backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
              height: Math.max(0.5, StyleSheet.hairlineWidth * scale),
              width: Math.round(innerW * 0.28),
            }}
          />
          {book.bookPaletteHexes.length > 0 ? (
            <View
              style={{
                flexDirection: 'row',
                height: Math.max(3, Math.round(5 * scale)),
                width: Math.round(innerW * 0.56),
              }}
            >
              {book.bookPaletteHexes.map((hex, i) => (
                <View key={`${hex}-${i}`} style={{ backgroundColor: hex, flex: 1 }} />
              ))}
            </View>
          ) : null}
          <View
            style={{
              alignItems: 'center',
              flexDirection: 'row',
              gap: Math.max(8, Math.round(16 * scale)),
              marginTop: Math.round(4 * scale),
            }}
          >
            <View style={{ alignItems: 'center' }}>
              <Text
                style={{
                  color: theme.inkPrimary,
                  fontFamily: typography.family.mono,
                  fontSize: Math.max(8, Math.round(14 * scale)),
                }}
              >
                {String(book.volumeImageCount).padStart(2, '0')}
              </Text>
              <Text style={{ color: theme.inkMuted, fontSize: Math.max(5.5, Math.round(8 * scale)) }}>
                本册收录
              </Text>
            </View>
            <View style={{ backgroundColor: theme.hairline, height: Math.round(16 * scale), width: StyleSheet.hairlineWidth }} />
            <View style={{ alignItems: 'center' }}>
              <Text
                style={{
                  color: theme.inkPrimary,
                  fontFamily: typography.family.mono,
                  fontSize: Math.max(8, Math.round(14 * scale)),
                }}
              >
                {String(book.pages.length).padStart(2, '0')}
              </Text>
              <Text style={{ color: theme.inkMuted, fontSize: Math.max(5.5, Math.round(8 * scale)) }}>
                画册总页
              </Text>
            </View>
            <View style={{ backgroundColor: theme.hairline, height: Math.round(16 * scale), width: StyleSheet.hairlineWidth }} />
            <View style={{ alignItems: 'center' }}>
              <Text
                style={{
                  color: theme.inkPrimary,
                  fontFamily: typography.family.mono,
                  fontSize: Math.max(8, Math.round(14 * scale)),
                }}
              >
                {book.editionMode === 'mix' ? 'MIX' : `V${String(book.volumeIndex + 1).padStart(2, '0')}`}
              </Text>
              <Text style={{ color: theme.inkMuted, fontSize: Math.max(5.5, Math.round(8 * scale)) }}>
                {book.editionMode === 'mix' ? '混编特辑' : '分册编号'}
              </Text>
            </View>
          </View>
          <Text
            style={{
              color: theme.inkMuted,
              fontFamily: typography.family.mono,
              fontSize: Math.max(5, Number((7.5 * scale).toFixed(1))),
              marginTop: Math.round(6 * scale),
            }}
          >
            {`PIXORY ARCHIVE EDITION · ${book.dateRangeLabel}`}
          </Text>
        </View>
      );
    }

    // 8. High-density architectural editorial spreads (1:1 shared with ZinePageRenderer)
    if (architecturalLayout) {
      const resolveInk = (role: PostcardColorRole): string => {
        if (role === 'secondary') return theme.inkSecondary;
        if (role === 'muted') return theme.inkMuted;
        if (role === 'onBand') return '#F3F3EF';
        return theme.inkPrimary;
      };
      const { swatchStrip } = architecturalLayout;
      const isSwatchBar = swatchStrip.shape === 'bar';
      const isSwatchTile = swatchStrip.shape === 'tile';
      const isSwatchVertical = swatchStrip.shape === 'vertical-bar';
      const isSwatchSpectrum = swatchStrip.shape === 'spectrum';
      const swatchItemW = isSwatchTile
        ? swatchStrip.dotSize * 2.1
        : isSwatchBar
          ? swatchStrip.dotSize * 2.2
          : swatchStrip.dotSize;
      const swatchItemH = isSwatchTile
        ? swatchStrip.dotSize
        : isSwatchBar
          ? Math.max(2, swatchStrip.dotSize * 0.65)
          : swatchStrip.dotSize;

      return (
        <View style={{ height: pageHeight, position: 'relative', width: pageWidth }}>
          {architecturalLayout.chromeElements.map((el, idx) => (
            <View
              key={`ex-ch-${idx}`}
              pointerEvents="none"
              style={[
                styles.abs,
                el.kind === 'band'
                  ? {
                      backgroundColor: theme.isDark ? '#070709' : '#171614',
                      height: el.h,
                      left: el.x,
                      top: el.y,
                      width: el.w,
                    }
                  : el.kind === 'accent-block'
                    ? {
                        backgroundColor: el.fillColor ?? theme.inkPrimary,
                        height: el.h,
                        left: el.x,
                        top: el.y,
                        width: el.w,
                      }
                    : el.kind === 'thick-rule'
                      ? {
                          backgroundColor: finishSpec.isMetallic ? finishSpec.baseInk : theme.inkPrimary,
                          height: el.h,
                          left: el.x,
                          top: el.y,
                          width: el.w,
                        }
                      : el.kind === 'inner-hairline'
                        ? {
                            borderColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
                            borderWidth: StyleSheet.hairlineWidth,
                            height: el.h,
                            left: el.x,
                            top: el.y,
                            width: el.w,
                          }
                        : el.kind === 'sprocket'
                          ? {
                              backgroundColor: theme.isDark
                                ? 'rgba(255,255,255,0.22)'
                                : 'rgba(23,22,20,0.18)',
                              borderRadius: 1,
                              height: el.h,
                              left: el.x,
                              top: el.y,
                              width: el.w,
                            }
                          : {
                              backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : theme.hairline,
                              height: el.h,
                              left: el.x,
                              top: el.y,
                              width: el.w,
                            },
              ]}
            />
          ))}

          {activeMount === 'plate-mark' && activeMountMode === 'group-plate' && pageWidth >= 140 ? (
            <View
              pointerEvents="none"
              style={{
                height: architecturalLayout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2,
                left: Math.max(2, architecturalLayout.artBounds.x - PLATE_MARK_SPEC.groupPadDp),
                position: 'absolute',
                top: Math.max(2, architecturalLayout.artBounds.y - PLATE_MARK_SPEC.groupPadDp),
                width: Math.min(
                  pageWidth - 4,
                  architecturalLayout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2,
                ),
              }}
            >
              <CopperplateImpressionOverlay
                height={architecturalLayout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2}
                isDarkPaper={theme.isDark}
                width={Math.min(
                  pageWidth - 4,
                  architecturalLayout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2,
                )}
              />
            </View>
          ) : null}

          {architecturalLayout.slots.map((slot, slotIdx) => {
            const img = page.images[slot.imageIndex];
            if (!img) return null;
            return (
              <View
                key={`ex-slot-${img.id}-${slot.imageIndex}-${slotIdx}`}
                style={{
                  height: slot.h,
                  left: slot.x,
                  position: 'absolute',
                  top: slot.y,
                  width: slot.w,
                }}
              >
                {renderMountedImage(img, slot.w, slot.h, slot.fit)}
              </View>
            );
          })}

          {architecturalLayout.textBlocks.map((tb) => {
            const isSerif = tb.tier === 'serifDisplay';
            const isMono = tb.tier !== 'title' && !isSerif;
            const isLatinTitle = !isSerif && !isMono && typography.isPureLatinText(tb.text);
            const effFontSize = Math.max(
              4.5,
              isLatinTitle ? typography.resolveOpticalLatinTitleSize(tb.fontSize) : tb.fontSize,
            );
            const minLineRatio = isSerif ? 1.34 : isMono ? 1.30 : 1.28;
            const effLineHeight = Math.max(tb.lineHeight, Math.ceil(effFontSize * minLineRatio));
            const effBoxHeight = Math.max(
              tb.h,
              tb.maxLines > 1 ? effLineHeight * tb.maxLines : effLineHeight,
            );
            const isMetallicInk =
              (isSerif || tb.tier === 'eyebrow') && finishSpec.isMetallic && tb.colorRole !== 'onBand';
            return (
              <Text
                allowFontScaling={false}
                key={tb.id}
                maxFontSizeMultiplier={1}
                numberOfLines={tb.maxLines}
                pointerEvents="none"
                style={{
                  color: isMetallicInk ? finishSpec.baseInk : resolveInk(tb.colorRole),
                  fontFamily:
                    isSerif || isLatinTitle
                      ? typography.family.serif
                      : isMono
                        ? typography.family.numeric
                        : typography.family.sansMedium,
                  fontSize: effFontSize,
                  fontWeight: !isSerif && !isMono && !isLatinTitle ? '600' : '400',
                  height: effBoxHeight,
                  includeFontPadding: false,
                  left: tb.x,
                  letterSpacing: tb.letterSpacing,
                  lineHeight: effLineHeight,
                  position: 'absolute',
                  textAlign: tb.align,
                  top: tb.y,
                  width: tb.w,
                }}
              >
                {tb.text}
              </Text>
            );
          })}

          {swatchStrip.visible && swatchStrip.items.length > 0 ? (
            isSwatchVertical ? (
              <View
                pointerEvents="none"
                style={{
                  flexDirection: 'column',
                  gap: swatchStrip.gap,
                  height: swatchStrip.h,
                  left: swatchStrip.x,
                  position: 'absolute',
                  top: swatchStrip.y,
                  width: swatchStrip.w,
                }}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, borderRadius: 1, flex: 1 }} />
                ))}
              </View>
            ) : isSwatchSpectrum ? (
              <View
                pointerEvents="none"
                style={{
                  flexDirection: 'row',
                  height: swatchStrip.h,
                  left: swatchStrip.x,
                  position: 'absolute',
                  top: swatchStrip.y,
                  width: swatchStrip.w,
                }}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, flex: 1, height: swatchStrip.h }} />
                ))}
              </View>
            ) : (
              <View
                pointerEvents="none"
                style={{
                  alignItems: 'center',
                  flexDirection: 'row',
                  gap: swatchStrip.gap,
                  height: Math.max(swatchItemH, swatchStrip.h),
                  justifyContent:
                    swatchStrip.align === 'center'
                      ? 'center'
                      : swatchStrip.align === 'right'
                        ? 'flex-end'
                        : 'flex-start',
                  left: swatchStrip.x,
                  position: 'absolute',
                  top: swatchStrip.y,
                  width: swatchStrip.w,
                }}
              >
                {swatchStrip.items.map((hex, idx) => (
                  <View
                    key={`${hex}-${idx}`}
                    style={{
                      backgroundColor: hex,
                      borderColor: isSwatchTile ? theme.hairline : 'transparent',
                      borderRadius: isSwatchTile || isSwatchBar ? 1 : 99,
                      borderWidth: isSwatchTile ? StyleSheet.hairlineWidth : 0,
                      height: swatchItemH,
                      width: swatchItemW,
                    }}
                  />
                ))}
              </View>
            )
          ) : null}
        </View>
      );
    }

    return null;
  };

  return (
    <View
      collapsable={false}
      style={{
        backgroundColor: theme.bg,
        height: pageHeight,
        overflow: 'hidden',
        position: 'relative',
        width: pageWidth,
      }}
    >
      {effectivePaperTexture !== 'none' && pageWidth >= 140 ? (
        <ZinePaperTextureLayer
          color={theme.grainColor}
          height={pageHeight}
          opacity={theme.grainOpacity}
          texture={effectivePaperTexture}
          width={pageWidth}
        />
      ) : null}
      <View
        style={[
          StyleSheet.absoluteFill,
          page.craftBorderId
            ? {
                transform: [
                  { scale: resolveCraftBorderContentScale(page.craftBorderId, pageWidth, pageHeight) },
                ],
              }
            : null,
        ]}
      >
        {renderContent()}
      </View>
      {page.craftBorderId ? (
        <ZinePageCraftBorderOverlay
          borderId={page.craftBorderId}
          frameCodeLabel={`${String(page.pageNumber).padStart(2, '0')}A`}
          height={pageHeight}
          paletteHexes={page.accentHexes}
          seed={page.images[0]?.id ?? page.pageNumber}
          theme={theme}
          width={pageWidth}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  abs: {
    position: 'absolute',
  },
});
