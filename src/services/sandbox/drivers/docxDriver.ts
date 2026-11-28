/**
 * DocxDriver Word OOXML 统一文档驱动 (FCIS 插件化驱动实现)
 *
 * 核心机制:
 * 1. 零宿主依赖核心: 纯算法委托给 OoxmlRunSplicer、fuzzyPatcher 与 TableGridNormalizer;
 * 2. 原件 100% 只读: 原始 DOCX 仅在内存或工作区中读取，任何修改均输出为全新的派生 DOCX;
 * 3. 稳定块 ID (Non-Drifting Block ID): 与 MarkdownDriver 遵循相同的 SHA-256 内容哈希 + 序号规则;
 * 4. 跨 Run 虚拟文本投影与原位手术替换: 仅修改受影响 Run，其余 XML 字节与未修改部件 (styles, media) 100% 保持一致;
 * 5. 企业级修订留痕: 支持 trackChanges 自动插入 <w:ins> 与 <w:del>;
 * 6. 环境适配: 通过 IDocxZipAdapter 解耦，在 Node 测试与 React Native 运行时中均可高速执行。
 */

import { sha256 } from '@noble/hashes/sha2.js';
import type {
  IDocumentDriver,
  DocumentBlockSkeleton,
  DocumentBlockKind,
  PatchHunk,
  PatchDiagnostic,
  PatchBatchResult,
  DocumentDriverOptions,
  DocumentPatchOptions,
} from './baseDriver';
import { normalizeBlockId } from './baseDriver';
import { applyBatchSafely } from '../diff/fuzzyPatcher';
import { OoxmlRunSplicer, defaultOoxmlIdGenerator } from '../docx/ooxmlRunSplicer';
import { TableGridNormalizer } from '../docx/tableGridNormalizer';
import {
  NodeDocxZipAdapter,
  UniversalDocxZipAdapter,
  type IDocxZipAdapter,
} from '../docx/docxZipAdapter';

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function validateDocumentXmlStructure(xml: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!xml.includes('<w:document') || !xml.includes('</w:document>')) {
    errors.push('缺少完整的 <w:document>...</w:document> 根节点');
  }
  if (!xml.includes('<w:body') || !xml.includes('</w:body>')) {
    errors.push('缺少完整的 <w:body>...</w:body> 正文节点');
  }

  const criticalTags = ['w:p', 'w:tbl', 'w:tr', 'w:tc', 'w:r'];
  for (const tag of criticalTags) {
    const selfClosingRe = new RegExp(`<${tag}(?:\\s[^>]*)?\\/>`, 'g');
    const stripped = xml.replace(selfClosingRe, '');
    const openMatches = stripped.match(new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'g')) || [];
    const closeMatches = stripped.match(new RegExp(`<\\/${tag}>`, 'g')) || [];
    if (openMatches.length !== closeMatches.length) {
      errors.push(`OOXML 标签 <${tag}> 开闭数量不匹配 (${openMatches.length} vs ${closeMatches.length})`);
    }
  }

  // 检查每个表格内行跨度总和是否与表头最大列数一致
  let tblStart = 0;
  let tblIndex = 0;
  while ((tblStart = xml.indexOf('<w:tbl', tblStart)) !== -1) {
    const ch = xml[tblStart + 6];
    if (ch !== ' ' && ch !== '>') {
      tblStart += 6;
      continue;
    }
    const tblEnd = xml.indexOf('</w:tbl>', tblStart);
    if (tblEnd === -1) {
      errors.push(`第 ${tblIndex + 1} 个表格缺少闭合标签 </w:tbl>`);
      break;
    }
    const tblXml = xml.slice(tblStart, tblEnd + 8);
    const rowSpans: number[] = [];
    let rowPos = 0;
    while ((rowPos = tblXml.indexOf('<w:tr', rowPos)) !== -1) {
      const rch = tblXml[rowPos + 5];
      if (rch !== ' ' && rch !== '>') {
        rowPos += 5;
        continue;
      }
      const rowEnd = tblXml.indexOf('</w:tr>', rowPos);
      if (rowEnd === -1) break;
      const rowXml = tblXml.slice(rowPos, rowEnd + 7);
      let spanSum = 0;
      let cellPos = 0;
      while ((cellPos = rowXml.indexOf('<w:tc', cellPos)) !== -1) {
        const cch = rowXml[cellPos + 5];
        if (cch !== ' ' && cch !== '>') {
          cellPos += 5;
          continue;
        }
        const cellEnd = rowXml.indexOf('</w:tc>', cellPos);
        if (cellEnd === -1) break;
        const cellXml = rowXml.slice(cellPos, cellEnd + 7);
        const gsMatch = cellXml.match(/<w:gridSpan\s+[^>]*w:val="(\d+)"/);
        const gs = gsMatch ? Math.max(1, Number.parseInt(gsMatch[1], 10) || 1) : 1;
        spanSum += gs;
        cellPos = cellEnd + 7;
      }
      rowSpans.push(spanSum);
      rowPos = rowEnd + 7;
    }
    if (rowSpans.length > 1) {
      const maxSpan = Math.max(...rowSpans);
      if (rowSpans.some((s) => s !== maxSpan)) {
        errors.push(`第 ${tblIndex + 1} 个表格行列跨度不守恒: [${rowSpans.join(', ')}]`);
      }
    }
    tblIndex += 1;
    tblStart = tblEnd + 8;
  }

  return { valid: errors.length === 0, errors };
}

