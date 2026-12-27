import React, { useEffect, useState, useCallback } from 'react';
import {
  AppState,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PixorySpace } from '../../../database';
import type { ImThreadListItem } from '../../types';
import { listImThreads, markImThreadRead } from '../../repository/imThreadRepository';
import { GlobalHeartbeatEngine } from '../../heartbeat/globalHeartbeatEngine';
import { CompanionAvatarPlaceholder } from '../../../components/common/CompanionAvatarPlaceholder';
import { SecureImage } from '../../../components/SecureImage';
import { formatImPreviewText } from '../../utils/formatImPreviewText';
import { formatWeChatTime } from '../../utils/formatWeChatTime';
import { DraggableBadge } from '../../../components/common/DraggableBadge';

export interface ImContactDrawerProps {
  space: PixorySpace;
  activeRoleCardId?: string;
  onSelectCompanion: (roleCardId: string, roleName: string, avatarUri?: string | null) => void;
  onNewRole: () => void;
  onImportRole: () => void;
  refreshTrigger?: number;
}

export function ImContactDrawer({
  space,
  activeRoleCardId,
  onSelectCompanion,
  onNewRole,
  onImportRole,
  refreshTrigger,
}: ImContactDrawerProps) {
  const insets = useSafeAreaInsets();
  const [threads, setThreads] = useState<ImThreadListItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const items = await listImThreads(space);
      setThreads(items);
    } catch {
      // 容错静默
    } finally {
      setLoading(false);
    }
  }, [space]);

  useEffect(() => {
    void loadData();
    const unsub = GlobalHeartbeatEngine.shared.subscribe((_threadId, s) => {
      if (s === space) {
        void loadData();
      }
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadData();
      }
    });
    return () => {
      unsub();
      sub.remove();
    };
  }, [loadData, refreshTrigger, space]);

  const renderItem = ({ item }: { item: ImThreadListItem }) => {
    const isActive = item.roleCardId === activeRoleCardId;
    const preview = formatImPreviewText(item.lastMessagePreview, '发句问候，开启今天的对话吧');
    const unreadCount = !isActive ? (item.unreadCount ?? 0) : 0;
    const a11yLabel =
      unreadCount > 0
        ? `切换至 ${item.title}，${unreadCount} 条未读消息`
        : `切换至 ${item.title}`;

    return (
      <Pressable
        accessibilityLabel={a11yLabel}
        accessibilityRole="button"
        accessibilityState={{ selected: isActive }}
        onPress={() => onSelectCompanion(item.roleCardId, item.title, item.avatarUri)}
        style={({ pressed }) => [
          styles.row,
          isActive ? styles.activeRow : null,
          pressed ? styles.pressedRow : null,
        ]}
      >
        <View style={styles.avatarContainer}>
          <View style={styles.avatarBox}>
            {item.avatarUri ? (
              <SecureImage space={space} style={styles.avatarImg} uri={item.avatarUri} />
            ) : (
              <CompanionAvatarPlaceholder
                iconSize={22}
                seed={item.roleCardId || item.id}
                tone="soft"
              />
            )}
          </View>
          {isActive ? <View style={styles.activeDot} /> : null}
          {unreadCount > 0 ? (
            <DraggableBadge
              count={unreadCount}
              onDismiss={async () => {
                setThreads((prev) =>
                  prev.map((t) => (t.id === item.id ? { ...t, unreadCount: 0 } : t))
                );
                if (!item.id.startsWith('contact-')) {
                  await markImThreadRead(space, item.id);
                }
              }}
            />
          ) : null}
        </View>

        <View style={styles.infoCol}>
          <View style={styles.nameRow}>
            <Text numberOfLines={1} style={[styles.nameText, isActive ? styles.activeNameText : null]}>
              {item.title}
            </Text>
            {item.lastMessageAt ? (
              <Text style={styles.timeText}>
                {formatWeChatTime(item.lastMessageAt, 'list')}
              </Text>
            ) : null}
          </View>
          <Text numberOfLines={1} style={styles.snippetText}>
            {preview}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 16) }]}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>通讯录</Text>
        <View style={styles.actionGroup}>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onNewRole} style={styles.textBtn}>
            <Text style={styles.textBtnLabel}>新建</Text>
          </Pressable>
          <View style={styles.btnDivider} />
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onImportRole} style={styles.textBtn}>
            <Text style={styles.textBtnLabel}>导入</Text>
          </Pressable>
        </View>
      </View>

      {loading && threads.length === 0 ? (
        <View style={styles.skeletonContainer}>
          {[1, 2, 3].map((i) => (
            <View key={i} style={styles.skeletonRow}>
              <View style={styles.skeletonAvatar} />
              <View style={styles.skeletonTextCol}>
                <View style={styles.skeletonTitle} />
                <View style={styles.skeletonSub} />
              </View>
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.listContent}
          data={threads}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons color="#9CA3AF" name="people-outline" size={38} style={styles.emptyIcon} />
              <Text style={styles.emptyTitle}>还没添加角色</Text>
              <Text style={styles.emptySub}>新建或导入角色，开启专属即时对话</Text>
              <Pressable accessibilityRole="button" onPress={onNewRole} style={styles.emptyActionBtn}>
                <Text style={styles.emptyActionText}>新建角色</Text>
              </Pressable>
            </View>
          }
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#E7EAF0', paddingHorizontal: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D8DCE0' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#1A1C1C' },
  actionGroup: { flexDirection: 'row', alignItems: 'center' },
  textBtn: { paddingVertical: 8, paddingHorizontal: 10, minHeight: 44, justifyContent: 'center' },
  textBtnLabel: { fontSize: 14, fontWeight: '600', color: '#1A1C1C' },
  btnDivider: { width: StyleSheet.hairlineWidth, height: 12, backgroundColor: '#D8DCE0' },
  listContent: { paddingTop: 8, paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, borderRadius: 14, marginBottom: 6, minHeight: 64 },
  activeRow: { backgroundColor: '#FFFFFF', borderWidth: 0, shadowColor: '#0F172A', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 14, elevation: 3 },
  pressedRow: { opacity: 0.8 },
  avatarContainer: { width: 44, height: 44, position: 'relative', marginRight: 10 },
  avatarBox: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden' },
  avatarImg: { width: '100%', height: '100%', borderRadius: 22 },
  avatarFallback: { width: '100%', height: '100%', backgroundColor: '#D4D8DD', alignItems: 'center', justifyContent: 'center' },
  fallbackLetter: { fontSize: 18, fontWeight: '700', color: '#4B5563' },
  activeDot: { position: 'absolute', bottom: 1, right: 1, width: 10, height: 10, borderRadius: 5, backgroundColor: '#1A1C1C', borderWidth: 1.5, borderColor: '#FFFFFF' },
  unreadBadge: { position: 'absolute', top: -4, right: -5, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#FFFFFF' },
  unreadBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700', includeFontPadding: false },
  infoCol: { flex: 1, justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 },
  nameText: { fontSize: 15, fontWeight: '600', color: '#1A1C1C' },
  timeText: { fontSize: 11, color: '#9CA3AF' },
  activeNameText: { color: '#1A1C1C', fontWeight: '700' },
  snippetText: { fontSize: 12, color: '#6B7280' },
  emptyBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, paddingHorizontal: 20 },
  emptyIcon: { marginBottom: 12 },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: '#374151', marginBottom: 6 },
  emptySub: { fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 18, lineHeight: 18 },
  emptyActionBtn: { backgroundColor: '#1A1C1C', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  emptyActionText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  skeletonContainer: { paddingTop: 12 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', padding: 10, marginBottom: 8 },
  skeletonAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#E0E3E8', marginRight: 10 },
  skeletonTextCol: { flex: 1, gap: 6 },
  skeletonTitle: { width: '40%', height: 14, borderRadius: 4, backgroundColor: '#E0E3E8' },
  skeletonSub: { width: '70%', height: 10, borderRadius: 4, backgroundColor: '#E8EBF0' },
});
