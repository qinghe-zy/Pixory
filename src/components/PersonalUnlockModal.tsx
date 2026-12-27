import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, ToastAndroid, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import { colors, radius, spacing, typography } from '../design/tokens';
import {
  authenticatePersonalBiometric,
  formatPersonalLockCountdown,
  getPersonalCredentialConfig,
  getPersonalLockStatus,
  MAX_PERSONAL_UNLOCK_FAILURES,
  PersonalCredentialConfig,
  PersonalLockStatus,
  resetPasswordWithRecoveryKey,
  subscribePersonalLockStatus,
  verifyRecoveryKey,
} from '../services/personalSystemService';
import { AppDialog } from './AppDialog';
import { InWindowModal } from './InWindowModal';
import { PasswordInput } from './PasswordInput';
import { PersonalAuthFullscreenShell } from './personal-auth/PersonalAuthFullscreenShell';
import { PersonalChangePasswordModal } from './personal-auth/PersonalChangePasswordModal';
import { PrimaryButton } from './PrimaryButton';
import { SecurityUnlockModule, type PatternUnlockStatus } from './SecurityUnlockModule';

interface PersonalUnlockModalProps {
  hasCredential: boolean | null;
  loading: boolean;
  visible: boolean;
  lockedUntil?: string | null;
  title?: string;
  description?: string;
  biometricPromptTitle?: string;
  hideActions?: boolean;
  topActionIcon?: 'close' | 'back';
  onClose: () => void;
  onSetup: (secret: string, method?: 'password' | 'pattern') => Promise<void>;
  onUnlock: (secret: string) => Promise<void>;
  onChangePassword: (
    currentSecret: string,
    nextSecret: string,
    method?: 'password' | 'pattern'
  ) => Promise<void>;
  onResetPersonalData: () => Promise<void>;
}

