/**
 * Pure deterministic page-level operations for Zine books (zero React Native imports).
 * Keeps `ZineMonographReaderModal` lean and guarantees valid `pageNumber`, `volumeImageCount`,
 * `bookPaletteHexes`, and terminal `colophon-end` invariants across all mutations.
 */

import { composePageVisualSpec } from './zineCompositionSystem';
import { resolveSafeAspectRatio } from './zineCurationEngine';
import {
  aggregateBookPalette,
  resolveDefaultEditorialArchitectureForPage,
  type ZineBook,
  type ZineImageAsset,
  type ZinePage,
} from './zineLayoutEngine';

let customPageInsertSeq = 0;

function isCoverTemplate(template: ZinePage['template']): boolean {
  return template === 'colophon-cover' || template === 'cover-centered';
}

export function recomputeZineBookSummary(book: ZineBook): ZineBook {
  const uniqueImgs: ZineImageAsset[] = [];
  const seenIds = new Set<number>();
  let runningPlateStart = 1;
  const renumbered = book.pages.map((pg, idx) => {
    const isContentArtworkPage =
      pg.template !== 'colophon-end' && pg.template !== 'chapter-opener';
    if (isContentArtworkPage) {
      for (const img of pg.images) {
        if (!seenIds.has(img.id)) {
          seenIds.add(img.id);
          uniqueImgs.push(img);
        }
      }
    }
    let nextPlateLabel = pg.plateLabel;
    if (isContentArtworkPage && !isCoverTemplate(pg.template) && pg.images.length > 0) {
      const start = String(runningPlateStart).padStart(2, '0');
      const end = String(runningPlateStart + pg.images.length - 1).padStart(2, '0');
      nextPlateLabel = pg.images.length === 1 ? `PLATE ${start}` : `PLATE ${start}–${end}`;
      runningPlateStart += pg.images.length;
    }
    return {
      ...pg,
      pageNumber: idx + 1,
      plateLabel: nextPlateLabel,
    };
  });

  return {
    ...book,
    pages: renumbered,
    volumeImageCount: uniqueImgs.length,
    bookPaletteHexes: aggregateBookPalette(uniqueImgs, 6),
  };
}

/**
 * Maps every `image.id` present in the book to the sorted 1-based page numbers where it appears.
 * Used by the darkroom asset picker to display unobtrusive `P.XX` duplicate-awareness micro-badges.
 */
export function buildBookPageUsageByImageId(
  pages: ReadonlyArray<Pick<ZinePage, 'pageNumber' | 'template' | 'images'>>,
): Map<number, number[]> {
  const usage = new Map<number, number[]>();
  for (let i = 0; i < pages.length; i += 1) {
    const pg = pages[i];
    if (pg.template === 'colophon-end' || pg.template === 'chapter-opener') {
      continue;
    }
    const pageNum = pg.pageNumber || i + 1;
    const seenOnPage = new Set<number>();
    for (const img of pg.images) {
      if (seenOnPage.has(img.id)) continue;
      seenOnPage.add(img.id);
      const list = usage.get(img.id);
      if (list) {
        list.push(pageNum);
      } else {
        usage.set(img.id, [pageNum]);
      }
    }
  }
  return usage;
}

/**
 * Returns mutable page indices excluding fixed terminal `colophon-end` pages.
 */
function findLastContentPageIndex(pages: ReadonlyArray<ZinePage>): number {
  for (let i = pages.length - 1; i >= 0; i -= 1) {
    if (pages[i].template !== 'colophon-end') {
      return i;
    }
  }
  return -1;
}

/**
 * Safely moves a content page to `toIndex`, clamping strictly inside content bounds
 * so `colophon-end` always stays last.
 */
export function moveZinePage(book: ZineBook, fromIndex: number, toIndex: number): ZineBook {
  const pages = [...book.pages];
  if (fromIndex < 0 || fromIndex >= pages.length) return book;
  const moving = pages[fromIndex];
  if (moving.template === 'colophon-end') return book;
  const hasPinnedCover = pages.length > 0 && isCoverTemplate(pages[0].template);
  if (hasPinnedCover && fromIndex === 0) return book;

  const lastContentIdx = findLastContentPageIndex(pages);
  const firstMovableIdx = hasPinnedCover ? 1 : 0;
  if (lastContentIdx < firstMovableIdx + 1) return book;

  const safeTo = Math.max(firstMovableIdx, Math.min(lastContentIdx, toIndex));
  if (safeTo === fromIndex) return book;

  const [moved] = pages.splice(fromIndex, 1);
  pages.splice(safeTo, 0, moved);

  return recomputeZineBookSummary({ ...book, pages });
}

