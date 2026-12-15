import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { AiCitationRecord, AiCitationSourceType } from '../../ai/types';
import {
  colors,
  radius,
  shadows,
  spacing,
  typography,
} from '../../design/tokens';

interface AiCitationListProps {
  citations: AiCitationRecord[];
  onOpenCitation: (citation: AiCitationRecord) => void;
}

const CITATION_TYPE_BADGE: Record<
  AiCitationSourceType,
  { icon: keyof typeof Ionicons.glyphMap; bgColor: string; iconColor: string }
> = {
  document_chunk: {
    icon: 'document-text-outline',
    bgColor: '#F4F1EA',
    iconColor: '#8B6534',
  },
  ip_metadata: {
    icon: 'sparkles-outline',
    bgColor: '#F5EFE6',
    iconColor: '#9A6B2F',
  },
  image_note: {
    icon: 'image-outline',
    bgColor: '#EDF4FC',
    iconColor: '#2563EB',
  },
};

function AiCitationListComponent({ citations, onOpenCitation }: AiCitationListProps) {
  if (citations.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      {citations.map((citation) => {
        const meta = CITATION_TYPE_BADGE[citation.sourceType] ?? CITATION_TYPE_BADGE.document_chunk;
        return (
          <Pressable
            accessibilityLabel={`打开引用资料：${citation.label}`}
            accessibilityRole="button"
            hitSlop={spacing[1.5]}
            key={citation.id}
            onPress={() => onOpenCitation(citation)}
            style={({ pressed }) => [styles.citationPill, pressed && styles.pressed]}
          >
            <View style={[styles.iconBadge, { backgroundColor: meta.bgColor }]}>
              <Ionicons color={meta.iconColor} name={meta.icon} size={11} />
            </View>
            <Text ellipsizeMode="tail" numberOfLines={1} style={styles.label}>
              {citation.label}
            </Text>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={11} />
          </Pressable>
        );
      })}
    </View>
  );
}

export const AiCitationList = memo(AiCitationListComponent);

const styles = StyleSheet.create({
  wrap: {
    marginTop: spacing[2],
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[1.5],
  },
  citationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 28, // 与 AgentCitationBar 统一 28dp 轻量微胶囊高度
    paddingLeft: spacing[1.5],
    paddingRight: spacing[2],
    borderRadius: radius.pill,
    backgroundColor: colors.background.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    gap: spacing[1.5],
    maxWidth: '100%',
    ...shadows.xs,
  },
  iconBadge: {
    width: 17, // 微圆标尺寸与 28dp 胶囊内边距光学平衡
    height: 17,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
  label: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: typography.weight.medium,
    flexShrink: 1,
    maxWidth: 220, // 超长文档标题优雅截断，保持多胶囊同行并排
  },
});
