import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Updates from 'expo-updates';

import {
  colors,
  componentTokens,
  metrics,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from '../design/tokens';
import {
  buildCrashReportDocument,
  normalizeThrownError,
  persistCrashReportToCacheAsync,
  saveCrashReportToLocalDirectoryAsync,
  shareCrashReportFileAsync,
  type CrashReportDocument,
} from '../diagnostics/crashReportService';

interface Props {
  children: React.ReactNode;
}

type ActionKind = 'saving' | 'sharing' | 'checkingUpdate' | 'copying' | null;

interface State {
  hasError: boolean;
  occurredAt: Date | null;
  report: CrashReportDocument | null;
  cachedFileUri: string | null;
  activeAction: ActionKind;
  statusNotice: string | null;
  resetKey: number;
}

const TOP_SAFE_PADDING =
  Platform.OS === 'android'
    ? (StatusBar.currentHeight ?? spacing[6]) + spacing[4]
    : spacing[10];

export class GlobalErrorBoundary extends React.Component<Props, State> {
  private persistPromise: Promise<string> | null = null;

  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      occurredAt: null,
      report: null,
      cachedFileUri: null,
      activeAction: null,
      statusNotice: null,
      resetKey: 0,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    const occurredAt = new Date();
    const normalized = normalizeThrownError(error);
    const initialReport = buildCrashReportDocument({
      ...normalized,
      componentStack: '',
      occurredAt,
    });

    return {
      hasError: true,
      occurredAt,
      report: initialReport,
      cachedFileUri: null,
      activeAction: null,
      statusNotice: null,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('GlobalErrorBoundary caught an error', error, errorInfo);

    const occurredAt = this.state.occurredAt ?? new Date();
    const normalized = normalizeThrownError(error);
    const fullReport = buildCrashReportDocument({
      ...normalized,
      componentStack: errorInfo?.componentStack || '',
      occurredAt,
    });

    this.setState({ report: fullReport, cachedFileUri: null }, () => {
      void this.ensurePersistedReportUri(fullReport).catch(() => {
        // 后台预写缓存失败不阻塞界面展示，用户点击保存或发送时会再次尝试并给出明确提示
      });
    });
  }

  private ensurePersistedReportUri = (report: CrashReportDocument): Promise<string> => {
    if (this.state.cachedFileUri) {
      return Promise.resolve(this.state.cachedFileUri);
    }
    if (this.persistPromise) {
      return this.persistPromise;
    }

    const task = persistCrashReportToCacheAsync(report)
      .then((uri) => {
        this.setState({ cachedFileUri: uri });
        return uri;
      })
      .finally(() => {
        this.persistPromise = null;
      });

    this.persistPromise = task;
    return task;
  };

  handleSaveReportFile = async (): Promise<void> => {
    const { report, activeAction } = this.state;
    if (!report || activeAction !== null) {
      return;
    }

    this.setState({ activeAction: 'saving', statusNotice: null });
    try {
      const cachedUri = await this.ensurePersistedReportUri(report);
      const { fileUri } = await saveCrashReportToLocalDirectoryAsync(report, cachedUri);
      this.setState({
        cachedFileUri: fileUri,
        statusNotice: `已保存报告文件：${report.fileName}`,
      });
      if (Platform.OS === 'android') {
        Alert.alert('保存成功', `错误报告已保存至所选目录：\n${report.fileName}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存失败，请改用「发送报告文件」或「复制报告全文」。';
      if (!message.includes('已取消')) {
        Alert.alert('保存提示', message);
      }
    } finally {
      this.setState({ activeAction: null });
    }
  };

  handleShareReportFile = async (): Promise<void> => {
    const { report, activeAction } = this.state;
    if (!report || activeAction !== null) {
      return;
    }

    this.setState({ activeAction: 'sharing', statusNotice: null });
    try {
      const cachedUri = await this.ensurePersistedReportUri(report);
      const fileUri = await shareCrashReportFileAsync(report, cachedUri);
      this.setState({
        cachedFileUri: fileUri,
        statusNotice: `已生成并唤起发送：${report.fileName}`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '发送失败，请尝试「保存错误报告」或「复制报告全文」。';
      Alert.alert('发送提示', message);
    } finally {
      this.setState({ activeAction: null });
    }
  };

  handleCopyReportMarkdown = async (): Promise<void> => {
    const { report, activeAction } = this.state;
    if (!report || activeAction !== null) {
      return;
    }

    this.setState({ activeAction: 'copying' });
    try {
      await Clipboard.setStringAsync(report.markdownContent);
      this.setState({ statusNotice: '完整 Markdown 错误报告已复制到剪贴板' });
    } catch {
      Alert.alert('复制失败', '无法写入系统剪贴板，请直接保存或发送 .md 报告文件。');
    } finally {
      this.setState({ activeAction: null });
    }
  };

  handleReloadInterface = (): void => {
    if (this.state.activeAction !== null) {
      return;
    }
    this.persistPromise = null;
    this.setState((prev) => ({
      hasError: false,
      occurredAt: null,
      report: null,
      cachedFileUri: null,
      activeAction: null,
      statusNotice: null,
      resetKey: prev.resetKey + 1,
    }));
  };

  handleCheckUpdate = async (): Promise<void> => {
    if (this.state.activeAction !== null) {
      return;
    }

    this.setState({ activeAction: 'checkingUpdate', statusNotice: null });
    try {
      const update = await Updates.checkForUpdateAsync();
      if (update.isAvailable) {
        await Updates.fetchUpdateAsync();
        await Updates.reloadAsync();
      } else {
        Alert.alert('提示', '当前已是最新版本，暂无可用的修复热更新。');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Alert.alert('更新检查失败', message);
    } finally {
      this.setState({ activeAction: null });
    }
  };

  render() {
    if (this.state.hasError && this.state.report) {
      const { report, activeAction, statusNotice } = this.state;
      const isBusy = activeAction !== null;

      return (
        <View style={styles.root}>
          <StatusBar backgroundColor={colors.background.page} barStyle="dark-content" />
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.card}>
              <View style={styles.headerGroup}>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>运行异常保护</Text>
                </View>
                <Text style={styles.title}>页面遇到运行异常</Text>
                <Text style={styles.description}>
                  本地聊天记录与资料数据安全无损。请直接保存或发送 .md 错误报告文件以便快速定位，无需截取长图。
                </Text>
              </View>

              <View style={styles.summaryBox}>
                <View style={styles.summaryBlock}>
                  <Text style={styles.summaryLabel}>异常摘要</Text>
                  <Text ellipsizeMode="tail" numberOfLines={3} style={styles.summaryValue}>
                    {`${report.errorName}: ${report.summaryMessage}`}
                  </Text>
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>发生时间</Text>
                  <Text style={styles.metaValue}>{report.occurredAtDisplay}</Text>
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>报告文件</Text>
                  <Text ellipsizeMode="middle" numberOfLines={1} style={styles.metaFileValue}>
                    {report.fileName}
                  </Text>
                </View>
              </View>

              {statusNotice ? (
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>{statusNotice}</Text>
                </View>
              ) : null}

              <View style={styles.actionStack}>
                <Pressable
                  accessibilityLabel="保存错误报告为 Markdown 文件"
                  accessibilityRole="button"
                  disabled={isBusy}
                  onPress={this.handleSaveReportFile}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    isBusy && styles.buttonDisabled,
                    pressed && !isBusy && styles.buttonPressed,
                  ]}
                >
                  {activeAction === 'saving' ? (
                    <ActivityIndicator color={colors.text.inverse} size="small" />
                  ) : null}
                  <Text style={styles.primaryButtonText}>
                    {activeAction === 'saving' ? '正在保存报告文件...' : '保存错误报告 (.md)'}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityLabel="发送错误报告 Markdown 文件"
                  accessibilityRole="button"
                  disabled={isBusy}
                  onPress={this.handleShareReportFile}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    isBusy && styles.buttonDisabled,
                    pressed && !isBusy && styles.buttonPressed,
                  ]}
                >
                  {activeAction === 'sharing' ? (
                    <ActivityIndicator color={colors.text.primary} size="small" />
                  ) : null}
                  <Text style={styles.secondaryButtonText}>
                    {activeAction === 'sharing' ? '正在唤起发送面板...' : '发送报告文件 (.md)'}
                  </Text>
                </Pressable>

                <View style={styles.utilityRow}>
                  <Pressable
                    accessibilityLabel="重新加载界面"
                    accessibilityRole="button"
                    disabled={isBusy}
                    onPress={this.handleReloadInterface}
                    style={({ pressed }) => [
                      styles.utilityButton,
                      isBusy && styles.buttonDisabled,
                      pressed && !isBusy && styles.buttonPressed,
                    ]}
                  >
                    <Text style={styles.utilityButtonText}>重新加载界面</Text>
                  </Pressable>

                  <Pressable
                    accessibilityLabel="检查热更新并修复"
                    accessibilityRole="button"
                    disabled={isBusy}
                    onPress={this.handleCheckUpdate}
                    style={({ pressed }) => [
                      styles.utilityButton,
                      isBusy && styles.buttonDisabled,
                      pressed && !isBusy && styles.buttonPressed,
                    ]}
                  >
                    {activeAction === 'checkingUpdate' ? (
                      <ActivityIndicator color={colors.text.secondary} size="small" />
                    ) : null}
                    <Text style={styles.utilityButtonText}>
                      {activeAction === 'checkingUpdate' ? '检查中...' : '检查热更新'}
                    </Text>
                  </Pressable>
                </View>

                <Pressable
                  accessibilityLabel="复制完整错误报告文本"
                  accessibilityRole="button"
                  disabled={isBusy}
                  onPress={this.handleCopyReportMarkdown}
                  style={({ pressed }) => [
                    styles.textActionButton,
                    isBusy && styles.buttonDisabled,
                    pressed && !isBusy && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.textActionLabel}>
                    {activeAction === 'copying' ? '正在复制...' : '复制报告全文'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      );
    }

    return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1, // 铺满根视口高度
    backgroundColor: colors.background.page,
    paddingHorizontal: spacing[5],
    paddingTop: TOP_SAFE_PADDING,
    paddingBottom: spacing[6],
  },
  scrollContent: {
    flexGrow: 1, // 短屏可滚、常规屏垂直居中
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.background.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, // 遵循 .impeccable.md 卡片微边框规范
    borderColor: colors.border.default,
    padding: spacing[5],
    gap: rhythm.entryCardGap,
    ...shadows.sm,
  },
  headerGroup: {
    gap: rhythm.cardContentGap,
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.semantic.dangerBackground,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  badgeText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: typography.weight.semibold,
  },
  title: {
    ...typography.textStyles.cardTitle,
    color: colors.text.heading,
  },
  description: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
  },
  summaryBox: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    padding: spacing[3],
    gap: rhythm.cardContentGap,
  },
  summaryBlock: {
    gap: rhythm.microGap,
  },
  summaryLabel: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
    fontWeight: typography.weight.medium,
  },
  summaryValue: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.primary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  metaLabel: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
  },
  metaValue: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  metaFileValue: {
    flex: 1, // 文件名超出时单行中间省略，不撑破布局
    textAlign: 'right',
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  noticeBox: {
    backgroundColor: colors.semantic.successBackground,
    borderRadius: radius.xs,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  noticeText: {
    ...typography.textStyles.caption,
    color: colors.semantic.taskSuccess,
    fontWeight: typography.weight.medium,
  },
  actionStack: {
    gap: rhythm.listCardGap,
  },
  primaryButton: {
    minHeight: componentTokens.primaryButton.height,
    paddingHorizontal: componentTokens.primaryButton.horizontalPadding,
    borderRadius: radius.sm,
    backgroundColor: colors.primary.default,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rhythm.inlineGap,
  },
  primaryButtonText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
  },
  secondaryButton: {
    minHeight: componentTokens.primaryButton.height,
    paddingHorizontal: componentTokens.primaryButton.horizontalPadding,
    borderRadius: radius.sm,
    backgroundColor: colors.background.surface,
    borderWidth: 1, // 轮廓主次分界线宽度
    borderColor: colors.border.strong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rhythm.inlineGap,
  },
  secondaryButtonText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.primary,
  },
  utilityRow: {
    flexDirection: 'row',
    gap: rhythm.inlineGap,
  },
  utilityButton: {
    flex: 1, // 双列均分恢复操作按钮
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rhythm.microGap,
  },
  utilityButtonText: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
    fontWeight: typography.weight.medium,
  },
  textActionButton: {
    minHeight: metrics.minTouchSize,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textActionLabel: {
    ...typography.textStyles.caption,
    color: colors.text.tertiary,
    fontWeight: typography.weight.medium,
  },
  buttonDisabled: {
    opacity: 0.56, // 禁用态视觉衰减系数
  },
  buttonPressed: {
    opacity: 0.84, // 按压态触感反馈透明度
  },
});