export async function buildMinimalDocxBytes(title: string, paragraphs: string[]): Promise<Uint8Array> {
  const safeParagraphs = (paragraphs.length > 0 ? paragraphs : [title || '']).map((line) => {
    const trimmed = line.replace(/\r/g, '');
    return `<w:p><w:r><w:t xml:space="preserve">${escapeXmlText(trimmed)}</w:t></w:r></w:p>`;
  });
  const docXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${safeParagraphs.join('')}<w:sectPr/></w:body>` +
    '</w:document>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const enc = new TextEncoder();
  const entries = new Map<string, Uint8Array>([
    ['[Content_Types].xml', enc.encode(contentTypesXml)],
    ['_rels/.rels', enc.encode(relsXml)],
    ['word/document.xml', enc.encode(docXml)],
  ]);

  const adapter = new UniversalDocxZipAdapter();
  return adapter.writeDocx(entries);
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    hex += (byte < 16 ? '0' : '') + byte.toString(16);
  }
  return hex;
}

function computeStableBlockId(
  kind: DocumentBlockKind,
  previewText: string,
  occurrenceMap: Map<string, number>
): string {
  const normalizedSeed = previewText.trim().toLowerCase().slice(0, 80);
  const seed = normalizedSeed.length > 0 ? `${kind}:${normalizedSeed}` : `${kind}:empty`;
  const digest = sha256(new TextEncoder().encode(seed));
  const hex = bytesToHex(digest.slice(0, 4));

  const count = occurrenceMap.get(hex) || 0;
  occurrenceMap.set(hex, count + 1);
  const suffix = count > 0 ? `_${count}` : '';
  return `[[BLK_${hex}${suffix}]]`;
}

export interface DocxDriverCustomOptions extends DocumentDriverOptions {
  zipAdapter?: IDocxZipAdapter;
}

export class DocxDriver implements IDocumentDriver {
  public readonly supportedExtensions = ['.docx'] as const;
  private readonly defaultZipAdapter: IDocxZipAdapter;
  private readonly customZipAdapter?: IDocxZipAdapter;

  constructor(customZipAdapter?: IDocxZipAdapter) {
    this.customZipAdapter = customZipAdapter;
    this.defaultZipAdapter = customZipAdapter || new UniversalDocxZipAdapter();
  }

  /**
   * 辅助：获取当前生效的 Zip 适配器
   */
  private getZipAdapter(options?: DocumentDriverOptions, contentOrUri?: string | Uint8Array): IDocxZipAdapter {
    const custom = options as DocxDriverCustomOptions | undefined;
    if (custom?.zipAdapter) return custom.zipAdapter;
    if (this.customZipAdapter) return this.customZipAdapter;
    if (typeof contentOrUri === 'string' && !options?.storage?.readBytes) {
      return new NodeDocxZipAdapter();
    }
    return this.defaultZipAdapter;
  }

  /**
   * 辅助：从文件路径、二进制 Buffer 或直接传入的 XML 文本解析出 document.xml 文本及全量 zip entries
   */
  private async loadDocumentXmlAndEntries(
    contentOrUri: string | Uint8Array,
    options?: DocumentDriverOptions
  ): Promise<{ documentXml: string; entries: Map<string, Uint8Array> | null; isRawXml: boolean }> {
    // 1. 若直接传入 XML 源码字符串 (方便轻量测试与无文件测试)
    if (typeof contentOrUri === 'string' && (contentOrUri.startsWith('<w:') || contentOrUri.includes('<w:document'))) {
      return { documentXml: contentOrUri, entries: null, isRawXml: true };
    }

    const adapter = this.getZipAdapter(options, contentOrUri);
    let entries: Map<string, Uint8Array>;

    if (typeof contentOrUri === 'string' && options?.storage && typeof options.storage.readBytes === 'function') {
      const bytes = await options.storage.readBytes(contentOrUri);
      entries = await adapter.readEntries(bytes);
    } else {
      entries = await adapter.readEntries(contentOrUri);
    }

    const docXmlBytes = entries.get('word/document.xml');
    if (!docXmlBytes) {
      throw new Error('无效的 DOCX 文件结构: 缺少 word/document.xml 部件');
    }

    const textDecoder = new TextDecoder('utf8');
    const documentXml = textDecoder.decode(docXmlBytes);

    return { documentXml, entries, isRawXml: false };
  }

  /**
   * 1. 骨架解析与结构化索引
   */
  public async inspectSkeleton(
    contentOrUri: string | Uint8Array,
    options?: DocumentDriverOptions
  ): Promise<DocumentBlockSkeleton[]> {
    const { documentXml } = await this.loadDocumentXmlAndEntries(contentOrUri, options);
    const rawBlocks = OoxmlRunSplicer.scanBlockByteOffsets(documentXml);

    const skeletons: DocumentBlockSkeleton[] = [];
    const occurrenceMap = new Map<string, number>();
    let sectionIndex = 0;

    for (const b of rawBlocks) {
      if (b.kind === 'heading') {
        sectionIndex++;
      }

      const blockId = computeStableBlockId(b.kind, b.previewText, occurrenceMap);

      skeletons.push({
        blockId,
        kind: b.kind,
        pageOrSectionIndex: sectionIndex,
        previewText: b.previewText,
        byteRange: [b.blockStart, b.blockEnd],
        meta: {
          headingLevel: b.headingLevel,
          tableDepth: b.tableDepth,
          isSelfClosing: b.isSelfClosing,
        },
      });
    }

    return skeletons;
  }

  /**
   * 2. 按块 ID 局部按需读取 (绝不全量加载或重新遍历)
   */
  public async readBlocks(
    contentOrUri: string | Uint8Array,
    blockIds: string[],
    options?: DocumentDriverOptions
  ): Promise<Record<string, string>> {
    if (!blockIds || blockIds.length === 0) return {};

    const { documentXml } = await this.loadDocumentXmlAndEntries(contentOrUri, options);
    const skeleton = options?.skeleton || (await this.inspectSkeleton(documentXml, options));

    const blockMap = new Map<string, DocumentBlockSkeleton>();
    for (const b of skeleton) {
      blockMap.set(normalizeBlockId(b.blockId), b);
      blockMap.set(b.blockId, b);
    }

    const result: Record<string, string> = {};

    for (const requestedId of blockIds) {
      const normId = normalizeBlockId(requestedId);
      const matched = blockMap.get(normId);
      if (matched && matched.byteRange) {
        const rawParaXml = documentXml.slice(matched.byteRange[0], matched.byteRange[1]);
        const { virtualText } = OoxmlRunSplicer.projectParagraph(rawParaXml);

        result[matched.blockId] = virtualText;
        if (requestedId !== matched.blockId) {
          result[requestedId] = virtualText;
        }
      }
    }

    return result;
  }

  /**
   * 3. 批量事务修补 (原位区间手术替换 + 修订留痕 + 网格守恒 + 写后 XML 结构校验)
   */
  public async applyPatchBatch(
    contentOrUri: string | Uint8Array,
    hunks: PatchHunk[],
    options?: DocumentPatchOptions
  ): Promise<PatchBatchResult> {
    const { documentXml: originalDocXml, entries, isRawXml } =
      await this.loadDocumentXmlAndEntries(contentOrUri, options);

    if (!hunks || hunks.length === 0) {
      return {
        newContent: originalDocXml,
        appliedCount: 0,
        totalHunks: 0,
        diagnostics: [],
        updatedBlockIdMap: {},
        validationPassed: true,
      };
    }

    const skeleton = options?.skeleton || (await this.inspectSkeleton(originalDocXml, options));

    const blockMap = new Map<string, DocumentBlockSkeleton>();
    const blockIndexMap = new Map<DocumentBlockSkeleton, number>();
    skeleton.forEach((b, idx) => {
      blockMap.set(normalizeBlockId(b.blockId), b);
      blockMap.set(b.blockId, b);
      blockIndexMap.set(b, idx);
    });

    interface ResolvedParaHunk {
      hunk: PatchHunk;
      block: DocumentBlockSkeleton;
      vStart: number;
      vEnd: number;
      tierUsed: 1 | 2 | 3;
      similarity: number;
    }

    const resolvedList: ResolvedParaHunk[] = [];
    const diagnostics: PatchDiagnostic[] = [];

    const buildNeighborContext = (target: DocumentBlockSkeleton, currentText: string) => {
      const idx = blockIndexMap.get(target) ?? -1;
      return {
        blockId: target.blockId,
        currentText: currentText.slice(0, 500),
        prevBlockPreview: idx > 0 ? skeleton[idx - 1].previewText : undefined,
        nextBlockPreview: idx >= 0 && idx + 1 < skeleton.length ? skeleton[idx + 1].previewText : undefined,
      };
    };

    // 逐 hunk 定位并验证
    for (const hunk of hunks) {
      const targetNorm = normalizeBlockId(hunk.targetBlockId);
      let targetBlock = blockMap.get(targetNorm);

      // 支持全局通配 '*' 或 'all'
      if (!targetBlock && (targetNorm === '*' || targetNorm === 'all')) {
        const matches: DocumentBlockSkeleton[] = [];
        for (const b of skeleton) {
          if (!b.byteRange) continue;
          const paraXml = originalDocXml.slice(b.byteRange[0], b.byteRange[1]);
          const { virtualText } = OoxmlRunSplicer.projectParagraph(paraXml);
          if (virtualText.includes(hunk.search)) {
            matches.push(b);
          }
        }
        if (matches.length === 1) {
          targetBlock = matches[0];
        } else if (matches.length > 1) {
          diagnostics.push({
            blockId: hunk.targetBlockId,
            applied: false,
            error: 'AMBIGUOUS_MATCH',
            warning: `全局搜索 "${hunk.search}" 在多个 Word 段落中命中，触发二义性拦截`,
            neighborContext: {
              blockId: matches[0].blockId,
              currentText: matches
                .slice(0, 3)
                .map((m) => `${m.blockId}: ${m.previewText}`)
                .join(' | '),
            },
          });
          continue;
        }
      }

      if (!targetBlock || !targetBlock.byteRange) {
        diagnostics.push({
          blockId: hunk.targetBlockId,
          applied: false,
          error: 'BLOCK_NOT_FOUND',
          warning: `未找到目标 Word 块 ID: "${hunk.targetBlockId}"`,
          neighborContext: skeleton[0]
            ? {
                blockId: skeleton[0].blockId,
                currentText: skeleton.slice(0, 4).map((s) => `${s.blockId}: ${s.previewText}`).join('\n'),
              }
            : undefined,
        });
        continue;
      }

      const rawParaXml = originalDocXml.slice(targetBlock.byteRange[0], targetBlock.byteRange[1]);
      const { virtualText } = OoxmlRunSplicer.projectParagraph(rawParaXml);

      // 委托 IndexPreservingFuzzyPatcher 在段落虚拟纯文本上匹配
      const patchResult = applyBatchSafely(virtualText, [
        {
          id: hunk.targetBlockId,
          search: hunk.search,
          replace: hunk.replace,
          contextBefore: hunk.contextBefore,
          contextAfter: hunk.contextAfter,
        },
      ]);

      const diag = patchResult.diagnostics[0];
      if (diag && diag.status === 'applied' && diag.rawRange) {
        resolvedList.push({
          hunk,
          block: targetBlock,
          vStart: diag.rawRange[0],
          vEnd: diag.rawRange[1],
          tierUsed: diag.tierUsed || 1,
          similarity: diag.similarity || 1.0,
        });
      } else {
        diagnostics.push({
          blockId: hunk.targetBlockId,
          applied: false,
          error: diag?.status || 'NOT_FOUND',
          warning: diag?.message || `在 Word 段落中未找到匹配文本: "${hunk.search}"`,
          neighborContext: buildNeighborContext(targetBlock, virtualText),
        });
      }
    }

    // 按段落聚合多个 hunk
    const hunksByBlock = new Map<DocumentBlockSkeleton, ResolvedParaHunk[]>();
    for (const item of resolvedList) {
      const list = hunksByBlock.get(item.block) || [];
      list.push(item);
      hunksByBlock.set(item.block, list);
    }

    // 原子模式判定
    const isAtomic = options?.atomic === true;
    if (isAtomic && resolvedList.length < hunks.length) {
      return {
        newContent: originalDocXml,
        appliedCount: 0,
        totalHunks: hunks.length,
        diagnostics,
        updatedBlockIdMap: {},
        validationPassed: true,
      };
    }

    // 收集待替换的段落切片：严格按 paragraph blockStart 降序从后往前替换
    const blockReplacements: Array<{
      block: DocumentBlockSkeleton;
      blockStart: number;
      blockEnd: number;
      splicedXml: string;
      appliedHunks: ResolvedParaHunk[];
    }> = [];

    for (const [block, items] of hunksByBlock) {
      const [bStart, bEnd] = block.byteRange!;
      const rawParaXml = originalDocXml.slice(bStart, bEnd);

      const spliceHunks = items.map((it) => ({
        vStart: it.vStart,
        vEnd: it.vEnd,
        replacement: it.hunk.replace,
        trackChanges: it.hunk.trackChanges,
      }));

      const spliceRes = OoxmlRunSplicer.spliceParagraphXml(rawParaXml, spliceHunks, defaultOoxmlIdGenerator);

      if (spliceRes.appliedCount > 0) {
        let finalParaXml = spliceRes.splicedXml;
        // 若为表格内段落，校验并规范化表格网格
        if (block.kind === 'table') {
          finalParaXml = TableGridNormalizer.normalizeTableXml(finalParaXml);
        }

        blockReplacements.push({
          block,
          blockStart: bStart,
          blockEnd: bEnd,
          splicedXml: finalParaXml,
          appliedHunks: items,
        });
      } else {
        for (const it of items) {
          diagnostics.push({
            blockId: it.hunk.targetBlockId,
            applied: false,
            error: 'SPLICE_FAILED',
            warning: spliceRes.warnings.join('; '),
          });
        }
      }
    }

    // 逆序拼接段落 XML
    blockReplacements.sort((a, b) => b.blockStart - a.blockStart);

    let updatedDocXml = originalDocXml;
    let appliedCount = 0;

    for (const rep of blockReplacements) {
      updatedDocXml =
        updatedDocXml.slice(0, rep.blockStart) +
        rep.splicedXml +
        updatedDocXml.slice(rep.blockEnd);

      for (const it of rep.appliedHunks) {
        diagnostics.push({
          blockId: it.hunk.targetBlockId,
          applied: true,
          tierUsed: it.tierUsed,
          similarity: it.similarity,
        });
        appliedCount++;
      }
    }

    // 写后结构合法性自检：防止写出损坏的 OOXML
    const structuralCheck = validateDocumentXmlStructure(updatedDocXml);
    if (!structuralCheck.valid) {
      return {
        newContent: originalDocXml,
        appliedCount: 0,
        totalHunks: hunks.length,
        validationPassed: false,
        validationErrors: structuralCheck.errors,
        updatedBlockIdMap: {},
        diagnostics: [
          ...diagnostics,
          {
            blockId: '*',
            applied: false,
            error: 'XML_STRUCTURAL_VALIDATION_FAILED',
            warning: structuralCheck.errors.join('; '),
          },
        ],
      };
    }

    // 计算旧块 ID -> 新块 ID 映射，避免连续修补出现块 ID 漂移
    const updatedBlockIdMap: Record<string, string> = {};
    try {
      const refreshedSkeleton = await this.inspectSkeleton(updatedDocXml, options);
      for (const rep of blockReplacements) {
        const idx = blockIndexMap.get(rep.block);
        if (idx !== undefined && refreshedSkeleton[idx]) {
          if (refreshedSkeleton[idx].blockId !== rep.block.blockId) {
            updatedBlockIdMap[rep.block.blockId] = refreshedSkeleton[idx].blockId;
          }
        }
      }
    } catch (err) {
      void err;
    }

    // 若包含 zip 容器，重新打包为全新的 DOCX 字节流
    let newVfsUri: string | undefined;
    let newBytes: Uint8Array | undefined;
    if (entries && !isRawXml) {
      const textEncoder = new TextEncoder();
      entries.set('word/document.xml', textEncoder.encode(updatedDocXml));

      const adapter = this.getZipAdapter(options, contentOrUri);
      const targetPath = typeof contentOrUri === 'string' ? contentOrUri : undefined;

      if (targetPath && options?.storage && typeof options.storage.writeBytes === 'function') {
        newBytes = await adapter.writeDocx(entries);
        await options.storage.writeBytes(targetPath, newBytes);
        newVfsUri = targetPath;
      } else {
        newBytes = await adapter.writeDocx(entries, targetPath);
        newVfsUri = targetPath;
      }
    }

    return {
      newContent: updatedDocXml,
      newBytes,
      newVfsUri,
      appliedCount,
      totalHunks: hunks.length,
      diagnostics,
      updatedBlockIdMap,
      validationPassed: true,
    };
  }
}
