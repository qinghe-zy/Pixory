/**
 * Agent 本地交付工件卡（AgentDeliverableCard）
 *
 * 采用与 Claude Artifact 一致的精致轻量紧凑卡片风格：
 * - `radius.sm` (12dp) 微圆角，克制灰阶描边，无廉价黑底大按钮条；
 * - 整卡点击直接进入交互预览 / 文档阅读；
 * - 右侧紧凑单图标按钮触发真实文件导出，带即时加载与完成提示。
 */
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AgentArtifactRef } from '../../agent-core';
import { colors, radius, rhythm, spacing, typography } from '../../design/tokens';

export interface AgentDeliverableCardProps {
  artifact: AgentArtifactRef;
  onPreview?: (artifact: AgentArtifactRef) => void;
  onExport?: (artifact: AgentArtifactRef) => void | Promise<void>;
}

function resolveArtifactSubtitle(artifact: AgentArtifactRef): {
  iconName: keyof typeof Ionicons.glyphMap;
  subtitle: string;
} {
  const lowerTitle = (artifact.title || '').toLowerCase();
  const countPart =
    artifact.charCount !== undefined && artifact.charCount > 0
      ? ` · ${artifact.charCount.toLocaleString()} 字符`
      : '';

  if (artifact.kind === 'sandbox_html') {
    return {
      iconName: 'code-slash-outline',
      subtitle: `交互式视图 · HTML${countPart}`,
    };
  }
  if (artifact.kind === 'sandbox_svg') {
    return {
      iconName: 'shapes-outline',
      subtitle: `矢量图形 · SVG${countPart}`,
    };
  }
  if (artifact.kind === 'document') {
    const ext = lowerTitle.endsWith('.docx')
      ? 'DOCX'
      : lowerTitle.endsWith('.pdf')
        ? 'PDF'
        : lowerTitle.endsWith('.csv')
          ? 'CSV'
          : lowerTitle.endsWith('.txt')
            ? 'TXT'
            : 'MD';
    const label = ext === 'DOCX' ? 'Word 文档' : ext === 'PDF' ? 'PDF 文档' : `${ext} 文档`;
    return {
      iconName: 'document-text-outline',
      subtitle: `${label}${countPart}`,
    };
  }
  if (artifact.kind === 'image') {
    return {
      iconName: 'image-outline',
      subtitle: `图像产物${countPart}`,
    };
  }
  return {
    iconName: 'document-outline',
    subtitle: `文件产物${countPart}`,
  };
}

export const AgentDeliverableCard = memo(function AgentDeliverableCard({
  artifact,
  onPreview,
  onExport,
}: AgentDeliverableCardProps) {
  const { iconName, subtitle } = resolveArtifactSubtitle(artifact);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleExportPress = useCallback(async () => {
    if (!onExport || exporting) return;
    setExporting(true);
    try {
      await Promise.resolve(onExport(artifact));
      setExported(true);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        setExported(false);
      }, 1800);
    } finally {
      setExporting(false);
    }
  }, [onExport, exporting, artifact]);

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityLabel={`查看工件 ${artifact.title}`}
        accessibilityRole={onPreview ? 'button' : undefined}
        disabled={!onPreview}
        onPress={() => onPreview?.(artifact)}
        style={({ pressed }) => [styles.mainArea, pressed && onPreview && styles.pressed]}
      >
        <View style={styles.iconBox}>
          <Ionicons color={colors.text.heading} name={iconName} size={17} />
        </View>
        <View style={styles.metaCol}>
          <Text numberOfLines={1} style={styles.title}>
            {artifact.title || '未命名产出物'}
          </Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        </View>
      </Pressable>

      {onExport ? (
        <Pressable
          accessibilityLabel={`导出工件 ${artifact.title}`}
          accessibilityRole="button"
          disabled={exporting}
          hitSlop={spacing[2]}
          onPress={() => void handleExportPress()}
          style={({ pressed }) => [styles.actionBtn, pressed && !exporting && styles.pressed]}
        >
          {exporting ? (
            <ActivityIndicator color={colors.text.secondary} size="small" />
          ) : (
            <Ionicons
              color={exported ? colors.semantic.taskSuccess : colors.text.secondary}
              name={exported ? 'checkmark-outline' : 'share-outline'}
              size={17}
            />
          )}
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingVertical: 10,
    paddingLeft: spacing[3],
    paddingRight: spacing[2],
    marginTop: rhythm.inlineGap,
    marginBottom: rhythm.microGap,
    gap: spacing[2],
  },
  mainArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: spacing[3],
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.xs,
    backgroundColor: colors.background.soft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...typography.textStyles.bodyStrong,
    fontSize: 14,
    lineHeight: 19,
    color: colors.text.heading,
  },
  subtitle: {
    ...typography.textStyles.caption,
    fontSize: 12,
    lineHeight: 16,
    color: colors.text.secondary,
  },
  actionBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.xs,
    backgroundColor: colors.background.page,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
});
