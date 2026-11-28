/**
 * documentExport.ts — 文档导出工具函数
 *
 * 将阅读器中已解析的文档内容写入临时文件后，通过系统分享面板导出。
 * 支持 Markdown/TXT（UTF-8 文本）及 DOCX/PDF（二进制 Uint8Array/本地存储文件）。
 */

import { Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { safeShareFileAsync } from '../../services/export/exportDocumentService';

export interface DocumentExportTarget {
  uri?: string;
  title?: string;
  content?: string | Uint8Array;
  extension?: string;
  mimeType?: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}

const SHARE_TEMP_ROOT_DIR = `${FileSystem.cacheDirectory ?? ''}pixory_share/`;
const SHARE_TEMP_RETENTION_MS = 24 * 60 * 60 * 1000;

function resolveSafeExportExtension(doc: DocumentExportTarget): string {
  const explicitExt = doc.extension?.replace(/^\./, '').split(/[?#]/)[0]?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9]{1,16}$/.test(explicitExt)) {
    return explicitExt;
  }
  const rawTitleExt = doc.title?.includes('.') ? doc.title.split('.').pop() : undefined;
  const cleanTitleExt = rawTitleExt?.split(/[?#]/)[0]?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9]{1,16}$/.test(cleanTitleExt)) {
    return cleanTitleExt;
  }
  const cleanUri = doc.uri ? doc.uri.split(/[?#]/)[0] : '';
  const rawUriExt = cleanUri.includes('.') ? cleanUri.split('.').pop() : undefined;
  const cleanUriExt = rawUriExt?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9]{1,16}$/.test(cleanUriExt)) {
    return cleanUriExt;
  }
  return 'txt';
}

async function cleanupStaleShareTempDirs(): Promise<void> {
  if (!FileSystem.cacheDirectory) {
    return;
  }
  try {
    const info = await FileSystem.getInfoAsync(SHARE_TEMP_ROOT_DIR);
    if (!info.exists || !info.isDirectory) {
      return;
    }
    const entries = await FileSystem.readDirectoryAsync(SHARE_TEMP_ROOT_DIR);
    const cutoffMs = Date.now() - SHARE_TEMP_RETENTION_MS;
    await Promise.allSettled(
      entries.map(async (entry) => {
        if (!/^\d+$/.test(entry)) {
          return;
        }
        const entryUri = `${SHARE_TEMP_ROOT_DIR}${entry}/`;
        const entryInfo = await FileSystem.getInfoAsync(entryUri);
        const mtimeMs = entryInfo.exists && entryInfo.modificationTime ? entryInfo.modificationTime * 1000 : Number(entry);
        if (mtimeMs < cutoffMs) {
          await FileSystem.deleteAsync(entryUri, { idempotent: true });
        }
      }),
    );
  } catch {
    // Non-blocking cleanup for transient share cache folders.
  }
}

/**
 * 导出文档到系统分享面板。
 * 零拷贝优先：若存在本地物理文件 (doc.uri)，优先原生直接复制流转，保持 100% 原版样式且零内存开销；
 * 规范命名：保留纯净原始文件名（如 第十四章.docx），杜绝携带随机哈希后缀。
 */
export async function exportDocumentToShare(doc: DocumentExportTarget): Promise<void> {
  const title = doc.title || '文档';
  const ext = resolveSafeExportExtension(doc);

  try {
    const cleanBaseTitle = title.replace(/\.[a-zA-Z0-9]+$/, '');
    const safeName = cleanBaseTitle.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_') || 'document';
    const shareFolder = `${FileSystem.cacheDirectory}pixory_share/${Date.now()}/`;
    await cleanupStaleShareTempDirs();
    await FileSystem.makeDirectoryAsync(shareFolder, { intermediates: true }).catch(() => {});
    const tempPath = `${shareFolder}${safeName}.${ext}`;

    let fileWritten = false;

    // 1. 优先原件零拷贝直通 (Zero-Copy): 若存在已落盘的本地文件且真实存在，直接原生拷贝，保持 100% 格式且不吃 JS 内存
    if (doc.uri) {
      try {
        const info = await FileSystem.getInfoAsync(doc.uri);
        if (info.exists && !info.isDirectory) {
          await FileSystem.copyAsync({ from: doc.uri, to: tempPath });
          fileWritten = true;
        }
      } catch {}
    }

    // 2. 内存二进制 Uint8Array 导出
    if (!fileWritten && doc.content instanceof Uint8Array) {
      const base64 = bytesToBase64(doc.content);
      await FileSystem.writeAsStringAsync(tempPath, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      fileWritten = true;
    }

    // 3. 内存字符串导出 (若为 docx Markdown，实时编译为标准 ECMA-376 OOXML)
    const isRealContent =
      typeof doc.content === 'string' &&
      doc.content.trim().length > 0 &&
      doc.content.trim() !== title.trim() &&
      doc.content.trim() !== (doc.uri || '').trim();

    if (!fileWritten && isRealContent && typeof doc.content === 'string') {
      if (ext === 'docx' && !doc.content.startsWith('PK')) {
        try {
          const { compileMarkdownToDocx } = await import('../../services/sandbox/docx/docxCompiler');
          const docxBytes = await compileMarkdownToDocx(doc.content, title);
          const base64 = bytesToBase64(docxBytes);
          await FileSystem.writeAsStringAsync(tempPath, base64, {
            encoding: FileSystem.EncodingType.Base64,
          });
          fileWritten = true;
        } catch {
          await FileSystem.writeAsStringAsync(tempPath, doc.content, {
            encoding: FileSystem.EncodingType.UTF8,
          });
          fileWritten = true;
        }
      } else {
        await FileSystem.writeAsStringAsync(tempPath, doc.content, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        fileWritten = true;
      }
    }

    if (!fileWritten) {
      const fallbackText = isRealContent && typeof doc.content === 'string' ? `《${title}》\n\n${doc.content}` : `文档: ${title}`;
      await Share.share({ title, message: fallbackText });
      return;
    }

    // 1. 优先调用 safeShareFileAsync 分享真实文件实体（携带 Android Intent.EXTRA_STREAM）
    // 内置安全探针保护，严禁直接裸调原生分享模块，彻底阻断旧底包/OTA 环境下的闪退
    let mimeType = doc.mimeType || 'text/plain';
    if (!doc.mimeType) {
      if (ext === 'docx') mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      else if (ext === 'pdf') mimeType = 'application/pdf';
      else if (ext === 'md') mimeType = 'text/markdown';
      else if (ext === 'html' || ext === 'htm') mimeType = 'text/html';
      else if (ext === 'svg') mimeType = 'image/svg+xml';
      else if (ext === 'json') mimeType = 'application/json';
      else if (ext === 'csv') mimeType = 'text/csv';
    }

    const shared = await safeShareFileAsync(tempPath, {
      mimeType,
      dialogTitle: title,
      UTI: ext === 'docx'
        ? 'org.openxmlformats.wordprocessingml.document'
        : ext === 'pdf'
          ? 'com.adobe.pdf'
          : ext === 'html' || ext === 'htm'
            ? 'public.html'
            : ext === 'svg'
              ? 'public.svg-image'
              : 'public.plain-text',
    });
    if (shared) {
      return;
    }

    // 2. 兜底回退：若在纯文本分享模式下，必须传递完整文档正文，绝不让分享内容缩水成单行文件名！
    const fullMessage =
      typeof doc.content === 'string' && doc.content.length < 50000
        ? `《${title}》\n\n${doc.content}`
        : `文档: ${title}`;

    await Share.share({ title, message: fullMessage, url: tempPath });
  } catch (err) {
    // 终极保护：文件系统极端异常时保证调用方不崩溃
    const fallbackText = typeof doc.content === 'string' ? `《${title}》\n\n${doc.content}` : `文档: ${title}`;
    await Share.share({ title, message: fallbackText }).catch(() => {});
  }
}
