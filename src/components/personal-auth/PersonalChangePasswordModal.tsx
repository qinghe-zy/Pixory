import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import { colors, spacing, typography } from '../../design/tokens';
import {
  getPersonalCredentialConfig,
  type PersonalCredentialConfig,
  verifyPersonalPassword,
} from '../../services/personalSystemService';
import { InWindowModal } from '../InWindowModal';
import { PasswordInput } from '../PasswordInput';
import { PrimaryButton } from '../PrimaryButton';
import { SecurityUnlockModule, type PatternUnlockStatus } from '../SecurityUnlockModule';
import { PersonalAuthFullscreenShell } from './PersonalAuthFullscreenShell';

type ChangePasswordStep =
  | 'verify_old'
  | 'choose_new'
  | 'enter_new_digital'
  | 'enter_new_pattern'
  | 'confirm_new_pattern';

export interface PersonalChangePasswordModalProps {
  visible: boolean;
  loading?: boolean;
  config: PersonalCredentialConfig | null;
  overlayOrder?: number;
  requireConfirmForDigital?: boolean;
  onClose: () => void;
  onSubmit: (currentSecret: string, nextSecret: string, method: 'password' | 'pattern') => Promise<void>;
  onConfigChange?: (config: PersonalCredentialConfig) => void;
}

