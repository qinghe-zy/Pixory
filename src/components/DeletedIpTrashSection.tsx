import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { resolvePersonalCoverBlurRadius } from '../constants/privacy';
import type { DeletedIpTrashItem, PixorySpace } from '../database';
import { colors, layout, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { formatDateTime, formatFileSize, getIpInitials } from '../utils/formatters';
import { MediaCountMeta } from './MediaCountMeta';
import { SecureImage } from './SecureImage';

const DEFAULT_VISIBLE_DELETED_IP_COUNT = 2;

export interface DeletedIpTrashSectionProps {
  ips: DeletedIpTrashItem[];
  selectedIpId: number | null;
  space: PixorySpace;
  retentionDays: number;
  busyIpId: number | null;
  onSelectIp: (ipId: number) => void;
  onRestoreIp: (ip: DeletedIpTrashItem) => void;
  onPermanentDeleteIp: (ip: DeletedIpTrashItem) => void;
}

function resolveRemainingDays(deletedAt: string | null, retentionDays: number): number | null {
  if (!deletedAt) {
    return null;
  }
  const deletedTime = new Date(deletedAt).getTime();
  if (!Number.isFinite(deletedTime)) {
    return null;
  }
  const elapsedDays = Math.floor((Date.now() - deletedTime) / (24 * 60 * 60 * 1000));
  return Math.max(0, retentionDays - elapsedDays);
}

/**
 * Refined recycle-bin section presenting complete soft-deleted IPs with
 * direct whole-IP restoration, permanent cleanup, and asset cross-filtering.
 */
export const DeletedIpTrashSection = memo(function DeletedIpTrashSection({
  ips,
  selectedIpId,
  space,
  retentionDays,
  busyIpId,
  onSelectIp,
  onRestoreIp,
  onPermanentDeleteIp,
}: DeletedIpTrashSectionProps) {
  const [expanded, setExpanded] = useState(false);

  const visibleIps = useMemo(() => {
    if (expanded || ips.length <= DEFAULT_VISIBLE_DELETED_IP_COUNT) {
      return ips;
    }
    return ips.slice(0, DEFAULT_VISIBLE_DELETED_IP_COUNT);
  }, [expanded, ips]);

  if (ips.length === 0) {
    return null;
  }

  const hiddenCount = Math.max(0, ips.length - DEFAULT_VISIBLE_DELETED_IP_COUNT);

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleGroup}>
          <Text style={styles.sectionTitle}>已删除 IP</Text>
          <View style={styles.sectionCountBadge}>
            <Text style={styles.sectionCountText}>{ips.length}</Text>
          </View>
        </View>
        <Text style={styles.sectionHint}>保留 {retentionDays} 天 · 可整套恢复</Text>
      </View>

      <View style={styles.cardList}>
        {visibleIps.map((ip) => {
          const isSelected = selectedIpId === ip.id;
          const isBusy = busyIpId === ip.id;
          const totalAssets = ip.imageCount + ip.videoCount;
          const remainingDays = resolveRemainingDays(ip.deletedAt, retentionDays);
          const isExpiringSoon = remainingDays !== null && remainingDays <= 5;
          const coverBlurRadius =
            space === 'personal' && (ip.coverBlurEnabled ?? true)
              ? resolvePersonalCoverBlurRadius(ip.coverBlurRadius)
              : undefined;

          const cardBodyContent = (
            <>
              <View style={styles.coverBox}>
                {ip.coverThumbnailFileUri ? (
                  <SecureImage
                    blurRadius={coverBlurRadius}
                    contentFit="cover"
                    decodeFormat="rgb"
                    recyclingKey={`trash-ip:${space}:${ip.id}:${ip.coverThumbnailFileUri}`}
                    space={space}
                    style={StyleSheet.absoluteFill}
                    uri={ip.coverThumbnailFileUri}
                  />
                ) : (
                  <View style={styles.coverMonogram}>
                    <Text numberOfLines={1} style={styles.coverMonogramText}>
                      {getIpInitials(ip.name)}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.infoColumn}>
                <View style={styles.titleRow}>
                  <Text numberOfLines={1} style={styles.ipTitle}>
                    {ip.name}
                  </Text>
                  {remainingDays !== null ? (
                    <View style={[styles.daysPill, isExpiringSoon && styles.daysPillWarning]}>
                      <Text style={[styles.daysPillText, isExpiringSoon && styles.daysPillTextWarning]}>
                        剩余 {remainingDays} 天
                      </Text>
                    </View>
                  ) : null}
                </View>

                {ip.description ? (
                  <Text numberOfLines={1} style={styles.ipDescription}>
                    {ip.description}
                  </Text>
                ) : null}

                <View style={styles.metaRow}>
                  {totalAssets > 0 ? (
                    <>
                      <MediaCountMeta
                        color={colors.text.secondary}
                        groupGap={spacing[1.5]}
                        iconSize={12}
                        imageCount={ip.imageCount}
                        itemGap={3}
                        textStyle={styles.monoMetaText}
                        videoCount={ip.videoCount}
                      />
                      {ip.groupCount > 0 ? (
                        <Text style={styles.monoMetaText}>· {ip.groupCount} 分组</Text>
                      ) : null}
                      <Text style={styles.monoMetaText}>· {formatFileSize(ip.totalBytes)}</Text>
                    </>
                  ) : (
                    <Text style={styles.emptyIpMetaText}>
                      {ip.groupCount > 0 ? `${ip.groupCount} 个分组 · ` : ''}空 IP（无关联素材）
                    </Text>
                  )}
                </View>
              </View>
            </>
          );

          return (
            <View
              key={ip.id}
              style={[
                styles.card,
                isSelected && styles.cardSelected,
              ]}
            >
              {totalAssets > 0 ? (
                <Pressable
                  accessibilityLabel={`筛选已删除 IP：${ip.name}`}
                  accessibilityRole="button"
                  disabled={isBusy}
                  onPress={() => onSelectIp(ip.id)}
                  style={({ pressed }) => [
                    styles.cardBodyRow,
                    pressed && !isBusy && styles.pressedOpacity,
                  ]}
                >
                  {cardBodyContent}
                </Pressable>
              ) : (
                <View style={styles.cardBodyRow}>{cardBodyContent}</View>
              )}

              <View style={styles.cardDivider} />

              <View style={styles.actionRow}>
                <View style={styles.actionLeading}>
                  {totalAssets > 0 ? (
                    <Pressable
                      accessibilityLabel={isSelected ? `取消筛选 ${ip.name}` : `筛选查看 ${ip.name} 素材`}
                      accessibilityRole="button"
                      disabled={isBusy}
                      hitSlop={6}
                      onPress={() => onSelectIp(ip.id)}
                      style={({ pressed }) => [
                        styles.filterPill,
                        isSelected && styles.filterPillSelected,
                        pressed && !isBusy && styles.pressedOpacity,
                      ]}
                    >
                      <Ionicons
                        color={isSelected ? colors.primary.active : colors.text.secondary}
                        name={isSelected ? 'checkmark-circle' : 'funnel-outline'}
                        size={12}
                      />
                      <Text style={[styles.filterPillText, isSelected && styles.filterPillTextSelected]}>
                        {isSelected ? '已筛选' : '查看素材'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text numberOfLines={1} style={styles.deletedTimeText}>
                      {ip.deletedAt ? `删除于 ${formatDateTime(ip.deletedAt)}` : '已移入回收站'}
                    </Text>
                  )}
                </View>

                <View style={styles.actionButtons}>
                  <Pressable
                    accessibilityLabel={`永久删除 IP ${ip.name}`}
                    accessibilityRole="button"
                    disabled={isBusy}
                    hitSlop={4}
                    onPress={() => onPermanentDeleteIp(ip)}
                    style={({ pressed }) => [
                      styles.dangerActionButton,
                      isBusy && styles.disabled,
                      pressed && !isBusy && styles.pressedOpacity,
                    ]}
                  >
                    <Ionicons color={colors.semantic.danger} name="trash-outline" size={14} />
                    <Text style={styles.dangerActionText}>永久删除</Text>
                  </Pressable>

                  <Pressable
                    accessibilityLabel={`恢复整套 IP ${ip.name}`}
                    accessibilityRole="button"
                    disabled={isBusy}
                    hitSlop={4}
                    onPress={() => onRestoreIp(ip)}
                    style={({ pressed }) => [
                      styles.restoreActionButton,
                      isBusy && styles.disabled,
                      pressed && !isBusy && styles.pressedOpacity,
                    ]}
                  >
                    {isBusy ? (
                      <ActivityIndicator color={colors.text.inverse} size="small" />
                    ) : (
                      <>
                        <Ionicons color={colors.text.inverse} name="refresh-outline" size={14} />
                        <Text style={styles.restoreActionText}>恢复 IP</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {hiddenCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((current) => !current)}
          style={({ pressed }) => [styles.expandToggle, pressed && styles.pressedOpacity]}
        >
          <Text style={styles.expandToggleText}>
            {expanded ? '收起已删除 IP' : `展开其余 ${hiddenCount} 个已删除 IP`}
          </Text>
          <Ionicons
            color={colors.text.secondary}
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
          />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  section: {
    backgroundColor: '#FAFAFA',
    gap: rhythm.cardContentGap,
    paddingBottom: spacing[3],
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[2],
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sectionTitleGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  sectionTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  sectionCountBadge: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: spacing[1.5],
    paddingVertical: 1,
  },
  sectionCountText: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    // Compact counter badge matches MediaCountMeta 10px mono scale.
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 14,
  },
  sectionHint: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  cardList: {
    gap: rhythm.listCardGap,
  },
  card: {
    ...shadows.sm,
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.cardContentGap,
    padding: spacing[3],
  },
  cardSelected: {
    borderColor: colors.primary.default,
  },
  cardBodyRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
  },
  coverBox: {
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    // Portrait 3:4 compact editorial cover matching GlobalSearchScreen IP cards.
    height: 74,
    overflow: 'hidden',
    width: 56,
  },
  coverMonogram: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  coverMonogramText: {
    color: colors.text.secondary,
    fontFamily: typography.family.serifItalic,
    fontSize: 20,
    lineHeight: 24,
  },
  infoColumn: {
    flex: 1,
    gap: spacing[1],
    minWidth: 0,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  ipTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
    flex: 1,
  },
  daysPill: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  daysPillWarning: {
    backgroundColor: colors.semantic.warningBackground,
  },
  daysPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  daysPillTextWarning: {
    color: colors.text.gold,
  },
  ipDescription: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1.5],
    marginTop: 2,
  },
  monoMetaText: {
    color: colors.text.secondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
    includeFontPadding: false,
    lineHeight: 14,
  },
  emptyIpMetaText: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  cardDivider: {
    backgroundColor: colors.border.subtle,
    height: StyleSheet.hairlineWidth,
  },
  actionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  actionLeading: {
    flex: 1,
    minWidth: 0,
  },
  filterPill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 30,
    paddingHorizontal: spacing[2],
  },
  filterPillSelected: {
    borderColor: colors.primary.default,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  filterPillTextSelected: {
    color: colors.primary.active,
    fontWeight: '600',
  },
  deletedTimeText: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  actionButtons: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[2],
  },
  dangerActionButton: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: spacing[3],
  },
  dangerActionText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: '600',
  },
  restoreActionButton: {
    alignItems: 'center',
    backgroundColor: colors.primary.active,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: spacing[1],
    justifyContent: 'center',
    minHeight: 34,
    minWidth: 88,
    paddingHorizontal: spacing[3],
  },
  restoreActionText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  expandToggle: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  expandToggleText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  pressedOpacity: {
    opacity: 0.78,
  },
});
