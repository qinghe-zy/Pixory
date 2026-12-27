import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';

import type { AiMessageWithCitations } from '../../ai/aiChatService';
import { colors, metrics, radius, rhythm, shadows, spacing, typography } from '../../design/tokens';
import { exportMessagesAsMarkdownFile } from '../../services/aiChatShareService';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import { InWindowModal as Modal } from '../InWindowModal';
import { aiLightColors } from './aiLightTheme';

export interface AiChatShareCardModalProps {
  visible: boolean;
  title: string;
  assistantName?: string | null;
  userName?: string | null;
  messages: AiMessageWithCitations[];
  onClose: () => void;
}

function formatCardTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function cleanMessageBody(msg: AiMessageWithCitations): string {
  if (msg.role !== 'user') return msg.content.trim();
  const idx = msg.content.indexOf('\n\n[附件]');
  const body = idx >= 0 ? msg.content.slice(0, idx) : msg.content;
  return body === '请根据以下附件继续对话。' ? '[附件消息]' : body.trim();
}

export function AiChatShareCardModal({
  visible,
  title,
  assistantName,
  userName,
  messages,
  onClose,
}: AiChatShareCardModalProps) {
  const insets = useSafeAreaInsets();
  const cardRef = useRef<View>(null);
  const [anonymize, setAnonymize] = useState(false);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [busyAction, setBusyAction] = useState<'share_img' | 'save_img' | 'export_md' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!visible) {
    return null;
  }

  const displayTitle = anonymize ? '对话摘录' : (title.trim() || '对话摘录');
  const displayUser = anonymize ? '我' : (userName?.trim() || '我');
  const displayAssistant = anonymize ? 'AI 助手' : (assistantName?.trim() || 'AI');
  const exportDate = formatCardTimestamp(new Date().toISOString()).slice(0, 10);

  async function captureCardImage(): Promise<string> {
    if (!cardRef.current) {
      throw new Error('卡片尚未渲染完成');
    }
    return captureRef(cardRef, {
      format: 'png',
      quality: 1,
      result: 'tmpfile',
    });
  }

  async function handleShareImage() {
    if (busyAction) return;
    setBusyAction('share_img');
    setFeedback(null);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const uri = await captureCardImage();
      const available = await Sharing.isAvailableAsync().catch(() => false);
      if (!available) {
        await saveImageToSystemAlbum(uri);
        setFeedback('已保存到系统相册');
        return;
      }
      await Sharing.shareAsync(uri, {
        dialogTitle: '分享对话长图',
        mimeType: 'image/png',
        UTI: 'public.png',
      });
    } catch (error) {
      Alert.alert('导出长图失败', error instanceof Error ? error.message : '请稍后重试');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveToAlbum() {
    if (busyAction) return;
    setBusyAction('save_img');
    setFeedback(null);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const uri = await captureCardImage();
      await saveImageToSystemAlbum(uri);
      setFeedback('长图已保存到相册');
    } catch (error) {
      Alert.alert('保存相册失败', error instanceof Error ? error.message : '请检查相册权限后重试');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportMarkdown() {
    if (busyAction) return;
    setBusyAction('export_md');
    setFeedback(null);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      await exportMessagesAsMarkdownFile({
        anonymize,
        assistantName,
        includeTimestamps: showTimestamps,
        messages,
        title,
        userName,
      });
    } catch (error) {
      Alert.alert('导出 Markdown 失败', error instanceof Error ? error.message : '请稍后重试');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent={false}
      visible={visible}
    >
      <View style={[styles.root, { paddingTop: Math.max(insets.top, spacing[4]) }]}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="关闭分享预览"
            accessibilityRole="button"
            hitSlop={spacing[2]}
            onPress={onClose}
            style={({ pressed }) => [styles.topBtn, pressed && styles.pressed]}
          >
            <Ionicons color={aiLightColors.ink} name="close" size={22} />
          </Pressable>
          <Text style={styles.topTitle}>分享对话 · {messages.length} 条</Text>
          <View style={styles.topBtn} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          style={styles.scroller}
        >
          <View collapsable={false} ref={cardRef} style={styles.shareCard}>
            <View style={styles.cardHeader}>
              <Text numberOfLines={2} style={styles.cardTitle}>
                {displayTitle}
              </Text>
              <Text style={styles.cardSubtitle}>
                {`Pixory · ${exportDate} · ${messages.length} 条记录`}
              </Text>
            </View>

            <View style={styles.cardDivider} />

            <View style={styles.cardBody}>
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const body = cleanMessageBody(msg);
                const ts = showTimestamps ? formatCardTimestamp(msg.completedAt ?? msg.createdAt) : '';
                return (
                  <View key={msg.id || `share-${idx}`} style={styles.msgItem}>
                    <View style={[styles.msgMetaRow, isUser && styles.msgMetaRowUser]}>
                      <Text style={styles.msgSpeaker}>
                        {isUser ? displayUser : displayAssistant}
                      </Text>
                      {ts ? <Text style={styles.msgTime}>{ts}</Text> : null}
                    </View>
                    <View style={isUser ? styles.userCardBubble : styles.assistantCardProse}>
                      <Text style={styles.msgText}>{body || ' '}</Text>
                    </View>
                  </View>
                );
              })}
            </View>

            <View style={styles.cardFooter}>
              <Text style={styles.cardFooterText}>Generated locally in Pixory</Text>
            </View>
          </View>
        </ScrollView>

        <View
          style={[
            styles.bottomDock,
            { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[4]) },
          ]}
        >
          {feedback ? (
            <Text accessibilityLiveRegion="polite" style={styles.feedbackText}>
              {feedback}
            </Text>
          ) : null}

          <View style={styles.toggleRow}>
            <Pressable
              accessibilityLabel="隐私脱敏开关"
              accessibilityRole="switch"
              accessibilityState={{ checked: anonymize }}
              onPress={() => setAnonymize((v) => !v)}
              style={({ pressed }) => [
                styles.toggleChip,
                anonymize && styles.toggleChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={anonymize ? aiLightColors.primaryActive : aiLightColors.mutedReadable}
                name={anonymize ? 'shield-checkmark' : 'shield-outline'}
                size={14}
              />
              <Text style={[styles.toggleLabel, anonymize && styles.toggleLabelActive]}>
                隐私脱敏
              </Text>
            </Pressable>

            <Pressable
              accessibilityLabel="时间戳开关"
              accessibilityRole="switch"
              accessibilityState={{ checked: showTimestamps }}
              onPress={() => setShowTimestamps((v) => !v)}
              style={({ pressed }) => [
                styles.toggleChip,
                showTimestamps && styles.toggleChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={showTimestamps ? aiLightColors.primaryActive : aiLightColors.mutedReadable}
                name="time-outline"
                size={14}
              />
              <Text style={[styles.toggleLabel, showTimestamps && styles.toggleLabelActive]}>
                显示时间
              </Text>
            </Pressable>
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              accessibilityLabel="导出 Markdown"
              accessibilityRole="button"
              disabled={busyAction !== null}
              onPress={() => void handleExportMarkdown()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                busyAction !== null && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busyAction === 'export_md' ? (
                <ActivityIndicator color={aiLightColors.ink} size="small" />
              ) : (
                <>
                  <Ionicons color={aiLightColors.ink} name="document-text-outline" size={16} />
                  <Text style={styles.secondaryBtnText}>Markdown</Text>
                </>
              )}
            </Pressable>

            <Pressable
              accessibilityLabel="保存长图到相册"
              accessibilityRole="button"
              disabled={busyAction !== null}
              onPress={() => void handleSaveToAlbum()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                busyAction !== null && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busyAction === 'save_img' ? (
                <ActivityIndicator color={aiLightColors.ink} size="small" />
              ) : (
                <>
                  <Ionicons color={aiLightColors.ink} name="download-outline" size={16} />
                  <Text style={styles.secondaryBtnText}>存相册</Text>
                </>
              )}
            </Pressable>

            <Pressable
              accessibilityLabel="分享对话长图"
              accessibilityRole="button"
              disabled={busyAction !== null}
              onPress={() => void handleShareImage()}
              style={({ pressed }) => [
                styles.primaryBtn,
                busyAction !== null && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busyAction === 'share_img' ? (
                <ActivityIndicator color={aiLightColors.onPrimary} size="small" />
              ) : (
                <>
                  <Ionicons color={aiLightColors.onPrimary} name="share-outline" size={16} />
                  <Text style={styles.primaryBtnText}>分享长图</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: aiLightColors.underlaySurface,
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomColor: aiLightColors.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
  },
  topBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  topTitle: {
    ...typography.textStyles.bodyStrong,
    color: aiLightColors.ink,
  },
  scroller: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing[4],
    paddingBottom: spacing[8],
  },
  shareCard: {
    backgroundColor: colors.background.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    padding: spacing[5],
    ...shadows.sm,
  },
  cardHeader: {
    gap: spacing[1],
  },
  cardTitle: {
    ...typography.textStyles.sectionTitle,
    color: aiLightColors.ink,
  },
  cardSubtitle: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  cardDivider: {
    backgroundColor: aiLightColors.hairline,
    height: StyleSheet.hairlineWidth,
    marginVertical: spacing[4],
  },
  cardBody: {
    gap: rhythm.entryCardGap,
  },
  msgItem: {
    gap: spacing[1.5],
  },
  msgMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  msgMetaRowUser: {
    justifyContent: 'flex-end',
  },
  msgSpeaker: {
    ...typography.textStyles.caption,
    color: aiLightColors.mutedReadable,
    fontWeight: typography.weight.semibold,
  },
  msgTime: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
  },
  userCardBubble: {
    alignSelf: 'flex-end',
    backgroundColor: aiLightColors.userBubble,
    borderRadius: radius.lg,
    borderTopRightRadius: radius.sm,
    maxWidth: '90%',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  assistantCardProse: {
    alignSelf: 'stretch',
  },
  msgText: {
    ...typography.textStyles.chatProse,
    color: aiLightColors.ink,
  },
  cardFooter: {
    alignItems: 'center',
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[5],
    paddingTop: spacing[3],
  },
  cardFooterText: {
    ...typography.textStyles.micro,
    color: aiLightColors.muted,
    letterSpacing: 0.4,
  },
  bottomDock: {
    backgroundColor: aiLightColors.surface,
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  feedbackText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
    textAlign: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'center',
  },
  toggleChip: {
    alignItems: 'center',
    backgroundColor: aiLightColors.underlaySurface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 32,
    paddingHorizontal: spacing[3],
  },
  toggleChipActive: {
    backgroundColor: aiLightColors.primarySoft,
    borderColor: aiLightColors.primary,
  },
  toggleLabel: {
    ...typography.textStyles.caption,
    color: aiLightColors.mutedReadable,
  },
  toggleLabelActive: {
    color: aiLightColors.primaryActive,
    fontWeight: typography.weight.medium,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  secondaryBtn: {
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
    paddingHorizontal: spacing[2],
  },
  secondaryBtnText: {
    ...typography.textStyles.caption,
    color: aiLightColors.ink,
    fontWeight: typography.weight.semibold,
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: aiLightColors.primary,
    borderRadius: radius.md,
    flex: 1.25,
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
  },
  primaryBtnText: {
    ...typography.textStyles.caption,
    color: aiLightColors.onPrimary,
    fontWeight: typography.weight.semibold,
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.78,
  },
});
