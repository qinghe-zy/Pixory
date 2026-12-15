import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  EditorialSectionHeader,
} from '../components/EditorialListChrome';
import { ScreenScaffold } from '../components/ScreenScaffold';
import { SoftMistPageBackdrop } from '../components/SoftMistPageBackdrop';
import type { PixorySpace } from '../database';
import { runWithDatabaseSpace } from '../database/db';
import { settingsRepository } from '../database/repositories/settingsRepository';
import { colors, typography } from '../design/tokens';
import { useUserSoftMistBackdrop } from '../hooks/useSoftMistBackdrop';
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
  onOpenAdvancedSettings,
  onOpenPerformanceSettings,
  onOpenAppearanceSettings,
  onOpenProviderSettings,
  onOpenProfileInfo,
  onOpenImCompanionSettings,
  onOpenVoiceSettings,
  onOpenNotificationSettings,
  onOpenSystemSessions,
}: SettingsScreenProps) {
  const developerMode = useDeveloperMode();
  const [diagnosticsEnabled, setDiagnosticsEnabledState] = useState(false);
  const [showSecurityRedDot, setShowSecurityRedDot] = useState(false);
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useUserSoftMistBackdrop(space);

  useEffect(() => {
    let mounted = true;
    void runWithDatabaseSpace(space, (db) => settingsRepository.getDiagnosticsSettings(db)).then((settings) => {
      if (mounted) setDiagnosticsEnabledState(settings.enabled);
    });

    Promise.all([
      SecureStore.getItemAsync('pixory.personal.recoveryKeyPromptSeen'),
      getPersonalCredentialConfig(),
    ]).then(([seen, config]) => {
      if (mounted) {
        setShowSecurityRedDot(seen !== '1' && !config.hasRecoveryKey);
      }
    });

    return () => {
      mounted = false;
    };
  }, [space]);

  const sections = useMemo<SettingsSectionConfig[]>(() => {
    const result: SettingsSectionConfig[] = [];

    if (onOpenProfileInfo) {
      result.push({
        key: 'account',
        title: '账号与资料',
        items: [
          {
            key: 'profile-info',
            icon: 'person-outline',
            title: '个人信息',
            valueText: '头像、昵称与圆角',
            onPress: onOpenProfileInfo,
          },
        ],
      });
    }

    const securityItems: SettingsRowItem[] = [
      {
        key: 'password-security',
        icon: 'shield-checkmark-outline',
        title: '密码与安全',
        showRedDot: showSecurityRedDot,
        onPress: onOpenPasswordSecurity,
      },
      {
        key: 'advanced-settings',
        icon: 'options-outline',
        title: '更多设置',
        onPress: onOpenAdvancedSettings,
      },
    ];
    if (onOpenSystemSessions) {
      securityItems.push({
        key: 'system-sessions',
        icon: 'cube-outline',
        title: '系统会话',
        valueText: '管家与传输助手',
        onPress: onOpenSystemSessions,
      });
    }
    result.push({
      key: 'security-general',
      title: '安全与通用',
      items: securityItems,
    });

    const experienceItems: SettingsRowItem[] = [];
    if (onOpenProviderSettings) {
      experienceItems.push({
        key: 'provider-settings',
        icon: 'hardware-chip-outline',
        title: '全局默认模型',
        onPress: onOpenProviderSettings,
      });
    }
    if (onOpenPerformanceSettings) {
      experienceItems.push({
        key: 'performance-settings',
        icon: 'speedometer-outline',
        title: '性能设置',
        onPress: onOpenPerformanceSettings,
      });
    }
    if (onOpenAppearanceSettings) {
      experienceItems.push({
        key: 'appearance-settings',
        icon: 'color-palette-outline',
        title: '外观设置',
        onPress: onOpenAppearanceSettings,
      });
    }
    if (onOpenImCompanionSettings) {
      experienceItems.push({
        key: 'im-companion-settings',
        icon: 'chatbubbles-outline',
        title: '聊天设置',
        onPress: onOpenImCompanionSettings,
      });
    }
    if (onOpenVoiceSettings) {
      experienceItems.push({
        key: 'voice-settings',
        icon: 'volume-medium-outline',
        title: '声音与朗读',
        onPress: onOpenVoiceSettings,
      });
    }
    if (onOpenNotificationSettings) {
      experienceItems.push({
        key: 'notification-settings',
        icon: 'notifications-outline',
        title: '通知管理',
        onPress: onOpenNotificationSettings,
      });
    }
    if (experienceItems.length > 0) {
      result.push({
        key: 'model-experience',
        title: '模型与体验',
        items: experienceItems,
      });
    }

    if (developerMode) {
      result.push({
        key: 'developer',
        title: '开发与诊断',
        items: [
          {
            key: 'developer-mode',
            icon: 'code-slash-outline',
            title: '开发者工具',
            onPress: onOpenDeveloperMode,
          },
          {
            key: 'diagnostics',
            icon: 'bug-outline',
            title: '诊断与日志',
            valueText: diagnosticsEnabled ? '已开启' : undefined,
            onPress: onOpenDiagnostics,
          },
        ],
      });
    }

    return result;
  }, [
    developerMode,
    diagnosticsEnabled,
    onOpenAdvancedSettings,
    onOpenAppearanceSettings,
    onOpenDeveloperMode,
    onOpenDiagnostics,
    onOpenImCompanionSettings,
    onOpenNotificationSettings,
    onOpenPasswordSecurity,
    onOpenPerformanceSettings,
    onOpenProfileInfo,
    onOpenProviderSettings,
    onOpenSystemSessions,
    onOpenVoiceSettings,
    showSecurityRedDot,
  ]);

  return (
    <View style={styles.screenRoot}>
      <SoftMistPageBackdrop
        coverUri={backdropCoverUri}
        space={space}
        theme={backdropTheme}
      />
      <ScreenScaffold
        backgroundColor="transparent"
        contentContainerStyle={styles.scrollContent}
        headerStyle={styles.header}
        onBack={onBack}
        scrollable
        title="设置"
      >
        <View style={styles.container}>
          {sections.map((section, sectionIndex) => (
            <View key={section.key} style={styles.sectionBlock}>
              <EditorialSectionHeader
                eyebrowColor={backdropTheme.eyebrowColor}
                first={sectionIndex === 0}
                hairlineColor={backdropTheme.hairlineColor}
                title={section.title}
              />
              {section.items.map((item, idx) => (
                <SettingsRow
                  hairlineColor={backdropTheme.hairlineColor}
                  icon={item.icon}
                  key={item.key}
                  onPress={item.onPress}
                  pressedBg={backdropTheme.rowPressedBg}
                  showBorder={idx < section.items.length - 1}
                  showRedDot={item.showRedDot}
                  title={item.title}
                  valueText={item.valueText}
                />
              ))}
            </View>
          ))}
        </View>
      </ScreenScaffold>
    </View>
  );
}

function SettingsRow({
  icon,
  title,
  valueText,
  onPress,
  showBorder,
  showRedDot,
  hairlineColor,
  pressedBg,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  valueText?: string;
  onPress: () => void;
  showBorder?: boolean;
  showRedDot?: boolean;
  hairlineColor: string;
  pressedBg: string;
}) {
  return (
    <Pressable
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
          {valueText ? <Text style={styles.rowValue}>{valueText}</Text> : null}
          <Ionicons name="chevron-forward" size={17} color="rgba(24, 26, 31, 0.32)" />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 0,
    gap: 0,
  },
  header: {
    backgroundColor: 'transparent',
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  container: {
    backgroundColor: 'transparent',
    paddingTop: 4,
    paddingBottom: 32,
  },
  sectionBlock: {
    backgroundColor: 'transparent',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    minHeight: 60,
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
    paddingVertical: 16,
    minHeight: 60,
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
  },
  rowValue: {
    fontSize: 13,
    color: 'rgba(24, 26, 31, 0.52)',
  },
});
