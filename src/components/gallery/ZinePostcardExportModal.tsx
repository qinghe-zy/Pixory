import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import * as ImageManipulator from 'expo-image-manipulator';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import type { ImageListItem, PixorySpace } from '../../database';
import { spacing, typography } from '../../design/tokens';
import { useDeviceTiltLighting } from '../../hooks/useDeviceTiltLighting';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import {
  getCraftPluginById,
  getEligibleCraftPlugins,
  resolveAspectAndCraftSync,
  resolveMatteFrameColor,
  type PostcardAspectPreset,
  type PostcardBorderGeometry,
  type PostcardCraftBorderId,
  type PostcardStyleCategory,
} from '../../utils/postcardBorderRegistry';
import {
  applyPostcardPaperColor,
  buildEditedPostcardPage,
  collectDistinctSwatches,
  computePostcardLayout,
  getPostcardDualSpec,
  getUniqueOrderedPostcardStylesForPage,
  POSTCARD_EXPORT_DIMENSIONS,
  resolveEffectivePostcardArchitecture,
  resolveZineStyleImageLimit,
  type PostcardColorRole,
  type PostcardDualOrientation,
  type PostcardExportSide,
  type PostcardLayoutGeometry,
  type PostcardTextOverrides,
} from '../../utils/postcardLayoutEngine';
import {
  isSkiaRuntimeAvailable,
  isSkiaRuntimeEffectAvailable,
} from '../../utils/postcardSkiaRuntime';
import type { ZineFrameMountStyle, ZinePaperTextureKind } from '../../utils/zineCompositionSystem';
import { ZINE_ALL_PAPER_FINISHES } from '../../utils/zinePaperChromatic';
import {
  getPostcardStyleById,
  type ZineImageAsset,
  type ZinePage,
  type ZinePaperFinish,
  type ZinePostcardArchitecture,
  type ZinePostcardStyleId,
  type ZinePostcardStyleSpec,
} from '../../utils/zineLayoutEngine';
import {
  AMBIENT_WINDOW_RAKING_SPEC,
  ARCHIVAL_CORNERS_SPEC,
  BLIND_DEBOSS_MIN_FONT_SIZE,
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  GALLERY_FLOAT_SHADOW_SPEC,
  PAPER_SURFACE_SPEC,
  PASSE_PARTOUT_SPEC,
  PLATE_MARK_SPEC,
  resolveAmbientLightBounds,
  resolveBookGutterSpec,
  resolveDecklePulpColor,
  resolveEffectiveAmbientLight,
  resolveEffectivePaperTexture,
  resolveFinishCraftVisualSpec,
  resolveInkIntoPaperSpec,
  resolveLayoutCraftCapabilities,
  resolveMatteDarkroomSpec,
  UNRYU_WASHI_FIBER_SEGMENTS,
  UNRYU_WASHI_TILE_PX,
  type BookGutterSpec,
  type FinishCraftVisualSpec,
  type MatteDarkroomSpec,
  type ZineAmbientLightId,
  type ZineFinishCraftId,
  type ZineMountLayoutMode,
  type ZinePhysicalCraftConfig,
} from '../../utils/zinePhysicalCraft';
import { resolveEditorialArtworkTitle } from '../../utils/zineSpreadPixelLayout';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';
import { PostcardCraftSurface } from './PostcardCraftSurface';
import { ZinePaperTextureLayer } from './ZineCompositionalPrimitives';
import { ZineCraftStudioSheet } from './ZineCraftStudioSheet';
import {
  ZineAmbientLightOverlay,
  ZineInPlaceFoilText,
} from './ZineOpticalCraftLayers';
import { ZINE_PAPER_THEMES } from './ZinePageRenderer';
import {
  ArchivalCornersOverlay,
  CopperplateImpressionOverlay,
  GalleryFloatShadowUnderlay,
  PassePartoutBevelOverlay,
  ZineBookGutterOverlay,
  ZineMatteDarkroomBackplate,
} from './ZinePaperMaterialLayers';
import { MiniAspectWireframeIcon, ZinePostcardAspectBar } from './ZinePostcardAspectBar';
import { ZinePostcardBlueprintDrawer } from './ZinePostcardBlueprintDrawer';
import { ZinePostcardEditorSheet, type ZineEditorSlot } from './ZinePostcardEditorSheet';
import { ZinePostmarkStamp } from './ZinePostmarkStamp';

interface BackMetaPayload {
  ipName: string;
  dateCode: string;
  plateLabel: string;
  note: string;
  swatches: string[];
  specLine: string;
}

interface CanvasExportJob {
  jobId: string;
  style: ZinePostcardStyleSpec;
  dataUrls: string[];
  layout: PostcardLayoutGeometry;
  canvasWidth: number;
  canvasHeight: number;
  exportSide: PostcardExportSide;
  dualOrientation: PostcardDualOrientation;
  aspectPreset: PostcardAspectPreset;
  craftBorder?: PostcardBorderGeometry | null;
  paperTexture: ZinePaperTextureKind;
  frameMount: ZineFrameMountStyle;
  frameMountMode: ZineMountLayoutMode;
  decklePulp: { primaryPulp: string; secondaryPulp: string; highlightRim: string };
  matteSpec: MatteDarkroomSpec | null;
  bookGutter: boolean;
  bookGutterSpec: BookGutterSpec;
  inkIntoPaperAlpha: number;
  finishCraft: ZineFinishCraftId;
  finishCraftSpec: FinishCraftVisualSpec;
  ambientLight: ZineAmbientLightId;
  ambientBounds: { spotHighlightAlpha: number; spotFalloffAlpha: number; komorebiMaxAlpha: number };
  craftVisualSpecs: {
    washiTilePx: number;
    washiFibers: typeof UNRYU_WASHI_FIBER_SEGMENTS;
    paperSurface: typeof PAPER_SURFACE_SPEC;
    floatShadow: typeof GALLERY_FLOAT_SHADOW_SPEC;
    passePartout: typeof PASSE_PARTOUT_SPEC;
    plateMark: typeof PLATE_MARK_SPEC;
    archivalCorners: typeof ARCHIVAL_CORNERS_SPEC;
    windowRaking: typeof AMBIENT_WINDOW_RAKING_SPEC;
    debossMinFontPx: number;
  };
  volumeCode: string;
  matteBgColor?: string | null;
  mattePadPx?: number;
  dualGapPx?: number;
  backMeta?: BackMetaPayload;
}

interface NativeExportJob {
  jobId: string;
  targetWidth: number;
  targetHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  frontLogicalWidth: number;
  frontLogicalHeight: number;
  backLogicalWidth: number;
  backLogicalHeight: number;
  exportSide: PostcardExportSide;
  dualOrientation: PostcardDualOrientation;
  aspectPreset: PostcardAspectPreset;
  styleSpec: ZinePostcardStyleSpec;
  paperTexture: ZinePaperTextureKind;
  paperFinish: ZinePaperFinish;
  frameMount: ZineFrameMountStyle;
  frameMountMode: ZineMountLayoutMode;
  finishCraft: ZineFinishCraftId;
  ambientLight: ZineAmbientLightId;
  bookGutter: boolean;
  volumeCode: string;
  layout: PostcardLayoutGeometry;
  craftBorder: PostcardBorderGeometry | null;
  matteBgColor: string | null;
  mattePadLogical: number;
  dualGapLogical: number;
  images: ZineImageAsset[];
  backMeta?: BackMetaPayload;
}

type CaptureRefFn = (
  viewRef: unknown,
  options?: {
    format?: 'png' | 'jpg' | 'webm' | 'raw';
    quality?: number;
    width?: number;
    height?: number;
    result?: 'tmpfile' | 'base64' | 'data-uri' | 'zip-base64';
    handleGLSurfaceViewOnAndroid?: boolean;
  },
) => Promise<string>;

let viewShotProbeDone = false;
let cachedCaptureRef: CaptureRefFn | null = null;

/**
 * Native-first probe for `react-native-view-shot`:
 * Checks TurboModuleRegistry / NativeModules BEFORE touching the JS package so older 2.9.6 OTA
 * clients never hit `TurboModuleRegistry.getEnforcing("RNViewShot")` or waste a full offscreen render.
 */
function loadNativeCaptureRef(): CaptureRefFn | null {
  if (viewShotProbeDone) return cachedCaptureRef;
  viewShotProbeDone = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, unknown>;
      TurboModuleRegistry?: { get?: (name: string) => unknown };
    };
    const hasNativeViewShot = Boolean(
      (typeof rn?.TurboModuleRegistry?.get === 'function'
        ? rn.TurboModuleRegistry.get('RNViewShot')
        : null) ?? rn?.NativeModules?.RNViewShot,
    );
    if (!hasNativeViewShot) {
      cachedCaptureRef = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-view-shot');
    if (mod && typeof mod.captureRef === 'function') {
      cachedCaptureRef = mod.captureRef as CaptureRefFn;
      return cachedCaptureRef;
    }
  } catch {
    // Fall through cleanly to WebView Canvas fallback
  }
  cachedCaptureRef = null;
  return null;
}

function formatDateStampShort(iso?: string | null): string {
  if (!iso) return 'ARCHIVE';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  return match ? `${match[1]}.${match[2]}.${match[3]}` : 'ARCHIVE';
}

function resolveColorRole(spec: ZinePostcardStyleSpec, role: PostcardColorRole): string {
  if (role === 'secondary') return spec.inkSecondary;
  if (role === 'muted') return spec.inkMuted;
  if (role === 'onBand') return '#F3F3EF';
  return spec.inkPrimary;
}

