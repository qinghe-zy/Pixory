/**
 * Agent 插件与联网能力管理抽屉（AgentPluginDrawer）
 *
 * 基于 UnifiedBottomSheet 构建，严格极简原则与完整交互反馈：
 * - 顶部提供全局 Agent 引擎主开关（关闭后即刻回落经典直聊模式）；
 * - 按当前空间隔离列示可热插拔插件，Personal 空间物理隐藏 mcp-bridge；
 * - 完整覆盖 web-search、web-fetch（之前漏渲染）、mcp-bridge 强类型配置表单；
 * - API 密钥仅通过 SecretStoreFacade 读写，自带保存防连点锁定、URL 校验、内联状态提示与空态。
 */
import React, { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RegisteredPluginInfo } from '../../agent-core/kernel/cordisKernel';
import type { AgentSpace } from '../../agent-core/kernel/types';
import {
  colors,
  metrics,
  radius,
  rhythm,
  spacing,
  typography,
} from '../../design/tokens';
import { AiSwitch } from '../ai/AiSwitch';
import { UnifiedBottomSheet, UnifiedStatusBadge } from '../unified';
import { resolveStatusTheme } from '../unified/statusTheme';
import { AgentIcon } from './AgentIcons';
import {
  type McpServerEntry,
  parseMcpServers,
  parsePositiveIntConfig,
  validateEndpointUrl,
} from './agentPluginConfigModel';
import { resolvePluginIconName } from './agentStepPresentation';

export interface AgentPluginDrawerProps {
  visible: boolean;
  space: AgentSpace;
  agentEnabled: boolean;
  plugins: RegisteredPluginInfo[];
  onClose: () => void;
  onToggleAgentEnabled: (enabled: boolean) => void | Promise<void>;
  onTogglePlugin: (pluginId: string, enabled: boolean) => void | Promise<void>;
  onSavePluginSettings: (pluginId: string, settings: Record<string, unknown>) => void | Promise<void>;
  onSavePluginSecret?: (pluginId: string, field: string, value: string) => Promise<void>;
}

interface DrawerFeedback {
  tone: 'success' | 'error';
  message: string;
}

export const PLUGIN_HUMAN_INFO: Record<string, { title: string; hint: string }> = {
  'universal-loop': {
    title: 'Agent 自主模式',
    hint: '允许 AI 自主规划推演步骤，并调用工具协同解决复杂任务。',
  },
  'transport-core': {
    title: '多模型传输内核',
    hint: '支持多厂商大模型的流式传输、格式适配与协议解析。',
  },
  'guard-repeat-reminder': {
    title: '死循环防卡保护',
    hint: '当模型重复调用同一工具时进行智能提醒，防止陷入死循环。',
  },
  'context-assembler': {
    title: '响应加速与省流',
    hint: '锁定历史对话前缀不变（复用服务端 KV Cache），大幅加快首字响应速度并节省费用。',
  },
  'memory-core': {
    title: '长期记忆',
    hint: '自动分级记录你的喜好与关键背景，随着陪伴对话的深入越来越懂你。',
  },
  'context-compactor': {
    title: '长对话自动摘要',
    hint: '在单次会话逼近模型上限时，无感压缩早期背景，防止聊久了“失忆”。',
  },
  'web-search': {
    title: '联网搜索',
    hint: '检索最新实时资讯、新闻与公开资料，弥补模型训练知识库的截止时间。',
  },
  'web-fetch': {
    title: '网页正文读取',
    hint: '自动清洗网页杂质，将纯净的文章正文提供给大模型深入阅读与分析。',
  },
  'mcp-bridge': {
    title: '外部工具扩展 (MCP)',
    hint: '连接自建或第三方的 Model Context Protocol 远程服务，拓展私有工具。',
  },
  'subagent': {
    title: '子任务拆解分工',
    hint: '支持派生后台轻量智能体并行执行特定专项任务。',
  },
};

const SEARCH_PROVIDER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'auto', label: '自动' },
  { id: 'bocha', label: '博查 AI (推荐)' },
  { id: 'tavily', label: 'Tavily' },
  { id: 'bing', label: '必应免密' },
  { id: 'searxng', label: 'SearXNG' },
  { id: 'exa', label: 'Exa' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'duckduckgo', label: 'DuckDuckGo' },
];

