/**
 * Agent 单步执行详情底部弹层（AgentStepDetailSheet）
 *
 * 将工具入参/出参结构化为人类可读视图（去原始转义 JSON 化）：
 * - js_eval：清晰展示计算脚本源码、计算结果与控制台输出；
 * - artifact_create / patch / read：展示视图标题/语言/行数标签与源码预览；
 * - doc_* / rag / memory / todo_write：提取核心检索词、目标文档、操作类型等结构化摘要与正文字段。
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import type { AgentSpace, AgentStep, AgentTodoItem } from '../../agent-core/kernel/types';
import { findAgentStepInStore, subscribeAgentRunStore } from './agentRunStore';
import {
  colors,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { UnifiedBottomSheet } from '../unified/UnifiedBottomSheet';
import {
  formatElapsedMs,
  formatHumanStepTitle,
  formatStepPayloadPreview,
} from './agentStepPresentation';

export interface AgentStepDetailSheetProps {
  visible: boolean;
  step: AgentStep | null;
  space?: AgentSpace;
  messageId?: string | null;
  runId?: string | null;
  versionIndex?: number | null;
  onClose: () => void;
}

interface StructuredDetailSection {
  label: string;
  body: string;
  mono?: boolean;
  tone?: 'default' | 'error';
}

interface DetailPresentation {
  metaChips: string[];
  sections: StructuredDetailSection[];
}

function stripUntrustedTags(raw: string): string {
  return raw
    .replace(/<(?:pixory_)?untrusted_content\b[^>]*>/gi, '')
    .replace(/<\/(?:pixory_)?untrusted_content\b[^>]*>/gi, '')
    .trim();
}

export function extractPartialJsonStringField(raw: string | undefined, fieldNames: string[]): string {
  if (!raw) return '';
  for (const field of fieldNames) {
    const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`"${escapedField}"\\s*:\\s*"`, 'm').exec(raw);
    if (!match) continue;
    let out = '';
    for (let i = match.index + match[0].length; i < raw.length; i += 1) {
      const ch = raw[i];
      if (ch === '\\') {
        const next = raw[i + 1];
        if (next === undefined) break;
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === '"') out += '"';
        else if (next === '\\') out += '\\';
        else if (next === '/') out += '/';
        else if (next === 'u') {
          if (i + 6 > raw.length) {
            break;
          }
          const hex = raw.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else {
            out += next;
          }
        } else {
          out += next;
        }
        i += 1;
      } else if (ch === '"') {
        break;
      } else {
        out += ch;
      }
    }
    if (out.trim()) {
      return out;
    }
  }
  return '';
}

function tryParseJsonRecord(raw?: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = stripUntrustedTags(raw);
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 保留回退通道
  }
  return null;
}

function truncateClean(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars)}\n…(已截断，共 ${clean.length} 字符)`;
}

function formatReadableValue(val: unknown): string {
  if (val === undefined) return '';
  if (val === null) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

function buildStructuredDetail(step: AgentStep): DetailPresentation {
  const tool = (step.toolName || step.toolId || '').toLowerCase();
  const parsedArgs = tryParseJsonRecord(step.argsRaw);
  const parsedResult = tryParseJsonRecord(step.resultRaw);
  const metaChips: string[] = [];
  const sections: StructuredDetailSection[] = [];

  if (tool === 'js_eval') {
    const code =
      (typeof parsedArgs?.code === 'string' ? parsedArgs.code.trim() : '') ||
      extractPartialJsonStringField(step.argsRaw, ['code']).trim();
    if (code) {
      sections.push({
        label: '计算脚本',
        body: truncateClean(code, 3600),
        mono: true,
      });
    } else if (step.argsRaw) {
      const fallbackArgs = formatStepPayloadPreview(step.argsRaw, 2400);
      if (fallbackArgs) sections.push({ label: '输入脚本', body: fallbackArgs, mono: true });
    }

    if (parsedResult && ('result' in parsedResult || 'console' in parsedResult)) {
      if (parsedResult.result !== undefined) {
        sections.push({
          label: '计算结果',
          body: truncateClean(formatReadableValue(parsedResult.result), 3000),
          mono: true,
        });
      }
      if (Array.isArray(parsedResult.console) && parsedResult.console.length > 0) {
        sections.push({
          label: '控制台输出',
          body: truncateClean(parsedResult.console.map(String).join('\n'), 2000),
          mono: true,
        });
      }
    } else {
      const rawOut = step.resultRaw ?? step.detail ?? step.resultSummary;
      if (rawOut) {
        const cleaned = stripUntrustedTags(rawOut);
        let formatted = cleaned;
        try {
          const val = JSON.parse(cleaned);
          formatted = formatReadableValue(val);
        } catch {
          // keep text
        }
        sections.push({
          label: '计算结果',
          body: truncateClean(formatted, 3600),
          mono: true,
        });
      }
    }
  } else if (tool === 'artifact_create' || tool === 'artifact_patch' || tool === 'artifact_read') {
    const titleStr =
      (typeof parsedArgs?.title === 'string' ? parsedArgs.title.trim() : '') ||
      extractPartialJsonStringField(step.argsRaw, ['title']).trim();
    const langStr = (
      (typeof parsedArgs?.language === 'string' ? parsedArgs.language.trim() : '') ||
      extractPartialJsonStringField(step.argsRaw, ['language']).trim()
    ).toUpperCase();
    const codeStr =
      (typeof parsedArgs?.code === 'string' ? parsedArgs.code : '') ||
      (typeof parsedArgs?.html === 'string' ? parsedArgs.html : '') ||
      (typeof parsedArgs?.content === 'string' ? parsedArgs.content : '') ||
      (!parsedArgs ? extractPartialJsonStringField(step.argsRaw, ['code', 'html', 'content']) : '');
    const diffStr =
      (typeof parsedArgs?.diffText === 'string' ? parsedArgs.diffText : '') ||
      (!parsedArgs ? extractPartialJsonStringField(step.argsRaw, ['diffText']) : '');
    const formattedEdits =
      Array.isArray(parsedArgs?.edits) && parsedArgs.edits.length > 0
        ? parsedArgs.edits
            .map((rawEdit, idx) => {
              const edit =
                rawEdit && typeof rawEdit === 'object' ? (rawEdit as Record<string, unknown>) : null;
              if (!edit) return '';
              const searchText = typeof edit.search === 'string' ? edit.search : '';
              const replaceText = typeof edit.replace === 'string' ? edit.replace : '';
              return `#${idx + 1}\n--- 查找锚点 ---\n${searchText}\n+++ 替换为 +++\n${replaceText}`;
            })
            .filter(Boolean)
            .join('\n\n')
        : '';
    const primarySource = codeStr || diffStr || formattedEdits;

    if (titleStr) metaChips.push(titleStr);
    if (langStr) metaChips.push(langStr);
    if (primarySource) metaChips.push(`${primarySource.split('\n').length} 行`);

    if (primarySource) {
      sections.push({
        label: tool === 'artifact_patch' ? '增量变更片段' : '视图源码预览',
        body: truncateClean(primarySource, 4000),
        mono: true,
      });
    } else if (parsedArgs && Object.keys(parsedArgs).length > 0) {
      const summaryLines = Object.entries(parsedArgs)
        .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
        .map(([k, v]) => `${k}: ${formatReadableValue(v)}`);
      if (summaryLines.length > 0) {
        sections.push({ label: '参数信息', body: truncateClean(summaryLines.join('\n'), 1800) });
      }
    }

    const outRaw = step.resultRaw ?? step.resultSummary ?? step.detail;
    if (outRaw) {
      const cleanOut = tool === 'artifact_read' ? stripUntrustedTags(outRaw) : formatStepPayloadPreview(outRaw, 2000);
      if (cleanOut) {
        sections.push({
          label: tool === 'artifact_read' ? '读取的源码片段' : '生成状态',
          body: truncateClean(cleanOut, 3000),
          mono: tool === 'artifact_read',
        });
      }
    }
  } else if (
    tool.startsWith('doc_') ||
    tool === 'rag_search' ||
    tool === 'local_rag_search' ||
    tool === 'memory_hub' ||
    tool === 'local_memory_search' ||
    tool === 'todo_write'
  ) {
    if (parsedArgs) {
      const summaryLines: string[] = [];
      const keyLabelMap: Record<string, string> = {
        query: '检索关键词',
        keywords: '检索关键词',
        title: '文档标题',
        uri: '目标文档',
        docId: '文档标识',
        action: '操作类型',
        scope: '作用范围',
        content: '写入内容',
        summary: '摘要说明',
        language: '格式',
      };
      for (const [k, v] of Object.entries(parsedArgs)) {
        if (v === undefined || v === null || v === '') continue;
        if (k === 'todos' && Array.isArray(v)) {
          const lines = (v as Array<Partial<AgentTodoItem> & { title?: string }>).map(
            (item, idx: number) =>
              `${idx + 1}. [${item?.status || 'pending'}] ${item?.content || item?.title || ''}`
          );
          sections.push({ label: '任务清单', body: truncateClean(lines.join('\n'), 2000) });
          continue;
        }
        if (k === 'content' && typeof v === 'string' && v.length > 120) {
          sections.push({ label: '文档正文预览', body: truncateClean(v, 3000) });
          continue;
        }
        const label = keyLabelMap[k] ?? k;
        summaryLines.push(`${label}：${formatReadableValue(v)}`);
      }
      if (summaryLines.length > 0) {
        sections.push({ label: '操作摘要', body: truncateClean(summaryLines.join('\n'), 1800) });
      }
    } else if (step.argsSummary) {
      sections.push({ label: '操作摘要', body: step.argsSummary });
    }

    const outText = step.resultRaw ?? step.detail ?? step.resultSummary;
    if (outText) {
      const cleanOut = stripUntrustedTags(outText);
      if (cleanOut) {
        sections.push({ label: '返回结果', body: truncateClean(cleanOut, 3600) });
      }
    }
  } else {
    const argsPreview = formatStepPayloadPreview(step.argsRaw ?? step.argsSummary, 2400);
    if (argsPreview) {
      sections.push({ label: '输入参数', body: argsPreview, mono: true });
    }
    const outputPreview = formatStepPayloadPreview(step.resultRaw ?? step.detail ?? step.resultSummary, 4000);
    if (outputPreview) {
      sections.push({ label: '执行结果', body: outputPreview, mono: true });
    }
  }

  if (step.errorMessage) {
    sections.push({
      label: '异常说明',
      body: stripUntrustedTags(step.errorMessage),
      tone: 'error',
    });
  }

  return { metaChips, sections };
}

function formatStepStatusLabel(status: AgentStep['status']): string {
  switch (status) {
    case 'completed':
      return '已完成';
    case 'running':
      return '执行中';
    case 'waiting_approval':
      return '等待确认';
    case 'failed':
      return '执行失败';
    case 'denied':
      return '已拒绝';
    case 'aborted':
      return '已中止';
    case 'pending':
    default:
      return '等待中';
  }
}

function AgentStepDetailSheetComponent({
  visible,
  step: propStep,
  space = 'normal',
  messageId,
  runId,
  versionIndex,
  onClose,
}: AgentStepDetailSheetProps) {
  const [liveStep, setLiveStep] = useState<AgentStep | null>(propStep);
  const [copyStatus, setCopyStatus] = useState<{ idx: number; ok: boolean } | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLiveStep(propStep);
    setCopyStatus(null);
  }, [propStep]);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const handleCopySection = async (idx: number, body: string) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await Clipboard.setStringAsync(body);
      setCopyStatus({ idx, ok: true });
    } catch {
      setCopyStatus({ idx, ok: false });
    }
    copyTimerRef.current = setTimeout(() => {
      setCopyStatus(null);
      copyTimerRef.current = null;
    }, 1400);
  };

  useEffect(() => {
    if (!visible || !propStep) return;
    const targetCallId = propStep.callId;
    const targetId = propStep.id;

    const syncLiveStep = () => {
      const match = findAgentStepInStore(
        space,
        (s) => {
          if (targetCallId && s.callId === targetCallId) return true;
          return s.id === targetId;
        },
        { messageId, runId, versionIndex },
      );
      if (match) {
        setLiveStep(match);
      }
    };

    syncLiveStep();
    return subscribeAgentRunStore(syncLiveStep);
  }, [visible, propStep, space, messageId, runId, versionIndex]);

  const step = liveStep ?? propStep;
  const title = step ? formatHumanStepTitle(step) : '步骤详情';
  const presentation = useMemo(() => (step ? buildStructuredDetail(step) : null), [step]);

  return (
    <UnifiedBottomSheet
      maxHeightRatio={0.82}
      onClose={onClose}
      title={title}
      visible={visible}
    >
      {!step || !presentation ? (
        <Text style={styles.emptyText}>未选择具体步骤</Text>
      ) : (
        <View style={styles.container}>
          <View style={styles.metaRow}>
            <View
              style={[
                styles.statusBadge,
                step.status === 'running' && styles.statusBadgeRunning,
                (step.status === 'failed' || step.status === 'denied') && styles.statusBadgeError,
                step.status === 'completed' && styles.statusBadgeSuccess,
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  step.status === 'running' && styles.statusBadgeTextRunning,
                  (step.status === 'failed' || step.status === 'denied') && styles.metaTextError,
                  step.status === 'completed' && styles.statusBadgeTextSuccess,
                ]}
              >
                {formatStepStatusLabel(step.status)}
              </Text>
            </View>
            {typeof step.durationMs === 'number' && step.durationMs > 0 ? (
              <Text style={styles.metaText}>{formatElapsedMs(step.durationMs)}</Text>
            ) : null}
            {step.toolName ? (
              <Text numberOfLines={1} style={styles.metaText}>
                {step.toolName}
              </Text>
            ) : null}
            {presentation.metaChips.map((chip, idx) => (
              <View key={`chip_${idx}`} style={styles.chip}>
                <Text numberOfLines={1} style={styles.chipText}>
                  {chip}
                </Text>
              </View>
            ))}
          </View>

          {presentation.sections.map((section, idx) => (
            <View key={`sec_${idx}`} style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>{section.label}</Text>
                {(section.mono || section.body.length > 0) ? (() => {
                  const isCopied = copyStatus?.idx === idx && copyStatus.ok;
                  const isCopyFailed = copyStatus?.idx === idx && !copyStatus.ok;
                  return (
                    <Pressable
                      accessibilityLabel={`复制${section.label}`}
                      accessibilityRole="button"
                      hitSlop={spacing[3]}
                      onPress={() => {
                        void handleCopySection(idx, section.body);
                      }}
                      style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
                    >
                      <Ionicons
                        color={
                          isCopied
                            ? colors.semantic.taskSuccess
                            : isCopyFailed
                              ? colors.semantic.danger
                              : colors.text.tertiary
                        }
                        name={
                          isCopied
                            ? 'checkmark-outline'
                            : isCopyFailed
                              ? 'alert-circle-outline'
                              : 'copy-outline'
                        }
                        size={13} // 标题行紧贴微距图标，避免撑高行盒
                      />
                      <Text
                        style={[
                          styles.copyBtnText,
                          isCopied && styles.copyBtnTextSuccess,
                          isCopyFailed && styles.copyBtnTextError,
                        ]}
                      >
                        {isCopied ? '已复制' : isCopyFailed ? '复制失败' : '复制'}
                      </Text>
                    </Pressable>
                  );
                })() : null}
              </View>
              <View style={section.tone === 'error' ? styles.errorBlock : styles.payloadBlock}>
                <Text
                  selectable
                  style={
                    section.tone === 'error'
                      ? styles.errorText
                      : section.mono
                        ? styles.payloadText
                        : styles.proseText
                  }
                >
                  {section.body}
                </Text>
              </View>
            </View>
          ))}

          {presentation.sections.length === 0 ? (
            <Text style={styles.emptyText}>该步骤暂无更多细节数据</Text>
          ) : null}
        </View>
      )}
    </UnifiedBottomSheet>
  );
}

export const AgentStepDetailSheet = memo(AgentStepDetailSheetComponent);

const styles = StyleSheet.create({
  container: {
    gap: rhythm.listCardGap,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  metaText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  metaTextError: {
    color: colors.semantic.danger,
  },
  statusBadge: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2, // 紧凑状态胶囊光学上下微距
    borderRadius: radius.xs,
    backgroundColor: colors.background.soft,
  },
  statusBadgeRunning: {
    backgroundColor: colors.background.soft,
  },
  statusBadgeSuccess: {
    backgroundColor: colors.background.soft,
  },
  statusBadgeError: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  statusBadgeText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  statusBadgeTextRunning: {
    color: colors.primary.default,
  },
  statusBadgeTextSuccess: {
    color: colors.semantic.taskSuccess,
  },
  chip: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2, // 紧凑元信息胶囊光学上下微距
    borderRadius: radius.xs,
    backgroundColor: colors.background.soft,
  },
  chipText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontWeight: '500',
  },
  section: {
    gap: rhythm.microGap,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[1.5],
    paddingVertical: 2, // 光学对齐紧致操作按钮高度，配合 hitSlop={spacing[3]} 保障 >=44dp 热区
  },
  copyBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  copyBtnTextSuccess: {
    color: colors.semantic.taskSuccess,
  },
  copyBtnTextError: {
    color: colors.semantic.danger,
  },
  pressed: {
    opacity: 0.72,
  },
  payloadBlock: {
    padding: spacing[3],
    borderRadius: radius.md,
    backgroundColor: colors.background.soft,
  },
  payloadText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  proseText: {
    ...typography.textStyles.body,
    color: colors.text.primary,
  },
  errorBlock: {
    padding: spacing[3],
    borderRadius: radius.md,
    backgroundColor: colors.semantic.dangerBackground,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  emptyText: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
});