/**
 * Deletes an entire page while guaranteeing at least 1 image-bearing content page survives.
 */
export function deleteZinePage(book: ZineBook, pageIndex: number): ZineBook {
  if (pageIndex < 0 || pageIndex >= book.pages.length) return book;
  const target = book.pages[pageIndex];
  if (target.template === 'colophon-end') return book;

  const remainingContentWithImages = book.pages.filter(
    (pg, idx) =>
      idx !== pageIndex &&
      pg.template !== 'colophon-end' &&
      pg.template !== 'chapter-opener' &&
      pg.images.length > 0,
  );
  if (remainingContentWithImages.length === 0) {
    return book;
  }

  const nextPages = book.pages.filter((_pg, idx) => idx !== pageIndex);
  return recomputeZineBookSummary({ ...book, pages: nextPages });
}

/**
 * Promotes the primary artwork of `pageIndex` onto the book cover page (index 0 when cover exists),
 * keeping the rest of the book intact.
 */
export function promoteZinePageImageAsCover(book: ZineBook, pageIndex: number): ZineBook {
  if (pageIndex < 0 || pageIndex >= book.pages.length) return book;
  const sourcePage = book.pages[pageIndex];
  if (sourcePage.template === 'chapter-opener' || sourcePage.template === 'colophon-end') {
    return book;
  }
  const primary = sourcePage.images[0];
  if (!primary) return book;

  const coverIdx = book.pages.findIndex((pg) => isCoverTemplate(pg.template));
  if (coverIdx < 0 || coverIdx === pageIndex) return book;

  const coverPage = book.pages[coverIdx];
  const nextPages = [...book.pages];
  nextPages[coverIdx] = {
    ...coverPage,
    images: [primary],
    accentHexes: aggregateBookPalette([primary], 5),
  };

  return recomputeZineBookSummary({ ...book, pages: nextPages });
}

/**
 * Inserts a new standalone single-image exhibition spread right after `afterIndex`
 * (before `colophon-end` if `afterIndex` pointed to the end colophon).
 */
export function insertZinePageAfter(
  book: ZineBook,
  afterIndex: number,
  image: ZineImageAsset,
  nonce = Date.now(),
): { book: ZineBook; insertedIndex: number } {
  const lastContentIdx = findLastContentPageIndex(book.pages);
  const hasPinnedCover = book.pages.length > 0 && isCoverTemplate(book.pages[0].template);
  const minInsertAt = hasPinnedCover ? 1 : 0;
  const insertAt = Math.max(
    minInsertAt,
    Math.min(lastContentIdx + 1, afterIndex + 1),
  );
  const pageNumber = insertAt + 1;
  const primaryAspect = resolveSafeAspectRatio(image.width, image.height);
  customPageInsertSeq += 1;
  const draftPage: ZinePage = {
    pageId: `zine-custom-${image.id}-${nonce}-${customPageInsertSeq}`,
    pageNumber,
    template: 'optical-mat-solo',
    images: [image],
    bspTopology: 'solo',
    plateLabel: `PLATE ${String(pageNumber).padStart(2, '0')}`,
    accentHexes: aggregateBookPalette([image], 5),
    composition: composePageVisualSpec({
      editionId: book.editionId,
      template: 'optical-mat-solo',
      pageIndex: insertAt,
      primaryAspect,
      imageCount: 1,
      seed: image.id * 31 + nonce % 997,
      variantIndex: 0,
    }),
  };
  draftPage.editorialArchitecture = resolveDefaultEditorialArchitectureForPage(draftPage);

  const nextPages = [...book.pages];
  nextPages.splice(insertAt, 0, draftPage);
  return {
    book: recomputeZineBookSummary({ ...book, pages: nextPages }),
    insertedIndex: insertAt,
  };
}