const WEB_FETCH_MAX_CHARS_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 8000, label: '8K 字符' },
  { value: 20000, label: '20K 默认' },
  { value: 40000, label: '40K 长文' },
];

const WEB_FETCH_TIMEOUT_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 10000, label: '10s' },
  { value: 20000, label: '20s' },
  { value: 30000, label: '30s' },
];

function AgentPluginDrawerComponent({
  visible,
  space,
  agentEnabled,
  plugins,
  onClose,
  onToggleAgentEnabled,
  onTogglePlugin,
  onSavePluginSettings,
  onSavePluginSecret,
}: AgentPluginDrawerProps) {
  const [expandedPluginId, setExpandedPluginId] = useState<string | null>(null);
  const [activeHelpKey, setActiveHelpKey] = useState<string | null>(null);
  const [secretDraft, setSecretDraft] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [mcpNameDraft, setMcpNameDraft] = useState('');
  const [mcpUrlDraft, setMcpUrlDraft] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<DrawerFeedback | null>(null);

  useEffect(() => {
    if (!visible) {
      setExpandedPluginId(null);
      setActiveHelpKey(null);
      setSecretDraft('');
      setFeedback(null);
      setBusyKey(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => {
      setFeedback(null);
    }, 3000);
    return () => {
      clearTimeout(timer);
    };
  }, [feedback]);

  const showFeedback = (tone: 'success' | 'error', message: string) => {
    setFeedback({ tone, message });
  };

  const runWithBusy = async (key: string, fn: () => Promise<void>) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setBusyKey(null);
    }
  };

  // 基础守护插件常驻底层，不在前台展示普通开关；Personal 空间物理隐藏 mcp-bridge
  const visiblePlugins = plugins.filter(
    (p) => !(space === 'personal' && p.id === 'mcp-bridge') && p.id !== 'pixory.guard-timeout',
  );

  const renderStatusLabel = (state: RegisteredPluginInfo['state'], enabled: boolean) => {
    if (!agentEnabled) return { label: '已暂停', tone: 'neutral' as const };
    if (!enabled || state === 'disabled') return { label: '已停用', tone: 'neutral' as const };
    if (state === 'active') return { label: '已启用', tone: 'success' as const };
    if (state === 'error') return { label: '异常', tone: 'error' as const };
    return { label: '待依赖', tone: 'waiting' as const };
  };

  const feedbackTheme = feedback
    ? resolveStatusTheme(feedback.tone === 'error' ? 'error' : 'success')
    : null;

  return (
    <UnifiedBottomSheet onClose={onClose} title="智能体与插件" visible={visible}>
      <View style={styles.masterRow}>
        <View style={styles.masterLeft}>
          <AgentIcon color={colors.text.heading} name="sparkle" size={16} />
          <Text style={styles.masterTitle}>Agent 自主模式</Text>
        </View>
        <AiSwitch
          disabled={busyKey !== null}
          onValueChange={(next) => void runWithBusy('__master__', () => Promise.resolve(onToggleAgentEnabled(next)))}
          value={agentEnabled}
        />
      </View>

      {!agentEnabled ? (
        <View style={styles.masterDisabledBanner}>
          <Ionicons color={colors.text.secondary} name="information-circle-outline" size={14} />
          <Text style={styles.masterDisabledText}>
            Agent 自主模式已关闭，下方能力暂不生效（已保留你的配置）
          </Text>
        </View>
      ) : null}

      {feedback && feedbackTheme ? (
        <View
          style={[
            styles.feedbackBanner,
            {
              backgroundColor: feedbackTheme.tintBackground,
              borderColor: feedbackTheme.border,
            },
          ]}
        >
          <AgentIcon
            color={feedbackTheme.text}
            name={feedback.tone === 'error' ? 'warning' : 'check-circle'}
            size={14}
          />
          <Text numberOfLines={2} style={[styles.feedbackText, { color: feedbackTheme.text }]}>
            {feedback.message}
          </Text>
        </View>
      ) : null}

      {visiblePlugins.length === 0 ? (
        <View style={styles.emptyBox}>
          <AgentIcon color={colors.text.secondary} name="plugin" size={20} />
          <Text style={styles.emptyTitle}>暂无可用插件</Text>
          <Text style={styles.emptyDesc}>当前空间未挂载任何能力插件。</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {visiblePlugins.map((plugin) => {
            const badge = renderStatusLabel(plugin.state, plugin.enabled);
            const isExpanded = expandedPluginId === plugin.id;
            const canConfigure =
              plugin.id === 'web-search' ||
              plugin.id === 'web-fetch' ||
              (plugin.id === 'mcp-bridge' && space === 'normal');
            const pluginIcon = resolvePluginIconName(plugin.id);
            const isBusy = busyKey === plugin.id;
            const mcpServers = plugin.id === 'mcp-bridge' ? parseMcpServers(plugin.config?.servers) : [];
            const currentProvider =
              typeof plugin.config?.provider === 'string' ? plugin.config.provider : 'auto';
            const preferDeepSeekFetch = plugin.config?.preferDeepSeekFetch !== false;
            const maxExtractChars = parsePositiveIntConfig(plugin.config?.maxExtractChars, 20000);
            const fetchTimeoutMs = parsePositiveIntConfig(plugin.config?.timeoutMs, 20000);

            const humanInfo =
              PLUGIN_HUMAN_INFO[plugin.id] ?? PLUGIN_HUMAN_INFO[plugin.id.replace(/^pixory\./, '')];
            const displayTitle = humanInfo?.title ?? plugin.name;
            const displayHint = humanInfo?.hint;
            const isHelpActive = activeHelpKey === plugin.id;

            return (
              <View key={plugin.id} style={styles.pluginCard}>
                <View style={styles.pluginHeader}>
                  <View style={styles.pluginMeta}>
                    <View style={styles.pluginTitleRow}>
                      <Pressable
                        accessibilityLabel={`${displayTitle}${canConfigure ? '，点击展开配置' : ''}`}
                        accessibilityRole={canConfigure ? 'button' : 'none'}
                        accessibilityState={canConfigure ? { expanded: isExpanded } : undefined}
                        disabled={!canConfigure}
                        hitSlop={spacing[1]}
                        onPress={() => {
                          setExpandedPluginId(isExpanded ? null : plugin.id);
                          setSecretDraft('');
                          setUrlDraft(
                            typeof plugin.config?.searxngBaseUrl === 'string'
                              ? plugin.config.searxngBaseUrl
                              : '',
                          );
                        }}
                        style={styles.pluginTitlePressable}
                      >
                        <AgentIcon color={colors.text.secondary} name={pluginIcon} size={15} />
                        <Text numberOfLines={1} style={styles.pluginName}>
                          {displayTitle}
                        </Text>
                        {canConfigure ? (
                          <AgentIcon
                            color={colors.text.tertiary}
                            name={isExpanded ? 'chevron-up' : 'chevron-down'}
                            size={13}
                          />
                        ) : null}
                      </Pressable>
                      {displayHint ? (
                        <Pressable
                          accessibilityLabel={`查看${displayTitle}功能说明`}
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => {
                            setActiveHelpKey(isHelpActive ? null : plugin.id);
                          }}
                          style={styles.helpButton}
                        >
                          <Ionicons
                            color={isHelpActive ? colors.primary.default : colors.text.tertiary}
                            name={isHelpActive ? 'help-circle' : 'help-circle-outline'}
                            size={16}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                    <UnifiedStatusBadge label={badge.label} tone={badge.tone} />
                  </View>

                  <AiSwitch
                    disabled={!agentEnabled || isBusy}
                    onValueChange={(next) =>
                      void runWithBusy(plugin.id, () => Promise.resolve(onTogglePlugin(plugin.id, next)))
                    }
                    value={plugin.enabled}
                  />
                </View>

                {isHelpActive && displayHint ? (
                  <View style={styles.helpBox}>
                    <Ionicons color={colors.primary.default} name="bulb-outline" size={13} style={styles.helpIcon} />
                    <Text style={styles.helpText}>{displayHint}</Text>
                  </View>
                ) : null}

                {plugin.state === 'error' && plugin.lastError ? (
                  <Text numberOfLines={2} style={styles.diagnosticError}>
                    {plugin.lastError}
                  </Text>
                ) : plugin.state === 'waiting_deps' && plugin.missingDependencies?.length ? (
                  <Text numberOfLines={2} style={styles.diagnosticWarning}>
                    等待前置服务：{plugin.missingDependencies.join('、')}
                  </Text>
                ) : null}

                {isExpanded && plugin.id === 'web-search' ? (
                  <View style={styles.configBody}>
                    <Text style={styles.sectionLabel}>搜索引擎策略</Text>
                    <View style={styles.chipRow}>
                      {SEARCH_PROVIDER_OPTIONS.map((opt) => {
                        const active = currentProvider === opt.id;
                        return (
                          <Pressable
                            key={opt.id}
                            accessibilityLabel={`切换搜索引擎为 ${opt.label}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active, disabled: isBusy }}
                            disabled={isBusy}
                            hitSlop={spacing[1]}
                            onPress={() =>
                              void runWithBusy('web-search', async () => {
                                await onSavePluginSettings('web-search', {
                                  ...plugin.config,
                                  provider: opt.id,
                                });
                                showFeedback('success', `已切换搜索策略：${opt.label}`);
                              })
                            }
                            style={({ pressed }) => [
                              styles.optionChip,
                              active && styles.optionChipActive,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.optionChipText, active && styles.optionChipTextActive]}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {currentProvider === 'searxng' ? (
                      <View style={styles.inputRow}>
                        <TextInput
                          autoCapitalize="none"
                          onChangeText={setUrlDraft}
                          placeholder="https://search.example.com"
                          placeholderTextColor={colors.text.placeholder}
                          style={styles.textInput}
                          value={urlDraft}
                        />
                        <Pressable
                          accessibilityLabel="保存 SearXNG 服务地址"
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => {
                            const check = validateEndpointUrl(urlDraft, { allowHttp: true });
                            if (!check.valid) {
                              showFeedback('error', check.message);
                              return;
                            }
                            void runWithBusy('web-search', async () => {
                              await onSavePluginSettings('web-search', {
                                ...plugin.config,
                                searxngBaseUrl: check.normalizedUrl,
                              });
                              showFeedback('success', 'SearXNG 地址已保存');
                            });
                          }}
                          style={({ pressed }) => [
                            styles.saveBtn,
                            isBusy && styles.disabled,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.saveBtnText}>保存</Text>
                        </Pressable>
                      </View>
                    ) : null}

                    {onSavePluginSecret && currentProvider !== 'duckduckgo' && currentProvider !== 'auto' ? (
                      <View style={styles.inputRow}>
                        <TextInput
                          autoCapitalize="none"
                          onChangeText={setSecretDraft}
                          placeholder={`输入 ${currentProvider.toUpperCase()} API Key`}
                          placeholderTextColor={colors.text.placeholder}
                          secureTextEntry
                          style={styles.textInput}
                          value={secretDraft}
                        />
                        <Pressable
                          accessibilityLabel="安全存储 API 密钥"
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => {
                            const trimmed = secretDraft.trim();
                            if (!trimmed) {
                              showFeedback('error', '请输入 API Key 后再保存');
                              return;
                            }
                            void runWithBusy('web-search', async () => {
                              const field = `${currentProvider || 'deepseek'}_api_key`;
                              await onSavePluginSecret('web-search', field, trimmed);
                              setSecretDraft('');
                              showFeedback('success', '密钥已加密保存至安全存储区');
                            });
                          }}
                          style={({ pressed }) => [
                            styles.saveBtn,
                            isBusy && styles.disabled,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.saveBtnText}>存密钥</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {isExpanded && plugin.id === 'web-fetch' ? (
                  <View style={styles.configBody}>
                    <View style={styles.inlineToggleRow}>
                      <Text style={styles.sectionLabel}>优先使用 DeepSeek 网页解析</Text>
                      <AiSwitch
                        disabled={isBusy}
                        onValueChange={(next) =>
                          void runWithBusy('web-fetch', async () => {
                            await onSavePluginSettings('web-fetch', {
                              ...plugin.config,
                              preferDeepSeekFetch: next,
                            });
                            showFeedback('success', next ? '已开启 DeepSeek 优先抓取' : '已切换为直连抓取');
                          })
                        }
                        value={preferDeepSeekFetch}
                      />
                    </View>

                    <Text style={styles.sectionLabel}>单页正文提取上限</Text>
                    <View style={styles.chipRow}>
                      {WEB_FETCH_MAX_CHARS_OPTIONS.map((opt) => {
                        const active = maxExtractChars === opt.value;
                        return (
                          <Pressable
                            key={opt.value}
                            accessibilityLabel={`单页正文提取上限 ${opt.label}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active, disabled: isBusy }}
                            disabled={isBusy}
                            hitSlop={spacing[1]}
                            onPress={() =>
                              void runWithBusy('web-fetch', async () => {
                                await onSavePluginSettings('web-fetch', {
                                  ...plugin.config,
                                  maxExtractChars: opt.value,
                                });
                                showFeedback('success', `已设置正文上限：${opt.label}`);
                              })
                            }
                            style={({ pressed }) => [
                              styles.optionChip,
                              active && styles.optionChipActive,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.optionChipText, active && styles.optionChipTextActive]}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <Text style={styles.sectionLabel}>抓取超时限制</Text>
                    <View style={styles.chipRow}>
                      {WEB_FETCH_TIMEOUT_OPTIONS.map((opt) => {
                        const active = fetchTimeoutMs === opt.value;
                        return (
                          <Pressable
                            key={opt.value}
                            accessibilityLabel={`抓取超时 ${opt.label}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active, disabled: isBusy }}
                            disabled={isBusy}
                            hitSlop={spacing[1]}
                            onPress={() =>
                              void runWithBusy('web-fetch', async () => {
                                await onSavePluginSettings('web-fetch', {
                                  ...plugin.config,
                                  timeoutMs: opt.value,
                                });
                                showFeedback('success', `已设置抓取超时：${opt.label}`);
                              })
                            }
                            style={({ pressed }) => [
                              styles.optionChip,
                              active && styles.optionChipActive,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.optionChipText, active && styles.optionChipTextActive]}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {isExpanded && plugin.id === 'mcp-bridge' && space === 'normal' ? (
                  <View style={styles.configBody}>
                    {mcpServers.length === 0 ? (
                      <Text style={styles.emptyMcpText}>尚未添加外部 MCP Server</Text>
                    ) : (
                      mcpServers.map((srv) => (
                        <View key={srv.id} style={styles.mcpRow}>
                          <View style={styles.mcpInfo}>
                            <Text numberOfLines={1} style={styles.mcpName}>{srv.name}</Text>
                            <Text numberOfLines={1} style={styles.mcpUrl}>{srv.url}</Text>
                          </View>
                          <Pressable
                            accessibilityLabel={`移除 MCP 服务 ${srv.name}`}
                            accessibilityRole="button"
                            disabled={isBusy}
                            hitSlop={spacing[1]}
                            onPress={() => {
                              const nextServers = mcpServers.filter((item) => item.id !== srv.id);
                              void runWithBusy('mcp-bridge', async () => {
                                await onSavePluginSettings('mcp-bridge', {
                                  ...plugin.config,
                                  servers: nextServers,
                                });
                                showFeedback('success', `已移除 ${srv.name}`);
                              });
                            }}
                            style={({ pressed }) => [styles.removeBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.removeText}>移除</Text>
                          </Pressable>
                        </View>
                      ))
                    )}

                    <View style={styles.inputStack}>
                      <TextInput
                        onChangeText={setMcpNameDraft}
                        placeholder="MCP 名称"
                        placeholderTextColor={colors.text.placeholder}
                        style={styles.textInput}
                        value={mcpNameDraft}
                      />
                      <View style={styles.inputRow}>
                        <TextInput
                          autoCapitalize="none"
                          onChangeText={setMcpUrlDraft}
                          placeholder="https://mcp.example.com/rpc"
                          placeholderTextColor={colors.text.placeholder}
                          style={styles.textInput}
                          value={mcpUrlDraft}
                        />
                        <Pressable
                          accessibilityLabel="添加 MCP Server"
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => {
                            const name = mcpNameDraft.trim();
                            if (!name) {
                              showFeedback('error', '请输入 MCP 服务名称');
                              return;
                            }
                            const urlCheck = validateEndpointUrl(mcpUrlDraft, { allowHttp: true });
                            if (!urlCheck.valid) {
                              showFeedback('error', urlCheck.message);
                              return;
                            }
                            const nextEntry: McpServerEntry = {
                              id: `mcp_${Date.now().toString(36)}`,
                              name,
                              url: urlCheck.normalizedUrl,
                              transport: 'streamable_http',
                              enabled: true,
                              allowLan: false,
                              enabledTools: [],
                            };
                            const nextServers = [...mcpServers, nextEntry];
                            void runWithBusy('mcp-bridge', async () => {
                              await onSavePluginSettings('mcp-bridge', {
                                ...plugin.config,
                                servers: nextServers,
                              });
                              setMcpNameDraft('');
                              setMcpUrlDraft('');
                              showFeedback('success', `已添加 ${name}`);
                            });
                          }}
                          style={({ pressed }) => [
                            styles.saveBtn,
                            isBusy && styles.disabled,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.saveBtnText}>添加</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </UnifiedBottomSheet>
  );
}

export const AgentPluginDrawer = memo(AgentPluginDrawerComponent);

const styles = StyleSheet.create({
  masterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[4],
    borderRadius: radius.md,
    backgroundColor: colors.background.soft,
  },
  masterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  masterTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
  },
  masterDisabledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radius.sm,
    backgroundColor: colors.background.soft,
    gap: rhythm.inlineGap,
    marginTop: spacing[1.5],
  },
  masterDisabledText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.inlineGap,
  },
  feedbackText: {
    ...typography.textStyles.caption,
    flex: 1,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[8],
    gap: rhythm.microGap,
  },
  emptyTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
    marginTop: spacing[1],
  },
  emptyDesc: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  list: {
    gap: rhythm.listCardGap,
  },
  pluginCard: {
    backgroundColor: colors.background.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    gap: rhythm.cardContentGap,
  },
  pluginHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  pluginMeta: {
    flex: 1,
    gap: rhythm.microGap,
  },
  pluginTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
  },
  pluginTitlePressable: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    flexShrink: 1,
  },
  pluginName: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
    flexShrink: 1,
  },
  helpButton: {
    padding: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  helpBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.background.soft,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radius.sm,
    gap: spacing[1.5],
  },
  helpIcon: {
    marginTop: 2,
  },
  helpText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    flex: 1,
    lineHeight: 18,
  },
  diagnosticError: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  diagnosticWarning: {
    ...typography.textStyles.caption,
    color: colors.semantic.warning,
  },
  configBody: {
    paddingTop: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.divider,
    gap: rhythm.fieldContentGap,
  },
  sectionLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  inlineToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
  optionChip: {
    minHeight: metrics.chipHeight,
    paddingHorizontal: metrics.chipPaddingHorizontal,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    backgroundColor: colors.background.surface,
    justifyContent: 'center',
  },
  optionChipActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  optionChipText: {
    ...typography.textStyles.caption,
    color: colors.text.body,
  },
  optionChipTextActive: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  inputStack: {
    gap: rhythm.fieldContentGap,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rhythm.inlineGap,
  },
  textInput: {
    flex: 1,
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
    backgroundColor: colors.background.soft,
    ...typography.textStyles.body,
    color: colors.text.body,
  },
  saveBtn: {
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
    borderRadius: radius.sm,
    backgroundColor: colors.primary.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.text.inverse,
  },
  emptyMcpText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  mcpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: rhythm.inlineGap,
  },
  mcpInfo: {
    flex: 1,
  },
  mcpName: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
  },
  mcpUrl: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  removeBtn: {
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[3],
    borderRadius: radius.sm,
    backgroundColor: colors.semantic.dangerBackground,
    justifyContent: 'center',
  },
  removeText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.5,
  },
});
