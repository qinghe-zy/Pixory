import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { StorageAccessFramework } from 'expo-file-system/legacy';
import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Switch, Text, ToastAndroid, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import * as SecureStore from 'expo-secure-store';

import { AppDialog } from '../components/AppDialog';
import { EditorialSectionHeader } from '../components/EditorialListChrome';
import { InWindowModal as Modal } from '../components/InWindowModal';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import type { PixorySpace } from '../database';
import { colors, radius, spacing, typography } from '../design/tokens';
import { UidService } from '../services/uidService';
import {
  changePersonalPassword,
  DEFAULT_PERSONAL_BACKGROUND_LOCK_TIMEOUT_MS,
  enrollPersonalBiometric,
  generateAndSetRecoveryKey,
  getPersonalBackgroundLockLabel,
  getPersonalBackgroundLockTimeoutMs,
  getPersonalCredentialConfig,
  getPersonalRecoveryKeyPlain,
  PERSONAL_BACKGROUND_LOCK_OPTIONS,
  PersonalBackgroundLockTimeoutMs,
  PersonalCredentialConfig,
  setDefaultUnlockMethod,
  setPersonalBackgroundLockTimeoutMs,
  setPersonalFingerprintEnabled,
  verifyPersonalPassword,
} from '../services/personalSystemService';
import { PersonalUnlockModal } from '../components/PersonalUnlockModal';
import { PersonalChangePasswordModal } from '../components/personal-auth/PersonalChangePasswordModal';
import { RecoveryKeyModal } from '../components/RecoveryKeyModal';

interface Props {
  isPersonalUnlocked?: boolean;
  space?: PixorySpace;
  onBack: () => void;
}

