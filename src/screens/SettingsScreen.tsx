import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  EditorialSectionHeader,
} from '../components/EditorialListChrome';
import { useRouteFocus } from '../components/RootOverlayPortal';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import { getDefaultChatProviderId, listProviderCards } from '../ai/aiProviderService';
import type { PixorySpace } from '../database';
import { runWithDatabaseSpace } from '../database/db';
import {
  NOTIFICATION_DND_ENABLED_KEY,
  settingsRepository,
} from '../database/repositories/settingsRepository';
import { colors, typography } from '../design/tokens';
import {
  useAiSidebarStylePreference,
  useAiStreamingPacingPreference,
  useHomePageStylePreference,
} from '../services/aiChatPreferences';
import { getPersonalCredentialConfig } from '../services/personalSystemService';
import { useDeveloperMode } from '../utils/dev';

interface SettingsScreenProps {
  space: PixorySpace;
  onBack: () => void;
  onOpenDeveloperMode: () => void;
  onOpenDiagnostics: () => void;
  onOpenPasswordSecurity: () => void;
  onOpenAdvancedSettings: () => void;
  onOpenPerformanceSettings?: () => void;
  onOpenAppearanceSettings?: () => void;
  onOpenChatAppearance?: () => void;
  onOpenProviderSettings?: () => void;
  onOpenProfileInfo?: () => void;
  onOpenImCompanionSettings?: () => void;
  onOpenVoiceSettings?: () => void;
  onOpenNotificationSettings?: () => void;
  onOpenSystemSessions?: () => void;
}

interface SettingsRowItem {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  valueText?: string;
  valueAccent?: 'default' | 'warning' | 'mono';
  showRedDot?: boolean;
  onPress: () => void;
}

interface SettingsSectionConfig {
  key: string;
  title: string;
  items: SettingsRowItem[];
}

