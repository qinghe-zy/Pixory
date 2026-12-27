import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { listAiHistoryThreads } from '../ai/aiChatService';
import { AppDialog } from '../components/AppDialog';
import { useToast } from '../components/AppToast';
import { EditorialSectionHeader } from '../components/EditorialListChrome';
import { useRouteFocus } from '../components/RootOverlayPortal';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import type { PixorySpace } from '../database';
import { runWithDatabaseSpace } from '../database/db';
import {
  settingsRepository,
  type DiagnosticsSettingsRecord,
} from '../database/repositories/settingsRepository';
import { colors, radius, spacing, typography } from '../design/tokens';
import {
  exportDiagnostics,
  saveDiagnosticsToSystemDirectory,
} from '../diagnostics/diagnosticExportService';
import { flushDiagnostics, setDiagnosticsEnabled } from '../diagnostics/diagnosticLogger';
import { clearDiagnosticEvents } from '../diagnostics/diagnosticRepository';
import { isDeveloperModeEnabled, setDeveloperModeEnabled, useDeveloperMode } from '../utils/dev';

type TimeRange = '24h' | '7d' | 'all';

export function DeveloperModeSettingsScreen({
  onBack,
  space,
}: {
  onBack: () => void;
  space: PixorySpace;
}) {
  const developerMode = useDeveloperMode();
  const isFocused = useRouteFocus();
  const { showToast } = useToast();
  const [working, setWorking] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSettingsRecord>({
    enabled: false,
    retentionDays: 7,
    maxEvents: 20000,
  });
  const [retentionDaysDraft, setRetentionDaysDraft] = useState('7');
  const [maxEventsDraft, setMaxEventsDraft] = useState('20000');
  const [threads, setThreads] = useState<Array<{ id: string; title: string }>>([]);
  const [selectedThreadIds, setSelectedThreadIds] = useState<string[]>([]);
  const [timeRange, setTimeRange] = useState<TimeRange>('24h');
  const [includeResponseSnippets, setIncludeResponseSnippets] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    primaryLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    setSelectedThreadIds([]);
    setThreads([]);
    setIncludeResponseSnippets(false);
  }, [space]);

  useEffect(() => {
    if (!isFocused) return;
    let mounted = true;
    void Promise.all([
      runWithDatabaseSpace(space, (db) => settingsRepository.getDiagnosticsSettings(db)),
      listAiHistoryThreads({ space, limit: 8 }).catch(() => []),
    ])
      .then(([loaded, items]) => {
        if (!mounted) return;
        setDiagnostics(loaded);
        setRetentionDaysDraft(String(loaded.retentionDays));
        setMaxEventsDraft(String(loaded.maxEvents));
        setDiagnosticsEnabled(space, loaded.enabled);
        setThreads(items.map((item) => ({ id: item.id, title: item.title || '未命名会话' })));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isFocused, space]);

  async function saveDiagnosticsPatch(patch: Partial<DiagnosticsSettingsRecord>) {
    const next = await runWithDatabaseSpace(space, (db) =>
      settingsRepository.updateDiagnosticsSettings(db, patch),
    );
    setDiagnostics(next);
    setRetentionDaysDraft(String(next.retentionDays));
    setMaxEventsDraft(String(next.maxEvents));
    setDiagnosticsEnabled(space, next.enabled);
  }

  async function toggleDiagnostics(enabled: boolean) {
    await saveDiagnosticsPatch({ enabled });
  }

  async function createExport(level: 'standard' | 'deep') {
    await flushDiagnostics(space);
    const from =
      timeRange === 'all'
        ? undefined
        : new Date(Date.now() - (timeRange === '24h' ? 86400000 : 7 * 86400000)).toISOString();
    return exportDiagnostics({
      level,
      space,
      threadIds: selectedThreadIds,
      from,
      includeResponseSnippets: level === 'deep' && includeResponseSnippets,
    });
  }

  async function runExport(level: 'standard' | 'deep') {
    setWorking(true);
    try {
      const uri = await createExport(level);
      await saveDiagnosticsToSystemDirectory({ directoryUri: uri });
      showToast('诊断包已下载，请在系统文件管理器中查看。');
    } catch (error) {
      showToast(error instanceof Error ? `下载失败：${error.message}` : '下载失败');
    } finally {
      setWorking(false);
    }
  }

  const selectedThreadTitle = selectedThreadIds.length
    ? `已选 ${selectedThreadIds.length} 个会话`
    : '全部会话';

  function handleStandardExportPress() {
    if (space === 'personal') {
      setConfirmDialog({
        title: '导出隐私空间诊断包',
        message: '当前处于隐私空间，导出的诊断包将写入外部系统目录，可能包含会话元数据。请确认导出目录安全后再继续。',
        primaryLabel: '确认导出',
        danger: true,
        onConfirm: () => {
          setConfirmDialog(null);
          void runExport('standard');
        },
      });
      return;
    }
    void runExport('standard');
  }

  function confirmDeepExport() {
    const personalPrefix =
      space === 'personal' ? '当前处于隐私空间，导出文件将写入外部系统目录。' : '';
    setConfirmDialog({
      title: space === 'personal' ? '导出隐私空间深度诊断包' : '导出深度诊断包',
      message: `${personalPrefix}范围：${selectedThreadTitle}，${timeRange === '24h' ? '最近24小时' : timeRange === '7d' ? '最近7天' : '全部时间'}。${includeResponseSnippets ? '包含 reasoning/answer 字段。' : '不包含 reasoning 字段。'} 本次授权不会被记住。`,
      primaryLabel: '继续导出',
      danger: space === 'personal',
      onConfirm: () => {
        setConfirmDialog(null);
        void runExport('deep');
      },
    });
  }

  function confirmClearLogs() {
    setConfirmDialog({
      title: '清除诊断日志',
      message: '只清除当前空间的诊断事件，不影响聊天、记忆或附件。',
      primaryLabel: '清除',
      danger: true,
      onConfirm: () => {
        setConfirmDialog(null);
        void runWithDatabaseSpace(space, (db) => clearDiagnosticEvents(db, space)).then(() =>
          showToast('当前空间日志已清除'),
        );
      },
    });
  }

  function confirmDisable() {
    setConfirmDialog({
      title: '关闭开发者模式',
      message: '关闭后只隐藏开发者专用功能，不删除聊天、记忆、备份或诊断日志。是否关闭？',
      primaryLabel: '关闭',
      danger: true,
      onConfirm: () => {
        setConfirmDialog(null);
        void setDeveloperModeEnabled(false).then(onBack);
      },
    });
  }

  return (
    <>
    <SettingsScaffold
      contentContainerStyle={styles.scrollContent}
      keyboardAware
      onBack={onBack}
      space={space}
      title="开发与诊断"
    >
      {({ theme }) => (
        <View style={styles.container}>
          <EditorialSectionHeader
            eyebrowColor={theme.eyebrowColor}
            first
            hairlineColor={theme.hairlineColor}
            showBottomHairline={false}
            title="模式与性能监测"
          />
          <View style={styles.insetGroup}>
            <View style={[styles.row, styles.rowBorder]}>
              <Text style={styles.rowTitle}>开发者模式状态</Text>
              <Text style={styles.statusText}>
                {developerMode || isDeveloperModeEnabled() ? '已开启' : '已关闭'}
              </Text>
            </View>

            <View style={[styles.row, styles.rowBorder]}>
              <View style={styles.copy}>
                <Text style={styles.rowTitle}>启用性能监测</Text>
                <Text style={styles.monitorStatus}>
                  性能监测：{diagnostics.enabled ? '已开启' : '已关闭'}
                </Text>
              </View>
              <Switch
                onValueChange={(enabled) => {
                  void toggleDiagnostics(enabled);
                }}
                thumbColor="#FFFFFF"
                trackColor={{ true: '#1A1C1C', false: colors.border.subtle }}
                value={diagnostics.enabled}
              />
            </View>

            <View style={[styles.row, styles.rowBorder]}>
              <Text style={styles.rowTitle}>保留天数</Text>
              <TextInput
                keyboardType="number-pad"
                onChangeText={(text) => setRetentionDaysDraft(text.replace(/[^0-9]/g, ''))}
                onEndEditing={() => {
                  const parsed = Math.max(1, Number(retentionDaysDraft) || 7);
                  void saveDiagnosticsPatch({ retentionDays: parsed });
                }}
                style={styles.input}
                value={retentionDaysDraft}
              />
            </View>

            <View style={styles.row}>
              <Text style={styles.rowTitle}>事件上限</Text>
              <TextInput
                keyboardType="number-pad"
                onChangeText={(text) => setMaxEventsDraft(text.replace(/[^0-9]/g, ''))}
                onEndEditing={() => {
                  const parsed = Math.max(100, Number(maxEventsDraft) || 20000);
                  void saveDiagnosticsPatch({ maxEvents: parsed });
                }}
                style={styles.input}
                value={maxEventsDraft}
              />
            </View>
          </View>

          <EditorialSectionHeader
            eyebrowColor={theme.eyebrowColor}
            hairlineColor={theme.hairlineColor}
            showBottomHairline={false}
            title="诊断日志导出"
          />
          <View style={styles.exportCard}>
            <Text style={styles.sectionLabel}>导出时间范围</Text>
            <View style={styles.optionRow}>
              {(['24h', '7d', 'all'] as TimeRange[]).map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setTimeRange(value)}
                  style={[styles.option, timeRange === value && styles.optionActive]}
                >
                  <Text
                    style={[
                      styles.optionText,
                      timeRange === value && styles.optionTextActive,
                    ]}
                  >
                    {value === '24h' ? '24小时' : value === '7d' ? '7天' : '全部'}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.sectionLabel}>目标会话（可多选）</Text>
            <Pressable
              onPress={() => setSelectedThreadIds([])}
              style={[styles.threadOption, !selectedThreadIds.length && styles.optionActive]}
            >
              <Text
                style={[
                  styles.optionText,
                  !selectedThreadIds.length && styles.optionTextActive,
                ]}
              >
                全部会话
              </Text>
            </Pressable>
            {threads.map((thread) => {
              const selected = selectedThreadIds.includes(thread.id);
              return (
                <Pressable
                  key={thread.id}
                  onPress={() =>
                    setSelectedThreadIds((current) =>
                      selected
                        ? current.filter((id) => id !== thread.id)
                        : [...current, thread.id],
                    )
                  }
                  style={[styles.threadOption, selected && styles.optionActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.optionText, selected && styles.optionTextActive]}
                  >
                    {selected ? '✓ ' : ''}
                    {thread.title}
                  </Text>
                </Pressable>
              );
            })}

            <View style={[styles.row, styles.inlineSwitchRow]}>
              <Text style={styles.rowTitle}>深度包包含响应片段</Text>
              <Switch
                onValueChange={setIncludeResponseSnippets}
                thumbColor="#FFFFFF"
                trackColor={{ true: '#1A1C1C', false: colors.border.subtle }}
                value={includeResponseSnippets}
              />
            </View>

            <Pressable
              disabled={working}
              onPress={handleStandardExportPress}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedBtn]}
            >
              <Text style={styles.primaryBtnText}>
                {working ? '正在生成 ZIP…' : '下载标准诊断包到设备'}
              </Text>
            </Pressable>

            <Pressable
              disabled={working}
              onPress={confirmDeepExport}
              style={({ pressed }) => [styles.outlineBtn, pressed && styles.pressedBtn]}
            >
              <Text style={styles.outlineBtnText}>二次确认后下载深度包</Text>
            </Pressable>

            <View style={styles.utilityRow}>
              <Pressable
                disabled={working}
                onPress={() => {
                  void flushDiagnostics(space).then(() => showToast('诊断日志已刷新'));
                }}
                style={({ pressed }) => [styles.utilityBtn, pressed && styles.pressedBtn]}
              >
                <Text style={styles.utilityBtnText}>立即写入本地日志</Text>
              </Pressable>
              <Pressable
                disabled={working}
                onPress={confirmClearLogs}
                style={({ pressed }) => [styles.utilityBtn, pressed && styles.pressedBtn]}
              >
                <Text style={[styles.utilityBtnText, styles.dangerText]}>清除当前空间日志</Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.insetGroup, styles.dangerSection]}>
            <Pressable
              onPress={confirmDisable}
              style={({ pressed }) => [styles.dangerRow, pressed && styles.pressed]}
            >
              <Text style={styles.dangerButtonText}>关闭开发者模式</Text>
            </Pressable>
          </View>
        </View>
      )}
    </SettingsScaffold>

    <AppDialog
      appearance="opaqueMonochrome"
      danger={confirmDialog?.danger}
      message={confirmDialog?.message}
      onClose={() => setConfirmDialog(null)}
      onPrimary={() => confirmDialog?.onConfirm()}
      primaryLabel={confirmDialog?.primaryLabel ?? '确定'}
      secondaryLabel="取消"
      title={confirmDialog?.title ?? ''}
      visible={Boolean(confirmDialog)}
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
    paddingBottom: spacing[8],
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
  exportCard: {
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    padding: spacing[4],
    gap: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    minHeight: 52,
    backgroundColor: 'transparent',
  },
  inlineSwitchRow: {
    paddingHorizontal: 0,
    marginTop: spacing[1],
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.list.hairline,
  },
  copy: {
    flex: 1,
    paddingVertical: 10,
  },
  rowTitle: {
    ...typography.textStyles.body,
    fontSize: 15,
    color: '#1A1C1C',
    fontWeight: '500',
  },
  statusText: {
    fontSize: 14,
    color: '#8E8E93',
  },
  monitorStatus: {
    fontSize: 12,
    color: '#8E8E93',
    marginTop: 2,
  },
  input: {
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    color: '#1A1C1C',
    minWidth: 88,
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
    textAlign: 'right',
    backgroundColor: '#FFFFFF',
  },
  sectionLabel: {
    color: colors.list.inkSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: spacing[1],
  },
  optionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  option: {
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    paddingVertical: 9,
    backgroundColor: '#FFFFFF',
  },
  optionActive: {
    backgroundColor: '#17191C',
    borderColor: '#17191C',
  },
  optionText: {
    color: '#1A1C1C',
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
  },
  optionTextActive: {
    color: '#FFFFFF',
  },
  threadOption: {
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: '#17191C',
    borderRadius: radius.md,
    marginTop: spacing[2],
    paddingVertical: 13,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  outlineBtn: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  outlineBtnText: {
    color: '#17191C',
    fontSize: 14,
    fontWeight: '600',
  },
  utilityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing[1],
  },
  utilityBtn: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  utilityBtnText: {
    color: colors.list.inkSecondary,
    fontSize: 13,
    fontWeight: '500',
  },
  dangerText: {
    color: colors.semantic.danger,
  },
  dangerSection: {
    marginTop: spacing[2],
  },
  dangerRow: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    backgroundColor: 'transparent',
  },
  dangerButtonText: {
    color: colors.semantic.danger,
    fontSize: 15,
    fontWeight: '600',
  },
  pressed: {
    backgroundColor: colors.list.rowPressed,
  },
  pressedBtn: {
    opacity: 0.78,
  },
});