export function PasswordAndSecurityScreen({
  isPersonalUnlocked = false,
  space = 'normal',
  onBack,
}: Props) {
  const [config, setConfig] = useState<PersonalCredentialConfig | null>(null);
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [gateVerified, setGateVerified] = useState(isPersonalUnlocked);
  const [gateVisible, setGateVisible] = useState(false);
  const [backgroundLockTimeoutMs, setBackgroundLockTimeoutMs] = useState<PersonalBackgroundLockTimeoutMs>(
    DEFAULT_PERSONAL_BACKGROUND_LOCK_TIMEOUT_MS
  );
  const [lockTimeoutModalVisible, setLockTimeoutModalVisible] = useState(false);
  
  const [changePasswordVisible, setChangePasswordVisible] = useState(false);
  const [loading] = useState(false);

  const [recoveryModalVisible, setRecoveryModalVisible] = useState(false);
  const [currentRecoveryKey, setCurrentRecoveryKey] = useState('');
  const [verifyForRecoveryVisible, setVerifyForRecoveryVisible] = useState(false);
  const [redDotSeen, setRedDotSeen] = useState(true);
  const [noticeDialog, setNoticeDialog] = useState<{ title: string; message: string; danger?: boolean } | null>(null);

  const mountedRef = useRef(true);
  const gateVerifiedRef = useRef(isPersonalUnlocked);
  const prevPersonalUnlockedRef = useRef(isPersonalUnlocked);
  const hasCredentialRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setCurrentRecoveryKey('');
    };
  }, []);

  // Re-lock immediately if personal space transitions unlocked -> locked (e.g. background auto-lock)
  useEffect(() => {
    const wasUnlocked = prevPersonalUnlockedRef.current;
    prevPersonalUnlockedRef.current = isPersonalUnlocked;

    if (isPersonalUnlocked) {
      gateVerifiedRef.current = true;
      setGateVerified(true);
      setGateVisible(false);
    } else if (wasUnlocked) {
      gateVerifiedRef.current = false;
      setGateVerified(false);
      setCurrentRecoveryKey('');
      setRecoveryModalVisible(false);
      setChangePasswordVisible(false);
      setVerifyForRecoveryVisible(false);
      setLockTimeoutModalVisible(false);
      if (hasCredentialRef.current) {
        setGateVisible(true);
      }
    }
  }, [isPersonalUnlocked]);

  // Scrub plaintext recovery key from JS state whenever the app goes to background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        setRecoveryModalVisible(false);
        setCurrentRecoveryKey('');
      }
    });
    return () => sub.remove();
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const [cfg, timeoutMs, seen] = await Promise.all([
        getPersonalCredentialConfig(),
        getPersonalBackgroundLockTimeoutMs(),
        SecureStore.getItemAsync('pixory.personal.recoveryKeyPromptSeen').catch(() => null),
      ]);
      if (!mountedRef.current) return;
      hasCredentialRef.current = cfg.hasCredential;
      setConfig(cfg);
      setBackgroundLockTimeoutMs(timeoutMs);
      setRedDotSeen(seen === '1');

      if (cfg.hasCredential && !isPersonalUnlocked && !gateVerifiedRef.current) {
        setGateVisible(true);
      } else {
        gateVerifiedRef.current = true;
        setGateVerified(true);
        setGateVisible(false);
      }
    } catch {}
  }, [isPersonalUnlocked]);

  useEffect(() => {
    void loadConfig();
    void LocalAuthentication.hasHardwareAsync()
      .then((has) => {
        if (mountedRef.current) setBiometricSupported(has);
      })
      .catch(() => {});
  }, [loadConfig]);

  async function handleToggleFingerprint(val: boolean) {
    if (val) {
      if (!config?.hasCredential) {
        if (Platform.OS === 'android') {
          ToastAndroid.show('请先设置隐私密码', ToastAndroid.SHORT);
        } else {
          setNoticeDialog({ title: '提示', message: '请先设置隐私密码后再开启指纹解锁。' });
        }
        return;
      }
      try {
        await enrollPersonalBiometric();
      } catch (error) {
        const message = error instanceof Error ? error.message : '开启指纹解锁失败';
        if (!message.includes('已取消')) {
          if (Platform.OS === 'android') {
            ToastAndroid.show(message, ToastAndroid.SHORT);
          } else {
            setNoticeDialog({ title: '无法开启指纹解锁', message });
          }
        }
        return;
      }
    } else {
      await setPersonalFingerprintEnabled(false);
    }
    await loadConfig();
  }

  async function handleSelectBackgroundLockTimeout(timeoutMs: PersonalBackgroundLockTimeoutMs) {
    await setPersonalBackgroundLockTimeoutMs(timeoutMs);
    setBackgroundLockTimeoutMs(timeoutMs);
    setLockTimeoutModalVisible(false);
    if (Platform.OS === 'android') {
      ToastAndroid.show(`后台锁定已设为「${getPersonalBackgroundLockLabel(timeoutMs)}」`, ToastAndroid.SHORT);
    }
  }

  async function handleSetDefaultMethod(method: 'password' | 'pattern') {
    await setDefaultUnlockMethod(method);
    await loadConfig();
    if (Platform.OS === 'android') {
      ToastAndroid.show('默认解锁方式已更改', ToastAndroid.SHORT);
    }
  }

  function handleOpenChangePassword() {
    setChangePasswordVisible(true);
  }

  async function handleExportIdentity() {
    try {
      await UidService.getUid();

      const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted) return;

      await UidService.exportIdentity(permissions.directoryUri);
      setNoticeDialog({
        title: '凭证导出成功',
        message: '数字身份防伪凭证已保存至所选系统目录，请妥善保管该私钥文件。',
      });
    } catch (e: unknown) {
      setNoticeDialog({
        title: '导出失败',
        message: e instanceof Error ? e.message : '无法导出身份凭证，请检查目录写入权限。',
        danger: true,
      });
    }
  }

  async function handleImportIdentity() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;

      const fileUri = result.assets[0].uri;
      const success = await UidService.importIdentity(fileUri);
      if (success) {
        setNoticeDialog({
          title: '凭证载入成功',
          message: '防伪校验通过。建议重启应用以完整刷新本地身份标识。',
        });
      } else {
        setNoticeDialog({
          title: '凭证校验未通过',
          message: '防伪验签失败，所选文件格式不匹配或已被篡改。',
          danger: true,
        });
      }
    } catch (e: unknown) {
      setNoticeDialog({
        title: '载入失败',
        message: e instanceof Error ? e.message : '读取身份凭证失败。',
        danger: true,
      });
    }
  }

  return (
    <>
      <SettingsScaffold
        contentContainerStyle={styles.scrollContent}
        hideTopBar={gateVisible}
        onBack={onBack}
        space={space}
        title="安全与身份"
      >
        {({ theme }) =>
          gateVerified ? (
            <View style={styles.container}>
              <EditorialSectionHeader
                eyebrowColor={theme.eyebrowColor}
                first
                hairlineColor={theme.hairlineColor}
                showBottomHairline={false}
                title="隐私解锁与锁定"
              />
              {/* 解锁方式设置 */}
              <View style={styles.insetGroup}>
          {biometricSupported && (
            <View style={[styles.row, styles.rowBorder]}>
              <View style={styles.iconWrap}>
                <Ionicons color={colors.text.title} name="finger-print-outline" size={20} />
              </View>
              <View style={styles.copy}>
                <Text style={styles.rowTitle}>指纹/面容解锁</Text>
                <Text style={styles.rowSubtitle}>使用本机指纹（系统新增指纹时自动失效）</Text>
              </View>
              <Switch
                value={config?.fingerprintEnabled ?? false}
                onValueChange={(val) => void handleToggleFingerprint(val)}
                thumbColor={colors.background.surface}
                trackColor={{ true: colors.primary.active, false: colors.border.subtle }}
              />
            </View>
          )}

          <View style={[styles.row, styles.rowBorder]}>
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="keypad-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.rowTitle}>优先使用数字/字母密码</Text>
            </View>
            <Switch
              value={config?.defaultMethod === 'password'}
              onValueChange={(val) => {
                if (config?.hasPassword && config?.hasPattern) {
                  void handleSetDefaultMethod(val ? 'password' : 'pattern');
                }
              }}
              disabled={!config?.hasPassword || !config?.hasPattern}
              thumbColor={colors.background.surface}
              trackColor={{ true: colors.primary.active, false: colors.border.subtle }}
            />
          </View>

          {config?.hasPattern && (
            <View style={[styles.row, styles.rowBorder]}>
              <View style={styles.iconWrap}>
                <Ionicons color={colors.text.title} name="grid-outline" size={20} />
              </View>
              <View style={styles.copy}>
                <Text style={styles.rowTitle}>优先使用图案密码</Text>
              </View>
              <Switch
                value={config?.defaultMethod === 'pattern'}
                onValueChange={(val) => {
                  if (config?.hasPassword && config?.hasPattern) {
                    void handleSetDefaultMethod(val ? 'pattern' : 'password');
                  }
                }}
                disabled={!config?.hasPassword || !config?.hasPattern}
                thumbColor={colors.background.surface}
                trackColor={{ true: colors.primary.active, false: colors.border.subtle }}
              />
            </View>
          )}

          <Pressable
            onPress={() => setLockTimeoutModalVisible(true)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="timer-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.rowTitle}>后台自动锁定</Text>
              {backgroundLockTimeoutMs === -1 ? (
                <Text style={styles.rowSubtitle}>退到后台仍会模糊多任务卡片，但不自动退出</Text>
              ) : null}
            </View>
            <Text style={styles.rowValue}>{getPersonalBackgroundLockLabel(backgroundLockTimeoutMs)}</Text>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={17} />
          </Pressable>
        </View>

        {/* 密码管理 */}
        <EditorialSectionHeader
          eyebrowColor={theme.eyebrowColor}
          hairlineColor={theme.hairlineColor}
          showBottomHairline={false}
          title="隐私密码与恢复"
        />
        <View style={styles.insetGroup}>
          <Pressable
            onPress={handleOpenChangePassword}
            style={({ pressed }) => [styles.row, styles.rowBorder, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="shield-checkmark-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.rowTitle}>更新隐私密码</Text>
            </View>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={17} />
          </Pressable>

          <Pressable
            onPress={() => {
              setVerifyForRecoveryVisible(true);
            }}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="key-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
                <Text style={styles.rowTitle}>备份/重置恢复密钥</Text>
                {(!redDotSeen && !config?.hasRecoveryKey) && (
                  <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.semantic.danger }} />
                )}
              </View>
            </View>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={17} />
          </Pressable>
        </View>

        {/* 数字身份凭证（原「更多设置」合入） */}
        <EditorialSectionHeader
          eyebrowColor={theme.eyebrowColor}
          hairlineColor={theme.hairlineColor}
          showBottomHairline={false}
          title="数字身份凭证"
        />
        <View style={styles.insetGroup}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void handleExportIdentity()}
            style={({ pressed }) => [styles.row, styles.rowBorder, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="id-card-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.rowTitle}>导出数字身份凭证</Text>
              <Text style={styles.rowSubtitle}>备份本机防伪私钥证明至外部安全目录</Text>
            </View>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={17} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => void handleImportIdentity()}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={colors.text.title} name="download-outline" size={20} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.rowTitle}>载入数字身份凭证</Text>
              <Text style={styles.rowSubtitle}>从已有私钥文件校验并恢复身份标识</Text>
            </View>
            <Ionicons color={colors.text.tertiary} name="chevron-forward" size={17} />
          </Pressable>
        </View>

      </View>
      ) : (
        <View style={styles.gatePlaceholder} />
      )}
      </SettingsScaffold>

      <PersonalChangePasswordModal
        config={config}
        onClose={() => setChangePasswordVisible(false)}
        onConfigChange={setConfig}
        onSubmit={async (currentSecret, nextSecret, method) => {
          await changePersonalPassword(currentSecret, nextSecret, method);
          await loadConfig();
          if (Platform.OS === 'android') {
            ToastAndroid.show('密码修改成功', ToastAndroid.SHORT);
          }
        }}
        overlayOrder={210}
        requireConfirmForDigital
        visible={changePasswordVisible}
      />

      <Modal
        animationType="fade"
        onRequestClose={() => setLockTimeoutModalVisible(false)}
        statusBarTranslucent
        transparent
        visible={lockTimeoutModalVisible}
      >
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable onPress={() => setLockTimeoutModalVisible(false)} style={modalStyles.backdrop}>
          <Pressable onPress={() => undefined} style={modalStyles.panel}>
            <View style={modalStyles.header}>
              <View style={modalStyles.iconWrap}>
                <Ionicons color={colors.primary.active} name="timer-outline" size={22} />
              </View>
              <View style={modalStyles.titleCopy}>
                <Text style={modalStyles.title}>后台自动锁定时间</Text>
                <Text style={modalStyles.description}>切换出 App 超过设定时长后自动锁定隐私空间</Text>
              </View>
              <Pressable hitSlop={10} onPress={() => setLockTimeoutModalVisible(false)} style={({ pressed }) => [modalStyles.closeButton, pressed && modalStyles.pressed]}>
                <Ionicons color={colors.text.secondary} name="close" size={18} />
              </Pressable>
            </View>
            <View style={styles.optionList}>
              {PERSONAL_BACKGROUND_LOCK_OPTIONS.map((option) => {
                const selected = option.value === backgroundLockTimeoutMs;
                return (
                  <Pressable
                    key={String(option.value)}
                    onPress={() => void handleSelectBackgroundLockTimeout(option.value)}
                    style={({ pressed }) => [
                      styles.optionRow,
                      selected && styles.optionRowSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>
                      {option.label}
                    </Text>
                    {selected ? <Ionicons color={colors.primary.active} name="checkmark" size={18} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <PersonalUnlockModal
        visible={gateVisible}
        topActionIcon="back"
        onClose={() => {
          setGateVisible(false);
          onBack();
        }}
        hasCredential={config?.hasCredential || false}
        loading={loading}
        title="验证隐私密码"
        description="进入密码与安全设置前，请先完成身份验证。"
        hideActions={true}
        onSetup={async () => {}}
        onChangePassword={async () => {}}
        onResetPersonalData={async () => {}}
        onUnlock={async (secret) => {
          const result = await verifyPersonalPassword(secret);
          if (result.ok) {
            gateVerifiedRef.current = true;
            setGateVerified(true);
            setGateVisible(false);
          } else {
            throw new Error(result.message ?? '密码或验证失败');
          }
        }}
      />

      <PersonalUnlockModal
        visible={verifyForRecoveryVisible}
        onClose={() => setVerifyForRecoveryVisible(false)}
        hasCredential={config?.hasCredential || false}
        loading={loading}
        title="验证身份"
        description="为保障安全，请先验证您的身份。"
        hideActions={true}
        onSetup={async () => {}}
        onChangePassword={async () => {}}
        onResetPersonalData={async () => {}}
        onUnlock={async (secret) => {
          const result = await verifyPersonalPassword(secret);
          if (result.ok) {
            setVerifyForRecoveryVisible(false);
            await SecureStore.setItemAsync('pixory.personal.recoveryKeyPromptSeen', '1');
            setRedDotSeen(true);
            let rk = await getPersonalRecoveryKeyPlain();
            if (!rk) {
              rk = await generateAndSetRecoveryKey();
              setConfig((prev) => (prev ? { ...prev, hasRecoveryKey: true } : null));
            }
            setCurrentRecoveryKey(rk);
            setRecoveryModalVisible(true);
          } else {
            throw new Error(result.message ?? '密码或验证失败');
          }
        }}
      />

      <RecoveryKeyModal
        visible={recoveryModalVisible}
        onClose={() => {
          setRecoveryModalVisible(false);
          setCurrentRecoveryKey('');
        }}
        initialKey={currentRecoveryKey}
      />

      <AppDialog
        appearance="opaqueMonochrome"
        danger={noticeDialog?.danger}
        message={noticeDialog?.message}
        onClose={() => setNoticeDialog(null)}
        onPrimary={() => setNoticeDialog(null)}
        primaryLabel="确定"
        secondaryLabel={null}
        title={noticeDialog?.title ?? ''}
        visible={Boolean(noticeDialog)}
      />
    </>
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
  insetGroup: {
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    overflow: 'hidden',
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    minHeight: 54,
    backgroundColor: 'transparent',
  },
  rowBorder: {
    borderBottomColor: colors.list.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconWrap: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    width: 28,
    marginRight: spacing[1],
  },
  copy: {
    flex: 1,
  },
  rowTitle: {
    ...typography.textStyles.body,
    fontSize: typography.size.body,
    color: colors.text.title,
    fontWeight: '500',
  },
  rowSubtitle: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    marginTop: 2,
  },
  rowValue: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    marginRight: spacing[1],
  },
  gatePlaceholder: {
    flex: 1,
    minHeight: 240,
  },
  optionList: {
    gap: spacing[1],
  },
  optionRow: {
    alignItems: 'center',
    borderRadius: radius.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
  },
  optionRowSelected: {
    backgroundColor: colors.primary.weak,
  },
  optionLabel: {
    ...typography.textStyles.body,
    color: colors.text.title,
  },
  optionLabelSelected: {
    color: colors.primary.active,
    fontWeight: '600',
  },
  pressed: {
    backgroundColor: colors.list.rowPressed,
  },
});

const modalStyles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(20, 24, 28, 0.42)',
    justifyContent: 'center',
    padding: spacing[4],
  },
  panel: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    maxWidth: 420,
    overflow: 'hidden',
    padding: spacing[4],
    width: '100%',
  },
  header: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing[3],
  },
  iconWrap: {
    alignItems: 'center',
    backgroundColor: colors.primary.weak,
    borderRadius: radius.md,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  titleCopy: {
    flex: 1,
    gap: spacing[1],
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.title,
  },
  description: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  closeButton: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  pressed: {
    opacity: 0.78,
  },
});