export function SettingsScreen({
  space,
  onBack,
  onOpenDeveloperMode,
  onOpenDiagnostics,
  onOpenPasswordSecurity,
  onOpenPerformanceSettings,
  onOpenAppearanceSettings,
  onOpenChatAppearance,
  onOpenProviderSettings,
  onOpenProfileInfo,
  onOpenImCompanionSettings,
  onOpenVoiceSettings,
  onOpenNotificationSettings,
}: SettingsScreenProps) {
  const developerMode = useDeveloperMode();
  const isFocused = useRouteFocus();
  const [pacingMode] = useAiStreamingPacingPreference(space);
  const [sidebarMode] = useAiSidebarStylePreference(space);
  const [homeStyleMode] = useHomePageStylePreference(space);
  const [diagnosticsEnabled, setDiagnosticsEnabledState] = useState(false);
  const [showSecurityRedDot, setShowSecurityRedDot] = useState(false);
  const [profileNickname, setProfileNickname] = useState<string | null>(null);
  const [providerSummary, setProviderSummary] = useState<{
    text: string;
    needsAttention: boolean;
  } | null>(null);
  const [imSettingsSummary, setImSettingsSummary] = useState<string | null>(null);
  const [notificationSummary, setNotificationSummary] = useState<string | null>(null);

  useEffect(() => {
    setProviderSummary(null);
    setImSettingsSummary(null);
    setNotificationSummary(null);
    setProfileNickname(null);
  }, [space]);

  useEffect(() => {
    if (!isFocused) return;
    let mounted = true;
    void runWithDatabaseSpace(space, async (db) => {
      const [diagSettings, rawImSettings, savedNickname, notifSettings, rawNotifDndEnabled] = await Promise.all([
        settingsRepository.getDiagnosticsSettings(db),
        settingsRepository.getValue(db, 'imCompanionGlobalSettings'),
        settingsRepository.getProfileNickname(db),
        settingsRepository.getNotificationSettings(db).catch(() => null),
        settingsRepository.getValue(db, NOTIFICATION_DND_ENABLED_KEY).catch(() => null),
      ]);
      return { diagSettings, rawImSettings, savedNickname, notifSettings, rawNotifDndEnabled };
    }).then(({ diagSettings, rawImSettings, savedNickname, notifSettings, rawNotifDndEnabled }) => {
      if (!mounted) return;
      setDiagnosticsEnabledState(diagSettings.enabled);
      const trimmedNickname = savedNickname?.trim() || null;
      setProfileNickname(trimmedNickname && trimmedNickname !== '本地空间' ? trimmedNickname : null);

      let parsedIm: Record<string, unknown> = {};
      try {
        parsedIm = rawImSettings ? (JSON.parse(rawImSettings) as Record<string, unknown>) : {};
        const intervalMode = typeof parsedIm.intervalMode === 'string' ? parsedIm.intervalMode : 'normal';
        const voiceOn = parsedIm.globalVoiceReplyEnabled !== false;
        const intervalLabel =
          intervalMode === 'fast'
            ? '紧凑节奏'
            : intervalMode === 'slow'
              ? '慵懒节奏'
              : intervalMode === 'random'
                ? '随机拟真'
                : '自然节奏';
        setImSettingsSummary(`${intervalLabel} · ${voiceOn ? '语音开' : '纯文本'}`);
      } catch {
        setImSettingsSummary('自然节奏 · 语音开');
      }

      if (notifSettings) {
        const effectiveDndEnabled =
          rawNotifDndEnabled !== null
            ? notifSettings.dndEnabled
            : parsedIm.globalDndEnabled !== false;
        const effectiveDndStart =
          rawNotifDndEnabled !== null
            ? notifSettings.dndStart
            : (typeof parsedIm.globalDndStartTime === 'string' && parsedIm.globalDndStartTime) ||
              notifSettings.dndStart;
        const effectiveDndEnd =
          rawNotifDndEnabled !== null
            ? notifSettings.dndEnd
            : (typeof parsedIm.globalDndEndTime === 'string' && parsedIm.globalDndEndTime) ||
              notifSettings.dndEnd;
        setNotificationSummary(
          !notifSettings.enabled
            ? '已关闭'
            : effectiveDndEnabled
              ? `免打扰 ${effectiveDndStart}-${effectiveDndEnd}`
              : '已开启',
        );
      }
    }).catch(() => {
      // 容错降级，避免锁库或瞬态读取错误触发未捕获拒绝
    });

    void Promise.all([listProviderCards(space), getDefaultChatProviderId(space)])
      .then(([cards, defaultId]) => {
        if (!mounted) return;
        const active =
          cards.find((c) => c.provider.id === defaultId) ??
          cards.find((c) => c.hasApiKey) ??
          cards[0] ??
          null;
        if (!active || !active.hasApiKey) {
          setProviderSummary({ text: '待配置密钥', needsAttention: true });
          return;
        }
        const modelLabel =
          active.models.find((m) => m.modelId === active.provider.defaultChatModelId)?.displayName ??
          active.provider.defaultChatModelId ??
          '';
        const concise = modelLabel
          ? `${active.provider.displayName} · ${modelLabel}`
          : active.provider.displayName;
        setProviderSummary({
          text: concise,
          needsAttention: active.provider.lastVerifyStatus === 'failed',
        });
      })
      .catch(() => {
        if (mounted) setProviderSummary(null);
      });

    void Promise.all([
      SecureStore.getItemAsync('pixory.personal.recoveryKeyPromptSeen'),
      getPersonalCredentialConfig(),
    ])
      .then(([seen, config]) => {
        if (mounted) {
          setShowSecurityRedDot(seen !== '1' && !config.hasRecoveryKey);
        }
      })
      .catch(() => {
        if (mounted) setShowSecurityRedDot(false);
      });

    return () => {
      mounted = false;
    };
  }, [isFocused, space]);

  const sections = useMemo<SettingsSectionConfig[]>(() => {
    const result: SettingsSectionConfig[] = [];

    const accountSecurityItems: SettingsRowItem[] = [];
    if (onOpenProfileInfo) {
      accountSecurityItems.push({
        key: 'profile-info',
        icon: 'person-outline',
        title: '个人资料',
        valueText: profileNickname ?? undefined,
        onPress: onOpenProfileInfo,
      });
    }
    accountSecurityItems.push({
      key: 'password-security',
      icon: 'shield-checkmark-outline',
      title: '安全与身份',
      showRedDot: showSecurityRedDot,
      onPress: onOpenPasswordSecurity,
    });
    result.push({
      key: 'account-security',
      title: '账号与安全',
      items: accountSecurityItems,
    });

    const conversationItems: SettingsRowItem[] = [];
    if (onOpenProviderSettings) {
      conversationItems.push({
        key: 'provider-settings',
        icon: 'hardware-chip-outline',
        title: '模型与服务',
        valueText: providerSummary?.text,
        valueAccent: providerSummary?.needsAttention ? 'warning' : 'mono',
        showRedDot: Boolean(providerSummary?.needsAttention),
        onPress: onOpenProviderSettings,
      });
    }
    if (onOpenImCompanionSettings) {
      conversationItems.push({
        key: 'im-companion-settings',
        icon: 'chatbubbles-outline',
        title: '伴聊设置',
        valueText: imSettingsSummary ?? undefined,
        onPress: onOpenImCompanionSettings,
      });
    }
    if (onOpenPerformanceSettings) {
      conversationItems.push({
        key: 'long-chat-settings',
        icon: 'reader-outline',
        title: '长聊设置',
        valueText: pacingMode === 'continuous' ? '平滑推流' : '机械打字机',
        onPress: onOpenPerformanceSettings,
      });
    }
    if (onOpenVoiceSettings) {
      conversationItems.push({
        key: 'voice-settings',
        icon: 'volume-medium-outline',
        title: '声音与朗读',
        onPress: onOpenVoiceSettings,
      });
    }
    if (conversationItems.length > 0) {
      result.push({
        key: 'model-conversation',
        title: '模型与对话',
        items: conversationItems,
      });
    }

    const displayNoticeItems: SettingsRowItem[] = [];
    if (onOpenAppearanceSettings) {
      displayNoticeItems.push({
        key: 'appearance-settings',
        icon: 'layers-outline',
        title: '页面外观',
        valueText: `${homeStyleMode === 'gallery' ? '画廊首页' : '简约首页'} · ${sidebarMode === 'push_scale' ? '推挤侧栏' : '覆盖侧栏'}`,
        onPress: onOpenAppearanceSettings,
      });
    }
    if (onOpenChatAppearance) {
      displayNoticeItems.push({
        key: 'chat-appearance-settings',
        icon: 'color-palette-outline',
        title: '对话气泡与排版',
        onPress: onOpenChatAppearance,
      });
    }
    if (onOpenNotificationSettings) {
      displayNoticeItems.push({
        key: 'notification-settings',
        icon: 'notifications-outline',
        title: '通知与免打扰',
        valueText: notificationSummary ?? undefined,
        onPress: onOpenNotificationSettings,
      });
    }
    if (displayNoticeItems.length > 0) {
      result.push({
        key: 'display-notification',
        title: '界面与通知',
        items: displayNoticeItems,
      });
    }

    if (developerMode) {
      result.push({
        key: 'developer',
        title: '开发与诊断',
        items: [
          {
            key: 'developer-diagnostics',
            icon: 'code-slash-outline',
            title: '开发与诊断',
            valueText: diagnosticsEnabled ? '监测已开' : undefined,
            onPress: onOpenDeveloperMode ?? onOpenDiagnostics,
          },
        ],
      });
    }

    return result;
  }, [
    developerMode,
    diagnosticsEnabled,
    homeStyleMode,
    imSettingsSummary,
    notificationSummary,
    onOpenAppearanceSettings,
    onOpenChatAppearance,
    onOpenDeveloperMode,
    onOpenDiagnostics,
    onOpenImCompanionSettings,
    onOpenNotificationSettings,
    onOpenPasswordSecurity,
    onOpenPerformanceSettings,
    onOpenProfileInfo,
    onOpenProviderSettings,
    onOpenVoiceSettings,
    pacingMode,
    profileNickname,
    providerSummary,
    showSecurityRedDot,
    sidebarMode,
  ]);

  return (
    <SettingsScaffold
      headerMode="compact"
      onBack={onBack}
      space={space}
      title="设置"
    >
      {({ theme }) => (
        <View style={styles.container}>
          {sections.map((section, sectionIndex) => (
            <View key={section.key} style={styles.sectionBlock}>
              <EditorialSectionHeader
                eyebrowColor={theme.eyebrowColor}
                first={sectionIndex === 0}
                hairlineColor={theme.hairlineColor}
                title={section.title}
              />
              {section.items.map((item, idx) => (
                <SettingsRow
                  hairlineColor={theme.hairlineColor}
                  icon={item.icon}
                  key={item.key}
                  onPress={item.onPress}
                  pressedBg={theme.rowPressedBg}
                  showBorder={idx < section.items.length - 1}
                  showRedDot={item.showRedDot}
                  title={item.title}
                  valueAccent={item.valueAccent}
                  valueText={item.valueText}
                />
              ))}
            </View>
          ))}
        </View>
      )}
    </SettingsScaffold>
  );
}