export function PersonalChangePasswordModal({
  visible,
  loading = false,
  config: externalConfig,
  overlayOrder = 210,
  requireConfirmForDigital = true,
  onClose,
  onSubmit,
  onConfigChange,
}: PersonalChangePasswordModalProps) {
  const [config, setConfig] = useState<PersonalCredentialConfig | null>(externalConfig);
  const [step, setStep] = useState<ChangePasswordStep>('verify_old');
  const [oldMethod, setOldMethod] = useState<'password' | 'pattern'>('pattern');
  const [newMethod, setNewMethod] = useState<'password' | 'pattern'>('pattern');
  const [currentSecret, setCurrentSecret] = useState('');
  const [nextSecret, setNextSecret] = useState('');
  const [confirmNextSecret, setConfirmNextSecret] = useState('');
  const [firstPattern, setFirstPattern] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [patternError, setPatternError] = useState(false);
  const [patternStatus, setPatternStatus] = useState<PatternUnlockStatus>('idle');
  const [submitting, setSubmitting] = useState(false);

  const inputRef = useRef<TextInput | null>(null);
  const externalConfigRef = useRef(externalConfig);
  const onConfigChangeRef = useRef(onConfigChange);
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  externalConfigRef.current = externalConfig;
  onConfigChangeRef.current = onConfigChange;

  const busy = loading || submitting;

  const clearMismatchTimer = () => {
    if (mismatchTimerRef.current) {
      clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
  };

  useEffect(() => {
    setConfig(externalConfig);
  }, [externalConfig]);

  // Initialize strictly on modal open/close transitions so parent re-renders never kick users back to step 1.
  useEffect(() => {
    clearMismatchTimer();
    if (!visible) {
      setCurrentSecret('');
      setNextSecret('');
      setConfirmNextSecret('');
      setFirstPattern('');
      setErrorMessage(null);
      setPatternError(false);
      setPatternStatus('idle');
      setShowPassword(false);
      setSubmitting(false);
      return;
    }

    const activeCfg = externalConfigRef.current;
    const initFromConfig = (cfg: PersonalCredentialConfig | null) => {
      setConfig(cfg);
      const preferredOld =
        cfg?.hasPattern && !cfg?.hasPassword ? 'pattern' : cfg?.defaultMethod || 'pattern';
      setOldMethod(preferredOld);
      setNewMethod(preferredOld === 'pattern' ? 'pattern' : 'password');
      setStep('verify_old');
    };

    initFromConfig(activeCfg);
    let cancelled = false;
    void getPersonalCredentialConfig().then((fresh) => {
      if (cancelled) return;
      setConfig(fresh);
      onConfigChangeRef.current?.(fresh);
      if (!activeCfg) {
        initFromConfig(fresh);
      }
    });
    return () => {
      cancelled = true;
      clearMismatchTimer();
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const shouldFocus =
      (step === 'verify_old' && oldMethod === 'password' && config?.hasPassword) ||
      step === 'enter_new_digital';
    if (!shouldFocus) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 200);
    return () => clearTimeout(timer);
  }, [config?.hasPassword, oldMethod, step, visible]);

  async function refreshConfig() {
    const fresh = await getPersonalCredentialConfig();
    setConfig(fresh);
    onConfigChange?.(fresh);
  }

  async function handleVerifyOld(secret: string, viaPattern: boolean) {
    if (busy) return;
    setSubmitting(true);
    setErrorMessage(null);
    setPatternError(false);
    setPatternStatus(viaPattern ? 'verifying' : 'idle');
    try {
      const result = await verifyPersonalPassword(secret);
      if (result.ok) {
        setCurrentSecret(secret);
        setPatternStatus('idle');
        if (!config?.hasPassword) {
          setNewMethod('pattern');
          setStep('enter_new_pattern');
        } else {
          setStep('choose_new');
        }
      } else {
        setErrorMessage(result.message || (viaPattern ? '图案不正确' : '密码不正确'));
        if (viaPattern) {
          setPatternError(true);
          setPatternStatus('error');
        }
      }
    } catch {
      setErrorMessage('验证失败，请重试');
      if (viaPattern) {
        setPatternError(true);
        setPatternStatus('error');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitNewDigital() {
    if (busy || !nextSecret.trim()) return;
    if (requireConfirmForDigital && nextSecret !== confirmNextSecret) {
      setErrorMessage('两次输入的密码不一致');
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await onSubmit(currentSecret, nextSecret, 'password');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      await refreshConfig();
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '修改密码失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmNewPattern(patternStr: string) {
    if (busy) return;
    if (patternStr !== firstPattern) {
      setErrorMessage('两次绘制的图案不一致，请重试');
      setPatternError(true);
      setPatternStatus('error');
      clearMismatchTimer();
      mismatchTimerRef.current = setTimeout(() => {
        setFirstPattern('');
        setPatternError(false);
        setPatternStatus('idle');
        setStep('enter_new_pattern');
      }, 620);
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    setPatternStatus('verifying');
    try {
      await onSubmit(currentSecret, patternStr, 'pattern');
      setPatternStatus('success');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      await refreshConfig();
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '修改密码失败');
      setPatternError(true);
      setPatternStatus('error');
    } finally {
      setSubmitting(false);
    }
  }

  const title =
    step === 'verify_old'
      ? '验证当前隐私密码'
      : step === 'choose_new'
      ? '选择新验证方式'
      : step === 'enter_new_digital'
      ? '设置新数字密码'
      : step === 'enter_new_pattern'
      ? '绘制新图案密码'
      : '再次绘制以确认';

  const description =
    step === 'verify_old'
      ? '完成当前身份验证后即可更新隐私密码。'
      : step === 'choose_new'
      ? '您可以更换为图案解锁或数字/字母密码。'
      : step === 'enter_new_digital'
      ? '密码至少需要 4 位字符。'
      : step === 'enter_new_pattern'
      ? '请连接至少 4 个点。'
      : '请再次绘制相同的图案。';

  const stepLabel =
    step === 'verify_old'
      ? '步骤 1 / 2'
      : step === 'enter_new_pattern'
      ? '绘制 1 / 2'
      : step === 'confirm_new_pattern'
      ? '确认 2 / 2'
      : '步骤 2 / 2';

  const feedbackSlot = errorMessage ? (
    <Text style={styles.errorText}>{errorMessage}</Text>
  ) : step === 'enter_new_pattern' || step === 'confirm_new_pattern' ? (
    <Text style={styles.hintText}>
      {step === 'enter_new_pattern' ? '拖动圆点连接新图案' : '请保持与上一次一致'}
    </Text>
  ) : null;

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
      overlayOrder={overlayOrder}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <PersonalAuthFullscreenShell
          description={description}
          feedbackSlot={feedbackSlot}
          footerSlot={
            step === 'verify_old' && config?.hasPassword && config?.hasPattern ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                  setOldMethod((m) => (m === 'pattern' ? 'password' : 'pattern'));
                }}
                style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
              >
                <Text style={styles.toggleMethodText}>
                  {oldMethod === 'pattern' ? '切换为数字/字母密码验证' : '切换为图案验证'}
                </Text>
              </Pressable>
            ) : step === 'enter_new_digital' ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setNewMethod('pattern');
                  setStep('enter_new_pattern');
                  setErrorMessage(null);
                }}
                style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
              >
                <Text style={styles.toggleMethodText}>改为设置图案密码</Text>
              </Pressable>
            ) : step === 'enter_new_pattern' ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setNewMethod('password');
                  setStep('enter_new_digital');
                  setErrorMessage(null);
                }}
                style={({ pressed }) => [styles.toggleMethodButton, pressed && styles.pressed]}
              >
                <Text style={styles.toggleMethodText}>改为设置数字/字母密码</Text>
              </Pressable>
            ) : null
          }
          iconName="shield-checkmark-outline"
          onTopAction={() => {
            if (!busy) onClose();
          }}
          stepLabel={stepLabel}
          title={title}
          topActionDisabled={busy}
        >
          {step === 'verify_old' ? (
            oldMethod === 'password' && config?.hasPassword ? (
              <View style={styles.formStack}>
                <PasswordInput
                  clearable
                  editable={!busy}
                  inputRef={inputRef}
                  isError={Boolean(errorMessage)}
                  onChangeText={(text) => {
                    setCurrentSecret(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  onSubmitEditing={() => void handleVerifyOld(currentSecret, false)}
                  onToggleShowPassword={() => setShowPassword((prev) => !prev)}
                  placeholder="当前数字/字母密码"
                  returnKeyType="done"
                  secureTextEntry={!showPassword}
                  showPassword={showPassword}
                  size="lg"
                  value={currentSecret}
                />
                <PrimaryButton
                  disabled={busy || !currentSecret.trim()}
                  label="验证并继续"
                  loading={busy}
                  onPress={() => void handleVerifyOld(currentSecret, false)}
                />
              </View>
            ) : (
              <SecurityUnlockModule
                disableBiometric={!config?.fingerprintEnabled || busy}
                disabled={busy}
                isError={patternError}
                key="change-verify-old-pattern"
                onBiometricError={(errMsg) => {
                  setErrorMessage(errMsg);
                  void refreshConfig();
                }}
                onBiometricSuccess={() => {
                  setCurrentSecret('__BIOMETRIC_PASSTHROUGH__');
                  if (!config?.hasPassword) {
                    setNewMethod('pattern');
                    setStep('enter_new_pattern');
                  } else {
                    setStep('choose_new');
                  }
                  setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                }}
                onDrawStart={() => {
                  if (errorMessage) setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                }}
                onUnlockAttempt={(str) => void handleVerifyOld(str, true)}
                onUnlockErrorHint={(hint) => setErrorMessage(hint)}
                status={patternStatus}
              />
            )
          ) : null}

          {step === 'choose_new' ? (
            <View style={styles.formStack}>
              <PrimaryButton
                label="设置图案密码"
                onPress={() => {
                  setNewMethod('pattern');
                  setStep('enter_new_pattern');
                  setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                }}
              />
              <PrimaryButton
                label="设置数字/字母密码"
                onPress={() => {
                  setNewMethod('password');
                  setStep('enter_new_digital');
                  setErrorMessage(null);
                  setPatternError(false);
                  setPatternStatus('idle');
                }}
                variant="outline"
              />
            </View>
          ) : null}

          {step === 'enter_new_digital' ? (
            <View style={styles.formStack}>
              <PasswordInput
                clearable
                editable={!busy}
                inputRef={inputRef}
                isError={Boolean(errorMessage)}
                onChangeText={(text) => {
                  setNextSecret(text);
                  if (errorMessage) setErrorMessage(null);
                }}
                onSubmitEditing={
                  requireConfirmForDigital ? undefined : () => void handleSubmitNewDigital()
                }
                onToggleShowPassword={() => setShowPassword((prev) => !prev)}
                placeholder="输入新密码"
                returnKeyType={requireConfirmForDigital ? 'next' : 'done'}
                secureTextEntry={!showPassword}
                showPassword={showPassword}
                size="lg"
                value={nextSecret}
              />
              {requireConfirmForDigital ? (
                <PasswordInput
                  clearable
                  editable={!busy}
                  isError={Boolean(errorMessage)}
                  onChangeText={(text) => {
                    setConfirmNextSecret(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  onSubmitEditing={() => void handleSubmitNewDigital()}
                  onToggleShowPassword={() => setShowPassword((prev) => !prev)}
                  placeholder="再次输入新密码"
                  returnKeyType="done"
                  secureTextEntry={!showPassword}
                  showPassword={showPassword}
                  size="lg"
                  value={confirmNextSecret}
                />
              ) : null}
              <PrimaryButton
                disabled={
                  busy ||
                  !nextSecret.trim() ||
                  (requireConfirmForDigital && !confirmNextSecret.trim())
                }
                label="确认修改"
                loading={busy}
                onPress={() => void handleSubmitNewDigital()}
              />
            </View>
          ) : null}

          {step === 'enter_new_pattern' ? (
            <SecurityUnlockModule
              disableBiometric
              key="change-enter-new-pattern"
              onDrawStart={() => {
                if (errorMessage) setErrorMessage(null);
                setPatternError(false);
                setPatternStatus('idle');
              }}
              onUnlockAttempt={(str) => {
                setFirstPattern(str);
                setStep('confirm_new_pattern');
                setErrorMessage(null);
                setPatternError(false);
                setPatternStatus('idle');
              }}
              onUnlockErrorHint={(hint) => setErrorMessage(hint)}
            />
          ) : null}

          {step === 'confirm_new_pattern' ? (
            <SecurityUnlockModule
              disableBiometric
              disabled={busy}
              isError={patternError}
              key="change-confirm-new-pattern"
              onDrawStart={() => {
                if (errorMessage) setErrorMessage(null);
                setPatternError(false);
                setPatternStatus('idle');
              }}
              onUnlockAttempt={(str) => void handleConfirmNewPattern(str)}
              onUnlockErrorHint={(hint) => setErrorMessage(hint)}
              status={patternStatus}
            />
          ) : null}
        </PersonalAuthFullscreenShell>
      </KeyboardAvoidingView>
    </InWindowModal>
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
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    textAlign: 'center',
  },
  hintText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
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
  pressed: {
    opacity: 0.72,
  },
});
