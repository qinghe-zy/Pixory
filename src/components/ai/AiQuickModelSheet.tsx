import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  clearThreadSessionModelOverride,
  loadThreadSessionConfig,
  loadThreadSessionModelConfig,
  saveThreadSessionModelOverride,
  updateAiThreadSessionConfig,
  type AiSessionModelOption,
  type AiThreadSessionConfig,
  type AiThreadSessionModelConfig,
} from '../../ai/aiChatService';
import { resolveModelIconBrand } from '../../ai/aiModelIconService';
import type { AiProviderType, AiReplyPreference } from '../../ai/types';
import type { PixorySpace } from '../../database';
import { colors, metrics, radius, rhythm, shadows, spacing, typography } from '../../design/tokens';
import { UnifiedBottomSheet } from '../unified';
import { aiLightColors } from './aiLightTheme';
import { AiModelIcon } from './AiModelIcon';
import { AiSwitch } from './AiSwitch';

export interface SessionFavoriteJumpItem {
  id: string;
  role: 'user' | 'assistant';
  preview: string;
  timeLabel: string;
}

export interface AiQuickModelSheetProps {
  visible: boolean;
  mode: 'switch' | 'regenerate';
  space: PixorySpace;
  threadId: string | null;
  webSearchEnabled?: boolean;
  showWebSearch?: boolean;
  onToggleWebSearch?: () => void;
  favoritedMessages?: SessionFavoriteJumpItem[];
  onJumpToMessage?: (messageId: string) => void;
  onClose: () => void;
  onModelApplied: (selection: { providerId: string | null; modelId: string | null }) => Promise<void> | void;
  onThinkingToggled?: (thinkingEnabled: boolean) => void;
  onOpenSessionConfig: () => void;
  onOpenProviderSettings: () => void;
}

function inferProviderType(providerId: string): AiProviderType {
  if (
    providerId === 'deepseek' ||
    providerId === 'openai' ||
    providerId === 'gemini' ||
    providerId === 'claude' ||
    providerId === 'openai_compatible' ||
    providerId === 'custom'
  ) {
    return providerId;
  }
  return 'openai_compatible';
}

