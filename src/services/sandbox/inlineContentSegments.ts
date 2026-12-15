import type {
  AgentArtifactRef,
  AgentMessageContentPart,
  AgentRunSnapshot,
} from '../../agent-core/kernel/types';
import { fastSafeSlice } from '../../hooks/streamingWatermarkStore';
import { sniffCodeBlockInStream } from './sandboxDetector';
import type { StreamingArtifactInfo } from './streamingArtifactSplitter';

export interface InlineSandboxPayload {
  partId: string;
  artifactId?: string;
  title: string;
  code: string;
  language: 'html' | 'svg';
  lineCount?: number;
  cspPolicy?: string;
  streaming: boolean;
  rawArtifact?: AgentArtifactRef;
  kind: 'sandbox_html' | 'sandbox_svg';
}

export interface InlineDocumentPayload {
  partId: string;
  title: string;
  content: string;
  charCount: number;
  isPatch: boolean;
  status: 'streaming' | 'ready';
}

export interface InlineDeliverablePayload {
  partId: string;
  artifact: AgentArtifactRef;
}

export type OrderedInlineSegment =
  | {
      kind: 'markdown';
      id: string;
      text: string;
    }
  | {
      kind: 'sandbox';
      id: string;
      sandbox: InlineSandboxPayload;
    }
  | {
      kind: 'document';
      id: string;
      document: InlineDocumentPayload;
    }
  | {
      kind: 'deliverable';
      id: string;
      deliverable: InlineDeliverablePayload;
    };

export interface ParsedOrderedInlineResult {
  segments: OrderedInlineSegment[];
  hasPendingSniff: boolean;
  hasInlineCard: boolean;
}

const DOC_OPEN_PATTERN = /\[(DOCUMENT|DOC|DOCUMENT_PATCH|DOC_PATCH):\s*([^\]\n]+?)\]/i;

/**
 * 解析文本中的 [DOCUMENT: ...] / [DOC_PATCH: ...] 标签为有序的 markdown 与 document 段。
 * 保证文档标签之后的说明文字仍严格排在文档卡片下方，而非被拼接回上方。
 */