function SettingsRow({
  icon,
  title,
  valueText,
  valueAccent = 'default',
  onPress,
  showBorder,
  showRedDot,
  hairlineColor,
  pressedBg,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  valueText?: string;
  valueAccent?: 'default' | 'warning' | 'mono';
  onPress: () => void;
  showBorder?: boolean;
  showRedDot?: boolean;
  hairlineColor: string;
  pressedBg: string;
}) {
  return (
    <Pressable
      accessibilityLabel={valueText ? `${title}，${valueText}` : title}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: pressedBg }]}
      onPress={onPress}
    >
      <View style={styles.rowIcon}>
        <Ionicons name={icon} size={20} color="#1A1C1C" />
        {showRedDot && <View style={styles.redDot} />}
      </View>
      <View
        style={[
          styles.rowContent,
          showBorder && {
            borderBottomWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
            borderBottomColor: hairlineColor,
          },
        ]}
      >
        <Text style={styles.rowTitle}>{title}</Text>
        <View style={styles.rowRight}>
          {valueText ? (
            <Text
              numberOfLines={1}
              style={[
                styles.rowValue,
                valueAccent === 'mono' && styles.rowValueMono,
                valueAccent === 'warning' && styles.rowValueWarning,
              ]}
            >
              {valueText}
            </Text>
          ) : null}
          <Ionicons name="chevron-forward" size={17} color="rgba(24, 26, 31, 0.32)" />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'transparent',
    paddingBottom: 24,
  },
  sectionBlock: {
    backgroundColor: 'transparent',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    minHeight: 58,
    backgroundColor: 'transparent',
  },
  rowIcon: {
    width: 28,
    alignItems: 'flex-start',
    position: 'relative',
    marginRight: 4,
  },
  redDot: {
    position: 'absolute',
    top: -2,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.semantic.danger,
  },
  rowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 16,
    paddingVertical: 15,
    minHeight: 58,
  },
  rowTitle: {
    ...typography.textStyles.body,
    fontSize: 15,
    color: '#1A1C1C',
    fontWeight: '500',
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '52%',
  },
  rowValue: {
    fontSize: 13,
    color: 'rgba(24, 26, 31, 0.52)',
    flexShrink: 1,
  },
  rowValueMono: {
    fontFamily: typography.family.mono,
    fontSize: 12,
    includeFontPadding: false,
  },
  rowValueWarning: {
    color: colors.list.terracotta,
    fontWeight: '500',
  },
});
