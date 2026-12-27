import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  AppState,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EditorialSectionHeader } from '../components/EditorialListChrome';
import { useRouteFocus } from '../components/RootOverlayPortal';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import type { PixorySpace } from '../database';
import { runWithDatabaseSpace } from '../database/db';
import {
  NOTIFICATION_DND_ENABLED_KEY,
  settingsRepository,
  type NotificationSettingsRecord,
} from '../database/repositories/settingsRepository';
import { colors, radius, spacing, typography } from '../design/tokens';
import {
  checkNotificationPermission,
  openAppNotificationSettings,
  requestNotificationPermission,
} from '../im/services/imNotificationManager';
import { getImGlobalSettings, setImGlobalSettings } from '../im/services/imCompanionPreferences';

const DND_TIME_PRESETS = [
  { label: '22:00 ~ 06:30', start: '22:00', end: '06:30' },
  { label: '23:00 ~ 07:30', start: '23:00', end: '07:30' },
  { label: '23:00 ~ 08:00', start: '23:00', end: '08:00' },
  { label: '01:00 ~ 09:00', start: '01:00', end: '09:00' },
] as const;

interface NotificationSettingsScreenProps {
  onBack: () => void;
  space: PixorySpace;
}

export function NotificationSettingsScreen({
  onBack,
  space,
}: NotificationSettingsScreenProps) {
  const isFocused = useRouteFocus();
  const [hasSystemPermission, setHasSystemPermission] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [settings, setSettings] = useState<NotificationSettingsRecord>({
    enabled: true,
    showContent: true,
    showAvatar: true,
    dndEnabled: true,
    dndStart: '23:00',
    dndEnd: '08:00',
    vibrationEnabled: true,
  });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const activeSpaceRef = useRef<PixorySpace>(space);
  activeSpaceRef.current = space;
  const writeSeqRef = useRef(0);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setLoading(true);
    writeSeqRef.current += 1;
  }, [space]);

  useEffect(() => {
    if (!isFocused) return;
    let isMounted = true;

    const init = async () => {
      try {
        const [granted, dbResult, imGlobal] = await Promise.all([
          checkNotificationPermission(),
          runWithDatabaseSpace(space, async (db) => {
            const [cfg, rawDndEnabled] = await Promise.all([
              settingsRepository.getNotificationSettings(db),
              settingsRepository.getValue(db, NOTIFICATION_DND_ENABLED_KEY),
            ]);
            return { cfg, hasExplicitDnd: rawDndEnabled !== null };
          }).catch(() => null),
          getImGlobalSettings(space).catch(() => null),
        ]);
        if (!isMounted) return;
        setHasSystemPermission(granted);
        if (dbResult?.cfg) {
          const merged: NotificationSettingsRecord = dbResult.hasExplicitDnd
            ? dbResult.cfg
            : {
                ...dbResult.cfg,
                dndEnabled: imGlobal ? imGlobal.globalDndEnabled !== false : dbResult.cfg.dndEnabled,
                dndStart: imGlobal?.globalDndStartTime || dbResult.cfg.dndStart,
                dndEnd: imGlobal?.globalDndEndTime || dbResult.cfg.dndEnd,
              };
          setSettings(merged);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void init();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void checkNotificationPermission().then((granted) => {
          if (isMounted) setHasSystemPermission(granted);
        });
      }
    });

    return () => {
      isMounted = false;
      sub.remove();
    };
  }, [isFocused, space]);

  const updateSetting = useCallback(
    async (partial: Partial<NotificationSettingsRecord>) => {
      const targetSpace = space;
      const prevSettings = settingsRef.current;
      const isDndChange =
        partial.dndEnabled !== undefined ||
        partial.dndStart !== undefined ||
        partial.dndEnd !== undefined;
      const resolvedDndEnabled =
        partial.dndEnabled !== undefined ? partial.dndEnabled : prevSettings.dndEnabled;
      const nextSettings: NotificationSettingsRecord = { ...prevSettings, ...partial };
      const seq = ++writeSeqRef.current;
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      const persistPayload: Partial<NotificationSettingsRecord> = isDndChange
        ? { ...partial, dndEnabled: resolvedDndEnabled }
        : partial;

      const task = writeQueueRef.current.then(async () => {
        try {
          await runWithDatabaseSpace(targetSpace, (db) =>
            settingsRepository.saveNotificationSettings(db, persistPayload)
          );
          if (isDndChange) {
            await setImGlobalSettings(targetSpace, {
              ...(persistPayload.dndEnabled !== undefined ? { globalDndEnabled: persistPayload.dndEnabled } : {}),
              ...(persistPayload.dndStart !== undefined ? { globalDndStartTime: persistPayload.dndStart } : {}),
              ...(persistPayload.dndEnd !== undefined ? { globalDndEndTime: persistPayload.dndEnd } : {}),
            });
          }
        } catch {
          if (seq === writeSeqRef.current && activeSpaceRef.current === targetSpace) {
            settingsRef.current = prevSettings;
            setSettings(prevSettings);
          }
        }
      });
      writeQueueRef.current = task.catch(() => {});
      await task;
    },
    [space]
  );

  const handleRequestPermission = async () => {
    const granted = await requestNotificationPermission();
    if (!granted) {
      openAppNotificationSettings();
    } else {
      setHasSystemPermission(true);
    }
  };

  return (
    <SettingsScaffold
      contentContainerStyle={styles.scrollContent}
      onBack={onBack}
      space={space}
      title="通知与免打扰"
    >
      {({ theme }) => (
        <View style={styles.container}>
          {/* 系统通知权限警告横幅 */}
          {!hasSystemPermission && (
            <View style={styles.permissionAlertCard}>
              <View style={styles.alertHeaderRow}>
                <Ionicons color="#D97706" name="warning-outline" size={20} />
                <Text style={styles.alertTitle}>系统通知已被禁用</Text>
              </View>
              <Text style={styles.alertDesc}>
                Pixory 无法在后台发送主动消息与生活问候。建议在系统设置中允许通知权限。
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={handleRequestPermission}
                style={({ pressed }) => [styles.alertActionBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.alertActionBtnText}>前往系统设置开启</Text>
                <Ionicons color="#FFFFFF" name="chevron-forward" size={14} />
              </Pressable>
            </View>
          )}

          {/* 基础通知控制 */}
          <EditorialSectionHeader
            eyebrowColor={theme.eyebrowColor}
            first
            hairlineColor={theme.hairlineColor}
            showBottomHairline={false}
            title="基础设置"
          />
          <View style={styles.insetGroup}>
            <View style={styles.row}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>接收主动问候与通知</Text>
                <Text style={styles.rowDescription}>
                  开启后，将在日常白天依生活节奏主动向你发送关怀提醒
                </Text>
              </View>
              <Switch
                disabled={loading}
                onValueChange={(val) => void updateSetting({ enabled: val })}
                thumbColor="#FFFFFF"
                trackColor={{ false: '#D4D4D8', true: '#17191C' }}
                value={settings.enabled}
              />
            </View>

            <View style={[styles.row, styles.lastRow, !settings.enabled && styles.disabledRow]}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>通知振动提醒</Text>
                <Text style={styles.rowDescription}>来信或拍一拍唤醒时触发触觉轻振动</Text>
              </View>
              <Switch
                disabled={loading || !settings.enabled}
                onValueChange={(val) => void updateSetting({ vibrationEnabled: val })}
                thumbColor="#FFFFFF"
                trackColor={{ false: '#D4D4D8', true: '#17191C' }}
                value={settings.vibrationEnabled}
              />
            </View>
          </View>

          {/* 隐私防窥保护 */}
          <EditorialSectionHeader
            eyebrowColor={theme.eyebrowColor}
            hairlineColor={theme.hairlineColor}
            showBottomHairline={false}
            title="隐私与防偷窥"
          />
          <View style={styles.insetGroup}>
            <View style={[styles.row, !settings.enabled && styles.disabledRow]}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>显示消息详情正文</Text>
                <Text style={styles.rowDescription}>
                  {settings.showContent
                    ? '已开启：通知栏可直接预览发来的具体生活私信'
                    : '已隐藏：通知仅提示“你收到了一条新消息”，防止被他人窥见'}
                </Text>
              </View>
              <Switch
                disabled={loading || !settings.enabled}
                onValueChange={(val) => void updateSetting({ showContent: val })}
                thumbColor="#FFFFFF"
                trackColor={{ false: '#D4D4D8', true: '#17191C' }}
                value={settings.showContent}
              />
            </View>

            <View style={[styles.row, styles.lastRow, !settings.enabled && styles.disabledRow]}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>显示专属名称与身份</Text>
                <Text style={styles.rowDescription}>
                  {settings.showAvatar
                    ? '已开启：通知标题显示角色专属姓名（如“林浅浅”）'
                    : '已隐藏：通知标题统一显示“新消息”，保护角色隐私身份'}
                </Text>
              </View>
              <Switch
                disabled={loading || !settings.enabled}
                onValueChange={(val) => void updateSetting({ showAvatar: val })}
                thumbColor="#FFFFFF"
                trackColor={{ false: '#D4D4D8', true: '#17191C' }}
                value={settings.showAvatar}
              />
            </View>
          </View>

          {/* 夜间免打扰（与伴聊全局作息同步） */}
          <EditorialSectionHeader
            eyebrowColor={theme.eyebrowColor}
            hairlineColor={theme.hairlineColor}
            showBottomHairline={false}
            title="夜间免打扰（与伴聊作息同步）"
          />
          <View style={styles.insetGroup}>
            <View style={[styles.row, !settings.dndEnabled && styles.lastRow, !settings.enabled && styles.disabledRow]}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>夜间免打扰模式</Text>
                <Text style={styles.rowDescription}>
                  {settings.dndStart} 至次日 {settings.dndEnd} 静默不推送，主动问候顺延至次日苏醒
                </Text>
              </View>
              <Switch
                disabled={loading || !settings.enabled}
                onValueChange={(val) => void updateSetting({ dndEnabled: val })}
                thumbColor="#FFFFFF"
                trackColor={{ false: '#D4D4D8', true: '#17191C' }}
                value={settings.dndEnabled}
              />
            </View>

            {settings.dndEnabled ? (
              <View style={[styles.dndPresetsBlock, !settings.enabled && styles.disabledRow]}>
                <Text style={styles.dndPresetsLabel}>免打扰时段</Text>
                <View style={styles.dndPresetsRow}>
                  {DND_TIME_PRESETS.map((preset) => {
                    const active =
                      settings.dndStart === preset.start && settings.dndEnd === preset.end;
                    return (
                      <Pressable
                        key={preset.label}
                        disabled={loading || !settings.enabled}
                        onPress={() =>
                          void updateSetting({ dndStart: preset.start, dndEnd: preset.end })
                        }
                        style={[
                          styles.dndPresetChip,
                          active && styles.dndPresetChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dndPresetChipText,
                            active && styles.dndPresetChipTextActive,
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>
        </View>
      )}
    </SettingsScaffold>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 0,
  },
  container: {
    paddingTop: spacing[1],
    paddingBottom: spacing[6],
    backgroundColor: 'transparent',
    gap: spacing[2],
  },
  permissionAlertCard: {
    marginHorizontal: spacing[4],
    marginTop: spacing[2],
    padding: spacing[3],
    backgroundColor: '#FFFBEB',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#FDE68A',
    gap: spacing[2],
  },
  alertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  alertTitle: {
    ...typography.textStyles.body,
    fontSize: 14,
    fontWeight: '600',
    color: '#92400E',
  },
  alertDesc: {
    fontSize: 12,
    color: '#B45309',
    lineHeight: 18,
  },
  alertActionBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.xs,
    marginTop: 4,
  },
  alertActionBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  btnPressed: {
    opacity: 0.85,
  },
  insetGroup: {
    backgroundColor: '#FCFBF8',
    borderRadius: radius.lg,
    marginHorizontal: spacing[4],
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.list.hairline,
  },
  lastRow: {
    borderBottomWidth: 0,
  },
  disabledRow: {
    opacity: 0.45,
  },
  rowContent: {
    flex: 1,
    marginRight: spacing[3],
    gap: 3,
  },
  rowTitle: {
    ...typography.textStyles.body,
    fontSize: 15,
    fontWeight: '500',
    color: colors.text.primary,
  },
  rowDescription: {
    fontSize: 12,
    color: colors.text.secondary,
    lineHeight: 17,
  },
  dndPresetsBlock: {
    paddingHorizontal: spacing[4],
    paddingVertical: 12,
    gap: 8,
  },
  dndPresetsLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.list.inkSecondary,
  },
  dndPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dndPresetChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    backgroundColor: '#FFFFFF',
  },
  dndPresetChipActive: {
    backgroundColor: '#17191C',
    borderColor: '#17191C',
  },
  dndPresetChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.list.inkPrimary,
    fontVariant: ['tabular-nums'],
  },
  dndPresetChipTextActive: {
    color: '#FFFFFF',
  },
});
