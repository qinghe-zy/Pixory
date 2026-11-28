/**
 * Agent 待发送队列停靠条（AgentQueueDock）
 *
 * 严格遵循移动端交互定案：
 * 1. Busy 态发送消息默认入队到此停靠区，不打断正在生成的回答；
 * 2. 点击“停止回复”后保留排队消息并进入 paused 态；
 * 3. 每条消息右侧仅保留三个纯图标按钮：编辑（铅笔）、立即发送/插话（向右箭头）、删除（垃圾桶）。
 */
import React, { memo, useCallback, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import type { QueuedAgentMessage } from './agentQueueStore';

export interface AgentQueueDockProps {
  items: QueuedAgentMessage[];
  paused: boolean;
  onEditItem: (item: QueuedAgentMessage, nextText: string) => void;
  onSteerOrSendItem: (item: QueuedAgentMessage) => void;
  onDeleteItem: (item: QueuedAgentMessage) => void;
}

function AgentQueueDockComponent({
  items,
  paused,
  onEditItem,
  onSteerOrSendItem,
  onDeleteItem,
}: AgentQueueDockProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isCompact = windowWidth > 0 && windowWidth < 380;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');

  const handleBeginEdit = useCallback((item: QueuedAgentMessage) => {
    setEditingId(item.id);
    setDraftText(item.text);
  }, []);

  const handleCommitEdit = useCallback(
    (item: QueuedAgentMessage) => {
      const trimmed = draftText.trim();
      setEditingId(null);
      if (trimmed && trimmed !== item.text) {
        onEditItem(item, trimmed);
      }
    },
    [draftText, onEditItem],
  );

  const handleSteerOrSend = useCallback(
    (item: QueuedAgentMessage) => {
      if (editingId === item.id) {
        const trimmed = draftText.trim();
        setEditingId(null);
        if (trimmed && trimmed !== item.text) {
          onEditItem(item, trimmed);
          onSteerOrSendItem({ ...item, text: trimmed });
          return;
        }
      }
      onSteerOrSendItem(item);
    },
    [editingId, draftText, onEditItem, onSteerOrSendItem],
  );

  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.container}>
      <Text style={styles.caption}>
        {paused ? `已暂停 · ${items.length} 条待发送` : `待发送 (${items.length})`}
      </Text>
      <View style={styles.list}>
        {items.map((item) => {
          const isEditing = editingId === item.id;
          return (
            <View key={item.id} style={styles.row}>
              {isEditing ? (
                <TextInput
                  autoFocus
                  multiline
                  onBlur={() => handleCommitEdit(item)}
                  onChangeText={setDraftText}
                  onSubmitEditing={() => handleCommitEdit(item)}
                  returnKeyType="done"
                  style={styles.editInput}
                  value={draftText}
                />
              ) : (
                <Text numberOfLines={1} style={styles.rowText}>
                  {item.text}
                </Text>
              )}

              <View style={styles.actions}>
                {isEditing ? (
                  <Pressable
                    accessibilityLabel="保存编辑"
                    accessibilityRole="button"
                    hitSlop={spacing[2]}
                    onPress={() => handleCommitEdit(item)}
                    style={({ pressed }) => [styles.iconBtn, isCompact && styles.iconBtnCompact, pressed && styles.pressed]}
                  >
                    <Ionicons
                      color={colors.primary.default}
                      name="checkmark"
                      size={metrics.iconSizeSm}
                    />
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityLabel="编辑排队消息"
                    accessibilityRole="button"
                    hitSlop={spacing[2]}
                    onPress={() => handleBeginEdit(item)}
                    style={({ pressed }) => [styles.iconBtn, isCompact && styles.iconBtnCompact, pressed && styles.pressed]}
                  >
                    <Ionicons
                      color={colors.text.secondary}
                      name="create-outline"
                      size={metrics.iconSizeSm}
                    />
                  </Pressable>
                )}

                <Pressable
                  accessibilityLabel="立即发送或插话"
                  accessibilityRole="button"
                  hitSlop={spacing[2]}
                  onPress={() => handleSteerOrSend(item)}
                  style={({ pressed }) => [styles.iconBtn, isCompact && styles.iconBtnCompact, pressed && styles.pressed]}
                >
                  <Ionicons
                    color={colors.primary.default}
                    name="arrow-forward"
                    size={metrics.iconSizeSm}
                  />
                </Pressable>

                <Pressable
                  accessibilityLabel="删除排队消息"
                  accessibilityRole="button"
                  hitSlop={spacing[2]}
                  onPress={() => onDeleteItem(item)}
                  style={({ pressed }) => [styles.iconBtn, isCompact && styles.iconBtnCompact, pressed && styles.pressed]}
                >
                  <Ionicons
                    color={colors.text.tertiary}
                    name="trash-outline"
                    size={metrics.iconSizeSm}
                  />
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export const AgentQueueDock = memo(AgentQueueDockComponent);

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing[1],
    gap: rhythm.microGap,
  },
  caption: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  list: {
    gap: rhythm.microGap,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
    paddingVertical: spacing[1],
    paddingHorizontal: spacing[2],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
  },
  rowText: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    flex: 1,
  },
  editInput: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    backgroundColor: colors.background.surface,
    borderRadius: radius.sm,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    flex: 1,
    minHeight: spacing[7],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.microGap,
  },
  iconBtn: {
    width: spacing[8],
    height: spacing[8],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  iconBtnCompact: {
    width: spacing[7],
    height: spacing[7],
  },
  pressed: {
    opacity: 0.68,
  },
});