export function AiQuickModelSheet({
  visible,
  mode,
  space,
  threadId,
  webSearchEnabled = false,
  showWebSearch = false,
  onToggleWebSearch,
  favoritedMessages = [],
  onJumpToMessage,
  onClose,
  onModelApplied,
  onThinkingToggled,
  onOpenSessionConfig,
  onOpenProviderSettings,
}: AiQuickModelSheetProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modelConfig, setModelConfig] = useState<AiThreadSessionModelConfig | null>(null);
  const [sessionConfig, setSessionConfig] = useState<AiThreadSessionConfig | null>(null);
  const [thinkingEnabled, setThinkingEnabled] = useState(true);
  const [replyPreference, setReplyPreference] = useState<AiReplyPreference>('auto');
  const [favoritesExpanded, setFavoritesExpanded] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !threadId) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorText(null);
    setFavoritesExpanded(false);
    void Promise.all([
      loadThreadSessionModelConfig(space, threadId),
      loadThreadSessionConfig(space, threadId),
    ])
      .then(([nextModelConfig, nextSessionConfig]) => {
        if (cancelled) return;
        setModelConfig(nextModelConfig);
        setSessionConfig(nextSessionConfig);
        setThinkingEnabled(!(nextSessionConfig?.thread.thinkingDisabled ?? false));
        setReplyPreference(nextSessionConfig?.thread.replyPreference ?? 'auto');
      })
      .catch((error) => {
        if (cancelled) return;
        setErrorText(error instanceof Error ? error.message : '加载模型列表失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [space, threadId, visible]);

  const groupedOptions = useMemo(() => {
    const groups = new Map<string, { providerLabel: string; items: AiSessionModelOption[] }>();
    for (const option of modelConfig?.options ?? []) {
      const existing = groups.get(option.providerId);
      if (existing) {
        existing.items.push(option);
      } else {
        groups.set(option.providerId, {
          providerLabel: option.providerLabel,
          items: [option],
        });
      }
    }
    return Array.from(groups.entries());
  }, [modelConfig?.options]);

  if (!visible) {
    return null;
  }

  const isFollowingDefault = modelConfig?.currentStatus === 'follow_default';

  async function handleSelectModel(providerId: string | null, modelId: string | null) {
    if (!threadId || saving) return;
    setSaving(true);
    setErrorText(null);
    void Haptics.selectionAsync().catch(() => {});
    try {
      if (providerId || modelId) {
        await saveThreadSessionModelOverride({
          modelId,
          providerId,
          space,
          threadId,
        });
      } else {
        await clearThreadSessionModelOverride(space, threadId);
      }
      await onModelApplied({ providerId, modelId });
      onClose();
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : '切换模型失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleThinking(nextEnabled: boolean) {
    if (!threadId || !sessionConfig) return;
    setThinkingEnabled(nextEnabled);
    void Haptics.selectionAsync().catch(() => {});
    try {
      await updateAiThreadSessionConfig({
        avatarEnabled: sessionConfig.avatar.avatarEnabled,
        avatarUri: sessionConfig.avatar.avatarUri,
        boundaryMode: sessionConfig.thread.boundaryMode,
        contextHistoryRoundLimit: sessionConfig.thread.contextHistoryRoundLimit,
        customAvatar: Boolean(sessionConfig.avatar.customAvatar),
        deepMemoryEnabled: sessionConfig.deepMemoryEnabled,
        replyPreference,
        roleInstructionWeight: sessionConfig.thread.roleInstructionWeight,
        space,
        systemPrompt: sessionConfig.thread.systemPrompt,
        thinkingDisabled: !nextEnabled,
        threadId,
        userAvatarEnabled: sessionConfig.userAvatarEnabled,
      });
      onThinkingToggled?.(nextEnabled);
    } catch {
      setThinkingEnabled(!nextEnabled);
    }
  }

  async function handleSelectReplyPreference(nextPreference: AiReplyPreference) {
    if (!threadId || !sessionConfig || nextPreference === replyPreference) return;
    const prev = replyPreference;
    setReplyPreference(nextPreference);
    void Haptics.selectionAsync().catch(() => {});
    try {
      await updateAiThreadSessionConfig({
        avatarEnabled: sessionConfig.avatar.avatarEnabled,
        avatarUri: sessionConfig.avatar.avatarUri,
        boundaryMode: sessionConfig.thread.boundaryMode,
        contextHistoryRoundLimit: sessionConfig.thread.contextHistoryRoundLimit,
        customAvatar: Boolean(sessionConfig.avatar.customAvatar),
        deepMemoryEnabled: sessionConfig.deepMemoryEnabled,
        replyPreference: nextPreference,
        roleInstructionWeight: sessionConfig.thread.roleInstructionWeight,
        space,
        systemPrompt: sessionConfig.thread.systemPrompt,
        thinkingDisabled: !thinkingEnabled,
        threadId,
        userAvatarEnabled: sessionConfig.userAvatarEnabled,
      });
    } catch {
      setReplyPreference(prev);
    }
  }

  const footerNode =
    mode === 'switch' ? (
      <View style={styles.footerRow}>
        <Pressable
          accessibilityLabel="打开完整会话设置"
          accessibilityRole="button"
          onPress={() => {
            onClose();
            onOpenSessionConfig();
          }}
          style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}
        >
          <Ionicons color={aiLightColors.ink} name="options-outline" size={16} />
          <Text style={styles.footerButtonText}>会话设置</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="管理模型服务"
          accessibilityRole="button"
          onPress={() => {
            onClose();
            onOpenProviderSettings();
          }}
          style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}
        >
          <Ionicons color={aiLightColors.ink} name="server-outline" size={16} />
          <Text style={styles.footerButtonText}>管理模型</Text>
        </Pressable>
      </View>
    ) : undefined;

  return (
    <UnifiedBottomSheet
      footer={footerNode}
      maxHeightRatio={0.76}
      onClose={onClose}
      title={mode === 'regenerate' ? '选择模型重新生成' : '快捷切换与会话控制'}
      visible={visible}
    >
      <View style={styles.body}>
        {mode === 'switch' && sessionConfig ? (
          <View style={styles.quickControlCard}>
            <View style={styles.controlRow}>
              <View style={styles.controlCopy}>
                <Text style={styles.controlTitle}>深度思考</Text>
                <Text style={styles.controlSubtitle}>开启模型推理过程展示（支持推理的模型生效）</Text>
              </View>
              <AiSwitch
                onValueChange={(next) => void handleToggleThinking(next)}
                value={thinkingEnabled}
              />
            </View>
            {showWebSearch && onToggleWebSearch ? (
              <View style={[styles.controlRow, styles.controlRowDivider]}>
                <View style={styles.controlCopy}>
                  <Text style={styles.controlTitle}>联网搜索</Text>
                  <Text style={styles.controlSubtitle}>允许模型在回答前检索实时网页资料</Text>
                </View>
                <AiSwitch
                  onValueChange={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    onToggleWebSearch();
                  }}
                  value={webSearchEnabled}
                />
              </View>
            ) : null}
            <View style={[styles.preferenceRow, styles.controlRowDivider]}>
              <Text style={styles.controlTitle}>回复篇幅</Text>
              <View style={styles.preferenceTrack}>
                {(
                  [
                    { value: 'auto', label: '自适应' },
                    { value: 'concise', label: '更简洁' },
                    { value: 'detailed', label: '更详细' },
                  ] as const
                ).map((item) => {
                  const selected = replyPreference === item.value;
                  return (
                    <Pressable
                      accessibilityLabel={`回复篇幅：${item.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={item.value}
                      onPress={() => void handleSelectReplyPreference(item.value)}
                      style={({ pressed }) => [
                        styles.preferenceChip,
                        selected && styles.preferenceChipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.preferenceChipText,
                          selected && styles.preferenceChipTextActive,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}

        {mode === 'switch' && favoritedMessages.length > 0 && onJumpToMessage ? (
          <View style={styles.favoritesCard}>
            <Pressable
              accessibilityLabel="展开本会话收藏定位"
              accessibilityRole="button"
              onPress={() => setFavoritesExpanded((v) => !v)}
              style={({ pressed }) => [styles.favoritesHeader, pressed && styles.pressed]}
            >
              <View style={styles.favoritesTitleWrap}>
                <Ionicons color="#F59E0B" name="star" size={15} />
                <Text style={styles.favoritesTitle}>
                  {`本会话收藏 (${favoritedMessages.length})`}
                </Text>
              </View>
              <Ionicons
                color={aiLightColors.muted}
                name={favoritesExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
              />
            </Pressable>
            {favoritesExpanded ? (
              <View style={styles.favoritesList}>
                {favoritedMessages.map((item) => (
                  <Pressable
                    accessibilityLabel={`跳转到收藏消息：${item.preview}`}
                    accessibilityRole="button"
                    key={item.id}
                    onPress={() => {
                      onClose();
                      onJumpToMessage(item.id);
                    }}
                    style={({ pressed }) => [styles.favoriteItemRow, pressed && styles.pressed]}
                  >
                    <Text numberOfLines={1} style={styles.favoritePreview}>
                      {item.preview}
                    </Text>
                    <Text style={styles.favoriteTime}>{item.timeLabel}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={aiLightColors.primary} size="small" />
            <Text style={styles.loadingText}>正在加载可用模型...</Text>
          </View>
        ) : (
          <View style={styles.modelSection}>
            <Text style={styles.sectionHeader}>模型选择</Text>
            <Pressable
              accessibilityLabel="跟随全局默认模型"
              accessibilityRole="button"
              disabled={saving}
              onPress={() => void handleSelectModel(null, null)}
              style={({ pressed }) => [
                styles.modelRow,
                isFollowingDefault && styles.modelRowActive,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.modelIconWrap}>
                <Ionicons color={aiLightColors.primaryActive} name="sparkles-outline" size={18} />
              </View>
              <View style={styles.modelMeta}>
                <Text numberOfLines={1} style={styles.modelTitle}>
                  跟随全局默认
                </Text>
                <Text numberOfLines={1} style={styles.modelSub}>
                  {modelConfig?.followDefaultLabel || '使用全局默认模型'}
                </Text>
              </View>
              {isFollowingDefault ? (
                <Ionicons color={aiLightColors.primaryActive} name="checkmark-circle" size={19} />
              ) : null}
            </Pressable>

            {groupedOptions.map(([providerId, group]) => (
              <View key={providerId} style={styles.providerGroup}>
                <Text style={styles.providerGroupLabel}>{group.providerLabel}</Text>
                {group.items.map((option) => {
                  const active =
                    !isFollowingDefault &&
                    modelConfig?.providerId === option.providerId &&
                    modelConfig?.modelId === option.modelId;
                  const brand = resolveModelIconBrand(inferProviderType(option.providerId), option.modelId);
                  return (
                    <Pressable
                      accessibilityLabel={`切换为 ${option.label}`}
                      accessibilityRole="button"
                      disabled={saving}
                      key={`${option.providerId}:${option.modelId}`}
                      onPress={() => void handleSelectModel(option.providerId, option.modelId)}
                      style={({ pressed }) => [
                        styles.modelRow,
                        active && styles.modelRowActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.modelIconWrap}>
                        <AiModelIcon brand={brand} size={18} />
                      </View>
                      <View style={styles.modelMeta}>
                        <Text numberOfLines={1} style={styles.modelTitle}>
                          {option.label}
                        </Text>
                        <Text numberOfLines={1} style={styles.modelSub}>
                          {option.hasApiKey ? option.modelId : `${option.modelId} · 未配置 Key`}
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons color={aiLightColors.primaryActive} name="checkmark-circle" size={19} />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ))}

            {groupedOptions.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>尚未添加可用模型，请前往「管理模型」配置服务商与 API Key。</Text>
              </View>
            ) : null}
          </View>
        )}
      </View>
    </UnifiedBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: rhythm.entryCardGap,
    paddingBottom: spacing[2],
  },
  quickControlCard: {
    backgroundColor: colors.background.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    ...shadows.sm,
  },
  controlRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingVertical: spacing[1.5],
  },
  controlRowDivider: {
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  controlCopy: {
    flex: 1,
    gap: 2,
  },
  controlTitle: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
  },
  controlSubtitle: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  preferenceRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingVertical: spacing[1.5],
  },
  preferenceTrack: {
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  preferenceChip: {
    alignItems: 'center',
    backgroundColor: aiLightColors.underlaySurface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: spacing[2],
  },
  preferenceChipActive: {
    backgroundColor: aiLightColors.primarySoft,
    borderColor: aiLightColors.primary,
  },
  preferenceChipText: {
    ...typography.textStyles.caption,
    color: aiLightColors.mutedReadable,
  },
  preferenceChipTextActive: {
    color: aiLightColors.primaryActive,
    fontWeight: typography.weight.semibold,
  },
  favoritesCard: {
    backgroundColor: colors.background.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    ...shadows.sm,
  },
  favoritesHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
  },
  favoritesTitleWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  favoritesTitle: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
  },
  favoritesList: {
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  favoriteItemRow: {
    alignItems: 'center',
    borderBottomColor: aiLightColors.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: 40,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  favoritePreview: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    flex: 1,
  },
  favoriteTime: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
  },
  sectionHeader: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    fontWeight: typography.weight.semibold,
    marginBottom: spacing[1],
  },
  modelSection: {
    gap: spacing[2],
  },
  providerGroup: {
    gap: spacing[1.5],
    marginTop: spacing[1],
  },
  providerGroupLabel: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    paddingHorizontal: spacing[1],
  },
  modelRow: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: 52,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  modelRowActive: {
    backgroundColor: aiLightColors.primarySoft,
    borderColor: aiLightColors.primary,
  },
  modelIconWrap: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  modelMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  modelTitle: {
    ...typography.textStyles.body,
    color: aiLightColors.ink,
    fontWeight: typography.weight.medium,
  },
  modelSub: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
  },
  loadingWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
    paddingVertical: spacing[6],
  },
  loadingText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  emptyCard: {
    backgroundColor: aiLightColors.underlaySurface,
    borderRadius: radius.md,
    padding: spacing[4],
  },
  emptyText: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  footerButton: {
    alignItems: 'center',
    backgroundColor: aiLightColors.underlaySurface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
  },
  footerButtonText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: typography.weight.semibold,
  },
  pressed: {
    opacity: 0.78,
  },
});