function buildOffscreenCanvasHtml(job: CanvasExportJob): string {
  const payload = JSON.stringify(job).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:transparent;">
<canvas id="c" width="${job.canvasWidth}" height="${job.canvasHeight}"></canvas>
<script>
(async function() {
  try {
    const job = ${payload};
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const W = job.canvasWidth, H = job.canvasHeight;
    const st = job.style;
    const layout = job.layout;
    const isDual = job.exportSide === 'dual';
    const isVertDual = isDual && job.dualOrientation === 'vertical';
    const pad = job.mattePadPx || 0;
    const craft = job.craftBorder || null;

    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    function loadImg(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image load failed'));
        img.src = src;
      });
    }

    function drawContain(img, x, y, w, h) {
      const ir = img.width / Math.max(1, img.height);
      const br = w / Math.max(1, h);
      let dw = w, dh = h;
      if (ir > br) { dw = w; dh = w / ir; } else { dh = h; dw = h * ir; }
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }

    function drawDetailCrop(img, x, y, w, h, crop) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const ir = img.width / Math.max(1, img.height);
      const br = w / Math.max(1, h);
      let baseW = w, baseH = h;
      if (ir > br) { baseH = h; baseW = h * ir; } else { baseW = w; baseH = w / ir; }
      const z = crop && crop.zoom ? crop.zoom : 2.2;
      const fx = crop && typeof crop.fx === 'number' ? crop.fx : 0.5;
      const fy = crop && typeof crop.fy === 'number' ? crop.fy : 0.42;
      const dw = baseW * z, dh = baseH * z;
      ctx.drawImage(img, x + w * 0.5 - dw * fx, y + h * 0.5 - dh * fy, dw, dh);
      ctx.restore();
    }

    function drawBevel(x, y, w, h, dark) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.22)' : 'rgba(23,22,20,0.20)';
      ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
      ctx.restore();
    }

    const CS = job.craftVisualSpecs;

    function drawGrainInBounds(bx, by, bw, bh, dark, textureKind, opacityMul) {
      const tex = textureKind || 'none';
      if (tex === 'none') return;
      const mul = opacityMul != null ? opacityMul : 1;
      ctx.save();
      if (tex === 'unryu-washi') {
        const scale = Math.max(1, Math.min(bw, bh) / 360);
        const tile = CS.washiTilePx * scale;
        const baseA = (dark ? CS.paperSurface['unryu-washi'].darkOpacity : CS.paperSurface['unryu-washi'].lightOpacity) * mul;
        const darkStroke = dark ? 'rgba(229,225,216,' + baseA.toFixed(4) + ')' : 'rgba(46,42,37,' + baseA.toFixed(4) + ')';
        const silkA = Math.min(0.12, baseA * (dark ? 0.72 : 1.65));
        const silkStroke = dark ? 'rgba(247,244,236,' + silkA.toFixed(4) + ')' : 'rgba(255,255,255,' + silkA.toFixed(4) + ')';
        ctx.lineCap = 'round';
        for (let ty = by; ty < by + bh + tile; ty += tile) {
          for (let tx = bx; tx < bx + bw + tile; tx += tile) {
            for (const seg of CS.washiFibers) {
              ctx.strokeStyle = seg.isSilkHighlight ? silkStroke : darkStroke;
              ctx.lineWidth = Math.max(0.8, seg.width * scale);
              ctx.beginPath();
              ctx.moveTo(tx + seg.x0 * scale, ty + seg.y0 * scale);
              ctx.quadraticCurveTo(tx + seg.cx * scale, ty + seg.cy * scale, tx + seg.x1 * scale, ty + seg.y1 * scale);
              ctx.stroke();
            }
          }
        }
        ctx.restore();
        return;
      }

      const inkRgb = dark ? '255,255,255' : '24,21,18';
      let s = 1337;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
      };
      const surf = CS.paperSurface[tex] || CS.paperSurface['cotton-fiber'];
      const targetA = (dark ? surf.darkOpacity : surf.lightOpacity) * 0.45 * mul;
      ctx.fillStyle = 'rgba(' + inkRgb + ',' + targetA.toFixed(4) + ')';
      const dotCount = tex === 'baryta-silver' ? 2000 : 1800;
      const dotSz = tex === 'baryta-silver' ? 1.5 : 1.9;
      for (let i = 0; i < dotCount; i++) {
        ctx.fillRect(bx + rand() * bw, by + rand() * bh, dotSz, dotSz);
      }
      if (tex === 'cotton-fiber') {
        ctx.strokeStyle = 'rgba(' + inkRgb + ',' + (targetA * 0.85).toFixed(4) + ')';
        ctx.lineWidth = Math.max(0.9, Math.min(bw, bh) * 0.0009);
        for (let i = 0; i < 140; i++) {
          const fx = bx + rand() * bw;
          const fy = by + rand() * bh;
          const ang = rand() * Math.PI * 2;
          const len = (8 + rand() * 14) * (Math.min(bw, bh) / 1200);
          ctx.beginPath();
          ctx.moveTo(fx, fy);
          ctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawCopperplateGroove(px, py, pw, ph, dark, scaleRatio) {
      const pal = dark ? CS.plateMark.dark : CS.plateMark.light;
      const lw = Math.max(1.2, 0.95 * scaleRatio);
      ctx.save();
      ctx.strokeStyle = pal.softHalo;
      ctx.lineWidth = Math.max(2.4, 2.4 * scaleRatio);
      ctx.strokeRect(px + lw, py + lw, Math.max(2, pw - lw * 2), Math.max(2, ph - lw * 2));
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.strokeStyle = pal.outerShadow;
      ctx.beginPath();
      ctx.moveTo(px, py + ph); ctx.lineTo(px, py); ctx.lineTo(px + pw, py);
      ctx.stroke();
      ctx.strokeStyle = pal.innerHighlight;
      ctx.beginPath();
      ctx.moveTo(px + pw, py); ctx.lineTo(px + pw, py + ph); ctx.lineTo(px, py + ph);
      ctx.stroke();
      ctx.restore();
    }

    function drawFloatShadow(sx, sy, sw, sh, dark, scaleRatio) {
      const layers = dark ? CS.floatShadow.dark : CS.floatShadow.light;
      ctx.save();
      for (const shLayer of layers) {
        const sp = shLayer.spread * scaleRatio;
        const dy = shLayer.dy * scaleRatio;
        ctx.fillStyle = 'rgba(0,0,0,' + shLayer.opacity + ')';
        ctx.fillRect(sx - sp, sy + dy - sp * 0.3, sw + sp * 2, sh + sp * 2);
      }
      ctx.strokeStyle = dark ? CS.floatShadow.topRimDark : CS.floatShadow.topRimLight;
      ctx.lineWidth = Math.max(1, 0.75 * scaleRatio);
      ctx.beginPath();
      ctx.moveTo(sx + 1, sy + 0.5);
      ctx.lineTo(sx + sw - 1, sy + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    function drawSlotPhysicalMount(sx, sy, sw, sh, mount, mountMode, dark, scaleRatio) {
      if (!mount || mount === 'none' || mountMode === 'unsupported') return;
      const isCompact = mountMode === 'compact';
      if (mount === 'gallery-float') {
        drawFloatShadow(sx, sy, sw, sh, dark, scaleRatio);
      } else if (mount === 'plate-mark' && mountMode !== 'group-plate') {
        drawCopperplateGroove(sx, sy, sw, sh, dark, scaleRatio);
      } else if (mount === 'passe-partout') {
        const pal = dark ? CS.passePartout.dark : CS.passePartout.light;
        const b = Math.max(2.5, Math.round(CS.passePartout.bevelThicknessDp * scaleRatio));
        ctx.save();
        ctx.fillStyle = pal.topLeftBevel;
        ctx.beginPath();
        ctx.moveTo(sx - b, sy - b); ctx.lineTo(sx + sw + b, sy - b); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx, sy); ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(sx - b, sy - b); ctx.lineTo(sx, sy); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx - b, sy + sh + b); ctx.closePath();
        ctx.fill();
        ctx.fillStyle = pal.bottomRightBevel;
        ctx.beginPath();
        ctx.moveTo(sx, sy + sh); ctx.lineTo(sx + sw, sy + sh); ctx.lineTo(sx + sw + b, sy + sh + b); ctx.lineTo(sx - b, sy + sh + b); ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(sx + sw, sy); ctx.lineTo(sx + sw + b, sy - b); ctx.lineTo(sx + sw + b, sy + sh + b); ctx.lineTo(sx + sw, sy + sh); ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.innerCastShadow;
        ctx.lineWidth = Math.max(1.8, 1.6 * scaleRatio);
        ctx.beginPath();
        ctx.moveTo(sx, sy + ctx.lineWidth * 0.5); ctx.lineTo(sx + sw, sy + ctx.lineWidth * 0.5);
        ctx.moveTo(sx + ctx.lineWidth * 0.5, sy); ctx.lineTo(sx + ctx.lineWidth * 0.5, sy + sh);
        ctx.stroke();
        ctx.restore();
      } else if (mount === 'archival-corners') {
        const pal = dark ? CS.archivalCorners.dark : CS.archivalCorners.light;
        const ratio = isCompact ? CS.archivalCorners.compactSizeRatio : CS.archivalCorners.fullSizeRatio;
        const minPx = (isCompact ? CS.archivalCorners.compactMinDp : CS.archivalCorners.fullMinDp) * scaleRatio;
        const maxPx = (isCompact ? CS.archivalCorners.compactMaxDp : CS.archivalCorners.fullMaxDp) * scaleRatio;
        const c = Math.max(minPx, Math.min(maxPx, Math.round(Math.min(sw, sh) * ratio)));
        const inset = Math.max(1.6, 1.6 * scaleRatio);
        const drawTri = (x0, y0, x1, y1, x2, y2, ox, oy, cx0, cy0, cx1, cy1) => {
          ctx.fillStyle = pal.shadow;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 + ox, y1); ctx.lineTo(x2, y2 + oy); ctx.closePath(); ctx.fill();
          ctx.fillStyle = pal.fill; ctx.strokeStyle = pal.stroke; ctx.lineWidth = Math.max(1, 0.65 * scaleRatio);
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = pal.crease; ctx.lineWidth = Math.max(0.8, 0.55 * scaleRatio);
          ctx.beginPath(); ctx.moveTo(cx0, cy0); ctx.lineTo(cx1, cy1); ctx.stroke();
        };
        ctx.save();
        drawTri(sx, sy, sx + c, sy, sx, sy + c, 2, 2, sx + c - inset, sy + inset, sx + inset, sy + c - inset);
        drawTri(sx + sw, sy, sx + sw - c, sy, sx + sw, sy + c, -2, 2, sx + sw - c + inset, sy + inset, sx + sw - inset, sy + c - inset);
        drawTri(sx, sy + sh, sx + c, sy + sh, sx, sy + sh - c, 2, -2, sx + c - inset, sy + sh - inset, sx + inset, sy + sh - c + inset);
        drawTri(sx + sw, sy + sh, sx + sw - c, sy + sh, sx + sw, sy + sh - c, -2, -2, sx + sw - c + inset, sy + sh - inset, sx + sw - inset, sy + sh - c + inset);
        ctx.restore();
      }
    }

    function drawBookGutter(gx, gy, gw, gh, isVert, gutterSpec) {
      if (!gutterSpec) return;
      ctx.save();
      ctx.translate(gx, gy);
      const span = Math.max(24, Math.round((isVert ? gh : gw) * (gutterSpec.gutterSpanRatio || 0.055)));
      const halfSpan = span * 0.5;
      const center = (isVert ? gh : gw) * 0.5;
      const catchSpan = Math.round(span * 0.85);

      if (!isVert) {
        const leftCatch = ctx.createLinearGradient(center - halfSpan - catchSpan, 0, center - halfSpan, 0);
        leftCatch.addColorStop(0, 'rgba(255,255,255,0)');
        leftCatch.addColorStop(0.55, gutterSpec.catchlightColor);
        leftCatch.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = leftCatch;
        ctx.fillRect(center - halfSpan - catchSpan, 0, catchSpan, gh);

        const rightCatch = ctx.createLinearGradient(center + halfSpan, 0, center + halfSpan + catchSpan, 0);
        rightCatch.addColorStop(0, 'rgba(255,255,255,0)');
        rightCatch.addColorStop(0.45, gutterSpec.catchlightColor);
        rightCatch.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rightCatch;
        ctx.fillRect(center + halfSpan, 0, catchSpan, gh);

        const trough = ctx.createLinearGradient(center - halfSpan, 0, center + halfSpan, 0);
        trough.addColorStop(0, 'rgba(0,0,0,0)');
        trough.addColorStop(0.32, gutterSpec.midShadowColor);
        trough.addColorStop(0.5, gutterSpec.centerShadowColor);
        trough.addColorStop(0.68, gutterSpec.midShadowColor);
        trough.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = trough;
        ctx.fillRect(center - halfSpan, 0, span, gh);

        ctx.fillStyle = gutterSpec.creaseHairlineColor;
        ctx.fillRect(center, 0, 1.5, gh);

        // Outer 2x stepped hardcover page-stack edges
        const edgeStep = Math.max(2, Math.round(gw * 0.0014));
        ctx.fillStyle = gutterSpec.outerStackEdgePrimary;
        ctx.fillRect(edgeStep, 0, edgeStep, gh);
        ctx.fillRect(gw - edgeStep * 2, 0, edgeStep, gh);
        ctx.fillStyle = gutterSpec.outerStackEdgeSecondary;
        ctx.fillRect(edgeStep * 3, 0, edgeStep, gh);
        ctx.fillRect(gw - edgeStep * 4, 0, edgeStep, gh);
      } else {
        const topCatch = ctx.createLinearGradient(0, center - halfSpan - catchSpan, 0, center - halfSpan);
        topCatch.addColorStop(0, 'rgba(255,255,255,0)');
        topCatch.addColorStop(0.55, gutterSpec.catchlightColor);
        topCatch.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = topCatch;
        ctx.fillRect(0, center - halfSpan - catchSpan, gw, catchSpan);

        const botCatch = ctx.createLinearGradient(0, center + halfSpan, 0, center + halfSpan + catchSpan);
        botCatch.addColorStop(0, 'rgba(255,255,255,0)');
        botCatch.addColorStop(0.45, gutterSpec.catchlightColor);
        botCatch.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = botCatch;
        ctx.fillRect(0, center + halfSpan, gw, catchSpan);

        const trough = ctx.createLinearGradient(0, center - halfSpan, 0, center + halfSpan);
        trough.addColorStop(0, 'rgba(0,0,0,0)');
        trough.addColorStop(0.32, gutterSpec.midShadowColor);
        trough.addColorStop(0.5, gutterSpec.centerShadowColor);
        trough.addColorStop(0.68, gutterSpec.midShadowColor);
        trough.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = trough;
        ctx.fillRect(0, center - halfSpan, gw, span);

        ctx.fillStyle = gutterSpec.creaseHairlineColor;
        ctx.fillRect(0, center, gw, 1.5);

        const edgeStep = Math.max(2, Math.round(gh * 0.0014));
        ctx.fillStyle = gutterSpec.outerStackEdgePrimary;
        ctx.fillRect(0, edgeStep, gw, edgeStep);
        ctx.fillRect(0, gh - edgeStep * 2, gw, edgeStep);
        ctx.fillStyle = gutterSpec.outerStackEdgeSecondary;
        ctx.fillRect(0, edgeStep * 3, gw, edgeStep);
        ctx.fillRect(0, gh - edgeStep * 4, gw, edgeStep);
      }
      ctx.restore();
    }

    function drawRestrainedAmbientLight(fw, fh, ambientLight, bounds, dark) {
      if (!ambientLight || ambientLight === 'none' || !bounds) return;
      ctx.save();
      if (ambientLight === 'gallery-spot') {
        const cx = fw * 0.5;
        const cy = fh * 0.2;
        const rx = fw * 0.68;
        const ry = fh * 0.48;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / Math.max(1, rx));
        const rad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        const hiRgb = dark ? '255,247,232' : '255,255,255';
        rad.addColorStop(0, 'rgba(' + hiRgb + ',' + Math.min(0.08, bounds.spotHighlightAlpha).toFixed(4) + ')');
        rad.addColorStop(0.65, 'rgba(255,255,255,0)');
        rad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rad;
        ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
        ctx.restore();

        const falloff = ctx.createLinearGradient(0, fh * 0.56, 0, fh);
        falloff.addColorStop(0, 'rgba(0,0,0,0)');
        falloff.addColorStop(1, 'rgba(0,0,0,' + Math.min(0.08, bounds.spotFalloffAlpha).toFixed(4) + ')');
        ctx.fillStyle = falloff;
        ctx.fillRect(0, fh * 0.56, fw, fh * 0.44);
      } else if (ambientLight === 'komorebi') {
        const rake = dark ? CS.windowRaking.dark : CS.windowRaking.light;
        const warmRgb = dark ? '255,243,216' : '255,245,224';
        const shadeRgb = dark ? '5,6,8' : '22,20,18';
        const grad = ctx.createLinearGradient(0, 0, fw * 0.88, fh);
        grad.addColorStop(0, 'rgba(' + shadeRgb + ',' + (rake.shadeEdgeAlpha * 0.4).toFixed(4) + ')');
        grad.addColorStop(0.22, 'rgba(' + warmRgb + ',' + rake.beamPeakAlpha.toFixed(4) + ')');
        grad.addColorStop(0.44, 'rgba(' + warmRgb + ',' + (rake.beamPeakAlpha * 0.25).toFixed(4) + ')');
        grad.addColorStop(0.60, 'rgba(' + warmRgb + ',' + (rake.beamPeakAlpha * 0.72).toFixed(4) + ')');
        grad.addColorStop(0.80, 'rgba(' + shadeRgb + ',' + (rake.shadeEdgeAlpha * 0.55).toFixed(4) + ')');
        grad.addColorStop(1, 'rgba(' + shadeRgb + ',' + rake.shadeEdgeAlpha.toFixed(4) + ')');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, fw, fh);
      }
      ctx.restore();
    }

    function resolveInkColor(role) {
      if (role === 'secondary') return st.inkSecondary;
      if (role === 'muted') return st.inkMuted;
      if (role === 'onBand') return '#F3F3EF';
      return st.inkPrimary;
    }

    function ellipsizeLines(text, maxWidth, maxLines) {
      const paragraphs = String(text || '').split(/\\r?\\n/);
      const lines = [];
      for (const para of paragraphs) {
        const raw = para.trim();
        if (!raw) continue;
        let cursor = '';
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          const test = cursor + ch;
          if (ctx.measureText(test).width > maxWidth && cursor.length > 0) {
            lines.push(cursor);
            if (lines.length >= maxLines) {
              let last = lines[maxLines - 1];
              while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
                last = last.slice(0, -1);
              }
              lines[maxLines - 1] = last + '…';
              return lines;
            }
            cursor = ch;
          } else {
            cursor = test;
          }
        }
        if (cursor) {
          lines.push(cursor);
          if (lines.length >= maxLines) break;
        }
      }
      return lines.slice(0, maxLines);
    }

    const imgs = [];
    for (const url of job.dataUrls) {
      imgs.push(await loadImg(url));
    }

    // Outer matte darkroom presentation frame (deep #0F1013 / #E6E1D7 + subtle matte micro-grain)
    ctx.fillStyle = job.matteBgColor || st.paperBg;
    ctx.fillRect(0, 0, W, H);
    if (job.matteSpec && job.paperTexture !== 'none') {
      drawGrainInBounds(0, 0, W, H, !st.isDark, 'grain-subtle', 0.85);
    }

    const fx = pad;
    const fy = pad;
    const fw = layout.cardWidth;
    const fh = layout.cardHeight;
    const frontScale = Math.min(fw, fh) / 280;

    // 1) Front Face Surface (3-freq Deckle Edge OR Parametric Craft Path2D + Contour Drop Shadow + Same-Path Clipped 5-Texture Grain)
    ctx.save();
    ctx.translate(fx, fy);
    if (craft && craft.outerClipPathD) {
      const p2d = new Path2D(craft.outerClipPathD);
      const fillRule = craft.fillRule || 'nonzero';
      const isDeckle = craft.borderId === 'deckle-edge' && craft.deckleConfig;
      const shortFront = Math.min(fw, fh);

      if (isDeckle) {
        // Layer 1: Full-strength soft contact shadow cast by opaque silhouette (Canvas 2D multiplies shadow alpha by fill alpha!)
        const pulpOut = new Path2D(craft.deckleConfig.pulpOuterPathD);
        const pulpShift = new Path2D(craft.deckleConfig.pulpShiftPathD);
        ctx.save();
        ctx.shadowColor = st.isDark ? 'rgba(0,0,0,0.36)' : 'rgba(0,0,0,0.42)';
        ctx.shadowBlur = Math.max(14, 13.5 * frontScale);
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.max(4, 4.0 * frontScale);
        ctx.fillStyle = st.paperBg;
        ctx.fill(p2d);
        ctx.restore();
        // Layer 2: Soft translucent torn cotton pulp halo
        ctx.save();
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = job.decklePulp.secondaryPulp;
        ctx.fill(pulpShift);
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = job.decklePulp.primaryPulp;
        ctx.fill(pulpOut);
        ctx.strokeStyle = job.decklePulp.secondaryPulp;
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1.5, 1.0 * frontScale);
        ctx.stroke(pulpOut);
        ctx.restore();
      } else {
        // 3-layer contoured soft drop shadow matching PostcardCraftSurface (scaled by short edge)
        const shLayers = [
          { dy: Math.max(4, shortFront * 0.004), a: st.isDark ? 0.22 : 0.14 },
          { dy: Math.max(10, shortFront * 0.011), a: st.isDark ? 0.14 : 0.09 },
          { dy: Math.max(18, shortFront * 0.02), a: st.isDark ? 0.07 : 0.045 },
        ];
        for (const sh of shLayers) {
          ctx.save();
          ctx.translate(0, sh.dy);
          ctx.fillStyle = 'rgba(0,0,0,' + sh.a + ')';
          ctx.fill(p2d, fillRule);
          ctx.restore();
        }
      }

      ctx.fillStyle = st.paperBg;
      ctx.fill(p2d, fillRule);

      // Guardrail #3: Clip 5-texture paper grain strictly to the exact craft silhouette (zero bleed into holes or outside deckle!)
      ctx.save();
      ctx.clip(p2d, fillRule);
      drawGrainInBounds(0, 0, fw, fh, st.isDark, job.paperTexture, 1.15);
      ctx.restore();

      if (isDeckle && craft.deckleConfig.topLeftHighlightPathD) {
        ctx.save();
        ctx.strokeStyle = job.decklePulp.highlightRim;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1.2, 0.85 * frontScale);
        ctx.stroke(new Path2D(craft.deckleConfig.topLeftHighlightPathD));
        ctx.restore();
      }

      if (craft.outlineStrokePathD) {
        ctx.strokeStyle = st.borderColor;
        ctx.lineWidth = Math.max(1.5, Math.min(fw, fh) * 0.0028);
        ctx.stroke(new Path2D(craft.outlineStrokePathD));
      }

      for (const layer of craft.decorLayers || []) {
        ctx.save();
        ctx.globalAlpha = layer.opacity != null ? layer.opacity : 1;
        if (layer.kind === 'path' && layer.d) {
          const dp = new Path2D(layer.d);
          if (layer.fill) { ctx.fillStyle = layer.fill; ctx.fill(dp); }
          if (layer.stroke) { ctx.strokeStyle = layer.stroke; ctx.lineWidth = layer.strokeWidth || 1; ctx.stroke(dp); }
        } else if (layer.kind === 'line') {
          ctx.strokeStyle = layer.stroke || st.borderColor;
          ctx.lineWidth = layer.strokeWidth || 1.5;
          if (layer.strokeDasharray) ctx.setLineDash(layer.strokeDasharray);
          ctx.beginPath();
          ctx.moveTo(layer.x1 || 0, layer.y1 || 0);
          ctx.lineTo(layer.x2 || 0, layer.y2 || 0);
          ctx.stroke();
        } else if (layer.kind === 'rect') {
          if (layer.fill) { ctx.fillStyle = layer.fill; ctx.fillRect(layer.x || 0, layer.y || 0, layer.w || 0, layer.h || 0); }
          if (layer.stroke) { ctx.strokeStyle = layer.stroke; ctx.lineWidth = layer.strokeWidth || 1.5; ctx.strokeRect(layer.x || 0, layer.y || 0, layer.w || 0, layer.h || 0); }
        } else if (layer.kind === 'text' && layer.text) {
          ctx.fillStyle = layer.fill || st.inkMuted;
          ctx.font = '400 ' + Math.round(layer.fontSize || 16) + 'px JetBrains Mono, ui-monospace, monospace';
          ctx.textBaseline = 'top';
          ctx.textAlign = layer.align || 'left';
          ctx.fillText(layer.text, layer.x || 0, layer.y || 0);
        }
        ctx.restore();
      }
    } else {
      ctx.fillStyle = st.paperBg;
      ctx.fillRect(0, 0, fw, fh);
      drawGrainInBounds(0, 0, fw, fh, st.isDark, job.paperTexture, 1.15);
      ctx.strokeStyle = st.borderColor;
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, fw - 4, fh - 4);
    }

    const fSpec = job.finishCraftSpec;
    // Front face editorial chrome (with in-place metallic/deboss hairline fusion, zero black boxes)
    for (const el of layout.chromeElements || []) {
      if (el.kind === 'band') {
        ctx.fillStyle = st.isDark ? '#070709' : '#171614';
        ctx.fillRect(el.x, el.y, el.w, el.h);
      } else if (el.kind === 'accent-block') {
        ctx.fillStyle = el.fillColor || st.inkPrimary;
        ctx.fillRect(el.x, el.y, el.w, el.h);
      } else if (el.kind === 'thick-rule') {
        ctx.fillStyle = fSpec && fSpec.isMetallic ? fSpec.baseInk : st.inkPrimary;
        ctx.fillRect(el.x, el.y, el.w, el.h);
      } else if (el.kind === 'inner-hairline') {
        ctx.strokeStyle = fSpec && fSpec.id !== 'none' ? fSpec.ruleStroke : st.borderColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(el.x, el.y, el.w, el.h);
      } else if (el.kind === 'sprocket') {
        ctx.fillStyle = st.isDark ? 'rgba(255,255,255,0.18)' : 'rgba(23,22,20,0.16)';
        ctx.fillRect(el.x, el.y, el.w, el.h);
      } else {
        ctx.fillStyle = fSpec && fSpec.id !== 'none' ? fSpec.ruleStroke : st.borderColor;
        ctx.fillRect(el.x, el.y, el.w, el.h);
      }
    }

    if (job.frameMount === 'plate-mark' && job.frameMountMode === 'group-plate' && layout.artBounds) {
      const gPad = Math.round(CS.plateMark.groupPadDp * frontScale);
      const gx = Math.max(4, layout.artBounds.x - gPad);
      const gy = Math.max(4, layout.artBounds.y - gPad);
      const gw = Math.min(fw - 8, layout.artBounds.w + gPad * 2);
      const gh = Math.min(fh - 8, layout.artBounds.h + gPad * 2);
      drawCopperplateGroove(gx, gy, gw, gh, st.isDark, frontScale);
    }

    for (const slot of layout.slots || []) {
      const img = imgs[slot.imageIndex];
      if (!img) continue;
      const mount = job.frameMount;
      const mountMode = job.frameMountMode || 'full';
      const isCompact = mountMode === 'compact';

      if (mount === 'gallery-float') {
        drawSlotPhysicalMount(slot.x, slot.y, slot.w, slot.h, mount, mountMode, st.isDark, frontScale);
      }

      let artX = slot.x, artY = slot.y, artW = slot.w, artH = slot.h;
      if (mount === 'passe-partout' && mountMode !== 'unsupported') {
        drawFloatShadow(slot.x, slot.y, slot.w, slot.h, st.isDark, frontScale);
        const pal = st.isDark ? CS.passePartout.dark : CS.passePartout.light;
        ctx.fillStyle = pal.matBg;
        ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
        ctx.strokeStyle = pal.outerBorder;
        ctx.lineWidth = Math.max(1, 0.55 * frontScale);
        ctx.strokeRect(slot.x, slot.y, slot.w, slot.h);
        const ratio = isCompact ? CS.passePartout.compactPadRatio : CS.passePartout.fullPadRatio;
        const minP = (isCompact ? CS.passePartout.compactPadMinDp : CS.passePartout.fullPadMinDp) * frontScale;
        const maxP = (isCompact ? CS.passePartout.compactPadMaxDp : CS.passePartout.fullPadMaxDp) * frontScale;
        const padM = Math.max(minP, Math.min(maxP, Math.round(Math.min(slot.w, slot.h) * ratio)));
        artX = slot.x + padM; artY = slot.y + padM;
        artW = Math.max(24, slot.w - padM * 2); artH = Math.max(24, slot.h - padM * 2);
      } else if (mount === 'plate-mark' && mountMode === 'full') {
        drawSlotPhysicalMount(slot.x, slot.y, slot.w, slot.h, mount, mountMode, st.isDark, frontScale);
        const pmPad = Math.max(CS.plateMark.padMinDp * frontScale, Math.min(CS.plateMark.padMaxDp * frontScale, Math.round(Math.min(slot.w, slot.h) * CS.plateMark.padRatio)));
        artX = slot.x + pmPad; artY = slot.y + pmPad;
        artW = Math.max(24, slot.w - pmPad * 2); artH = Math.max(24, slot.h - pmPad * 2);
      }

      if (slot.detailCrop) {
        drawDetailCrop(img, artX, artY, artW, artH, slot.detailCrop);
      } else {
        drawContain(img, artX, artY, artW, artH);
      }

      if (job.paperTexture !== 'none' && (job.inkIntoPaperAlpha || 0) > 0) {
        const inkMul = Math.max(0.45, Math.min(0.8, (job.inkIntoPaperAlpha || 0.016) / 0.024));
        ctx.save();
        ctx.beginPath();
        ctx.rect(artX, artY, artW, artH);
        ctx.clip();
        ctx.globalCompositeOperation = st.isDark ? 'soft-light' : 'multiply';
        drawGrainInBounds(artX, artY, artW, artH, st.isDark, job.paperTexture, inkMul);
        ctx.restore();
      }

      if (mount === 'passe-partout' || mount === 'archival-corners') {
        drawSlotPhysicalMount(artX, artY, artW, artH, mount, mountMode, st.isDark, frontScale);
      }
    }

    const latinRegex = /^[A-Za-z0-9\\u00C0-\\u024F\\s\\-–—_.,'’"():;\\[\\]!&?/+·•~#@]+$/;
    const hasLatin = /[A-Za-z0-9\\u00C0-\\u024F]/;
    for (const tb of layout.textBlocks || []) {
      const isSerif = tb.tier === 'serifDisplay';
      const isMono = tb.tier !== 'title' && !isSerif;
      const isLatinTitle = !isSerif && !isMono && latinRegex.test(String(tb.text || '').trim()) && hasLatin.test(String(tb.text || '').trim());
      const fontFamily = isSerif || isLatinTitle
        ? '"Playfair Display", Georgia, "Times New Roman", serif'
        : isMono
          ? 'JetBrains Mono, ui-monospace, monospace'
          : 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      const weight = !isSerif && !isMono && !isLatinTitle ? '600' : '400';
      const optLatinDelta = isLatinTitle
        ? ((tb.fontSize / Math.max(1, frontScale)) <= 20 ? 1.5 : 2) * frontScale
        : 0;
      const effCanvasFontSize = Math.round(tb.fontSize + optLatinDelta);
      const effCanvasLineH = isLatinTitle
        ? Math.max(tb.lineHeight, Math.ceil(effCanvasFontSize * 1.26))
        : tb.lineHeight;
      ctx.font = weight + ' ' + effCanvasFontSize + 'px ' + fontFamily;
      if ('letterSpacing' in ctx) {
        ctx.letterSpacing = (tb.letterSpacing || 0).toFixed(2) + 'px';
      }
      ctx.textBaseline = 'top';
      ctx.textAlign = tb.align;
      const lines = ellipsizeLines(tb.text, tb.w, tb.maxLines || 1);
      const anchorX = tb.align === 'center' ? tb.x + tb.w / 2 : tb.align === 'right' ? tb.x + tb.w : tb.x;
      const isFoilTarget = isSerif && fSpec && fSpec.id !== 'none' && tb.colorRole !== 'onBand';
      const isEyebrowMetallic = tb.tier === 'eyebrow' && fSpec && fSpec.isMetallic && tb.colorRole !== 'onBand';
      if (isFoilTarget && fSpec.id === 'blind-deboss') {
        if (effCanvasFontSize >= CS.debossMinFontPx * frontScale * 0.7) {
          const d = Math.max(1, 0.75 * frontScale);
          ctx.fillStyle = fSpec.debossHighlight;
          lines.forEach((line, idx) => ctx.fillText(line, anchorX + d, tb.y + idx * effCanvasLineH + d));
          ctx.fillStyle = fSpec.debossShadow;
          lines.forEach((line, idx) => ctx.fillText(line, anchorX, tb.y + idx * effCanvasLineH));
        } else {
          ctx.fillStyle = fSpec.debossSmallInk;
          lines.forEach((line, idx) => ctx.fillText(line, anchorX, tb.y + idx * effCanvasLineH));
        }
      } else if (isFoilTarget && fSpec.isMetallic) {
        const g = ctx.createLinearGradient(tb.x, tb.y, tb.x + tb.w, tb.y + tb.h);
        g.addColorStop(0, fSpec.baseInk);
        g.addColorStop(0.45, fSpec.sheenHighlight);
        g.addColorStop(1, fSpec.baseInk);
        ctx.fillStyle = g;
        lines.forEach((line, idx) => ctx.fillText(line, anchorX, tb.y + idx * effCanvasLineH));
      } else {
        ctx.fillStyle = isEyebrowMetallic ? fSpec.baseInk : resolveInkColor(tb.colorRole);
        lines.forEach((line, idx) => ctx.fillText(line, anchorX, tb.y + idx * effCanvasLineH));
      }
      if ('letterSpacing' in ctx) {
        ctx.letterSpacing = '0px';
      }
    }

    const strip = layout.swatchStrip;
    if (strip && strip.visible && strip.items && strip.items.length > 0) {
      const count = strip.items.length;
      if (strip.shape === 'vertical-bar') {
        const segH = Math.max(4, Math.floor((strip.h - strip.gap * Math.max(0, count - 1)) / count));
        strip.items.forEach((hex, idx) => {
          ctx.fillStyle = hex;
          ctx.fillRect(strip.x, strip.y + idx * (segH + strip.gap), strip.w, segH);
        });
      } else if (strip.shape === 'spectrum') {
        const segW = strip.w / count;
        strip.items.forEach((hex, idx) => {
          ctx.fillStyle = hex;
          ctx.fillRect(strip.x + idx * segW, strip.y, Math.ceil(segW), strip.h);
        });
      } else {
        const isBar = strip.shape === 'bar';
        const isTile = strip.shape === 'tile';
        const itemW = isTile ? strip.dotSize * 2.1 : isBar ? strip.dotSize * 2.2 : strip.dotSize;
        const itemH = isTile ? strip.dotSize : isBar ? Math.max(4, strip.dotSize * 0.65) : strip.dotSize;
        const totalSpan = count * itemW + Math.max(0, count - 1) * strip.gap;
        let startX = strip.x;
        if (strip.align === 'center') startX = strip.x + (strip.w - totalSpan) / 2;
        else if (strip.align === 'right') startX = strip.x + strip.w - totalSpan;
        strip.items.forEach((hex, idx) => {
          const ix = startX + idx * (itemW + strip.gap);
          ctx.fillStyle = hex;
          if (isBar || isTile) {
            ctx.fillRect(ix, strip.y, itemW, itemH);
            if (isTile) {
              ctx.strokeStyle = st.borderColor;
              ctx.lineWidth = 1.5;
              ctx.strokeRect(ix, strip.y, itemW, itemH);
            }
          } else {
            ctx.beginPath();
            ctx.arc(ix + itemW / 2, strip.y + itemW / 2, itemW / 2, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    }

    // Phase 2: Restrained Gallery Ambient Light (<= 8%; in-place foil already applied directly to native glyphs/rules)
    const isCraftCutout = Boolean(craft && craft.outerClipPathD);
    if (job.ambientLight && job.ambientLight !== 'none') {
      ctx.save();
      if (isCraftCutout) {
        ctx.clip(new Path2D(craft.outerClipPathD), craft.fillRule || 'nonzero');
      }
      drawRestrainedAmbientLight(fw, fh, job.ambientLight, job.ambientBounds, st.isDark);
      ctx.restore();
    }
    ctx.restore();

    // 2) Dual Archival Back Face (matching minimalist card face; right half for 3:4 & 1:1, bottom half for 3:2)
    if (isDual && job.backMeta) {
      const bm = job.backMeta;
      const dGap = job.dualGapPx || 0;
      const bOx = isVertDual ? pad : pad + fw + dGap;
      const bOy = isVertDual ? pad + fh + dGap : pad;
      const bW = isVertDual ? W - pad * 2 : W - pad * 2 - fw - dGap;
      const bH = isVertDual ? H - pad * 2 - fh - dGap : H - pad * 2;
      const bs = Math.min(bW, bH) / 1200;

      ctx.save();
      ctx.translate(bOx, bOy);
      ctx.fillStyle = st.paperBg;
      ctx.fillRect(0, 0, bW, bH);
      drawGrainInBounds(0, 0, bW, bH, st.isDark, job.paperTexture, 1.15);
      ctx.strokeStyle = st.borderColor;
      ctx.lineWidth = 2;
      if (dGap > 0) {
        ctx.strokeRect(1, 1, bW - 2, bH - 2);
      } else if (isVertDual) {
        ctx.beginPath(); ctx.moveTo(40, 1); ctx.lineTo(bW - 40, 1); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.moveTo(1, 40); ctx.lineTo(1, bH - 40); ctx.stroke();
      }

      const inset = Math.round(105 * bs);
      const innerW = bW - inset * 2;
      ctx.font = '400 ' + Math.round(28 * bs) + 'px JetBrains Mono, ui-monospace, monospace';
      ctx.fillStyle = st.inkMuted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(bm.plateLabel ? 'POSTCARD ARCHIVE · ' + bm.plateLabel : 'POSTCARD ARCHIVE', inset, inset);

      // Circular vector postmark top-right
      const cr = Math.round(86 * bs);
      const cx = bW - inset - cr, cy = inset + cr;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.19);
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = st.inkMuted;
      ctx.lineWidth = Math.max(2, 3 * bs);
      ctx.beginPath(); ctx.arc(0, 0, cr, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = Math.max(1.2, 1.8 * bs);
      ctx.setLineDash([7 * bs, 5 * bs]);
      ctx.beginPath(); ctx.arc(0, 0, cr - 13 * bs, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-64 * bs, -22 * bs); ctx.lineTo(64 * bs, -22 * bs);
      ctx.moveTo(-64 * bs, 22 * bs); ctx.lineTo(64 * bs, 22 * bs);
      ctx.stroke();
      ctx.fillStyle = st.inkMuted;
      ctx.textAlign = 'center';
      ctx.font = '400 ' + Math.round(20 * bs) + 'px JetBrains Mono, monospace';
      ctx.fillText('PIXORY', 0, -56 * bs);
      ctx.fillText(bm.dateCode.replace(/^20/, ''), 0, -9 * bs);
      ctx.fillText((bm.ipName || 'PIX').slice(0, 4).toUpperCase(), 0, 32 * bs);
      ctx.restore();

      // Curatorial memo note
      const noteFontSz = Math.round(40 * bs);
      ctx.font = '500 ' + noteFontSz + 'px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = st.inkPrimary;
      ctx.textAlign = 'left';
      const noteText = bm.note || bm.ipName;
      const noteLines = ellipsizeLines(noteText, innerW, 5);
      const noteTop = Math.round(bH * 0.36);
      noteLines.forEach((ln, i) => ctx.fillText(ln, inset, noteTop + i * Math.round(noteFontSz * 1.5)));

      const footRuleY = bH - Math.round(240 * bs);
      ctx.fillStyle = st.borderColor;
      ctx.fillRect(inset, footRuleY, innerW, 2);

      ctx.font = '400 ' + Math.round(26 * bs) + 'px JetBrains Mono, monospace';
      ctx.fillStyle = st.inkSecondary;
      ctx.fillText(bm.specLine, inset, footRuleY + Math.round(36 * bs));

      (bm.swatches || []).slice(0, 5).forEach((hex, i) => {
        ctx.fillStyle = hex;
        ctx.fillRect(inset + i * Math.round(56 * bs), footRuleY + Math.round(104 * bs), Math.round(42 * bs), Math.round(18 * bs));
      });
      ctx.restore();

      // Optional hardcover Book Gutter on tight dual spreads (default false -> quiet divider line)
      if (dGap === 0 && job.bookGutter) {
        drawBookGutter(pad, pad, W - pad * 2, H - pad * 2, isVertDual, job.bookGutterSpec);
      }
    }

    const outDataUrl = canvas.toDataURL('image/png');
    window.ReactNativeWebView.postMessage(JSON.stringify({ ok: true, jobId: job.jobId, dataUrl: outDataUrl }));
  } catch (err) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) }));
  }
})();
</script>
</body>
</html>`;
}

/**
 * Reusable pure RN surface for both live modal preview AND native `react-native-view-shot` capture.
 */
const PostcardFaceView = memo(function PostcardFaceView({
  layout,
  styleSpec,
  images,
  space,
  craftBorder,
  paperTexture = 'none',
  paperFinish,
  frameMount = 'none',
  frameMountMode = 'full',
  finishCraft = 'none',
  ambientLight = 'none',
  tiltXSV,
  tiltYSV,
  isLiveActive = false,
  onSlotImageSettled,
}: {
  layout: PostcardLayoutGeometry;
  styleSpec: ZinePostcardStyleSpec;
  images: ReadonlyArray<ZineImageAsset>;
  space: PixorySpace;
  craftBorder?: PostcardBorderGeometry | null;
  paperTexture?: ZinePaperTextureKind;
  paperFinish?: ZinePaperFinish;
  frameMount?: ZineFrameMountStyle;
  frameMountMode?: ZineMountLayoutMode;
  finishCraft?: ZineFinishCraftId;
  ambientLight?: ZineAmbientLightId;
  volumeCode?: string;
  tiltXSV?: SharedValue<number>;
  tiltYSV?: SharedValue<number>;
  isLiveActive?: boolean;
  onSlotImageSettled?: () => void;
}) {
  const finishSpec = useMemo(
    () => resolveFinishCraftVisualSpec(finishCraft, styleSpec.isDark),
    [finishCraft, styleSpec.isDark],
  );
  const isCompactMount = frameMountMode === 'compact';
  const { swatchStrip } = layout;
  const isSwatchBar = swatchStrip.shape === 'bar';
  const isSwatchTile = swatchStrip.shape === 'tile';
  const isSwatchVertical = swatchStrip.shape === 'vertical-bar';
  const isSwatchSpectrum = swatchStrip.shape === 'spectrum';
  const itemW = isSwatchTile
    ? swatchStrip.dotSize * 2.1
    : isSwatchBar
      ? swatchStrip.dotSize * 2.2
      : swatchStrip.dotSize;
  const itemH = isSwatchTile
    ? swatchStrip.dotSize
    : isSwatchBar
      ? Math.max(3, swatchStrip.dotSize * 0.65)
      : swatchStrip.dotSize;

  const isCraft = Boolean(craftBorder);

  return (
    <View
      style={[
        styles.cardFrame,
        {
          width: layout.cardWidth,
          height: layout.cardHeight,
          backgroundColor: isCraft ? 'transparent' : styleSpec.paperBg,
          borderColor: isCraft ? 'transparent' : styleSpec.borderColor,
          borderWidth: isCraft ? 0 : StyleSheet.hairlineWidth,
          overflow: isCraft ? 'visible' : 'hidden',
        },
      ]}
    >
      {craftBorder ? (
        <PostcardCraftSurface
          borderGeometry={craftBorder}
          paperFinish={paperFinish}
          paperTexture={paperTexture}
          styleSpec={styleSpec}
        />
      ) : (
        <ZinePaperTextureLayer
          color={styleSpec.isDark ? '#FFFFFF' : '#181512'}
          height={layout.cardHeight}
          opacity={styleSpec.isDark ? 0.026 : 0.032}
          texture={paperTexture}
          width={layout.cardWidth}
        />
      )}

      {layout.chromeElements.map((el, idx) => (
        <View
          key={`chrome-${idx}`}
          pointerEvents="none"
          style={[
            styles.absBlock,
            el.kind === 'band'
              ? {
                  backgroundColor: styleSpec.isDark ? '#070709' : '#171614',
                  height: el.h,
                  left: el.x,
                  top: el.y,
                  width: el.w,
                }
              : el.kind === 'accent-block'
                ? {
                    backgroundColor: el.fillColor ?? styleSpec.inkPrimary,
                    height: el.h,
                    left: el.x,
                    top: el.y,
                    width: el.w,
                  }
                : el.kind === 'thick-rule'
                  ? {
                      backgroundColor: finishSpec.isMetallic ? finishSpec.baseInk : styleSpec.inkPrimary,
                      height: el.h,
                      left: el.x,
                      top: el.y,
                      width: el.w,
                    }
                  : el.kind === 'inner-hairline'
                    ? {
                        borderColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : styleSpec.borderColor,
                        borderWidth: StyleSheet.hairlineWidth,
                        height: el.h,
                        left: el.x,
                        top: el.y,
                        width: el.w,
                      }
                    : el.kind === 'sprocket'
                      ? {
                          backgroundColor: styleSpec.isDark
                            ? 'rgba(255,255,255,0.18)'
                            : 'rgba(23,22,20,0.16)',
                          borderRadius: 1,
                          height: el.h,
                          left: el.x,
                          top: el.y,
                          width: el.w,
                        }
                      : {
                          backgroundColor: finishSpec.id !== 'none' ? finishSpec.ruleStroke : styleSpec.borderColor,
                          height: el.h,
                          left: el.x,
                          top: el.y,
                          width: el.w,
                        },
          ]}
        />
      ))}

      {frameMount === 'plate-mark' && frameMountMode === 'group-plate' ? (
        <View
          pointerEvents="none"
          style={{
            height: layout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2,
            left: Math.max(2, layout.artBounds.x - PLATE_MARK_SPEC.groupPadDp),
            position: 'absolute',
            top: Math.max(2, layout.artBounds.y - PLATE_MARK_SPEC.groupPadDp),
            width: Math.min(layout.cardWidth - 4, layout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2),
          }}
        >
          <CopperplateImpressionOverlay
            height={layout.artBounds.h + PLATE_MARK_SPEC.groupPadDp * 2}
            isDarkPaper={styleSpec.isDark}
            width={Math.min(layout.cardWidth - 4, layout.artBounds.w + PLATE_MARK_SPEC.groupPadDp * 2)}
          />
        </View>
      ) : null}

      {layout.slots.map((slot, slotIdx) => {
        const img = images[slot.imageIndex];
        if (!img) return null;
        const crop = slot.detailCrop;
        const cropShiftX = crop ? (0.5 - crop.fx) * slot.w * (crop.zoom - 1) : 0;
        const cropShiftY = crop ? (0.5 - crop.fy) * slot.h * (crop.zoom - 1) : 0;
        const effSlotMount = frameMountMode === 'group-plate' || frameMountMode === 'unsupported' ? 'none' : frameMount;
        const matPalette = styleSpec.isDark ? PASSE_PARTOUT_SPEC.dark : PASSE_PARTOUT_SPEC.light;
        const matPad =
          effSlotMount === 'passe-partout'
            ? Math.max(
                isCompactMount ? PASSE_PARTOUT_SPEC.compactPadMinDp : PASSE_PARTOUT_SPEC.fullPadMinDp,
                Math.min(
                  isCompactMount ? PASSE_PARTOUT_SPEC.compactPadMaxDp : PASSE_PARTOUT_SPEC.fullPadMaxDp,
                  Math.round(
                    Math.min(slot.w, slot.h) *
                      (isCompactMount ? PASSE_PARTOUT_SPEC.compactPadRatio : PASSE_PARTOUT_SPEC.fullPadRatio),
                  ),
                ),
              )
            : effSlotMount === 'plate-mark'
              ? Math.max(
                  PLATE_MARK_SPEC.padMinDp,
                  Math.min(
                    PLATE_MARK_SPEC.padMaxDp,
                    Math.round(Math.min(slot.w, slot.h) * PLATE_MARK_SPEC.padRatio),
                  ),
                )
              : 0;
        const innerW = Math.max(24, slot.w - matPad * 2);
        const innerH = Math.max(24, slot.h - matPad * 2);
        return (
          <View
            key={`slot-${img.id}-${slot.imageIndex}-${slotIdx}`}
            style={[
              styles.absArtSlot,
              {
                alignItems: 'center',
                backgroundColor: effSlotMount === 'passe-partout' ? matPalette.matBg : 'transparent',
                borderColor: effSlotMount === 'passe-partout' ? matPalette.outerBorder : 'transparent',
                borderWidth: effSlotMount === 'passe-partout' ? StyleSheet.hairlineWidth : 0,
                height: slot.h,
                justifyContent: 'center',
                left: slot.x,
                overflow: 'visible',
                top: slot.y,
                width: slot.w,
              },
            ]}
          >
            {effSlotMount === 'gallery-float' || effSlotMount === 'passe-partout' ? (
              <GalleryFloatShadowUnderlay
                borderRadius={2}
                height={slot.h}
                isDarkPaper={styleSpec.isDark}
                width={slot.w}
              />
            ) : null}
            {effSlotMount === 'plate-mark' ? (
              <CopperplateImpressionOverlay
                height={slot.h}
                isDarkPaper={styleSpec.isDark}
                width={slot.w}
              />
            ) : null}
            <View
              style={{
                height: innerH,
                overflow: 'hidden',
                position: 'relative',
                width: innerW,
              }}
            >
              {crop ? (
                <View
                  style={{
                    width: innerW,
                    height: innerH,
                    transform: [
                      { translateX: cropShiftX },
                      { translateY: cropShiftY },
                      { scale: crop.zoom },
                    ],
                  }}
                >
                  <SecureImage
                    contentFit="cover"
                    onError={onSlotImageSettled}
                    onLoad={onSlotImageSettled}
                    space={space}
                    style={StyleSheet.absoluteFill}
                    transition={0}
                    uri={img.originalFileUri || img.thumbnailFileUri || ''}
                  />
                </View>
              ) : (
                <SecureImage
                  contentFit="contain"
                  onError={onSlotImageSettled}
                  onLoad={onSlotImageSettled}
                  space={space}
                  style={StyleSheet.absoluteFill}
                  transition={0}
                  uri={img.originalFileUri || img.thumbnailFileUri || ''}
                />
              )}
              {effSlotMount === 'archival-corners' ? (
                <ArchivalCornersOverlay
                  compact={isCompactMount}
                  height={innerH}
                  isDarkPaper={styleSpec.isDark}
                  width={innerW}
                />
              ) : null}
            </View>
            {effSlotMount === 'passe-partout' ? (
              <View
                pointerEvents="none"
                style={{
                  height: innerH,
                  left: matPad,
                  position: 'absolute',
                  top: matPad,
                  width: innerW,
                }}
              >
                <PassePartoutBevelOverlay
                  innerHeight={innerH}
                  innerWidth={innerW}
                  isDarkPaper={styleSpec.isDark}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      {layout.textBlocks.map((tb) => {
        const isSerif = tb.tier === 'serifDisplay';
        const isMono = tb.tier !== 'title' && !isSerif;
        const isLatinTitle = !isSerif && !isMono && typography.isPureLatinText(tb.text);
        const effFontSize = isLatinTitle
          ? typography.resolveOpticalLatinTitleSize(tb.fontSize)
          : tb.fontSize;
        const minLineRatio = isSerif ? 1.34 : isMono ? 1.30 : 1.28;
        const effLineHeight = Math.max(tb.lineHeight, Math.ceil(effFontSize * minLineRatio));
        const effBoxHeight = Math.max(
          tb.h,
          tb.maxLines > 1 ? effLineHeight * tb.maxLines : effLineHeight,
        );
        const isEyebrowMetallic = tb.tier === 'eyebrow' && finishSpec.isMetallic && tb.colorRole !== 'onBand';
        const baseInk = isEyebrowMetallic ? finishSpec.baseInk : resolveColorRole(styleSpec, tb.colorRole);
        const blockStyle = [
          styles.absTextBlock,
          {
            fontFamily: isSerif || isLatinTitle
              ? typography.family.serif
              : isMono
                ? typography.family.numeric
                : typography.family.sansMedium,
            fontSize: effFontSize,
            fontWeight: (!isSerif && !isMono && !isLatinTitle ? '600' : '400') as '600' | '400',
            height: effBoxHeight,
            left: tb.x,
            letterSpacing: tb.letterSpacing,
            lineHeight: effLineHeight,
            textAlign: tb.align,
            top: tb.y,
            width: tb.w,
          },
        ];
        if (isSerif && finishCraft !== 'none' && tb.colorRole !== 'onBand') {
          return (
            <ZineInPlaceFoilText
              baseColor={baseInk}
              finishCraft={finishCraft}
              fontSize={effFontSize}
              isDarkPaper={styleSpec.isDark}
              key={tb.id}
              numberOfLines={tb.maxLines}
              style={blockStyle}
              text={tb.text}
              tiltXSV={tiltXSV}
              tiltYSV={tiltYSV}
            />
          );
        }
        return (
          <Text
            allowFontScaling={false}
            key={tb.id}
            maxFontSizeMultiplier={1}
            numberOfLines={tb.maxLines}
            style={[blockStyle, { color: baseInk }]}
          >
            {tb.text}
          </Text>
        );
      })}

      {swatchStrip.visible && swatchStrip.items.length > 0 ? (
        isSwatchVertical ? (
          <View
            pointerEvents="none"
            style={[
              styles.absBlock,
              {
                flexDirection: 'column',
                gap: swatchStrip.gap,
                height: swatchStrip.h,
                left: swatchStrip.x,
                top: swatchStrip.y,
                width: swatchStrip.w,
              },
            ]}
          >
            {swatchStrip.items.map((hex, idx) => (
              <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, borderRadius: 1, flex: 1 }} />
            ))}
          </View>
        ) : isSwatchSpectrum ? (
          <View
            pointerEvents="none"
            style={[
              styles.absSwatchRow,
              {
                gap: 0,
                height: swatchStrip.h,
                left: swatchStrip.x,
                top: swatchStrip.y,
                width: swatchStrip.w,
              },
            ]}
          >
            {swatchStrip.items.map((hex, idx) => (
              <View key={`${hex}-${idx}`} style={{ backgroundColor: hex, flex: 1, height: swatchStrip.h }} />
            ))}
          </View>
        ) : (
          <View
            pointerEvents="none"
            style={[
              styles.absSwatchRow,
              {
                gap: swatchStrip.gap,
                height: Math.max(itemH, swatchStrip.h),
                justifyContent:
                  swatchStrip.align === 'center'
                    ? 'center'
                    : swatchStrip.align === 'right'
                      ? 'flex-end'
                      : 'flex-start',
                left: swatchStrip.x,
                top: swatchStrip.y,
                width: swatchStrip.w,
              },
            ]}
          >
            {swatchStrip.items.map((hex, idx) => (
              <View
                key={`${hex}-${idx}`}
                style={{
                  backgroundColor: hex,
                  borderColor: isSwatchTile ? styleSpec.borderColor : 'transparent',
                  borderRadius: isSwatchTile || isSwatchBar ? 1.5 : 99,
                  borderWidth: isSwatchTile ? StyleSheet.hairlineWidth : 0,
                  height: itemH,
                  width: itemW,
                }}
              />
            ))}
          </View>
        )
      ) : null}

      <ZineAmbientLightOverlay
        active={isLiveActive}
        ambientLight={ambientLight}
        clipFillRule={craftBorder?.fillRule}
        clipPathD={craftBorder?.outerClipPathD}
        height={layout.cardHeight}
        isDarkPaper={styleSpec.isDark}
        width={layout.cardWidth}
      />
    </View>
  );
});

const DualBackPanelView = memo(function DualBackPanelView({
  width,
  height,
  orientation,
  standaloneBorder = false,
  styleSpec,
  paperTexture = 'cotton-fiber',
  ipName,
  plateLabel,
  dateCode,
  note,
  swatches,
  specLine,
}: {
  width: number;
  height: number;
  orientation: PostcardDualOrientation;
  standaloneBorder?: boolean;
  styleSpec: ZinePostcardStyleSpec;
  paperTexture?: ZinePaperTextureKind;
  ipName: string;
  plateLabel: string;
  dateCode: string;
  note: string;
  swatches: ReadonlyArray<string>;
  specLine: string;
}) {
  const s = Math.min(width, height) / 220;
  return (
    <View
      style={[
        styles.dualBackPanel,
        standaloneBorder
          ? { borderColor: styleSpec.borderColor, borderWidth: StyleSheet.hairlineWidth }
          : orientation === 'vertical'
            ? { borderTopColor: styleSpec.borderColor, borderTopWidth: StyleSheet.hairlineWidth }
            : { borderLeftColor: styleSpec.borderColor, borderLeftWidth: StyleSheet.hairlineWidth },
        {
          width,
          height,
          backgroundColor: styleSpec.paperBg,
          overflow: 'hidden',
          padding: Math.max(10, Math.round(16 * s)),
          position: 'relative',
        },
      ]}
    >
      <ZinePaperTextureLayer
        color={styleSpec.isDark ? '#FFFFFF' : '#181512'}
        height={height}
        opacity={styleSpec.isDark ? 0.026 : 0.032}
        texture={paperTexture}
        width={width}
      />
      <View style={styles.dualBackHeader}>
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={1}
          style={[
            styles.dualBackEyebrow,
            { color: styleSpec.inkMuted, fontSize: Math.max(6.5, Math.round(7.5 * s)) },
          ]}
        >
          {plateLabel ? `POSTCARD · ${plateLabel}` : 'POSTCARD'}
        </Text>
        <ZinePostmarkStamp
          dateCode={dateCode}
          inkColor={styleSpec.inkMuted}
          ipName={ipName}
          size={Math.max(28, Math.round(44 * s))}
        />
      </View>

      <View style={styles.dualBackBody}>
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={5}
          style={[
            styles.dualBackNote,
            !note
              ? typography.resolveGalleryTitleFontStyle(ipName, Math.max(10, Math.round(11 * s)), {
                  allowLatinSerif: true,
                })
              : {
                  fontSize: Math.max(9, Math.round(10.5 * s)),
                  lineHeight: Math.max(13, Math.round(15 * s)),
                },
            { color: styleSpec.inkPrimary },
          ]}
        >
          {note || ipName}
        </Text>
      </View>

      <View
        style={[
          styles.dualBackFooter,
          { borderTopColor: styleSpec.borderColor, paddingTop: Math.max(5, Math.round(8 * s)) },
        ]}
      >
        <Text
          allowFontScaling={false}
          maxFontSizeMultiplier={1}
          numberOfLines={1}
          style={[
            styles.dualBackSpec,
            { color: styleSpec.inkSecondary, fontSize: Math.max(6.5, Math.round(7.5 * s)) },
          ]}
        >
          {specLine}
        </Text>
        {swatches.length > 0 ? (
          <View
            style={[
              styles.dualBackSwatches,
              { gap: Math.round(4 * s), marginTop: Math.round(4 * s) },
            ]}
          >
            {swatches.slice(0, 5).map((hex, i) => (
              <View
                key={`${hex}-${i}`}
                style={{
                  backgroundColor: hex,
                  borderRadius: 1,
                  height: Math.max(3, Math.round(4.5 * s)),
                  width: Math.max(8, Math.round(12 * s)),
                }}
              />
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
});

export interface ZinePostcardPageEditCommit {
  images?: ZineImageAsset[];
  pickedAssets?: ImageListItem[];
  editorialArchitecture?: ZinePostcardArchitecture;
  promoteToEditorialSpread?: boolean;
  textOverrides?: PostcardTextOverrides;
  paperFinish?: ZinePaperFinish;
  applyPaperToAllPages?: boolean;
  craftBorderId?: PostcardCraftBorderId | null;
  craftConfig?: ZinePhysicalCraftConfig;
}

export interface ZinePostcardExportModalProps {
  visible: boolean;
  page: ZinePage | null;
  bookPageUsageByImageId?: ReadonlyMap<number, ReadonlyArray<number>>;
  paperFinish?: ZinePaperFinish;
  initialCraftConfig?: ZinePhysicalCraftConfig;
  ipId?: number | null;
  groupId?: number | null;
  tagId?: number | null;
  ipName: string;
  space: PixorySpace;
  onApplyPageEdits?: (commit: ZinePostcardPageEditCommit) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

function buildInitialEditorSlots(page: ZinePage | null): ZineEditorSlot[] {
  return (page?.images ?? []).map((img, idx) => ({
    slotKey: `orig-${img.id}-${idx}`,
    image: img,
    originalImage: img,
  }));
}

function areTextOverridesEqual(
  a: PostcardTextOverrides | undefined,
  b: PostcardTextOverrides | undefined,
): boolean {
  return (
    (a?.title ?? undefined) === (b?.title ?? undefined) &&
    (a?.subtitle ?? undefined) === (b?.subtitle ?? undefined) &&
    (a?.plateLabel ?? undefined) === (b?.plateLabel ?? undefined) &&
    (a?.backNote ?? undefined) === (b?.backNote ?? undefined)
  );
}

function areCraftConfigsEqual(
  a: ZinePhysicalCraftConfig,
  b: ZinePhysicalCraftConfig,
): boolean {
  return (
    a.paperTexture === b.paperTexture &&
    a.frameMount === b.frameMount &&
    a.finishCraft === b.finishCraft &&
    a.ambientLight === b.ambientLight &&
    a.vellumInterleaf === b.vellumInterleaf &&
    a.bookGutter === b.bookGutter
  );
}

/**
 * Floating museum postcard export modal with:
 * - Zero-friction landing (opens directly to live ready-to-save preview; original 2 dot rows preserved)
 * - Extensible Paper-Craft Border Registry (`parametric-svg` + Skia `deckle-edge` auto-probe)
 * - 4 golden aspect presets (`3:4` / `3:2` true landscape / `1:1` / `9:16` wallpaper) & dual-side specs
 * - 55/45 split-screen dynamic Blueprint Drawer & single-row aspect wireframe bar
 * - Dual-track PNG exporter (`react-native-view-shot` primary + WebView Canvas `Path2D` OTA fallback)
 */
export const ZinePostcardExportModal = memo(function ZinePostcardExportModal({
  visible,
  page,
  bookPageUsageByImageId,
  paperFinish = 'warm',
  initialCraftConfig,
  ipId,
  groupId = null,
  tagId = null,
  ipName,
  space,
  onApplyPageEdits,
  onClose,
  onToast,
}: ZinePostcardExportModalProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const skiaAvailable = useMemo(() => isSkiaRuntimeAvailable(), []);
  const skiaEffectAvailable = useMemo(() => isSkiaRuntimeEffectAvailable(), []);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  const [activeCategory, setActiveCategory] = useState<PostcardStyleCategory>('classic');
  const [styleId, setStyleId] = useState<ZinePostcardStyleId>('current-spread');
  const [craftId, setCraftId] = useState<PostcardCraftBorderId>(page?.craftBorderId ?? 'postage-stamp');
  const [colorByStyle, setColorByStyle] = useState<Partial<Record<string, ZinePaperFinish>>>({});
  const [applyPaperToAllPages, setApplyPaperToAllPages] = useState(false);
  /** `undefined` = untouched, `null` = remove border explicitly, id = apply border explicitly */
  const [pendingBorderChoice, setPendingBorderChoice] = useState<
    PostcardCraftBorderId | null | undefined
  >(undefined);
  const [pendingPersonalSaveConfirm, setPendingPersonalSaveConfirm] = useState(false);
  const [aspectPreset, setAspectPreset] = useState<PostcardAspectPreset>('3:4');
  const [exportSide, setExportSide] = useState<PostcardExportSide>('front');
  const [editorSlots, setEditorSlots] = useState<ZineEditorSlot[]>(() =>
    buildInitialEditorSlots(page),
  );
  const [textOverrides, setTextOverrides] = useState<PostcardTextOverrides>(() => ({
    ...(page?.textOverrides ?? {}),
  }));
  const [craftConfig, setCraftConfig] = useState<ZinePhysicalCraftConfig>(() => ({
    ...(initialCraftConfig ?? DEFAULT_ZINE_PHYSICAL_CRAFT),
  }));
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isBlueprintOpen, setIsBlueprintOpen] = useState(false);
  const [isAspectBarOpen, setIsAspectBarOpen] = useState(false);
  const [isCraftSheetOpen, setIsCraftSheetOpen] = useState(false);
  const [isExitConfirmOpen, setIsExitConfirmOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [canvasJob, setCanvasJob] = useState<CanvasExportJob | null>(null);
  const [nativeJob, setNativeJob] = useState<NativeExportJob | null>(null);

  const activeJobIdRef = useRef<string | null>(null);
  const captureHostRef = useRef<View | null>(null);
  const nativeSettledCountRef = useRef(0);
  const nativeCaptureTriggeredRef = useRef(false);
  const prevVisibleRef = useRef(false);
  const latestInitialCraftConfigPropRef = useRef(initialCraftConfig);
  latestInitialCraftConfigPropRef.current = initialCraftConfig;
  const baselineCraftConfigRef = useRef<ZinePhysicalCraftConfig>({
    ...(initialCraftConfig ?? DEFAULT_ZINE_PHYSICAL_CRAFT),
  });
  const initialPaperFinishRef = useRef<ZinePaperFinish>(paperFinish);
  const initialCraftBorderIdRef = useRef<PostcardCraftBorderId | null>(page?.craftBorderId ?? null);
  const initialTextOverridesRef = useRef<PostcardTextOverrides>({ ...(page?.textOverrides ?? {}) });
  const initialImageIdsRef = useRef<number[]>((page?.images ?? []).map((img) => img.id));
  const [saveRevision, setSaveRevision] = useState(0);
  const pickedAssetsMapRef = useRef<Map<number, ImageListItem>>(new Map());

  const editedImages = useMemo(
    () => editorSlots.map((s) => s.image).filter((img): img is ZineImageAsset => img != null),
    [editorSlots],
  );
  const effectivePage = useMemo(
    () => buildEditedPostcardPage(page, editedImages),
    [editedImages, page],
  );
  const images = useMemo(() => effectivePage?.images ?? [], [effectivePage]);

  const orderedStyles = useMemo(
    () => getUniqueOrderedPostcardStylesForPage(effectivePage, aspectPreset),
    [aspectPreset, effectivePage],
  );
  const eligibleCrafts = useMemo(
    () => getEligibleCraftPlugins(images, aspectPreset, { skiaAvailable }),
    [aspectPreset, images, skiaAvailable],
  );

  const swipeTranslateXSV = useSharedValue(0);
  const splitProgressSV = useSharedValue(0);

  // Lock 9:16 lockscreen wallpaper strictly to front-only export
  useEffect(() => {
    if (aspectPreset === '9:16' && exportSide !== 'front') {
      setExportSide('front');
    }
  }, [aspectPreset, exportSide]);

  // Keep active classic style valid when aspect or images change (zero stale index)
  useEffect(() => {
    if (orderedStyles.length > 0 && !orderedStyles.some((s) => s.id === styleId)) {
      setStyleId(orderedStyles[0].id);
      swipeTranslateXSV.value = 0;
    }
  }, [orderedStyles, styleId, swipeTranslateXSV]);

  // Keep active craft valid when aspect or images change
  useEffect(() => {
    if (eligibleCrafts.length > 0 && !eligibleCrafts.some((c) => c.id === craftId)) {
      setCraftId(eligibleCrafts[0].id);
      swipeTranslateXSV.value = 0;
    }
  }, [craftId, eligibleCrafts, swipeTranslateXSV]);

  useEffect(() => {
    splitProgressSV.value = withSpring(isBlueprintOpen || isCraftSheetOpen ? 1 : 0, {
      damping: 22,
      stiffness: 240,
      mass: 0.9,
    });
  }, [isBlueprintOpen, isCraftSheetOpen, splitProgressSV]);

  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (visible && !wasVisible) {
      const initCraft = { ...(latestInitialCraftConfigPropRef.current ?? DEFAULT_ZINE_PHYSICAL_CRAFT) };
      const initText = { ...(page?.textOverrides ?? {}) };
      baselineCraftConfigRef.current = initCraft;
      initialPaperFinishRef.current = paperFinish;
      initialCraftBorderIdRef.current = page?.craftBorderId ?? null;
      initialTextOverridesRef.current = initText;
      initialImageIdsRef.current = (page?.images ?? []).map((img) => img.id);
      setSaveRevision(0);
      pickedAssetsMapRef.current.clear();

      setActiveCategory('classic');
      setStyleId('current-spread');
      setCraftId(page?.craftBorderId ?? 'postage-stamp');
      setColorByStyle({});
      setApplyPaperToAllPages(false);
      setPendingBorderChoice(undefined);
      setPendingPersonalSaveConfirm(false);
      setAspectPreset('3:4');
      setExportSide('front');
      setEditorSlots(buildInitialEditorSlots(page));
      setTextOverrides(initText);
      setCraftConfig(initCraft);
      setIsEditorOpen(false);
      setIsBlueprintOpen(false);
      setIsAspectBarOpen(false);
      setIsCraftSheetOpen(false);
      setIsExitConfirmOpen(false);
      swipeTranslateXSV.value = 0;
      splitProgressSV.value = 0;
      return undefined;
    }
    if (!visible && wasVisible) {
      setIsExporting(false);
      setCanvasJob(null);
      setNativeJob(null);
      setIsEditorOpen(false);
      setIsBlueprintOpen(false);
      setIsAspectBarOpen(false);
      setIsCraftSheetOpen(false);
      setIsExitConfirmOpen(false);
      setPendingPersonalSaveConfirm(false);
      activeJobIdRef.current = null;
    }
    return undefined;
  }, [page, paperFinish, splitProgressSV, swipeTranslateXSV, visible]);

  // Derive guaranteed-valid IDs synchronously so changing image count / aspect never renders 1 stale frame
  const effectiveStyleId: ZinePostcardStyleId =
    orderedStyles.some((s) => s.id === styleId) ? styleId : (orderedStyles[0]?.id ?? styleId);
  const effectiveCraftId: PostcardCraftBorderId =
    eligibleCrafts.some((c) => c.id === craftId) ? craftId : (eligibleCrafts[0]?.id ?? 'airmail-editorial');

  const activeCraftPlugin =
    activeCategory === 'craft' && pendingBorderChoice !== null
      ? getCraftPluginById(effectiveCraftId)
      : null;
  const activeColorKey = activeCategory === 'craft' ? `craft:${effectiveCraftId}` : effectiveStyleId;
  const activeColorChoice: ZinePaperFinish =
    colorByStyle[activeColorKey] ??
    (activeCategory === 'craft' && activeCraftPlugin?.defaultPaperFinish
      ? activeCraftPlugin.defaultPaperFinish
      : paperFinish);

  const effectiveExportSide: PostcardExportSide =
    aspectPreset === '9:16' ? 'front' : exportSide;
  const dualSpec = getPostcardDualSpec(aspectPreset);
  const dualOrientation: PostcardDualOrientation =
    effectiveExportSide === 'dual' ? dualSpec.orientation : 'horizontal';

  const styleSpec = useMemo(() => {
    const base =
      activeCategory === 'craft'
        ? getPostcardStyleById('museum-mat')
        : getPostcardStyleById(effectiveStyleId);
    return applyPostcardPaperColor(base, activeColorChoice, effectivePage, ZINE_PAPER_THEMES);
  }, [activeCategory, activeColorChoice, effectivePage, effectiveStyleId]);

  const activeBorderIdForMutualExclusion: PostcardCraftBorderId | null =
    activeCategory === 'craft' && pendingBorderChoice !== null ? effectiveCraftId : null;
  const effectivePaperTexture = useMemo(
    () =>
      resolveEffectivePaperTexture({
        override: craftConfig.paperTexture,
        editionTexture: effectivePage?.composition?.paperTexture ?? 'cotton-fiber',
        isDarkPaper: styleSpec.isDark,
        paperFinish: activeColorChoice,
      }),
    [activeColorChoice, craftConfig.paperTexture, effectivePage?.composition?.paperTexture, styleSpec.isDark],
  );
  const postcardCraftCaps = useMemo(
    () =>
      resolveLayoutCraftCapabilities(craftConfig.frameMount, {
        borderId: activeBorderIdForMutualExclusion,
        imageCount: images.length,
        template: effectivePage?.template,
      }),
    [activeBorderIdForMutualExclusion, craftConfig.frameMount, effectivePage?.template, images.length],
  );
  const effectiveFrameMount = postcardCraftCaps.activeMount;
  const effectiveFrameMountMode = postcardCraftCaps.activeMountMode;
  const effectiveAmbientLight = useMemo(
    () => resolveEffectiveAmbientLight(craftConfig.ambientLight, skiaEffectAvailable),
    [craftConfig.ambientLight, skiaEffectAvailable],
  );
  const isLiveTiltForegroundActive = visible && isAppActive && !isExporting;
  const { tiltXSV, tiltYSV } = useDeviceTiltLighting({
    active: isLiveTiltForegroundActive,
    enabled: craftConfig.finishCraft !== 'none',
  });
  const postcardVolumeCode = useMemo(
    () => `P.${String(effectivePage?.pageNumber ?? 1).padStart(2, '0')}`,
    [effectivePage?.pageNumber],
  );
  const hasCustomPhysicalCraft =
    craftConfig.paperTexture !== DEFAULT_ZINE_PHYSICAL_CRAFT.paperTexture ||
    craftConfig.frameMount !== DEFAULT_ZINE_PHYSICAL_CRAFT.frameMount ||
    craftConfig.finishCraft !== DEFAULT_ZINE_PHYSICAL_CRAFT.finishCraft ||
    effectiveAmbientLight !== DEFAULT_ZINE_PHYSICAL_CRAFT.ambientLight ||
    craftConfig.bookGutter !== DEFAULT_ZINE_PHYSICAL_CRAFT.bookGutter;

  const primaryImage = images[0];
  const isCoverTemplate =
    effectivePage?.template === 'colophon-cover' || effectivePage?.template === 'cover-centered';
  const defaultTitle = isCoverTemplate
    ? ipName
    : (primaryImage ? resolveEditorialArtworkTitle(primaryImage.originalFilename) : null) ?? ipName;
  const defaultSubtitle = formatDateStampShort(primaryImage?.createdAt);
  const defaultPlateLabel = effectivePage?.plateLabel ?? 'PLATE 01';
  const backSwatches = useMemo(
    () => (effectivePage ? collectDistinctSwatches(effectivePage, 5) : []),
    [effectivePage],
  );
  const backSpecLine = useMemo(() => {
    const dims =
      primaryImage?.width && primaryImage?.height
        ? `${primaryImage.width}×${primaryImage.height}`
        : 'ARCHIVE';
    return `${dims} · ${defaultSubtitle}`;
  }, [defaultSubtitle, primaryImage?.height, primaryImage?.width]);

  const resolvedBackNote =
    textOverrides.backNote !== undefined
      ? textOverrides.backNote.trim()
      : (primaryImage?.note?.trim() ?? '');

  const styleImageLimit = useMemo(
    () =>
      resolveZineStyleImageLimit({
        activeCategory,
        styleId: effectiveStyleId,
        craftId: effectiveCraftId,
        aspectPreset,
        pageTemplate: effectivePage?.template ?? page?.template,
      }),
    [activeCategory, aspectPreset, effectiveCraftId, effectivePage?.template, effectiveStyleId, page?.template],
  );

  const hasImageEdits = useMemo(() => {
    void saveRevision;
    const initIds = initialImageIdsRef.current;
    if (editedImages.length !== initIds.length) return true;
    return editedImages.some((img, idx) => img.id !== initIds[idx]);
  }, [editedImages, saveRevision]);

  const hasTextEdits = useMemo(() => {
    void saveRevision;
    return !areTextOverridesEqual(textOverrides, initialTextOverridesRef.current);
  }, [saveRevision, textOverrides]);

  const hasStyleEdits = activeCategory === 'classic' && effectiveStyleId !== 'current-spread';
  const resolvedBorderChoice: PostcardCraftBorderId | null | undefined =
    pendingBorderChoice !== undefined
      ? pendingBorderChoice
      : activeCategory === 'craft'
        ? effectiveCraftId
        : undefined;
  const hasBorderEdits =
    saveRevision >= 0 &&
    resolvedBorderChoice !== undefined &&
    resolvedBorderChoice !== initialCraftBorderIdRef.current;
  const resolvedEditedPaper =
    colorByStyle[activeColorKey] !== undefined ? colorByStyle[activeColorKey] ?? null : null;
  const hasPaperEdits =
    saveRevision >= 0 &&
    resolvedEditedPaper != null &&
    (resolvedEditedPaper !== initialPaperFinishRef.current || applyPaperToAllPages);
  const hasCraftEdits =
    saveRevision >= 0 &&
    !areCraftConfigsEqual(craftConfig, baselineCraftConfigRef.current);

  const hasSyncableEdits = Boolean(
    onApplyPageEdits &&
      (hasImageEdits || hasTextEdits || hasStyleEdits || hasBorderEdits || hasPaperEdits || hasCraftEdits),
  );

  const hasCustomEdits =
    hasImageEdits ||
    textOverrides.title !== undefined ||
    textOverrides.subtitle !== undefined ||
    textOverrides.plateLabel !== undefined ||
    (effectiveExportSide === 'dual' && textOverrides.backNote !== undefined);

  const handleRequestAttemptClose = useCallback(() => {
    if (isExporting) return;
    if (hasSyncableEdits) {
      setIsExitConfirmOpen(true);
      return;
    }
    onClose();
  }, [hasSyncableEdits, isExporting, onClose]);

  const commitEditsToBook = useCallback(
    (closeAfter: boolean) => {
      if (onApplyPageEdits) {
        const chosenArch =
          hasStyleEdits && effectivePage
            ? resolveEffectivePostcardArchitecture(getPostcardStyleById(effectiveStyleId), effectivePage)
            : undefined;
        const survivingPickedIds = new Set(editedImages.map((img) => img.id));
        const survivingPickedAssets = hasImageEdits
          ? Array.from(pickedAssetsMapRef.current.values()).filter((a) =>
              survivingPickedIds.has(a.id),
            )
          : [];
        onApplyPageEdits({
          images: hasImageEdits ? [...editedImages] : undefined,
          pickedAssets: survivingPickedAssets.length > 0 ? survivingPickedAssets : undefined,
          editorialArchitecture: chosenArch,
          promoteToEditorialSpread: hasStyleEdits,
          textOverrides: hasTextEdits ? { ...textOverrides } : undefined,
          paperFinish: hasPaperEdits ? resolvedEditedPaper ?? undefined : undefined,
          applyPaperToAllPages: hasPaperEdits && applyPaperToAllPages ? true : undefined,
          craftBorderId: hasBorderEdits ? resolvedBorderChoice : undefined,
          craftConfig: hasCraftEdits ? { ...craftConfig } : undefined,
        });
        // Re-baseline dirty tracking and bump saveRevision so memos recompute immediately in-place
        initialImageIdsRef.current = editedImages.map((img) => img.id);
        initialTextOverridesRef.current = { ...textOverrides };
        if (hasStyleEdits) {
          setStyleId('current-spread');
        }
        if (resolvedBorderChoice !== undefined) {
          initialCraftBorderIdRef.current = resolvedBorderChoice;
        }
        if (resolvedEditedPaper != null) {
          initialPaperFinishRef.current = resolvedEditedPaper;
        }
        baselineCraftConfigRef.current = { ...craftConfig };
        setApplyPaperToAllPages(false);
        setSaveRevision((rev) => rev + 1);
      }
      if (closeAfter) {
        onClose();
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        onToast('已保存到当前画册');
      }
    },
    [
      applyPaperToAllPages,
      craftConfig,
      editedImages,
      effectivePage,
      effectiveStyleId,
      hasBorderEdits,
      hasCraftEdits,
      hasImageEdits,
      hasPaperEdits,
      hasStyleEdits,
      hasTextEdits,
      onApplyPageEdits,
      onClose,
      onToast,
      resolvedBorderChoice,
      resolvedEditedPaper,
      textOverrides,
    ],
  );

  const handleConfirmKeepEdits = useCallback(() => {
    setIsExitConfirmOpen(false);
    commitEditsToBook(true);
  }, [commitEditsToBook]);

  const handleSaveEditsInPlace = useCallback(() => {
    if (isExporting || !hasSyncableEdits) return;
    commitEditsToBook(false);
  }, [commitEditsToBook, hasSyncableEdits, isExporting]);

  const isCraftMatteActive = Boolean(
    activeCategory === 'craft' && activeCraftPlugin && activeCraftPlugin.id !== 'airmail-editorial',
  );
  const matteBgColor = isCraftMatteActive ? resolveMatteFrameColor(styleSpec.isDark) : null;

  // Full-view preview card dimensions (correctly honoring 3:2 horizontal, 3:2 vertical dual, 1:1 dual, 9:16)
  const previewDims = useMemo(() => {
    const maxW = Math.min(344, screenWidth - 36);
    const maxH = Math.min(436, screenHeight - insets.top - insets.bottom - 248);
    if (effectiveExportSide === 'dual') {
      const ratio = dualSpec.width / dualSpec.height;
      let w = maxW;
      let h = Math.round(w / ratio);
      if (h > maxH) {
        h = maxH;
        w = Math.round(h * ratio);
      }
      return { width: Math.max(210, w), height: Math.max(160, h) };
    }
    const spec = POSTCARD_EXPORT_DIMENSIONS[aspectPreset];
    const ratio = spec.width / spec.height;
    let h = maxH;
    let w = Math.round(h * ratio);
    if (w > maxW) {
      w = maxW;
      h = Math.round(w / ratio);
    }
    return { width: Math.max(170, w), height: Math.max(180, h) };
  }, [
    aspectPreset,
    dualSpec.height,
    dualSpec.width,
    effectiveExportSide,
    insets.bottom,
    insets.top,
    screenHeight,
    screenWidth,
  ]);

  const previewMattePad = isCraftMatteActive
    ? Math.max(10, Math.round(Math.min(previewDims.width, previewDims.height) * 0.052))
    : 0;
  // Clean studio desk gap between Front Craft Card & Back Card so contoured shadow never bleeds onto Back Card!
  const previewDualGap =
    isCraftMatteActive && effectiveExportSide === 'dual'
      ? Math.max(8, Math.round(previewMattePad * 0.7))
      : 0;
  const innerPreviewW = Math.max(140, previewDims.width - previewMattePad * 2);
  const innerPreviewH = Math.max(140, previewDims.height - previewMattePad * 2);

  const frontPreviewW =
    effectiveExportSide === 'dual' && dualOrientation === 'horizontal'
      ? Math.floor((innerPreviewW - previewDualGap) / 2)
      : innerPreviewW;
  const frontPreviewH =
    effectiveExportSide === 'dual' && dualOrientation === 'vertical'
      ? Math.floor((innerPreviewH - previewDualGap) / 2)
      : innerPreviewH;

  const pageFrameCode = `${String(effectivePage?.pageNumber ?? 1).padStart(2, '0')}A`;

  const previewCraftBorder = useMemo(() => {
    if (activeCategory !== 'craft' || !activeCraftPlugin || pendingBorderChoice === null) {
      return null;
    }
    return activeCraftPlugin.resolveBorderGeometry({
      width: frontPreviewW,
      height: frontPreviewH,
      aspect: aspectPreset,
      isDarkPaper: styleSpec.isDark,
      borderInkColor: styleSpec.borderColor,
      mutedInkColor: styleSpec.inkMuted,
      seed: primaryImage?.id ?? 1,
      paletteHexes: backSwatches,
      topSafeInsetRatio: POSTCARD_EXPORT_DIMENSIONS[aspectPreset].topSafeInsetRatio,
      frameCodeLabel: pageFrameCode,
    });
  }, [
    activeCategory,
    activeCraftPlugin,
    aspectPreset,
    backSwatches,
    frontPreviewH,
    frontPreviewW,
    pageFrameCode,
    primaryImage?.id,
    styleSpec.borderColor,
    styleSpec.inkMuted,
    styleSpec.isDark,
  ]);

  const previewLayout = useMemo(() => {
    if (!effectivePage || effectivePage.images.length === 0) return null;
    return computePostcardLayout({
      page: effectivePage,
      styleSpec,
      ipName,
      showPlateCode: true,
      cardWidth: frontPreviewW,
      cardHeight: frontPreviewH,
      textOverrides,
      topSafeInsetRatio: POSTCARD_EXPORT_DIMENSIONS[aspectPreset].topSafeInsetRatio,
      craftBorder: previewCraftBorder,
    });
  }, [
    aspectPreset,
    effectivePage,
    frontPreviewH,
    frontPreviewW,
    ipName,
    previewCraftBorder,
    styleSpec,
    textOverrides,
  ]);

  // Guardrail #5: Exact fixed-stage 55/45 split-screen fitScale & Y centering (ZERO flex reflow jump!)
  const blueprintDrawerH = Math.max(250, Math.round(screenHeight * 0.45));
  const stageTopY = insets.top + 52;
  const dockReservedH = insets.bottom + 146;
  const restingCenterY = stageTopY + (screenHeight - stageTopY - dockReservedH) * 0.5;
  const splitTargetMetrics = useMemo(() => {
    const availH = Math.max(120, screenHeight - blueprintDrawerH - stageTopY - 14);
    const availW = Math.max(160, screenWidth - 32);
    const fitScale = Math.min(1, availW / previewDims.width, availH / previewDims.height);
    const targetCenterY = stageTopY + availH * 0.5;
    return {
      fitScale,
      translateY: Math.round(targetCenterY - restingCenterY),
    };
  }, [
    blueprintDrawerH,
    previewDims.height,
    previewDims.width,
    restingCenterY,
    screenHeight,
    screenWidth,
    stageTopY,
  ]);

  const handleStepActivePool = useCallback(
    (delta: 1 | -1) => {
      if (isExporting || isCraftSheetOpen || isEditorOpen || isBlueprintOpen) return;
      if (activeCategory === 'craft') {
        if (eligibleCrafts.length <= 1) return;
        void Haptics.selectionAsync().catch(() => undefined);
        const idx = eligibleCrafts.findIndex((c) => c.id === craftId);
        const safeIdx = idx < 0 ? 0 : idx;
        const nextBorderId =
          eligibleCrafts[(safeIdx + delta + eligibleCrafts.length) % eligibleCrafts.length].id;
        setCraftId(nextBorderId);
        setPendingBorderChoice(nextBorderId);
        return;
      }
      if (orderedStyles.length <= 1) return;
      void Haptics.selectionAsync().catch(() => undefined);
      setStyleId((prev) => {
        const idx = orderedStyles.findIndex((s) => s.id === prev);
        const safeIdx = idx < 0 ? 0 : idx;
        return orderedStyles[(safeIdx + delta + orderedStyles.length) % orderedStyles.length].id;
      });
    },
    [activeCategory, craftId, eligibleCrafts, isBlueprintOpen, isCraftSheetOpen, isEditorOpen, isExporting, orderedStyles],
  );

  const handleSelectAspect = useCallback(
    (nextAspect: PostcardAspectPreset) => {
      if (isExporting) return;
      setAspectPreset(nextAspect);
      swipeTranslateXSV.value = 0;
      if (activeCategory === 'craft') {
        const synced = resolveAspectAndCraftSync({
          images,
          currentAspect: aspectPreset,
          currentCraftId: craftId,
          intent: { type: 'select-aspect', aspect: nextAspect },
          skiaAvailable,
        });
        setCraftId(synced.nextCraftId);
      }
    },
    [activeCategory, aspectPreset, craftId, images, isExporting, skiaAvailable, swipeTranslateXSV],
  );

  const handleSelectCraftFromBlueprint = useCallback(
    (targetCraftId: PostcardCraftBorderId) => {
      const synced = resolveAspectAndCraftSync({
        images,
        currentAspect: aspectPreset,
        currentCraftId: craftId,
        intent: { type: 'select-craft', craftId: targetCraftId },
        skiaAvailable,
      });
      setActiveCategory('craft');
      setPendingBorderChoice(synced.nextCraftId);
      setAspectPreset(synced.nextAspect);
      setCraftId(synced.nextCraftId);
      swipeTranslateXSV.value = 0;
    },
    [aspectPreset, craftId, images, skiaAvailable, swipeTranslateXSV],
  );

  const handleSelectClassicFromBlueprint = useCallback(
    (targetStyleId: ZinePostcardStyleId) => {
      setActiveCategory('classic');
      setStyleId(targetStyleId);
      swipeTranslateXSV.value = 0;
    },
    [swipeTranslateXSV],
  );

  const cardSwipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isBlueprintOpen && !isCraftSheetOpen && !isEditorOpen && !isExporting)
        .activeOffsetX([-12, 12])
        .failOffsetY([-24, 24])
        .onUpdate((ev) => {
          'worklet';
          swipeTranslateXSV.value = Math.max(-96, Math.min(96, ev.translationX * 0.55));
        })
        .onEnd((ev) => {
          'worklet';
          const tx = ev.translationX;
          const vx = ev.velocityX;
          if (tx < -42 || vx < -420) {
            runOnJS(handleStepActivePool)(1);
          } else if (tx > 42 || vx > 420) {
            runOnJS(handleStepActivePool)(-1);
          }
          swipeTranslateXSV.value = withSpring(0, { damping: 20, stiffness: 260, mass: 0.8 });
        })
        .onFinalize(() => {
          'worklet';
          swipeTranslateXSV.value = withSpring(0, { damping: 20, stiffness: 260, mass: 0.8 });
        }),
    [handleStepActivePool, isBlueprintOpen, swipeTranslateXSV],
  );

  const swipeCardAnimStyle = useAnimatedStyle(() => {
    const p = splitProgressSV.value;
    const scale = 1 - p * (1 - splitTargetMetrics.fitScale);
    const ty = p * splitTargetMetrics.translateY;
    return {
      transform: [
        { translateY: ty },
        { translateX: swipeTranslateXSV.value },
        { scale },
        { rotate: `${(swipeTranslateXSV.value / 180) * 3.2}deg` },
      ],
    };
  }, [splitTargetMetrics.fitScale, splitTargetMetrics.translateY]);

  const launchWebViewFallback = useCallback(
    async (jobId: string) => {
      if (!effectivePage || images.length === 0) {
        setIsExporting(false);
        return;
      }
      const tempManipulatedUris: string[] = [];
      try {
        const dataUrls: string[] = [];
        const maxImages = effectivePage.template === 'contact-sheet' || images.length >= 4 ? 6 : 3;
        for (const img of images.slice(0, maxImages)) {
          const srcUri = img.originalFileUri || img.coverThumbnailFileUri || img.thumbnailFileUri;
          if (!srcUri) continue;
          const resized = await ImageManipulator.manipulateAsync(
            srcUri,
            img.width && img.width > 1600 ? [{ resize: { width: 1600 } }] : [],
            { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
          );
          tempManipulatedUris.push(resized.uri);
          if (activeJobIdRef.current !== jobId) {
            return;
          }
          const b64 = await FileSystem.readAsStringAsync(resized.uri, {
            encoding: FileSystem.EncodingType.Base64,
          });
          if (activeJobIdRef.current !== jobId) {
            return;
          }
          dataUrls.push(`data:image/jpeg;base64,${b64}`);
        }
        if (activeJobIdRef.current !== jobId) {
          return;
        }
        if (dataUrls.length === 0) {
          throw new Error('当前页面没有可导出的图片');
        }

        const isDual = effectiveExportSide === 'dual';
        const targetSpec = POSTCARD_EXPORT_DIMENSIONS[aspectPreset];
        const dSpec = getPostcardDualSpec(aspectPreset);
        const canvasWidth = isDual ? dSpec.width : targetSpec.width;
        const canvasHeight = isDual ? dSpec.height : targetSpec.height;
        const padPx = isCraftMatteActive
          ? Math.round(Math.min(canvasWidth, canvasHeight) * 0.06)
          : 0;
        const dualGapPx = isDual && isCraftMatteActive ? Math.round(padPx * 0.7) : 0;
        const innerW = canvasWidth - padPx * 2;
        const innerH = canvasHeight - padPx * 2;
        const frontW =
          isDual && dSpec.orientation === 'horizontal'
            ? Math.floor((innerW - dualGapPx) / 2)
            : innerW;
        const frontH =
          isDual && dSpec.orientation === 'vertical'
            ? Math.floor((innerH - dualGapPx) / 2)
            : innerH;

        const exportCraftBorder =
          activeCategory === 'craft' && activeCraftPlugin
            ? activeCraftPlugin.resolveBorderGeometry({
                width: frontW,
                height: frontH,
                aspect: aspectPreset,
                isDarkPaper: styleSpec.isDark,
                borderInkColor: styleSpec.borderColor,
                mutedInkColor: styleSpec.inkMuted,
                seed: primaryImage?.id ?? 1,
                paletteHexes: backSwatches,
                topSafeInsetRatio: targetSpec.topSafeInsetRatio,
                frameCodeLabel: pageFrameCode,
              })
            : null;

        const exportLayout = computePostcardLayout({
          page: effectivePage,
          styleSpec,
          ipName,
          showPlateCode: true,
          cardWidth: frontW,
          cardHeight: frontH,
          textOverrides,
          topSafeInsetRatio: targetSpec.topSafeInsetRatio,
          craftBorder: exportCraftBorder,
        });

        setCanvasJob({
          jobId,
          style: styleSpec,
          dataUrls,
          layout: exportLayout,
          canvasWidth,
          canvasHeight,
          exportSide: effectiveExportSide,
          dualOrientation: isDual ? dSpec.orientation : 'horizontal',
          aspectPreset,
          craftBorder: exportCraftBorder,
          paperTexture: effectivePaperTexture,
          frameMount: effectiveFrameMount,
          frameMountMode: effectiveFrameMountMode,
          decklePulp: resolveDecklePulpColor(activeColorChoice, styleSpec.isDark),
          matteSpec: isCraftMatteActive ? resolveMatteDarkroomSpec(styleSpec.isDark) : null,
          bookGutter: craftConfig.bookGutter,
          bookGutterSpec: resolveBookGutterSpec(styleSpec.isDark),
          inkIntoPaperAlpha: resolveInkIntoPaperSpec(effectivePaperTexture, styleSpec.isDark).overlayOpacity,
          finishCraft: craftConfig.finishCraft,
          finishCraftSpec: resolveFinishCraftVisualSpec(craftConfig.finishCraft, styleSpec.isDark),
          ambientLight: effectiveAmbientLight,
          ambientBounds: resolveAmbientLightBounds(styleSpec.isDark),
          craftVisualSpecs: {
            washiTilePx: UNRYU_WASHI_TILE_PX,
            washiFibers: UNRYU_WASHI_FIBER_SEGMENTS,
            paperSurface: PAPER_SURFACE_SPEC,
            floatShadow: GALLERY_FLOAT_SHADOW_SPEC,
            passePartout: PASSE_PARTOUT_SPEC,
            plateMark: PLATE_MARK_SPEC,
            archivalCorners: ARCHIVAL_CORNERS_SPEC,
            windowRaking: AMBIENT_WINDOW_RAKING_SPEC,
            debossMinFontPx: BLIND_DEBOSS_MIN_FONT_SIZE,
          },
          volumeCode: postcardVolumeCode,
          matteBgColor,
          mattePadPx: padPx,
          dualGapPx,
          backMeta: isDual
            ? {
                ipName,
                dateCode: defaultSubtitle,
                plateLabel:
                  textOverrides.plateLabel !== undefined
                    ? textOverrides.plateLabel.trim()
                    : defaultPlateLabel,
                note: resolvedBackNote,
                swatches: backSwatches,
                specLine: backSpecLine,
              }
            : undefined,
        });
      } catch (error) {
        setIsExporting(false);
        onToast(error instanceof Error ? `生成失败：${error.message}` : '生成明信片失败');
      } finally {
        for (const tempUri of tempManipulatedUris) {
          void FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
        }
      }
    },
    [
      activeCategory,
      activeColorChoice,
      activeCraftPlugin,
      aspectPreset,
      backSpecLine,
      backSwatches,
      craftConfig.bookGutter,
      craftConfig.finishCraft,
      defaultPlateLabel,
      defaultSubtitle,
      effectiveAmbientLight,
      effectiveExportSide,
      effectiveFrameMount,
      effectiveFrameMountMode,
      effectivePage,
      effectivePaperTexture,
      images,
      ipName,
      isCraftMatteActive,
      matteBgColor,
      onToast,
      pageFrameCode,
      postcardVolumeCode,
      primaryImage?.id,
      resolvedBackNote,
      styleSpec,
      textOverrides,
    ],
  );

  // Execute native react-native-view-shot capture after all images load + 2 rAF + 80ms Android Fabric SVG/Skia settle
  const triggerNativeCapture = useCallback(
    async (job: NativeExportJob) => {
      if (nativeCaptureTriggeredRef.current || activeJobIdRef.current !== job.jobId) return;
      nativeCaptureTriggeredRef.current = true;
      const captureRef = loadNativeCaptureRef();
      if (!captureRef || !captureHostRef.current) {
        setNativeJob(null);
        await launchWebViewFallback(job.jobId);
        return;
      }

      let tmpUri: string | null = null;
      try {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              setTimeout(resolve, 80);
            }),
          ),
        );
        if (activeJobIdRef.current !== job.jobId || !captureHostRef.current) {
          setNativeJob(null);
          setIsExporting(false);
          return;
        }
        try {
          tmpUri = await captureRef(captureHostRef.current, {
            format: 'png',
            quality: 1,
            width: job.targetWidth,
            height: job.targetHeight,
            result: 'tmpfile',
            handleGLSurfaceViewOnAndroid:
              job.craftBorder?.borderId === 'deckle-edge' ||
              job.craftBorder?.renderMode === 'skia-shader' ||
              job.ambientLight === 'komorebi',
          });
        } catch {
          setNativeJob(null);
          await launchWebViewFallback(job.jobId);
          return;
        }

        if (activeJobIdRef.current !== job.jobId) {
          setNativeJob(null);
          setIsExporting(false);
          return;
        }

        try {
          await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => undefined,
          );
          onToast(
            job.aspectPreset === '9:16'
              ? '已保存高清锁屏壁纸到系统相册'
              : '已保存高清明信片到系统相册',
          );
        } catch (saveErr) {
          onToast(saveErr instanceof Error ? `保存失败：${saveErr.message}` : '保存明信片失败');
        }
        setNativeJob(null);
        setIsExporting(false);
      } finally {
        if (tmpUri) {
          void FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
        }
      }
    },
    [launchWebViewFallback, onToast],
  );

  useEffect(() => {
    if (!nativeJob) return undefined;
    const expectedImages = Math.max(1, nativeJob.layout.slots.length);
    if (nativeSettledCountRef.current >= expectedImages) {
      void triggerNativeCapture(nativeJob);
      return undefined;
    }
    const failsafe = setTimeout(() => {
      void triggerNativeCapture(nativeJob);
    }, 2500);
    return () => clearTimeout(failsafe);
  }, [nativeJob, triggerNativeCapture]);

  const handleNativeSlotSettled = useCallback(() => {
    if (!nativeJob) return;
    nativeSettledCountRef.current += 1;
    if (nativeSettledCountRef.current >= Math.max(1, nativeJob.layout.slots.length)) {
      void triggerNativeCapture(nativeJob);
    }
  }, [nativeJob, triggerNativeCapture]);

  const handleStartDownload = useCallback(async (skipPersonalConfirm = false) => {
    if (!effectivePage || images.length === 0 || isExporting) return;
    if (space === 'personal' && !skipPersonalConfirm) {
      setPendingPersonalSaveConfirm(true);
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    setIsExporting(true);
    const jobId = `postcard-${Date.now()}`;
    activeJobIdRef.current = jobId;

    const captureRef = loadNativeCaptureRef();
    if (captureRef) {
      const isDual = effectiveExportSide === 'dual';
      const targetSpec = POSTCARD_EXPORT_DIMENSIONS[aspectPreset];
      const dSpec = getPostcardDualSpec(aspectPreset);
      const targetW = isDual ? dSpec.width : targetSpec.width;
      const targetH = isDual ? dSpec.height : targetSpec.height;
      const dpr = Math.max(2, Math.min(4, PixelRatio.get() || 3));
      const logicalW = Math.max(280, Math.round(targetW / dpr));
      const logicalH = Math.max(260, Math.round(targetH / dpr));
      const mattePadLogical = isCraftMatteActive
        ? Math.round(Math.min(logicalW, logicalH) * 0.06)
        : 0;
      const dualGapLogical = isDual && isCraftMatteActive ? Math.round(mattePadLogical * 0.7) : 0;
      const innerLogW = logicalW - mattePadLogical * 2;
      const innerLogH = logicalH - mattePadLogical * 2;
      const dOrient: PostcardDualOrientation = isDual ? dSpec.orientation : 'horizontal';
      const frontLogicalW =
        isDual && dOrient === 'horizontal'
          ? Math.floor((innerLogW - dualGapLogical) / 2)
          : innerLogW;
      const frontLogicalH =
        isDual && dOrient === 'vertical'
          ? Math.floor((innerLogH - dualGapLogical) / 2)
          : innerLogH;
      const backLogicalW =
        isDual && dOrient === 'horizontal'
          ? innerLogW - frontLogicalW - dualGapLogical
          : innerLogW;
      const backLogicalH =
        isDual && dOrient === 'vertical'
          ? innerLogH - frontLogicalH - dualGapLogical
          : innerLogH;

      const nativeCraftBorder =
        activeCategory === 'craft' && activeCraftPlugin
          ? activeCraftPlugin.resolveBorderGeometry({
              width: frontLogicalW,
              height: frontLogicalH,
              aspect: aspectPreset,
              isDarkPaper: styleSpec.isDark,
              borderInkColor: styleSpec.borderColor,
              mutedInkColor: styleSpec.inkMuted,
              seed: primaryImage?.id ?? 1,
              paletteHexes: backSwatches,
              topSafeInsetRatio: targetSpec.topSafeInsetRatio,
              frameCodeLabel: pageFrameCode,
            })
          : null;

      const nativeLayout = computePostcardLayout({
        page: effectivePage,
        styleSpec,
        ipName,
        showPlateCode: true,
        cardWidth: frontLogicalW,
        cardHeight: frontLogicalH,
        textOverrides,
        topSafeInsetRatio: targetSpec.topSafeInsetRatio,
        craftBorder: nativeCraftBorder,
      });

      nativeSettledCountRef.current = 0;
      nativeCaptureTriggeredRef.current = false;
      setNativeJob({
        jobId,
        targetWidth: targetW,
        targetHeight: targetH,
        logicalWidth: logicalW,
        logicalHeight: logicalH,
        frontLogicalWidth: frontLogicalW,
        frontLogicalHeight: frontLogicalH,
        backLogicalWidth: backLogicalW,
        backLogicalHeight: backLogicalH,
        exportSide: effectiveExportSide,
        dualOrientation: dOrient,
        aspectPreset,
        styleSpec,
        paperTexture: effectivePaperTexture,
        paperFinish: activeColorChoice,
        frameMount: effectiveFrameMount,
        frameMountMode: effectiveFrameMountMode,
        finishCraft: craftConfig.finishCraft,
        ambientLight: effectiveAmbientLight,
        bookGutter: craftConfig.bookGutter,
        volumeCode: postcardVolumeCode,
        layout: nativeLayout,
        craftBorder: nativeCraftBorder,
        matteBgColor,
        mattePadLogical,
        dualGapLogical,
        images,
        backMeta: isDual
          ? {
              ipName,
              dateCode: defaultSubtitle,
              plateLabel:
                textOverrides.plateLabel !== undefined
                  ? textOverrides.plateLabel.trim()
                  : defaultPlateLabel,
              note: resolvedBackNote,
              swatches: backSwatches,
              specLine: backSpecLine,
            }
          : undefined,
      });
      return;
    }

    await launchWebViewFallback(jobId);
  }, [
    activeCategory,
    activeColorChoice,
    activeCraftPlugin,
    aspectPreset,
    backSpecLine,
    backSwatches,
    craftConfig.bookGutter,
    craftConfig.finishCraft,
    defaultPlateLabel,
    defaultSubtitle,
    effectiveAmbientLight,
    effectiveExportSide,
    effectiveFrameMount,
    effectivePage,
    effectivePaperTexture,
    images,
    ipName,
    isCraftMatteActive,
    isExporting,
    launchWebViewFallback,
    matteBgColor,
    pageFrameCode,
    postcardVolumeCode,
    primaryImage?.id,
    resolvedBackNote,
    space,
    styleSpec,
    textOverrides,
  ]);

  const handleWebViewMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      const raw = event.nativeEvent.data;
      let parsed: { ok: boolean; jobId?: string; dataUrl?: string; error?: string };
      try {
        parsed = JSON.parse(raw);
      } catch {
        setIsExporting(false);
        setCanvasJob(null);
        return;
      }
      if (!parsed.jobId || parsed.jobId !== activeJobIdRef.current) return;

      setCanvasJob(null);
      if (!parsed.ok || !parsed.dataUrl) {
        setIsExporting(false);
        onToast(`明信片导出失败：${parsed.error ?? '渲染错误'}`);
        return;
      }

      const base64Png = parsed.dataUrl.replace(/^data:image\/png;base64,/, '');
      const tempOutUri = `${FileSystem.cacheDirectory ?? ''}pixory-postcard-${Date.now()}.png`;
      try {
        await FileSystem.writeAsStringAsync(tempOutUri, base64Png, {
          encoding: FileSystem.EncodingType.Base64,
        });
        await saveImageToSystemAlbum(tempOutUri, null, 'Pixory');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => undefined,
        );
        onToast(
          aspectPreset === '9:16'
            ? '已保存高清锁屏壁纸到系统相册'
            : '已保存高清明信片到系统相册',
        );
      } catch (error) {
        onToast(error instanceof Error ? `保存失败：${error.message}` : '保存明信片失败');
      } finally {
        void FileSystem.deleteAsync(tempOutUri, { idempotent: true }).catch(() => undefined);
        setIsExporting(false);
      }
    },
    [aspectPreset, onToast],
  );

  // Active pagination dot pool (syncs automatically with Classic vs Craft category!)
  const activePoolDots = useMemo(
    () =>
      activeCategory === 'craft'
        ? eligibleCrafts.map((c) => ({ id: c.id, active: c.id === effectiveCraftId }))
        : orderedStyles.map((s) => ({ id: s.id, active: s.id === effectiveStyleId })),
    [activeCategory, effectiveCraftId, effectiveStyleId, eligibleCrafts, orderedStyles],
  );

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={() => {
        if (pendingPersonalSaveConfirm) {
          setPendingPersonalSaveConfirm(false);
          return;
        }
        if (isExitConfirmOpen) {
          setIsExitConfirmOpen(false);
          return;
        }
        if (isEditorOpen) {
          setIsEditorOpen(false);
          return;
        }
        if (isBlueprintOpen) {
          setIsBlueprintOpen(false);
          return;
        }
        if (isCraftSheetOpen) {
          setIsCraftSheetOpen(false);
          return;
        }
        if (isAspectBarOpen) {
          setIsAspectBarOpen(false);
          return;
        }
        handleRequestAttemptClose();
      }}
      transparent
      visible={visible}
    >
      <View
        style={[
          styles.backdrop,
          { paddingBottom: insets.bottom + 14, paddingTop: insets.top + 48 },
        ]}
      >
        {/* Native react-native-view-shot capture surface: on-screen zIndex -1 behind opaque veil */}
        {nativeJob ? (
          <View
            collapsable={false}
            pointerEvents="none"
            ref={captureHostRef}
            style={[
              styles.nativeCaptureHost,
              {
                backgroundColor: nativeJob.matteBgColor ?? nativeJob.styleSpec.paperBg,
                flexDirection:
                  nativeJob.exportSide === 'dual' && nativeJob.dualOrientation === 'vertical'
                    ? 'column'
                    : 'row',
                gap: nativeJob.dualGapLogical,
                height: nativeJob.logicalHeight,
                padding: nativeJob.mattePadLogical,
                width: nativeJob.logicalWidth,
              },
            ]}
          >
            {nativeJob.matteBgColor ? (
              <ZineMatteDarkroomBackplate borderRadius={0} isDarkPaper={nativeJob.styleSpec.isDark} />
            ) : null}
            <PostcardFaceView
              ambientLight={nativeJob.ambientLight}
              craftBorder={nativeJob.craftBorder}
              finishCraft={nativeJob.finishCraft}
              frameMount={nativeJob.frameMount}
              frameMountMode={nativeJob.frameMountMode}
              images={nativeJob.images}
              isLiveActive={false}
              layout={nativeJob.layout}
              onSlotImageSettled={handleNativeSlotSettled}
              paperFinish={nativeJob.paperFinish}
              paperTexture={nativeJob.paperTexture}
              space={space}
              styleSpec={nativeJob.styleSpec}
              volumeCode={nativeJob.volumeCode}
            />
            {nativeJob.exportSide === 'dual' && nativeJob.backMeta ? (
              <DualBackPanelView
                dateCode={nativeJob.backMeta.dateCode}
                height={nativeJob.backLogicalHeight}
                ipName={nativeJob.backMeta.ipName}
                note={nativeJob.backMeta.note}
                orientation={nativeJob.dualOrientation}
                paperTexture={nativeJob.paperTexture}
                plateLabel={nativeJob.backMeta.plateLabel}
                specLine={nativeJob.backMeta.specLine}
                standaloneBorder={nativeJob.dualGapLogical > 0}
                styleSpec={nativeJob.styleSpec}
                swatches={nativeJob.backMeta.swatches}
                width={nativeJob.backLogicalWidth}
              />
            ) : null}
            {nativeJob.exportSide === 'dual' && nativeJob.dualGapLogical === 0 && nativeJob.bookGutter ? (
              <ZineBookGutterOverlay
                height={nativeJob.logicalHeight - nativeJob.mattePadLogical * 2}
                inset={nativeJob.mattePadLogical}
                isDarkPaper={nativeJob.styleSpec.isDark}
                orientation={nativeJob.dualOrientation}
                width={nativeJob.logicalWidth - nativeJob.mattePadLogical * 2}
              />
            ) : null}
          </View>
        ) : null}

        {/* Opaque darkroom backdrop sits above native capture host.
            Tapping blank space closes open sub-drawers ONLY; exiting the export modal requires top-right × or hardware back. */}
        <Pressable
          onPress={() => {
            if (isBlueprintOpen) {
              setIsBlueprintOpen(false);
              return;
            }
            if (isAspectBarOpen) {
              setIsAspectBarOpen(false);
            }
          }}
          style={styles.backdropVeil}
        />

        {/* Clear 3-zone top bar: Left `<` Back · Center [单面|双联] [排版|边框] · Right explicit 保存 */}
        <View style={[styles.topControlsRow, { top: insets.top + 10 }]}>
          <Pressable
            accessibilityLabel="返回画册"
            hitSlop={12}
            onPress={handleRequestAttemptClose}
            style={({ pressed }) => [styles.closeIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color="#F4F4F2" name="chevron-back" size={22} />
          </Pressable>

          <View style={styles.topCenterPills}>
            <View style={styles.segmentPill}>
            <Pressable
              accessibilityLabel="单面明信片"
              accessibilityRole="button"
              accessibilityState={{ selected: effectiveExportSide === 'front' }}
              onPress={() => {
                if (isExporting) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setExportSide('front');
              }}
              style={[
                styles.segmentItem,
                effectiveExportSide === 'front' && styles.segmentItemActive,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  effectiveExportSide === 'front' && styles.segmentTextActive,
                ]}
              >
                单面
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="正背双联明信片"
              accessibilityRole="button"
              accessibilityState={{
                disabled: aspectPreset === '9:16',
                selected: effectiveExportSide === 'dual',
              }}
              onPress={() => {
                if (isExporting) return;
                if (aspectPreset === '9:16') {
                  onToast('9:16 锁屏壁纸仅支持单面导出');
                  return;
                }
                void Haptics.selectionAsync().catch(() => undefined);
                setExportSide('dual');
              }}
              style={[
                styles.segmentItem,
                effectiveExportSide === 'dual' && styles.segmentItemActive,
                aspectPreset === '9:16' && styles.segmentItemDisabled,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  effectiveExportSide === 'dual' && styles.segmentTextActive,
                ]}
              >
                双联
              </Text>
            </Pressable>
          </View>

          <View style={styles.segmentPill}>
            <Pressable
              accessibilityLabel="排版样式池"
              accessibilityRole="button"
              accessibilityState={{ selected: activeCategory === 'classic' }}
              onPress={() => {
                if (isExporting) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveCategory('classic');
                if (orderedStyles.length > 0 && !orderedStyles.some((s) => s.id === styleId)) {
                  setStyleId(orderedStyles[0].id);
                }
                swipeTranslateXSV.value = 0;
              }}
              style={[
                styles.segmentItem,
                activeCategory === 'classic' && styles.segmentItemActive,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  activeCategory === 'classic' && styles.segmentTextActive,
                ]}
              >
                排版
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="边框样式池"
              accessibilityRole="button"
              accessibilityState={{ selected: activeCategory === 'craft' }}
              onPress={() => {
                if (isExporting) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveCategory('craft');
                if (eligibleCrafts.length > 0 && !eligibleCrafts.some((c) => c.id === craftId)) {
                  setCraftId(eligibleCrafts[0].id);
                }
                swipeTranslateXSV.value = 0;
              }}
              style={[
                styles.segmentItem,
                activeCategory === 'craft' && styles.segmentItemActive,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  activeCategory === 'craft' && styles.segmentTextActive,
                ]}
              >
                边框
              </Text>
            </Pressable>
          </View>
          </View>

          {onApplyPageEdits ? (
            <Pressable
              accessibilityLabel="保存本页编辑到画册"
              accessibilityRole="button"
              accessibilityState={{ disabled: !hasSyncableEdits || isExporting }}
              disabled={!hasSyncableEdits || isExporting}
              hitSlop={8}
              onPress={handleSaveEditsInPlace}
              style={({ pressed }) => [
                styles.saveTopBtn,
                hasSyncableEdits ? styles.saveTopBtnActive : styles.saveTopBtnIdle,
                pressed && hasSyncableEdits && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.saveTopBtnText,
                  hasSyncableEdits ? styles.saveTopBtnTextActive : styles.saveTopBtnTextIdle,
                ]}
              >
                保存
              </Text>
            </Pressable>
          ) : (
            <View style={styles.closeIconBtn} />
          )}
        </View>

        {/* Fixed-origin preview stage so toggling Blueprint Drawer or Aspect Bar causes ZERO flex reflow jump */}
        {previewLayout && images.length > 0 ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.fixedPreviewStage,
              { top: stageTopY, bottom: dockReservedH },
            ]}
          >
            <GestureDetector gesture={cardSwipeGesture}>
              <Animated.View
                style={[
                  !previewCraftBorder || isCraftMatteActive ? styles.floatingCardShadow : styles.floatingCardNoElevation,
                  swipeCardAnimStyle,
                ]}
              >
                <Pressable
                  disabled={!isBlueprintOpen}
                  onPress={() => setIsBlueprintOpen(false)}
                  style={[
                    styles.previewMatteContainer,
                    {
                      backgroundColor: matteBgColor ?? 'transparent',
                      borderRadius: isCraftMatteActive ? 4 : 0,
                      flexDirection:
                        effectiveExportSide === 'dual' && dualOrientation === 'vertical'
                          ? 'column'
                          : 'row',
                      gap: previewDualGap,
                      height: previewDims.height,
                      overflow: isCraftMatteActive ? 'hidden' : 'visible',
                      padding: previewMattePad,
                      width: previewDims.width,
                    },
                  ]}
                >
                  {isCraftMatteActive ? (
                    <ZineMatteDarkroomBackplate borderRadius={4} isDarkPaper={styleSpec.isDark} />
                  ) : null}
                  <PostcardFaceView
                    ambientLight={effectiveAmbientLight}
                    craftBorder={previewCraftBorder}
                    finishCraft={craftConfig.finishCraft}
                    frameMount={effectiveFrameMount}
                    frameMountMode={effectiveFrameMountMode}
                    images={images}
                    isLiveActive={isLiveTiltForegroundActive}
                    layout={previewLayout}
                    paperFinish={activeColorChoice}
                    paperTexture={effectivePaperTexture}
                    space={space}
                    styleSpec={styleSpec}
                    tiltXSV={tiltXSV}
                    tiltYSV={tiltYSV}
                    volumeCode={postcardVolumeCode}
                  />
                  {effectiveExportSide === 'dual' ? (
                    <DualBackPanelView
                      dateCode={defaultSubtitle}
                      height={
                        dualOrientation === 'vertical'
                          ? innerPreviewH - frontPreviewH - previewDualGap
                          : innerPreviewH
                      }
                      ipName={ipName}
                      note={resolvedBackNote}
                      orientation={dualOrientation}
                      paperTexture={effectivePaperTexture}
                      plateLabel={
                        textOverrides.plateLabel !== undefined
                          ? textOverrides.plateLabel.trim()
                          : defaultPlateLabel
                      }
                      specLine={backSpecLine}
                      standaloneBorder={previewDualGap > 0}
                      styleSpec={styleSpec}
                      swatches={backSwatches}
                      width={
                        dualOrientation === 'horizontal'
                          ? innerPreviewW - frontPreviewW - previewDualGap
                          : innerPreviewW
                      }
                    />
                  ) : null}
                  {effectiveExportSide === 'dual' && previewDualGap === 0 && craftConfig.bookGutter ? (
                    <ZineBookGutterOverlay
                      height={innerPreviewH}
                      inset={previewMattePad}
                      isDarkPaper={styleSpec.isDark}
                      orientation={dualOrientation}
                      width={innerPreviewW}
                    />
                  ) : null}
                </Pressable>
              </Animated.View>
            </GestureDetector>
          </View>
        ) : null}

        {/* Bottom-anchored controls host: hidden while Blueprint or Craft Studio drawer is open */}
        {!isBlueprintOpen && !isCraftSheetOpen ? (
          <View
            pointerEvents="box-none"
            style={[styles.bottomControlsHost, { bottom: insets.bottom + 14 }]}
          >
            <View style={styles.dotsOrAspectSlot}>
              {isAspectBarOpen ? (
                <ZinePostcardAspectBar
                  activeAspect={aspectPreset}
                  disabled={isExporting}
                  onSelectAspect={(next) => {
                    handleSelectAspect(next);
                    setIsAspectBarOpen(false);
                  }}
                  visible={isAspectBarOpen}
                />
              ) : (
                <>
                  <View style={styles.styleIndicatorRow}>
                    {activePoolDots.map((dot) => (
                      <View
                        key={dot.id}
                        style={[
                          styles.styleIndicatorDot,
                          dot.active && styles.styleIndicatorDotActive,
                        ]}
                      />
                    ))}
                  </View>
                  {activeCategory === 'craft' ||
                  (onApplyPageEdits &&
                    initialCraftBorderIdRef.current &&
                    pendingBorderChoice !== null) ||
                  (onApplyPageEdits && resolvedEditedPaper != null) ? (
                    <View style={styles.subtleHintRow}>
                      {activeCategory === 'craft' ? (
                        <Text style={styles.subtleHintText}>
                          {pendingBorderChoice === null
                            ? '保留后将移除本页边框'
                            : '保留后边框将同步至本页与 PDF'}
                        </Text>
                      ) : null}
                      {onApplyPageEdits &&
                      initialCraftBorderIdRef.current &&
                      pendingBorderChoice !== null ? (
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={6}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setPendingBorderChoice(null);
                          }}
                          style={styles.applyAllPaperPill}
                        >
                          <Text style={styles.applyAllPaperText}>移除边框</Text>
                        </Pressable>
                      ) : null}
                      {onApplyPageEdits && resolvedEditedPaper != null ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ selected: applyPaperToAllPages }}
                          hitSlop={6}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setApplyPaperToAllPages((v) => !v);
                          }}
                          style={[
                            styles.applyAllPaperPill,
                            applyPaperToAllPages && styles.applyAllPaperPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.applyAllPaperText,
                              applyPaperToAllPages && styles.applyAllPaperTextActive,
                            ]}
                          >
                            {applyPaperToAllPages ? '纸色已设为整册' : '纸色应用整册'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={styles.colorRailHost}>
                    {ZINE_ALL_PAPER_FINISHES.map((choice) => {
                      const selected = activeColorChoice === choice;
                      const spec = ZINE_PAPER_THEMES[choice];
                      return (
                        <Pressable
                          accessibilityLabel={`明信片纸色：${spec.label}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          hitSlop={{ bottom: 10, left: 3, right: 3, top: 10 }}
                          key={choice}
                          onPress={() => {
                            if (isExporting) return;
                            void Haptics.selectionAsync().catch(() => undefined);
                            setColorByStyle((prev) => ({ ...prev, [activeColorKey]: choice }));
                          }}
                          style={({ pressed }) => [
                            styles.colorDotOuter,
                            selected && styles.colorDotOuterSelected,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View
                            style={[
                              styles.colorDotInner,
                              {
                                backgroundColor: spec.swatchBg,
                                borderColor: spec.isDark
                                  ? 'rgba(255, 255, 255, 0.28)'
                                  : 'rgba(23, 22, 20, 0.18)',
                              },
                            ]}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
            </View>

            {/* Bottom 4-icon darkroom action dock: Blueprint · Aspect Wireframe · Edit · Save */}
            <View style={styles.iconActionRow}>
              <Pressable
                accessibilityLabel="打开版式骨架蓝图总览"
                disabled={isExporting}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setIsAspectBarOpen(false);
                  setIsBlueprintOpen(true);
                }}
                style={({ pressed }) => [styles.circleIconBtn, pressed && styles.pressed]}
              >
                <Ionicons color="#F4F4F2" name="grid-outline" size={18} />
              </Pressable>

              <Pressable
                accessibilityLabel={`切换导出画幅比例，当前 ${aspectPreset}`}
                disabled={isExporting}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setIsAspectBarOpen((prev) => !prev);
                }}
                style={({ pressed }) => [
                  styles.circleIconBtn,
                  styles.aspectDockBtn,
                  isAspectBarOpen && styles.circleIconBtnActive,
                  pressed && styles.pressed,
                ]}
              >
                <MiniAspectWireframeIcon aspect={aspectPreset} />
                <Text style={styles.aspectDockLabel}>{aspectPreset}</Text>
              </Pressable>

              <Pressable
                accessibilityLabel="纸艺与装裱工坊"
                disabled={isExporting}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setIsAspectBarOpen(false);
                  setIsCraftSheetOpen(true);
                }}
                style={({ pressed }) => [styles.circleIconBtn, pressed && styles.pressed]}
              >
                <Ionicons color="#F4F4F2" name="layers-outline" size={19} />
                {hasCustomPhysicalCraft ? <View style={styles.editActiveDot} /> : null}
              </Pressable>

              <Pressable
                accessibilityLabel="编辑明信片文字与画面"
                disabled={isExporting}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setIsAspectBarOpen(false);
                  setIsEditorOpen(true);
                }}
                style={({ pressed }) => [styles.circleIconBtn, pressed && styles.pressed]}
              >
                <Ionicons color="#F4F4F2" name="options-outline" size={19} />
                {hasCustomEdits ? <View style={styles.editActiveDot} /> : null}
              </Pressable>

              <Pressable
                accessibilityLabel="保存高清明信片"
                disabled={isExporting}
                onPress={() => {
                  setIsAspectBarOpen(false);
                  void handleStartDownload();
                }}
                style={({ pressed }) => [styles.circleIconBtn, pressed && styles.pressed]}
              >
                {isExporting ? (
                  <ActivityIndicator color="#F4F4F2" size="small" />
                ) : (
                  <Ionicons color="#F4F4F2" name="download-outline" size={20} />
                )}
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* 45%-height split-screen live Blueprint Picker Drawer */}
        <ZinePostcardBlueprintDrawer
          activeCategory={activeCategory}
          activeClassicStyleId={effectiveStyleId}
          activeCraftId={effectiveCraftId}
          aspectPreset={aspectPreset}
          bottomInset={insets.bottom}
          drawerHeight={blueprintDrawerH}
          ipName={ipName}
          onClose={() => setIsBlueprintOpen(false)}
          onSelectClassic={handleSelectClassicFromBlueprint}
          onSelectCraft={handleSelectCraftFromBlueprint}
          page={effectivePage}
          skiaAvailable={skiaAvailable}
          visible={isBlueprintOpen}
        />

        {/* Compact darkroom editor sheet */}
        <ZinePostcardEditorSheet
          bookPageUsageByImageId={bookPageUsageByImageId}
          defaultPlateLabel={defaultPlateLabel}
          defaultSubtitle={defaultSubtitle}
          defaultTitle={defaultTitle}
          editingPageNumber={page?.pageNumber}
          exportSide={effectiveExportSide}
          initialGroupId={groupId}
          initialTagId={tagId}
          ipId={ipId}
          maxImages={styleImageLimit.maxImages}
          onAssetPicked={(asset) => {
            pickedAssetsMapRef.current.set(asset.id, asset);
          }}
          onChangeSlots={setEditorSlots}
          onChangeTextOverrides={setTextOverrides}
          onClose={() => setIsEditorOpen(false)}
          onResetAll={() => {
            pickedAssetsMapRef.current.clear();
            setEditorSlots(buildInitialEditorSlots(page));
            setTextOverrides({});
          }}
          primaryNote={primaryImage?.note}
          slots={editorSlots}
          space={space}
          styleLimitLabel={styleImageLimit.label}
          textOverrides={textOverrides}
          visible={isEditorOpen}
        />

        {/* Postcard craft tweaks can be synced back to monograph when user confirms keep on exit */}
        <ZineCraftStudioSheet
          activeBorderId={activeBorderIdForMutualExclusion}
          craftConfig={craftConfig}
          layoutContext={{
            borderId: activeBorderIdForMutualExclusion,
            imageCount: images.length,
            isCoverPage: false,
            isDualSpread: effectiveExportSide === 'dual',
            template: effectivePage?.template ?? null,
          }}
          onChangeCraftConfig={setCraftConfig}
          onClose={() => setIsCraftSheetOpen(false)}
          showBookGutterToggle={effectiveExportSide === 'dual'}
          showVellumToggle={false}
          skiaEffectAvailable={skiaEffectAvailable}
          space={space}
          variant="darkroom"
          visible={isCraftSheetOpen}
        />

        <AppDialog
          danger
          message="当前处于隐私空间。保存明信片或壁纸后，图片将离开 Pixory 隐私沙盒并进入系统相册。确认继续？"
          onClose={() => setPendingPersonalSaveConfirm(false)}
          onPrimary={() => {
            setPendingPersonalSaveConfirm(false);
            void handleStartDownload(true);
          }}
          primaryLabel="确认保存"
          secondaryLabel="取消"
          space={space}
          title="隐私空间导出确认"
          tone="dark"
          visible={pendingPersonalSaveConfirm}
        />

        {/* Unified darkroom exit confirmation dialog when user has unsaved edits */}
        <AppDialog
          actionLayout="primaryThenSplit"
          message="当前页的画面、文字或样式已调整，保留后将同步更新至画册并用于整册导出。"
          onClose={() => setIsExitConfirmOpen(false)}
          onPrimary={handleConfirmKeepEdits}
          onTertiary={() => {
            setIsExitConfirmOpen(false);
            onClose();
          }}
          primaryLabel="保留编辑"
          secondaryLabel="继续编辑"
          space={space}
          tertiaryLabel="放弃更改"
          title="保留本次编辑？"
          tone="dark"
          visible={isExitConfirmOpen}
        />

        {/* Offscreen WebView Canvas 2D fallback (auto-used on older 2.9.6 APK without native view-shot) */}
        {canvasJob ? (
          <View pointerEvents="none" style={styles.hiddenCompositor}>
            <WebView
              javaScriptEnabled
              onMessage={(ev) => {
                void handleWebViewMessage(ev);
              }}
              originWhitelist={['*']}
              source={{ html: buildOffscreenCanvasHtml(canvasJob) }}
            />
          </View>
        ) : null}

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    backgroundColor: '#0A0B0E',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
    overflow: 'hidden',
  },
  backdropVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0C0D10',
  },
  nativeCaptureHost: {
    left: 0,
    position: 'absolute',
    top: 0,
    zIndex: -1,
  },
  topControlsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    left: 16,
    position: 'absolute',
    right: 14,
    zIndex: 25,
  },
  segmentPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    padding: 2,
  },
  segmentItem: {
    alignItems: 'center',
    borderRadius: 99,
    height: 24,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  segmentItemActive: {
    backgroundColor: '#F4F4F2',
  },
  segmentItemDisabled: {
    opacity: 0.34,
  },
  segmentText: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    includeFontPadding: false,
  },
  segmentTextActive: {
    color: '#121214',
  },
  closeIconBtn: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  topCenterPills: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  saveTopBtn: {
    alignItems: 'center',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    minWidth: 48,
    paddingHorizontal: 11,
  },
  saveTopBtnActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  saveTopBtnIdle: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  saveTopBtnText: {
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  saveTopBtnTextActive: {
    color: '#121214',
  },
  saveTopBtnTextIdle: {
    color: 'rgba(244, 244, 242, 0.42)',
  },
  fixedPreviewStage: {
    alignItems: 'center',
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 10,
  },
  bottomControlsHost: {
    alignItems: 'center',
    gap: 12,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 15,
  },
  floatingCardShadow: {
    elevation: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.44,
    shadowRadius: 24,
    zIndex: 10,
  },
  floatingCardNoElevation: {
    elevation: 0,
    zIndex: 10,
  },
  previewMatteContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFrame: {
    position: 'relative',
  },
  absBlock: {
    position: 'absolute',
  },
  absArtSlot: {
    overflow: 'hidden',
    position: 'absolute',
  },
  artSlotInnerClip: {
    height: '100%',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  absTextBlock: {
    includeFontPadding: false,
    position: 'absolute',
  },
  absSwatchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    position: 'absolute',
  },
  dualBackPanel: {
    justifyContent: 'space-between',
  },
  dualBackHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  dualBackEyebrow: {
    flex: 1,
    fontFamily: typography.family.numeric,
    includeFontPadding: false,
    letterSpacing: 0.7,
    paddingRight: 4,
  },
  dualBackBody: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  dualBackNote: {
    fontFamily: typography.family.sans,
    includeFontPadding: false,
  },
  dualBackFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dualBackSpec: {
    fontFamily: typography.family.numeric,
    includeFontPadding: false,
    letterSpacing: 0.4,
  },
  dualBackSwatches: {
    flexDirection: 'row',
  },
  dotsOrAspectSlot: {
    alignItems: 'center',
    gap: 10,
    justifyContent: 'center',
    minHeight: 58,
    zIndex: 15,
  },
  styleIndicatorRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    paddingTop: 2,
  },
  styleIndicatorDot: {
    backgroundColor: 'rgba(244, 244, 242, 0.28)',
    borderRadius: 99,
    height: 4,
    width: 4,
  },
  styleIndicatorDotActive: {
    backgroundColor: '#F4F4F2',
    width: 14,
  },
  subtleHintRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
  },
  subtleHintText: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.sans,
    fontSize: 10.5,
    includeFontPadding: false,
  },
  applyAllPaperPill: {
    borderColor: 'rgba(244, 244, 242, 0.24)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  applyAllPaperPillActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  applyAllPaperText: {
    color: 'rgba(244, 244, 242, 0.78)',
    fontFamily: typography.family.sans,
    fontSize: 10,
    includeFontPadding: false,
  },
  applyAllPaperTextActive: {
    color: '#121214',
    fontFamily: typography.family.sansMedium,
  },
  colorRailHost: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    paddingHorizontal: 20,
    width: '100%',
  },
  colorDotOuter: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 99,
    borderWidth: 1.4,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  colorDotOuterSelected: {
    borderColor: '#F4F4F2',
  },
  colorDotInner: {
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 14,
    width: 14,
  },
  iconActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 18,
    justifyContent: 'center',
    marginTop: 2,
    zIndex: 15,
  },
  circleIconBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 44,
    justifyContent: 'center',
    position: 'relative',
    width: 44,
  },
  circleIconBtnActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderColor: '#F4F4F2',
  },
  aspectDockBtn: {
    gap: 1,
    paddingTop: 1,
  },
  aspectDockLabel: {
    color: 'rgba(244, 244, 242, 0.85)',
    fontFamily: typography.family.numeric,
    fontSize: 8,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.2,
  },
  editActiveDot: {
    backgroundColor: '#F4F4F2',
    borderRadius: 99,
    height: 5,
    position: 'absolute',
    right: 8,
    top: 8,
    width: 5,
  },
  hiddenCompositor: {
    height: 1,
    left: -9999,
    opacity: 0.01,
    position: 'absolute',
    top: 0,
    width: 1,
  },
  pressed: {
    opacity: 0.72,
  },
});
