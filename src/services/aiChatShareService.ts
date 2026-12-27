import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Share } from 'react-native';

import type { AiMessageWithCitations } from '../ai/aiChatService';

export interface FormatChatExportInput {
  title: string;
  assistantName?: string | null;
  userName?: string | null;
  messages: AiMessageWithCitations[];
  includeTimestamps?: boolean;
  anonymize?: boolean;
}

function formatExportTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  return cleaned || 'pixory-chat';
}

function stripAttachmentSuffix(content: string): string {
  const idx = content.indexOf('\n\n[附件]');
  const body = idx >= 0 ? content.slice(0, idx) : content;
  return body === '请根据以下附件继续对话。' ? '' : body;
}

/**
 * Formats selected long-chat messages into clean, portable Markdown.
 */
export function formatMessagesAsMarkdown(input: FormatChatExportInput): string {
  const {
    title,
    assistantName,
    userName,
    messages,
    includeTimestamps = true,
    anonymize = false,
  } = input;

  const headingTitle = anonymize ? 'Pixory 对话摘录' : (title.trim() || 'Pixory 对话摘录');
  const resolvedUser = anonymize ? '我' : (userName?.trim() || '我');
  const resolvedAssistant = anonymize ? 'AI 助手' : (assistantName?.trim() || 'AI');

  const lines: string[] = [`# ${headingTitle}`, ''];
  if (includeTimestamps) {
    lines.push(`> 导出时间：${formatExportTimestamp(new Date().toISOString())}`, '');
  }

  for (const msg of messages) {
    const isUser = msg.role === 'user';
    const speaker = isUser ? resolvedUser : resolvedAssistant;
    const ts = includeTimestamps ? formatExportTimestamp(msg.completedAt ?? msg.createdAt) : '';
    lines.push(ts ? `### ${speaker} · ${ts}` : `### ${speaker}`, '');

    const rawBody = isUser ? stripAttachmentSuffix(msg.content) : msg.content;
    if (rawBody.trim()) {
      lines.push(rawBody.trim(), '');
    }
    if (msg.attachments && msg.attachments.length > 0) {
      const attSummary = msg.attachments
        .map((a) => `- [${a.kind === 'image' ? '图片' : '文档'}] ${a.name}`)
        .join('\n');
      lines.push(attSummary, '');
    }
    lines.push('---', '');
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * Formats selected messages as clean plain text for merged clipboard copy.
 */
export function formatMessagesAsPlainText(input: {
  assistantName?: string | null;
  userName?: string | null;
  messages: AiMessageWithCitations[];
}): string {
  const resolvedUser = input.userName?.trim() || '我';
  const resolvedAssistant = input.assistantName?.trim() || 'AI';
  const blocks: string[] = [];

  for (const msg of input.messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const isUser = msg.role === 'user';
    const speaker = isUser ? resolvedUser : resolvedAssistant;
    const parts: string[] = [];
    const rawBody = isUser ? stripAttachmentSuffix(msg.content) : msg.content;
    if (rawBody.trim()) {
      parts.push(rawBody.trim());
    }
    if (msg.attachments && msg.attachments.length > 0) {
      parts.push(
        msg.attachments
          .map((a) => `[${a.kind === 'image' ? '图片' : '文档'}] ${a.name}`)
          .join(' '),
      );
    }
    if (parts.length === 0) continue;
    blocks.push(`${speaker}：${parts.join('\n')}`);
  }

  return blocks.join('\n\n');
}

/**
 * Writes a temporary UTF-8 Markdown file and invokes native system share.
 */
export async function exportMessagesAsMarkdownFile(input: FormatChatExportInput): Promise<string> {
  const markdown = formatMessagesAsMarkdown(input);
  const safeBase = sanitizeFileName(input.anonymize ? 'pixory-chat' : input.title);
  const fileUri = `${FileSystem.cacheDirectory}${safeBase}-${Date.now()}.md`;
  await FileSystem.writeAsStringAsync(fileUri, markdown, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  const canShare = await Sharing.isAvailableAsync().catch(() => false);
  if (canShare) {
    await Sharing.shareAsync(fileUri, {
      dialogTitle: '导出对话 Markdown',
      mimeType: 'text/markdown',
      UTI: 'net.daringfireball.markdown',
    });
  } else {
    await Share.share({
      message: markdown,
      title: safeBase,
    });
  }
  return fileUri;
}

/**
 * Formats a concise excerpt suitable for Quote & Ask above the composer.
 */
export function buildQuoteReplyExcerpt(rawText: string, maxChars = 140): string {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars).trimEnd()}…` : normalized;
}

/**
 * Composes the user message sent to the LLM when replying to a quoted snippet.
 */
export function composeMessageWithQuote(quoteExcerpt: string, userMessage: string): string {
  const cleanQuote = quoteExcerpt.trim();
  const cleanUser = userMessage.trim();
  if (!cleanQuote) return cleanUser;
  const quoteLines = cleanQuote
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  return cleanUser ? `${quoteLines}\n\n${cleanUser}` : quoteLines;
}
