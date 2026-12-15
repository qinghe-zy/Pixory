import { Platform, Share } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as Updates from 'expo-updates';

import {
  safeShareFileAsync,
  saveExportedDocumentToLocalSaf,
} from '../services/export/exportDocumentService';

export interface CrashReportMetadata {
  occurredAtIso: string;
  occurredAtDisplay: string;
  appVersion: string;
  runtimeVersion: string;
  updateChannel: string;
  updateId: string;
  platform: string;
  platformVersion: string;
}

export interface CrashReportInput {
  errorName?: string | null;
  errorMessage?: string | null;
  errorStack?: string | null;
  componentStack?: string | null;
  occurredAt?: Date;
  metadataOverrides?: Partial<CrashReportMetadata>;
}

export interface CrashReportDocument {
  fileName: string;
  mimeType: 'text/markdown';
  occurredAtIso: string;
  occurredAtDisplay: string;
  errorName: string;
  summaryMessage: string;
  markdownContent: string;
}

const CRASH_REPORT_CACHE_DIR_NAME = 'pixory_crash_reports';
const MAX_CACHED_CRASH_REPORTS = 10;
const MAX_DIAGNOSTIC_SECTION_CHARS = 120_000;

const BEARER_TOKEN_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SK_KEY_PATTERN = /\bsk-[A-Za-z0-9_-]{8,}\b/g;
const KEY_VALUE_SECRET_PATTERN =
  /\b(api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|secret|password)\s*([:=])\s*([^\s"',;}\]]+)/gi;
const DATA_BASE64_PATTERN = /data:[A-Za-z0-9/+.-]+;base64,[A-Za-z0-9+/=\s]{32,}/gi;
const PERSONAL_PATH_PATTERN = /file:\/\/\/[^\s'")]+?\/personal\/[^\s'")]+/gi;

function padTwo(num: number): string {
  return String(num).padStart(2, '0');
}

export function formatCrashTimestampDisplay(date: Date): string {
  const year = date.getFullYear();
  const month = padTwo(date.getMonth() + 1);
  const day = padTwo(date.getDate());
  const hours = padTwo(date.getHours());
  const minutes = padTwo(date.getMinutes());
  const seconds = padTwo(date.getSeconds());
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

export function buildCrashReportFileName(date: Date): string {
  const year = date.getFullYear();
  const month = padTwo(date.getMonth() + 1);
  const day = padTwo(date.getDate());
  const hours = padTwo(date.getHours());
  const minutes = padTwo(date.getMinutes());
  const seconds = padTwo(date.getSeconds());
  return `Pixory_Crash_${year}${month}${day}_${hours}${minutes}${seconds}.md`;
}

/**
 * 脱敏与长度熔断：过滤潜在密钥、Base64 载荷与隐私空间物理路径，同时完整保留代码堆栈帧与行号
 */
export function sanitizeCrashDiagnosticText(
  raw: string | null | undefined,
  maxChars: number = MAX_DIAGNOSTIC_SECTION_CHARS
): string {
  if (!raw) {
    return '';
  }

  const redacted = String(raw)
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [REDACTED]')
    .replace(SK_KEY_PATTERN, '[REDACTED_API_KEY]')
    .replace(KEY_VALUE_SECRET_PATTERN, '$1$2[REDACTED]')
    .replace(DATA_BASE64_PATTERN, 'data:[REDACTED_BASE64]')
    .replace(PERSONAL_PATH_PATTERN, 'file:///[PERSONAL_SPACE_PATH_REDACTED]')
    .trim();

  if (redacted.length <= maxChars) {
    return redacted;
  }

  return `${redacted.slice(0, maxChars)}\n... [内容过长已截断，原始长度 ${redacted.length} 字符]`;
}

export function normalizeThrownError(error: unknown): {
  errorName: string;
  errorMessage: string;
  errorStack: string;
} {
  if (error instanceof Error) {
    return {
      errorName: error.name || 'Error',
      errorMessage: error.message || '未知运行异常',
      errorStack: error.stack || '',
    };
  }

  if (typeof error === 'string') {
    return {
      errorName: 'ThrownString',
      errorMessage: error || '未知字符串异常',
      errorStack: '',
    };
  }

  if (error && typeof error === 'object') {
    const candidate = error as Record<string, unknown>;
    const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : 'ThrownObject';
    const message =
      typeof candidate.message === 'string' && candidate.message.trim()
        ? candidate.message.trim()
        : safeStringifyUnknown(error);
    const stack = typeof candidate.stack === 'string' ? candidate.stack : '';
    return {
      errorName: name,
      errorMessage: message,
      errorStack: stack,
    };
  }

  return {
    errorName: 'UnknownError',
    errorMessage: error === undefined ? '未捕获的空异常 (undefined)' : String(error),
    errorStack: '',
  };
}

function safeStringifyUnknown(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '无法序列化的异常对象';
  }
}

export function collectSafeRuntimeMetadata(occurredAt: Date = new Date()): CrashReportMetadata {
  let appVersion = 'unknown';
  let runtimeVersion = 'unknown';
  let updateChannel = 'default';
  let updateId = 'embedded';

  try {
    appVersion = Constants.expoConfig?.version || 'unknown';
  } catch {
    appVersion = 'unknown';
  }

  try {
    if (typeof Updates.runtimeVersion === 'string' && Updates.runtimeVersion) {
      runtimeVersion = Updates.runtimeVersion;
    } else if (typeof Constants.expoConfig?.runtimeVersion === 'string') {
      runtimeVersion = Constants.expoConfig.runtimeVersion;
    }
    if (typeof Updates.channel === 'string' && Updates.channel) {
      updateChannel = Updates.channel;
    }
    if (Updates.isEmbeddedLaunch === false && typeof Updates.updateId === 'string' && Updates.updateId) {
      updateId = Updates.updateId;
    }
  } catch {
    // 忽略热更新模块读取异常，确保崩溃页绝不二次抛错
  }

  return {
    occurredAtIso: occurredAt.toISOString(),
    occurredAtDisplay: formatCrashTimestampDisplay(occurredAt),
    appVersion,
    runtimeVersion,
    updateChannel,
    updateId,
    platform: Platform.OS || 'unknown',
    platformVersion: String(Platform.Version ?? 'unknown'),
  };
}

function wrapSafeCodeFence(text: string): string {
  // 防止堆栈内容中意外包含 ``` 破坏 Markdown 代码围栏
  const fence = text.includes('```') ? '~~~~' : '```';
  return `${fence}text\n${text}\n${fence}`;
}

export function buildCrashReportDocument(input: CrashReportInput): CrashReportDocument {
  const occurredAt = input.occurredAt ?? new Date();
  const baseMetadata = collectSafeRuntimeMetadata(occurredAt);
  const metadata: CrashReportMetadata = {
    ...baseMetadata,
    ...input.metadataOverrides,
  };

  const errorName = sanitizeCrashDiagnosticText(input.errorName || 'Error', 200) || 'Error';
  const summaryMessage =
    sanitizeCrashDiagnosticText(input.errorMessage || '未知运行异常', 2_000) || '未知运行异常';
  const jsStack = sanitizeCrashDiagnosticText(input.errorStack);
  const componentStack = sanitizeCrashDiagnosticText(input.componentStack);

  const sections: string[] = [
    '# Pixory 运行异常报告',
    '',
    `- **发生时间**：${metadata.occurredAtDisplay} (${metadata.occurredAtIso})`,
    `- **应用版本**：${metadata.appVersion}`,
    `- **运行时版本**：${metadata.runtimeVersion}`,
    `- **更新通道 / ID**：${metadata.updateChannel} / ${metadata.updateId}`,
    `- **运行平台**：${metadata.platform} (${metadata.platformVersion})`,
    `- **异常类型**：\`${errorName}\``,
    '',
    '## 错误摘要',
    '',
    wrapSafeCodeFence(`${errorName}: ${summaryMessage}`),
    '',
    '## JavaScript 调用栈',
    '',
    wrapSafeCodeFence(jsStack || '（无 JavaScript 调用栈信息）'),
  ];

  if (componentStack) {
    sections.push('', '## React 组件调用栈', '', wrapSafeCodeFence(componentStack));
  }

  sections.push('');

  return {
    fileName: buildCrashReportFileName(occurredAt),
    mimeType: 'text/markdown',
    occurredAtIso: metadata.occurredAtIso,
    occurredAtDisplay: metadata.occurredAtDisplay,
    errorName,
    summaryMessage,
    markdownContent: sections.join('\n'),
  };
}

function getCrashReportCacheDirectory(): string {
  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? '';
  return `${baseDir}${CRASH_REPORT_CACHE_DIR_NAME}/`;
}

async function pruneOldCachedCrashReports(dirUri: string): Promise<void> {
  try {
    const entries = await FileSystem.readDirectoryAsync(dirUri);
    const mdFiles = entries.filter((name) => name.endsWith('.md')).sort();
    if (mdFiles.length <= MAX_CACHED_CRASH_REPORTS) {
      return;
    }
    const staleFiles = mdFiles.slice(0, mdFiles.length - MAX_CACHED_CRASH_REPORTS);
    await Promise.allSettled(
      staleFiles.map((name) => FileSystem.deleteAsync(`${dirUri}${name}`, { idempotent: true }))
    );
  } catch {
    // 忽略清理异常，不阻塞当前崩溃报告落盘
  }
}

/**
 * 将崩溃报告落盘至应用缓存目录，返回本地文件 URI
 */
export async function persistCrashReportToCacheAsync(doc: CrashReportDocument): Promise<string> {
  const dirUri = getCrashReportCacheDirectory();
  if (!dirUri || dirUri === `${CRASH_REPORT_CACHE_DIR_NAME}/`) {
    throw new Error('当前运行环境暂不支持本地文件系统写入。');
  }

  const dirInfo = await FileSystem.getInfoAsync(dirUri);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(dirUri, { intermediates: true });
  }

  const fileUri = `${dirUri}${doc.fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, doc.markdownContent, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  void pruneOldCachedCrashReports(dirUri);
  return fileUri;
}

/**
 * 将 .md 崩溃报告保存到用户选择的设备目录（Android SAF；其他平台自动唤起系统文件保存/分享面板）
 */
export async function saveCrashReportToLocalDirectoryAsync(
  doc: CrashReportDocument,
  existingFileUri?: string | null
): Promise<{ destinationUri: string; fileUri: string }> {
  const fileUri = existingFileUri || (await persistCrashReportToCacheAsync(doc));

  if (Platform.OS === 'android') {
    const destinationUri = await saveExportedDocumentToLocalSaf(
      fileUri,
      doc.fileName,
      doc.mimeType
    );
    return { destinationUri, fileUri };
  }

  await shareCrashReportFileAsync(doc, fileUri);
  return { destinationUri: fileUri, fileUri };
}

/**
 * 通过系统原生分享面板直接发送 .md 崩溃报告文件（缺失原生分享模块时平滑降级为完整文本分享）
 */
export async function shareCrashReportFileAsync(
  doc: CrashReportDocument,
  existingFileUri?: string | null
): Promise<string> {
  const fileUri = existingFileUri || (await persistCrashReportToCacheAsync(doc));

  const shared = await safeShareFileAsync(fileUri, {
    mimeType: doc.mimeType,
    dialogTitle: doc.fileName,
    UTI: 'net.daringfireball.markdown',
  });
  if (shared) {
    return fileUri;
  }

  await Share.share({
    title: doc.fileName,
    message: doc.markdownContent.slice(0, 48_000),
    url: fileUri,
  });
  return fileUri;
}