function splitDocumentTagsIntoSegments(
  rawText: string,
  isStreaming: boolean,
  idPrefix: string,
): OrderedInlineSegment[] {
  if (!rawText) return [];
  if (!/\[(?:DOCUMENT|DOC|DOCUMENT_PATCH|DOC_PATCH):/i.test(rawText)) {
    return rawText.trim() ? [{ kind: 'markdown', id: `${idPrefix}_md_0`, text: rawText }] : [];
  }

  const result: OrderedInlineSegment[] = [];
  let cursor = 0;
  let segCounter = 0;

  while (cursor < rawText.length) {
    const remaining = rawText.slice(cursor);
    const openMatch = DOC_OPEN_PATTERN.exec(remaining);
    if (!openMatch || openMatch.index === undefined) {
      const tail = remaining;
      if (tail.trim()) {
        result.push({ kind: 'markdown', id: `${idPrefix}_md_${segCounter++}`, text: tail });
      }
      break;
    }

    const preText = remaining.slice(0, openMatch.index);
    if (preText.trim()) {
      result.push({ kind: 'markdown', id: `${idPrefix}_md_${segCounter++}`, text: preText });
    }

    const tagName = openMatch[1].toUpperCase();
    const isPatch = tagName === 'DOCUMENT_PATCH' || tagName === 'DOC_PATCH';
    const title = openMatch[2].trim();
    const bodyStart = cursor + openMatch.index + openMatch[0].length;
    const afterOpen = rawText.slice(bodyStart);
    const closePattern = isPatch
      ? /\[\/(?:DOCUMENT_PATCH|DOC_PATCH)\]/i
      : /\[\/(?:DOCUMENT|DOC)\]/i;
    const closeMatch = closePattern.exec(afterOpen);

    if (closeMatch && closeMatch.index !== undefined) {
      const body = afterOpen.slice(0, closeMatch.index).trim();
      const docId = `${idPrefix}_doc_${segCounter++}`;
      result.push({
        kind: 'document',
        id: docId,
        document: {
          partId: docId,
          title,
          content: body,
          charCount: body.length,
          isPatch,
          status: 'ready',
        },
      });
      cursor = bodyStart + closeMatch.index + closeMatch[0].length;
      // 跳过闭合标签后的多余前导换行，避免下方段落顶距过大
      while (cursor < rawText.length && rawText[cursor] === '\n') {
        cursor += 1;
      }
    } else if (isStreaming) {
      const body = afterOpen;
      const docId = `${idPrefix}_doc_${segCounter++}`;
      result.push({
        kind: 'document',
        id: docId,
        document: {
          partId: docId,
          title,
          content: body,
          charCount: body.length,
          isPatch,
          status: 'streaming',
        },
      });
      break;
    } else {
      // 非流式且未闭合时按普通文本保底，避免吞字
      const tail = remaining.slice(openMatch.index);
      if (tail.trim()) {
        result.push({ kind: 'markdown', id: `${idPrefix}_md_${segCounter++}`, text: tail });
      }
      break;
    }
  }

  return result;
}

/**
 * 直聊模式多段有序解析器：
 * - 支持单条消息内任意数量的 HTML/SVG 沙箱围栏、原生 HTML/SVG 片段与 [DOCUMENT] 卡片；
 * - 严格保持 `前文 -> 沙箱/文档卡片 -> 后文 -> 下一个沙箱 -> 后文` 的真实顺序；
 * - 配合 60 字符嗅探微缓冲防止未识别代码块闪烁。
 */
export function parseOrderedInlineSegments(
  content: string,
  isMessageStreaming: boolean,
  messageId = 'msg',
): ParsedOrderedInlineResult {
  if (!content) {
    return { segments: [], hasPendingSniff: false, hasInlineCard: false };
  }

  const hasFence = content.includes('```');
  const hasAngle = content.includes('<');
  const hasDocTag = /\[(?:DOCUMENT|DOC|DOCUMENT_PATCH|DOC_PATCH):/i.test(content);

  if (!hasFence && !hasAngle && !hasDocTag) {
    return {
      segments: [{ kind: 'markdown', id: `${messageId}_md_0`, text: content }],
      hasPendingSniff: false,
      hasInlineCard: false,
    };
  }

  const segments: OrderedInlineSegment[] = [];
  let hasPendingSniff = false;
  let hasInlineCard = false;
  let sandboxOrdinal = 0;
  let cursor = 0;

  const pushProseSlice = (slice: string, sliceKey: string) => {
    if (!slice) return;
    const docSegments = splitDocumentTagsIntoSegments(slice, isMessageStreaming, sliceKey);
    for (const seg of docSegments) {
      if (seg.kind === 'document') {
        hasInlineCard = true;
      }
      segments.push(seg);
    }
  };

  // 1. 扫描所有围栏代码块，识别出可作为交互沙箱的围栏并按位置切分
  if (hasFence) {
    const fenceRegex = /```([a-zA-Z0-9_-]*)[^\n]*\n?/g;
    let match: RegExpExecArray | null;

    while ((match = fenceRegex.exec(content)) !== null) {
      const fenceIndex = match.index;
      if (fenceIndex < cursor) {
        continue;
      }
      const lang = (match[1] || '').trim();
      const codeStartIndex = fenceIndex + match[0].length;
      const afterCodeStart = content.slice(codeStartIndex);
      const closeIndex = afterCodeStart.indexOf('```');
      const isFenceClosed = closeIndex !== -1;
      const rawCode = isFenceClosed ? afterCodeStart.slice(0, closeIndex) : afterCodeStart;

      const sniff = sniffCodeBlockInStream(rawCode, lang, isFenceClosed, isMessageStreaming);

      if (sniff.status === 'pending_sniff') {
        pushProseSlice(content.slice(cursor, fenceIndex), `${messageId}_pre_${sandboxOrdinal}`);
        hasPendingSniff = true;
        cursor = content.length;
        break;
      }

      if (sniff.status === 'streaming_artifact' || sniff.status === 'ready_artifact') {
        pushProseSlice(content.slice(cursor, fenceIndex), `${messageId}_pre_${sandboxOrdinal}`);
        const artifactLang = sniff.artifactType || 'html';
        const partId = `${messageId}-artifact-${sandboxOrdinal}`;
        sandboxOrdinal += 1;
        hasInlineCard = true;

        const artifactInfo: StreamingArtifactInfo = {
          code: rawCode,
          language: artifactLang,
          title: sniff.liveTitle || (artifactLang === 'svg' ? 'SVG 矢量绘图' : 'HTML5 交互呈现'),
          lineCount: sniff.lineCount,
          status: sniff.status === 'ready_artifact' ? 'ready' : 'streaming',
        };
        segments.push({
          kind: 'sandbox',
          id: partId,
          sandbox: {
            partId,
            title: artifactInfo.title,
            code: artifactInfo.code,
            language: artifactInfo.language,
            lineCount: artifactInfo.lineCount,
            streaming: artifactInfo.status !== 'ready',
            kind: artifactInfo.language === 'svg' ? 'sandbox_svg' : 'sandbox_html',
          },
        });

        if (isFenceClosed) {
          let nextCursor = codeStartIndex + closeIndex + 3;
          while (nextCursor < content.length && content[nextCursor] === '\n') {
            nextCursor += 1;
          }
          cursor = nextCursor;
          fenceRegex.lastIndex = nextCursor;
        } else {
          cursor = content.length;
          break;
        }
      } else {
        // 普通代码块（python/js/bash 等）：跳过其闭合围栏，留归 markdown 段落整体渲染
        if (isFenceClosed) {
          fenceRegex.lastIndex = codeStartIndex + closeIndex + 3;
        } else {
          break;
        }
      }
    }
  }

  // 2. 处理剩余尾部：若无围栏但含原生完整 HTML/SVG 文档，按相同顺序内嵌切分
  if (cursor < content.length) {
    const tail = content.slice(cursor);
    const rawHtmlMatch =
      !hasFence && tail.includes('<')
        ? tail.match(/(<!doctype\s+html\b|<html\b|<svg\b)/i)
        : null;

    if (rawHtmlMatch && rawHtmlMatch.index !== undefined) {
      const preText = tail.slice(0, rawHtmlMatch.index);
      const remaining = tail.slice(rawHtmlMatch.index);
      const isSvg = /<svg\b/i.test(rawHtmlMatch[0]);
      const closeRegex = isSvg ? /<\/svg>/i : /<\/html>/i;
      const closeMatch = remaining.match(closeRegex);
      const closeIndex = closeMatch?.index ?? -1;
      const isClosed = closeIndex !== -1 && Boolean(closeMatch);
      const rawCode =
        isClosed && closeMatch ? remaining.slice(0, closeIndex + closeMatch[0].length) : remaining;
      const postText =
        isClosed && closeMatch
          ? remaining.slice(closeIndex + closeMatch[0].length).replace(/^\n+/, '')
          : '';

      const sniff = sniffCodeBlockInStream(
        rawCode,
        isSvg ? 'svg' : 'html',
        isClosed,
        isMessageStreaming,
      );

      if (sniff.status === 'pending_sniff') {
        pushProseSlice(preText, `${messageId}_rawpre_${sandboxOrdinal}`);
        hasPendingSniff = true;
      } else if (sniff.status === 'streaming_artifact' || sniff.status === 'ready_artifact') {
        pushProseSlice(preText, `${messageId}_rawpre_${sandboxOrdinal}`);
        const artifactLang = sniff.artifactType || 'html';
        const partId = `${messageId}-artifact-${sandboxOrdinal}`;
        sandboxOrdinal += 1;
        hasInlineCard = true;
        segments.push({
          kind: 'sandbox',
          id: partId,
          sandbox: {
            partId,
            title: sniff.liveTitle || (artifactLang === 'svg' ? 'SVG 矢量绘图' : 'HTML5 交互呈现'),
            code: rawCode,
            language: artifactLang,
            lineCount: sniff.lineCount,
            streaming: sniff.status !== 'ready_artifact',
            kind: artifactLang === 'svg' ? 'sandbox_svg' : 'sandbox_html',
          },
        });
        if (postText) {
          pushProseSlice(postText, `${messageId}_rawpost_${sandboxOrdinal}`);
        }
      } else {
        pushProseSlice(tail, `${messageId}_tail_${sandboxOrdinal}`);
      }
    } else {
      pushProseSlice(tail, `${messageId}_tail_${sandboxOrdinal}`);
    }
  }

  return { segments, hasPendingSniff, hasInlineCard };
}

/**
 * 仅提取所有可见 markdown 正文段的字符拼接，作为平滑器唯一线性坐标轴。
 * 折叠的 HTML/SVG 源码与文档正文绝不消耗打字机平滑字符预算。
 */
export function extractLinearVisibleMarkdownText(segments: OrderedInlineSegment[]): string {
  let acc = '';
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.kind === 'markdown' && seg.text) {
      acc += seg.text;
    }
  }
  return acc;
}