export function PersonalUnlockModal({
  hasCredential,
  loading,
  visible,
  lockedUntil: externalLockedUntil,
  title,
  description,
  biometricPromptTitle,
  hideActions,
  topActionIcon = 'close',
  onClose,
  onSetup,
  onUnlock,
  onChangePassword,
  onResetPersonalData,
}: PersonalUnlockModalProps) {
  const [secret, setSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');

  // Setup state
  const [setupPatternMethod, setSetupPatternMethod] = useState<'password' | 'pattern' | null>(null);
  const [firstPattern, setFirstPattern] = useState('');

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [changePasswordVisible, setChangePasswordVisible] = useState(false);
  const [resetConfirmVisible, setResetConfirmVisible] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [unlockMethod, setUnlockMethod] = useState<'password' | 'pattern'>('pattern');
  const [patternError, setPatternError] = useState(false);
  const [patternStatus, setPatternStatus] = useState<PatternUnlockStatus>('idle');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [config, setConfig] = useState<PersonalCredentialConfig | null>(null);
  const [lockStatus, setLockStatus] = useState<PersonalLockStatus>({
    isLocked: false,
    lockedUntil: null,
    remainingMs: 0,
    failedAttempts: 0,
    remainingAttempts: MAX_PERSONAL_UNLOCK_FAILURES,
  });
  const [lockRemainingMs, setLockRemainingMs] = useState(0);

  // Recovery flow states
  type RecoveryStep = 'enter_key' | 'enter_new_pattern' | 'confirm_new_pattern';
  const [recoveryModalVisible, setRecoveryModalVisible] = useState(false);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [recoveryStep, setRecoveryStep] = useState<RecoveryStep>('enter_key');
  const [recoveryFirstPattern, setRecoveryFirstPattern] = useState('');
  const [recoveryErrorMessage, setRecoveryErrorMessage] = useState<string | null>(null);
  const [recoveryPatternError, setRecoveryPatternError] = useState(false);
  const [recoveryPatternStatus, setRecoveryPatternStatus] = useState<PatternUnlockStatus>('idle');
  const [recoveryLoading, setRecoveryLoading] = useState(false);

  const passwordInputRef = useRef<TextInput | null>(null);
  const recoveryInputRef = useRef<TextInput | null>(null);
  const biometricDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const biometricInFlightRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [updatePromptSeen, setUpdatePromptSeen] = useState(true);

  const clearMismatchTimer = () => {
    if (mismatchTimerRef.current) {
      clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
  };

  const busy = loading || isSubmitting;
  const needsSetup = hasCredential === false;
  const effectiveLockedUntil = lockStatus.lockedUntil ?? externalLockedUntil ?? null;
  const isLockoutActive = lockRemainingMs > 0;

  useEffect(() => {
    const unsubscribe = subscribePersonalLockStatus((status) => {
      setLockStatus(status);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    void SecureStore.getItemAsync('pixory.personal.updatePromptSeen').then((val) => {
      setUpdatePromptSeen(val === 'true');
    });
  }, []);

  useEffect(() => {
    if (!effectiveLockedUntil) {
      setLockRemainingMs(0);
      return;
    }
    const targetMs = Date.parse(effectiveLockedUntil);
    if (!Number.isFinite(targetMs)) {
      setLockRemainingMs(0);
      return;
    }
    const tick = () => {
      const nextRemaining = Math.max(0, targetMs - Date.now());
      setLockRemainingMs(nextRemaining);
      if (nextRemaining <= 0) {
        setLockStatus((prev) => ({
          ...prev,
          isLocked: false,
          lockedUntil: null,
          remainingMs: 0,
          failedAttempts: 0,
          remainingAttempts: MAX_PERSONAL_UNLOCK_FAILURES,
        }));
        setErrorMessage((curr) =>
          curr && (curr.includes('锁定') || curr.includes('次数过多')) ? null : curr
        );
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [effectiveLockedUntil]);

  useEffect(() => {
    if (biometricDelayTimerRef.current) {
      clearTimeout(biometricDelayTimerRef.current);
      biometricDelayTimerRef.current = null;
    }

    clearMismatchTimer();
    if (!visible) {
      biometricInFlightRef.current = false;
      setSecret('');
      setConfirmSecret('');
      setErrorMessage(null);
      setChangePasswordVisible(false);
      setResetConfirmVisible(false);
      setRecoveryModalVisible(false);
      setRecoveryKeyInput('');
      setRecoveryStep('enter_key');
      setRecoveryFirstPattern('');
      setRecoveryErrorMessage(null);
      setRecoveryPatternError(false);
      setRecoveryPatternStatus('idle');
      setShowPassword(false);
      setUnlockMethod('pattern');
      setPatternError(false);
      setPatternStatus('idle');
      setSetupPatternMethod(null);
      setFirstPattern('');
      setIsSubmitting(false);
      return;
    }

    let cancelled = false;
    void Promise.all([getPersonalCredentialConfig(), getPersonalLockStatus()]).then(
      ([cfg, status]) => {
        if (cancelled) return;
        setConfig(cfg);
        setLockStatus(status);
        if (cfg.hasCredential) {
          setUnlockMethod(cfg.defaultMethod);
          if (cfg.fingerprintEnabled && !status.isLocked) {
            // Wait for the InWindowModal 160ms fade-in before launching system biometric sheet
            biometricDelayTimerRef.current = setTimeout(() => {
              if (!cancelled) {
                void triggerBiometric();
              }
            }, 200);
          }
        }
      }
    );

    return () => {
      cancelled = true;
      clearMismatchTimer();
      if (biometricDelayTimerRef.current) {
        clearTimeout(biometricDelayTimerRef.current);
        biometricDelayTimerRef.current = null;
      }
    };
  }, [visible]);

  // Smoothly focus password input after modal fade-in or method toggle
  useEffect(() => {
    if (!visible || isLockoutActive || changePasswordVisible || recoveryModalVisible) {
      return;
    }
    const isPasswordScreen =
      (needsSetup && setupPatternMethod === 'password') ||
      (!needsSetup && unlockMethod === 'password' && !config?.fingerprintEnabled);
    if (!isPasswordScreen) return;

    const timer = setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 220);
    return () => clearTimeout(timer);
  }, [
    changePasswordVisible,
    config?.fingerprintEnabled,
    isLockoutActive,
    needsSetup,
    recoveryModalVisible,
    setupPatternMethod,
    unlockMethod,
    visible,
  ]);

  useEffect(() => {
    if (!recoveryModalVisible || recoveryStep !== 'enter_key') {
      return;
    }
    const timer = setTimeout(() => {
      recoveryInputRef.current?.focus();
    }, 200);
    return () => clearTimeout(timer);
  }, [recoveryModalVisible, recoveryStep]);

  async function submitPrimary() {
    if (isLockoutActive || busy) {
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      if (needsSetup) {
        if (setupPatternMethod === 'password') {
          if (secret !== confirmSecret) {
            setErrorMessage('两次输入的密码不一致');
            return;
          }
          await onSetup(secret, 'password');
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        }
      } else {
        await onUnlock(secret);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      }
    } catch (error) {
      const status = await getPersonalLockStatus().catch(() => null);
      if (status) {
        setLockStatus(status);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      if (status?.isLocked) {
        setErrorMessage('密码错误次数过多，隐私系统已暂时锁定。');
      } else if (status && status.failedAttempts > 0) {
        setErrorMessage(`密码不正确，还可尝试 ${status.remainingAttempts} 次`);
      } else {
        setErrorMessage(error instanceof Error ? error.message : '隐私模式操作失败');
      }
      passwordInputRef.current?.focus();
    } finally {
      setIsSubmitting(false);
    }
  }

  async function triggerBiometric() {
    if (isLockoutActive || busy || biometricInFlightRef.current) {
      return;
    }
    biometricInFlightRef.current = true;
    try {
      const result = await authenticatePersonalBiometric(
        biometricPromptTitle || title || '验证指纹进入隐私空间'
      );
      if (!visibleRef.current) {
        return;
      }
      if (result.ok) {
        await handleBiometricUnlock();
      } else if (
        result.errorCode === 'BIOMETRIC_ENROLLMENT_CHANGED' ||
        result.errorCode === 'BIOMETRIC_KEY_MISSING'
      ) {
        const cfg = await getPersonalCredentialConfig();
        if (!visibleRef.current) return;
        setConfig(cfg);
        setErrorMessage(result.message || '指纹授权已失效，请输入隐私密码。');
      } else if (result.errorCode && result.errorCode !== 'user_cancel') {
        setErrorMessage(result.message || '指纹/面容验证未通过');
      }
    } catch (e) {
      if (visibleRef.current) {
        setErrorMessage(e instanceof Error ? e.message : '指纹验证失败');
      }
    } finally {
      biometricInFlightRef.current = false;
    }
  }

  async function handlePatternUnlock(patternStr: string) {
    if (isLockoutActive || busy) {
      return;
    }
    setErrorMessage(null);
    setPatternError(false);

    if (needsSetup && setupPatternMethod === 'pattern') {
      if (!firstPattern) {
        setFirstPattern(patternStr);
        setPatternStatus('idle');
        return;
      }
      if (firstPattern !== patternStr) {
        setErrorMessage('两次绘制的图案不一致，请重新绘制');
        setPatternError(true);
        setPatternStatus('error');
        clearMismatchTimer();
        mismatchTimerRef.current = setTimeout(() => {
          setFirstPattern('');
          setPatternError(false);
          setPatternStatus('idle');
        }, 620);
        return;
      }
      setIsSubmitting(true);
      setPatternStatus('verifying');
      try {
        await onSetup(patternStr, 'pattern');
        setPatternStatus('success');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : '创建失败');
        setPatternError(true);
        setPatternStatus('error');
        clearMismatchTimer();
        mismatchTimerRef.current = setTimeout(() => {
          setFirstPattern('');
          setPatternError(false);
          setPatternStatus('idle');
        }, 620);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setIsSubmitting(true);
    setPatternStatus('verifying');
    try {
      await onUnlock(patternStr);
      setPatternStatus('success');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (error) {
      const status = await getPersonalLockStatus().catch(() => null);
      if (status) {
        setLockStatus(status);
      }
      const isAuthFailure = Boolean(status?.isLocked || (status && status.failedAttempts > 0));
      if (status?.isLocked) {
        setErrorMessage('图案错误次数过多，隐私系统已暂时锁定。');
      } else if (status && status.failedAttempts > 0) {
        setErrorMessage(`图案不正确，还可尝试 ${status.remainingAttempts} 次`);
      } else {
        setErrorMessage(error instanceof Error ? error.message : '验证失败');
      }
      if (isAuthFailure) {
        setPatternError(true);
        setPatternStatus('error');
      } else {
        setPatternStatus('idle');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleBiometricUnlock() {
    if (busy) return;
    setErrorMessage(null);
    setPatternError(false);
    setIsSubmitting(true);
    try {
      await onUnlock('__BIOMETRIC_PASSTHROUGH__');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '验证失败');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleVerifyRecoveryKey() {
    const normalizedKey = recoveryKeyInput.trim();
    if (recoveryLoading || !normalizedKey) return;
    setRecoveryLoading(true);
    setRecoveryErrorMessage(null);
    try {
      const ok = await verifyRecoveryKey(normalizedKey);
      if (ok) {
        setRecoveryStep('enter_new_pattern');
      } else {
        setRecoveryErrorMessage('恢复密钥不正确，请重新输入');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      }
    } catch (e) {
      setRecoveryErrorMessage(e instanceof Error ? e.message : '验证失败');
    } finally {
      setRecoveryLoading(false);
    }
  }

  function openChangePasswordDialog() {
    if (!updatePromptSeen) {
      setUpdatePromptSeen(true);
      SecureStore.setItemAsync('pixory.personal.updatePromptSeen', 'true').catch(() => undefined);
    }
    setChangePasswordVisible(true);
  }

  function openRecoveryModal() {
    setRecoveryKeyInput('');
    setRecoveryStep('enter_key');
    setRecoveryFirstPattern('');
    setRecoveryErrorMessage(null);
    setRecoveryPatternError(false);
    setRecoveryPatternStatus('idle');
    setRecoveryLoading(false);
    setRecoveryModalVisible(true);
  }

  function closeRecoveryModal() {
    clearMismatchTimer();
    setRecoveryModalVisible(false);
    setRecoveryKeyInput('');
    setRecoveryStep('enter_key');
    setRecoveryFirstPattern('');
    setRecoveryErrorMessage(null);
    setRecoveryPatternError(false);
    setRecoveryPatternStatus('idle');
    setRecoveryLoading(false);
  }

  const mainTitle = needsSetup
    ? setupPatternMethod === 'pattern'
      ? firstPattern
        ? '再次绘制以确认'
        : '设置图案密码'
      : setupPatternMethod === 'password'
      ? '设置数字/字母密码'
      : '创建隐私模式密码'
    : title || '进入隐私模式';

  const mainDescription = needsSetup
    ? '隐私数据保存在独立 SQLite 和独立本地文件目录中。'
    : description || '隐私数据保存在独立 SQLite 和独立本地文件目录中。';

  const mainStepLabel =
    needsSetup && setupPatternMethod === 'pattern'
      ? firstPattern
        ? '确认 2 / 2'
        : '绘制 1 / 2'
      : undefined;

  const mainFeedbackSlot = isLockoutActive ? (
    <View style={styles.lockoutBanner}>
      <Ionicons color={colors.semantic.danger} name="time-outline" size={16} />
      <Text style={styles.lockoutBannerText}>
        {`尝试次数过多，请 ${formatPersonalLockCountdown(lockRemainingMs)} 后重试`}
      </Text>
    </View>
  ) : errorMessage ? (
    <Text style={styles.errorText}>{errorMessage}</Text>
  ) : needsSetup && setupPatternMethod === 'pattern' ? (
    <Text style={styles.hintText}>
      {firstPattern ? '请再次绘制相同的图案' : '请连接至少 4 个点'}
    </Text>
  ) : !needsSetup && unlockMethod === 'pattern' ? (
    <Text style={styles.hintText}>请绘制隐私图案解锁</Text>
  ) : null;

  const mainFooterSlot = (
    <>
      {!needsSetup && config?.hasPassword && config?.hasPattern ? (
        <Pressable
          hitSlop={8}
          onPress={() => {
            setErrorMessage(null);
            setPatternError(false);
            setPatternStatus('idle');
            setUnlockMethod((m) => (m === 'pattern' ? 'password' : 'pattern'));
          }}
          style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
        >
          <Text style={styles.toggleMethodText}>
            {unlockMethod === 'pattern' ? '切换为数字/字母密码' : '切换为图案解锁'}
          </Text>
        </Pressable>
      ) : null}

      {needsSetup && setupPatternMethod !== null ? (
        <Pressable
          hitSlop={8}
          onPress={() => {
            clearMismatchTimer();
            setSetupPatternMethod(null);
            setFirstPattern('');
            setSecret('');
            setConfirmSecret('');
            setErrorMessage(null);
            setPatternError(false);
            setPatternStatus('idle');
          }}
          style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
        >
          <Text style={styles.toggleMethodText}>返回选择其他方式</Text>
        </Pressable>
      ) : null}

      {hasCredential && !hideActions ? (
        <View style={styles.textActions}>
          <View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={openChangePasswordDialog}
              style={({ pressed }) => [styles.textActionButton, pressed && styles.pressed]}
            >
              <Text style={styles.updatePasswordText}>更新密码</Text>
            </Pressable>
            {(!updatePromptSeen || (!config?.hasPattern && !config?.fingerprintEnabled)) ? (
              <View pointerEvents="none" style={styles.redDot} />
            ) : null}
          </View>
          <View style={styles.textActionDivider} />
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            hitSlop={8}
            onPress={openRecoveryModal}
            style={({ pressed }) => [styles.textActionButton, pressed && styles.pressed]}
          >
            <Text style={styles.forgotPasswordText}>忘记密码</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );

  const recoveryTitle =
    recoveryStep === 'enter_key'
      ? '找回隐私密码'
      : recoveryStep === 'enter_new_pattern'
      ? '设置新图案密码'
      : '再次绘制以确认';

  const recoveryDescription =
    recoveryStep === 'enter_key'
      ? '请输入 6 位恢复密钥以重置图案密码。'
      : '请绘制新的隐私空间图案密码。';

  return (
    <>
      <InWindowModal
        animationType="fade"
        onRequestClose={() => {
          if (!busy) onClose();
        }}
        overlayOrder={200}
        statusBarTranslucent
        transparent
        visible={visible}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.flex}>
          <PersonalAuthFullscreenShell
            description={mainDescription}
            feedbackSlot={mainFeedbackSlot}
            footerSlot={mainFooterSlot}
            iconName={needsSetup ? 'shield-outline' : 'lock-closed-outline'}
            onTopAction={() => {
              if (!busy) onClose();
            }}
            stepLabel={mainStepLabel}
            title={mainTitle}
            topActionDisabled={busy}
            topActionIcon={topActionIcon}
          >
            {needsSetup ? (
              setupPatternMethod === null ? (
                <View style={styles.formStack}>
                  <PrimaryButton
                    label="设置图案密码"
                    onPress={() => setSetupPatternMethod('pattern')}
                  />
                  <PrimaryButton
                    label="设置数字/字母密码"
                    onPress={() => setSetupPatternMethod('password')}
                    variant="outline"
                  />
                </View>
              ) : setupPatternMethod === 'password' ? (
                <View style={styles.formStack}>
                  <PasswordInput
                    clearable
                    editable={!busy}
                    inputRef={passwordInputRef}
                    isError={Boolean(errorMessage)}
                    onChangeText={(val) => {
                      setSecret(val);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    onToggleShowPassword={() => setShowPassword((current) => !current)}
                    placeholder="设置数字/字母密码"
                    returnKeyType="next"
                    secureTextEntry={!showPassword}
                    showPassword={showPassword}
                    size="lg"
                    value={secret}
                  />
                  <PasswordInput
                    clearable
                    editable={!busy}
                    isError={Boolean(errorMessage)}
                    onChangeText={(val) => {
                      setConfirmSecret(val);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    onSubmitEditing={() => void submitPrimary()}
                    onToggleShowPassword={() => setShowPassword((current) => !current)}
                    placeholder="再次输入密码"
                    returnKeyType="done"
                    secureTextEntry={!showPassword}
                    showPassword={showPassword}
                    size="lg"
                    value={confirmSecret}
                  />
                  <PrimaryButton
                    disabled={busy || !secret.trim() || !confirmSecret.trim()}
                    label="创建并进入"
                    loading={busy}
                    onPress={() => void submitPrimary()}
                  />
                </View>
              ) : (
                <SecurityUnlockModule
                  disableBiometric
                  disabled={busy}
                  isError={patternError}
                  key={firstPattern ? 'setup-confirm' : 'setup-first'}
                  onDrawStart={() => {
                    if (errorMessage) setErrorMessage(null);
                    setPatternError(false);
                    setPatternStatus('idle');
                  }}
                  onUnlockAttempt={(str) => void handlePatternUnlock(str)}
                  onUnlockErrorHint={(hint) => setErrorMessage(hint)}
                  status={patternStatus}
                />
              )
            ) : unlockMethod === 'password' ? (
              <View style={styles.formStack}>
                <PasswordInput
                  clearable
                  editable={!isLockoutActive && !busy}
                  inputRef={passwordInputRef}
                  isError={Boolean(errorMessage && !isLockoutActive)}
                  onChangeText={(val) => {
                    setSecret(val);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  onSubmitEditing={() => void submitPrimary()}
                  onToggleShowPassword={() => setShowPassword((current) => !current)}
                  placeholder="输入隐私模式密码"
                  returnKeyType="done"
                  secureTextEntry={!showPassword}
                  showPassword={showPassword}
                  size="lg"
                  value={secret}
                />
                <PrimaryButton
                  disabled={busy || isLockoutActive || !secret.trim()}
                  label={
                    isLockoutActive
                      ? `请等待 ${formatPersonalLockCountdown(lockRemainingMs)}`
                      : '验证进入'
                  }
                  loading={busy}
                  onPress={() => void submitPrimary()}
                />
                {hasCredential && config?.fingerprintEnabled && !isLockoutActive ? (
                  <Pressable
                    disabled={busy}
                    onPress={() => void triggerBiometric()}
                    style={({ pressed }) => [styles.biometricInlineButton, pressed && styles.pressed]}
                  >
                    <View style={styles.biometricInlineCircle}>
                      <Ionicons color={colors.primary.default} name="finger-print" size={28} />
                    </View>
                    <Text style={styles.hintText}>使用指纹/面容解锁</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <SecurityUnlockModule
                disableBiometric={!config?.fingerprintEnabled || isLockoutActive || busy}
                disabled={isLockoutActive || busy}
                isError={patternError}
                key="unlock-pattern"
                onBiometricError={(errMsg) => {
                  setErrorMessage(errMsg);
                  void getPersonalCredentialConfig().then(setConfig);
                }}
                onBiometricSuccess={() => void handleBiometricUnlock()}
                onDrawStart={() => {
                  if (errorMessage && !isLockoutActive) setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                }}
                onUnlockAttempt={(str) => void handlePatternUnlock(str)}
                onUnlockErrorHint={(hint) => setErrorMessage(hint)}
                status={patternStatus}
              />
            )}
          </PersonalAuthFullscreenShell>
        </KeyboardAvoidingView>
      </InWindowModal>

      <PersonalChangePasswordModal
        config={config}
        loading={loading}
        onClose={() => setChangePasswordVisible(false)}
        onConfigChange={setConfig}
        onSubmit={async (curr, next, method) => {
          await onChangePassword(curr, next, method);
        }}
        overlayOrder={210}
        requireConfirmForDigital
        visible={changePasswordVisible}
      />

      <InWindowModal
        animationType="fade"
        onRequestClose={() => {
          if (!recoveryLoading) closeRecoveryModal();
        }}
        overlayOrder={210}
        statusBarTranslucent
        transparent
        visible={recoveryModalVisible}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.flex}>
          <PersonalAuthFullscreenShell
            description={recoveryDescription}
            feedbackSlot={
              recoveryErrorMessage ? (
                <Text style={styles.errorText}>{recoveryErrorMessage}</Text>
              ) : recoveryStep !== 'enter_key' ? (
                <Text style={styles.hintText}>
                  {recoveryStep === 'enter_new_pattern'
                    ? '请连接至少 4 个点'
                    : '请再次绘制相同的图案'}
                </Text>
              ) : null
            }
            footerSlot={
              recoveryStep === 'enter_key' ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    closeRecoveryModal();
                    setResetConfirmVisible(true);
                  }}
                  style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
                >
                  <Text style={styles.forgotPasswordText}>遗失了恢复密钥？清空并重置隐私数据</Text>
                </Pressable>
              ) : null
            }
            iconName="key-outline"
            onTopAction={() => {
              if (!recoveryLoading) closeRecoveryModal();
            }}
            stepLabel={
              recoveryStep === 'enter_new_pattern'
                ? '绘制 1 / 2'
                : recoveryStep === 'confirm_new_pattern'
                ? '确认 2 / 2'
                : undefined
            }
            title={recoveryTitle}
            topActionDisabled={recoveryLoading}
          >
            {recoveryStep === 'enter_key' ? (
              <View style={styles.formStack}>
                <TextInput
                  autoCapitalize="characters"
                  maxLength={7}
                  onChangeText={(text) => {
                    setRecoveryKeyInput(text.toUpperCase());
                    setRecoveryErrorMessage(null);
                  }}
                  onSubmitEditing={() => void handleVerifyRecoveryKey()}
                  placeholder="6 位恢复密钥（如 AB2-C3D）"
                  placeholderTextColor={colors.text.placeholder}
                  ref={recoveryInputRef}
                  returnKeyType="done"
                  style={styles.recoveryInput}
                  value={recoveryKeyInput}
                />
                <PrimaryButton
                  disabled={recoveryLoading || !recoveryKeyInput.trim()}
                  label="验证恢复密钥"
                  loading={recoveryLoading}
                  onPress={() => void handleVerifyRecoveryKey()}
                />
              </View>
            ) : recoveryStep === 'enter_new_pattern' ? (
              <SecurityUnlockModule
                disableBiometric
                key="rec-enter-new-pattern"
                onDrawStart={() => {
                  if (recoveryErrorMessage) setRecoveryErrorMessage(null);
                  setRecoveryPatternError(false);
                  setRecoveryPatternStatus('idle');
                }}
                onUnlockAttempt={(str) => {
                  setRecoveryFirstPattern(str);
                  setRecoveryStep('confirm_new_pattern');
                  setRecoveryErrorMessage(null);
                  setRecoveryPatternError(false);
                  setRecoveryPatternStatus('idle');
                }}
                onUnlockErrorHint={(hint) => setRecoveryErrorMessage(hint)}
              />
            ) : (
              <SecurityUnlockModule
                disableBiometric
                disabled={recoveryLoading}
                isError={recoveryPatternError}
                key="rec-confirm-new-pattern"
                onDrawStart={() => {
                  if (recoveryErrorMessage) setRecoveryErrorMessage(null);
                  setRecoveryPatternError(false);
                  setRecoveryPatternStatus('idle');
                }}
                onUnlockAttempt={async (str) => {
                  if (str !== recoveryFirstPattern) {
                    setRecoveryErrorMessage('两次绘制的图案不一致，请重试');
                    setRecoveryPatternError(true);
                    setRecoveryPatternStatus('error');
                    clearMismatchTimer();
                    mismatchTimerRef.current = setTimeout(() => {
                      setRecoveryFirstPattern('');
                      setRecoveryPatternError(false);
                      setRecoveryPatternStatus('idle');
                      setRecoveryStep('enter_new_pattern');
                    }, 620);
                    return;
                  }
                  setRecoveryLoading(true);
                  setRecoveryErrorMessage(null);
                  setRecoveryPatternStatus('verifying');
                  try {
                    await resetPasswordWithRecoveryKey(recoveryKeyInput.trim(), str, 'pattern');
                    setRecoveryPatternStatus('success');
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                    closeRecoveryModal();
                    const cfg = await getPersonalCredentialConfig();
                    setConfig(cfg);
                    if (Platform.OS === 'android') {
                      ToastAndroid.show('图案密码已重置', ToastAndroid.SHORT);
                    }
                    await onUnlock(str);
                  } catch (err) {
                    setRecoveryErrorMessage(err instanceof Error ? err.message : '重置失败');
                    setRecoveryPatternError(true);
                    setRecoveryPatternStatus('error');
                  } finally {
                    setRecoveryLoading(false);
                  }
                }}
                onUnlockErrorHint={(hint) => setRecoveryErrorMessage(hint)}
                status={recoveryPatternStatus}
              />
            )}
          </PersonalAuthFullscreenShell>
        </KeyboardAvoidingView>
      </InWindowModal>

      <AppDialog
        danger
        message="这只会删除隐私模式的密码、SQLite、原图、缩略图、临时文件和导出文件；普通模式数据不会被删除。"
        onClose={() => setResetConfirmVisible(false)}
        onPrimary={() => {
          setResetConfirmVisible(false);
          void onResetPersonalData().catch((error) => {
            setErrorMessage(error instanceof Error ? error.message : '重置隐私数据失败');
          });
        }}
        primaryLabel="确认重置"
        title="重置隐私数据"
        visible={resetConfirmVisible}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  formStack: {
    gap: spacing[3],
    maxWidth: 320,
    width: '100%',
  },
  recoveryInput: {
    ...typography.textStyles.body,
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.lg,
    borderWidth: 1,
    color: colors.text.title,
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: 2,
    minHeight: 52,
    paddingHorizontal: spacing[4],
    textAlign: 'center',
  },
  lockoutBanner: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  lockoutBannerText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: '600',
  },
  hintText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    textAlign: 'center',
  },
  toggleMethodButton: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  toggleMethodText: {
    ...typography.textStyles.body,
    color: colors.primary.default,
    fontSize: typography.size.caption + 1,
  },
  textActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
    paddingVertical: spacing[1],
  },
  textActionButton: {
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  textActionDivider: {
    backgroundColor: colors.border.default,
    height: 12,
    width: StyleSheet.hairlineWidth,
  },
  redDot: {
    backgroundColor: colors.semantic.danger,
    borderRadius: radius.pill,
    height: 6,
    position: 'absolute',
    right: -2,
    top: 2,
    width: 6,
  },
  updatePasswordText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  forgotPasswordText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  biometricInlineButton: {
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing[2],
    marginTop: spacing[3],
    padding: spacing[2],
  },
  biometricInlineCircle: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  pressed: {
    opacity: 0.72,
  },
});