/**
 * 单一线性游标裁剪器：
 * 严格按顺序消费 `visibleChars`：
 * - 前置 markdown 段未吐完之前，后续沙箱/文档卡片与后置 markdown 段绝不提前点亮或并发打字；
 * - 既用于流式平滑器实时推进，也用于脱锁阅读时按 `frozenVisibleChars` 精准定格，保证 100% 同源对齐。
 */
export function sliceOrderedInlineSegmentsByVisibleChars(
  segments: OrderedInlineSegment[],
  visibleChars: number | null | undefined,
): OrderedInlineSegment[] {
  if (visibleChars == null || !Number.isFinite(visibleChars)) {
    return segments;
  }
  let remaining = Math.max(0, Math.floor(visibleChars));
  const out: OrderedInlineSegment[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.kind === 'markdown') {
      if (remaining <= 0) {
        break;
      }
      if (remaining < seg.text.length) {
        const sliced = fastSafeSlice(seg.text, remaining);
        if (sliced) {
          out.push({ ...seg, text: sliced });
        }
        // 前置文本尚未吐完：阻断后续沙箱与后置文字，杜绝并发抢跑
        break;
      }
      out.push(seg);
      remaining -= seg.text.length;
      continue;
    }

    // 非文本内嵌卡片（沙箱/文档/交付物）：仅当其前面所有 markdown 均已吐完才展示
    out.push(seg);
    if (seg.kind === 'sandbox' && seg.sandbox.streaming) {
      // 沙箱正在流式构建中时，暂缓后续段落出现
      break;
    }
    if (seg.kind === 'document' && seg.document.status === 'streaming') {
      break;
    }
  }

  return out;
}

/**
 * 将 Agent 运行快照（含 `contentParts`、`artifacts`、`streamingArtifactDraft`）与当前流式/落盘正文
 * 合并为统一的有序内嵌渲染流：
 * - 沙箱 React `key` 与取景框 ID 严格绑定创建即不可变的 `part.id`，杜绝工具落盘瞬间 WebView 重建闪白；
 * - 历史无 `contentParts` 的旧快照自动兼容回退为 `[markdown(content), ...artifacts]`。
 */
export function buildAgentInlineRenderSegments(input: {
  agentRun: AgentRunSnapshot | null | undefined;
  liveText: string;
  messageId: string;
  isMessageStreaming: boolean;
}): OrderedInlineSegment[] | null {
  const { agentRun, liveText, messageId, isMessageStreaming } = input;
  if (!agentRun) return null;

  const rawParts: AgentMessageContentPart[] = Array.isArray(agentRun.contentParts)
    ? agentRun.contentParts
    : [];
  const artifacts = Array.isArray(agentRun.artifacts) ? agentRun.artifacts : [];
  const isRunActivelyStreaming =
    isMessageStreaming &&
    (agentRun.status === 'running' || agentRun.status === 'waiting_approval');
  const draft = isRunActivelyStreaming ? (agentRun.streamingArtifactDraft ?? null) : null;

  // 仅当存在结构化 contentParts 时启用有序三明治分段；旧快照走既有路径完全兼容
  if (rawParts.length === 0) {
    return null;
  }

  const artifactsById = new Map<string, AgentArtifactRef>();
  for (const art of artifacts) {
    artifactsById.set(art.id, art);
  }

  const segments: OrderedInlineSegment[] = [];
  const consumedArtifactIds = new Set<string>();
  let committedTextConcat = '';

  const appendTextSegment = (id: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // 若文本自身包含直聊式 [DOCUMENT] 或代码块沙箱，保留为 markdown 段由 AiMessageContent 承接
    segments.push({ kind: 'markdown', id, text: trimmed });
    committedTextConcat = committedTextConcat ? `${committedTextConcat}\n\n${trimmed}` : trimmed;
  };

  for (const part of rawParts) {
    if (part.kind === 'text') {
      appendTextSegment(part.id, part.text);
      continue;
    }

    const matchedArtifact = part.artifactId ? artifactsById.get(part.artifactId) : undefined;
    const isDraftForThisPart = Boolean(
      draft &&
        ((draft.partId && draft.partId === part.id) ||
          (draft.artifactId && part.artifactId && draft.artifactId === part.artifactId) ||
          (draft.callId && part.callId && draft.callId === part.callId)),
    );

    if (matchedArtifact) {
      consumedArtifactIds.add(matchedArtifact.id);
      const isSandbox =
        matchedArtifact.kind === 'sandbox_html' || matchedArtifact.kind === 'sandbox_svg';
      if (isSandbox) {
        const baseCode =
          typeof matchedArtifact.metadata?.code === 'string' ? matchedArtifact.metadata.code : '';
        const patchingThis = Boolean(isDraftForThisPart && draft?.toolName === 'artifact_patch');
        const creatingThis = Boolean(isDraftForThisPart && draft?.toolName !== 'artifact_patch');
        segments.push({
          kind: 'sandbox',
          id: part.id,
          sandbox: {
            partId: part.id,
            artifactId: matchedArtifact.id,
            kind: matchedArtifact.kind as 'sandbox_html' | 'sandbox_svg',
            title: matchedArtifact.title,
            code: creatingThis && draft?.code ? draft.code : baseCode,
            language: matchedArtifact.kind === 'sandbox_svg' ? 'svg' : 'html',
            lineCount: patchingThis
              ? Math.max(
                  matchedArtifact.charCount ? Math.ceil(matchedArtifact.charCount / 40) : 0,
                  draft?.lineCount ?? 0,
                )
              : creatingThis && draft
                ? draft.lineCount
                : matchedArtifact.charCount
                  ? Math.ceil(matchedArtifact.charCount / 40)
                  : undefined,
            cspPolicy:
              typeof matchedArtifact.metadata?.cspPolicy === 'string'
                ? matchedArtifact.metadata.cspPolicy
                : undefined,
            streaming: patchingThis || creatingThis,
            rawArtifact: matchedArtifact,
          },
        });
      } else {
        segments.push({
          kind: 'deliverable',
          id: part.id,
          deliverable: {
            partId: part.id,
            artifact: matchedArtifact,
          },
        });
      }
      continue;
    }

    // 尚未落盘的流式 artifact_create 占位：绑定同一个 part.id 呈现极光骨架
    if (isDraftForThisPart && draft) {
      segments.push({
        kind: 'sandbox',
        id: part.id,
        sandbox: {
          partId: part.id,
          artifactId: draft.artifactId,
          kind: draft.kind,
          title: draft.title,
          code: draft.toolName === 'artifact_patch' ? '' : draft.code,
          language: draft.kind === 'sandbox_svg' ? 'svg' : 'html',
          lineCount: draft.lineCount,
          streaming: true,
        },
      });
    }
  }

  // 兜底：若存在未归入 contentParts 的额外 artifacts（如外部插件产生），附于末尾不丢卡
  for (let i = 0; i < artifacts.length; i += 1) {
    const art = artifacts[i];
    if (consumedArtifactIds.has(art.id)) continue;
    const fallbackId = `${messageId}-extra-art-${i}`;
    if (art.kind === 'sandbox_html' || art.kind === 'sandbox_svg') {
      segments.push({
        kind: 'sandbox',
        id: fallbackId,
        sandbox: {
          partId: fallbackId,
          artifactId: art.id,
          kind: art.kind,
          title: art.title,
          code: typeof art.metadata?.code === 'string' ? art.metadata.code : '',
          language: art.kind === 'sandbox_svg' ? 'svg' : 'html',
          lineCount: art.charCount ? Math.ceil(art.charCount / 40) : undefined,
          cspPolicy:
            typeof art.metadata?.cspPolicy === 'string' ? art.metadata.cspPolicy : undefined,
          streaming: false,
          rawArtifact: art,
        },
      });
    } else {
      segments.push({
        kind: 'deliverable',
        id: fallbackId,
        deliverable: {
          partId: fallbackId,
          artifact: art,
        },
      });
    }
  }

  // 流式后置正文承接：当沙箱已创建且模型正在流式吐出沙箱后的总结文字时，
  // 截取 liveText 中超出已固化前置文本段的尾部，追加到沙箱下方！
  const normalizedLive = (liveText || '').trim();
  if (normalizedLive) {
    if (!committedTextConcat) {
      segments.push({
        kind: 'markdown',
        id: `${messageId}_live_tail`,
        text: normalizedLive,
      });
    } else if (
      normalizedLive.startsWith(committedTextConcat) &&
      normalizedLive.length > committedTextConcat.length
    ) {
      const trailing = normalizedLive.slice(committedTextConcat.length).trim();
      if (trailing) {
        segments.push({
          kind: 'markdown',
          id: `${messageId}_live_tail`,
          text: trailing,
        });
      }
    } else if (!committedTextConcat.includes(normalizedLive) && isMessageStreaming) {
      // 若前序步骤被重置（例如中间先搜索再建沙箱），liveText 即当前步实时总结，置于沙箱下方
      segments.push({
        kind: 'markdown',
        id: `${messageId}_live_tail`,
        text: normalizedLive,
      });
    }
  }

  return segments;
}
