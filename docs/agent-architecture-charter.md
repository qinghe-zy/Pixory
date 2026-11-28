# Pixory 通用 Agent 长期架构章程（Route A Charter）

> 本文档为 Pixory 通用 Agent 体系的最高长期工程与安全章程。所有代码、插件、UI、记忆与上下文改动均须无条件服从本规范；自动化门禁（`pnpm run check:boundaries`、`tests/agent-core-purity.test.cjs`、`tests/agent-no-stub-gate.test.cjs`）对架构红线实施机器级强制拦截。

---

## 一、五大核心铁律

1. **极简至上（Simple Everything）**
   - UI 干净、目标简单、设计简单、架构简单、实现简单。
   - **砍掉一切教学标语、解释性提示文字与冗余次要标签**。如果页面需要说明文字才能看懂，必须调整布局，而不是加字解释。
2. **全栈皆插件、万物可热插拔（Everything is a Plugin）**
   - 借鉴 DeepSeek Harness（Cordis）时空可组合思想：不仅业务工具（搜索、抓取、文档、MCP 等）是插件，**Agent 总开关（`agent.enabled`）、Transport 通道（`agent.transport`）、推理循环（`agent.loop`）、记忆引擎（`agent.memory`）、上下文装填器（`agent.contextAssembler`）、压缩器（`agent.contextCompactor`）、系统管家与 UI 渲染槽位（`ui.slot.*`）** 全部是可运行时替换、启停、卸载的独立插件。
   - 卸载/禁用插件即通过可逆作用域（ForkScope）100% 回收工具定义、Prompt 区段、事件监听与网络/MCP 连接，不留内存泄漏或僵尸状态。
3. **三维体验齐升（UX + DX + AX）**
   - **UX**：严格对标 Claude Code 极简树状进度 UI（`●` + `⎿`）与 Claude / ChatGPT 客户端交互；所有操作必有清晰进度；全 App 弹窗与底部抽屉统一收口至 `UnifiedSheet` / `UnifiedDialog` / `UnifiedStatusRow`。
   - **DX**：`apply(ctx)` + `inject` 声明式插件注册、Zod 单一事实源（类型推导 + Tool Schema + 运行时校验 + 设置表单渲染四合一）；严格控制文件耦合度与圈复杂度。
   - **AX**：精简无歧义单工具聚合（如 `memory_hub`）、函数式动态 System Prompt 区段保留 95%+ KV Cache、结构化防爆截断与可自愈错误信息、步数/预算上限优雅收敛总结。
4. **记忆严格分层 & 全链路 Token 驱动**
   - 全面淘汰基于轮数的粗略截断，转向 **Token 水位线 + 真实 `usage` EMA 自校准**。
   - 物理隔离四层存储：
     - **L0（锚定指令）**：角色设定、世界书、常驻 Pin 文档、会话规则。
     - **L1（长期记忆 · 进记忆看板）**：`memory_claims` / `memory_profiles` / `memory_board_projection`。通过紧凑单行索引注入 + `memory_hub` 按需检索；工具输出与运行态绝不污染 L1 看板。
     - **L2（短期会话记忆 · 不进全局看板）**：复用 `ai_thread_summary_segments` + `ai_context_windows` 滚动摘要及分支隔离状态卡 `ai_thread_state_cards`，驱动 Tier 2 零费用热替换压缩。
     - **L3（瞬时工作记忆 / 运行态 · 绝不进记忆看板）**：内存与 `ai_agent_runs` / `ai_agent_tool_intents`，仅存活于运行循环中，跨步由 Tier 1 MicroCompact 自动脱水。
5. **零破坏、高兜底与安全底线（Zero Regression, Safe Fallback & Fail-Closed）**
   - **绝对兜底铁律**：当用户未做任何配置、或关闭 Agent 总开关 / 全部插件、或模型/中转不支持原生能力时，系统必须**无感且零性能劣化地回退至既有成熟直连聊天、既有记忆与既有上下文框架**（`agent.enabled = false` 时请求载荷与流式事件与基线逐字节一致）。
   - `src/im` 与 `src/ai` 保持 100% 物理隔离；伴聊预留 `im_companion` Profile 底座，默认关闭零开销。
   - 隐私空间（`personal`）贯彻 **Fail-Closed**：独立内核与独立数据库，密钥键带空间隔离且不回退，锁定即物理销毁运行态与连接。

---

## 二、物理分层与单向依赖规约

| 层级 | 目录边界 | 允许依赖 | 严格禁止（CI 静态阻断） |
| :--- | :--- | :--- | :--- |
| **纯内核与协议层** | `src/agent-core/kernel/`<br>`src/agent-core/protocol/` | 纯 TS 标准库、轻量纯算法库（如 `zod`、`@noble/hashes`） | `react`、`react-native`、`expo-*`、`src/database`、`src/ai`、`src/im`、`src/plugins`、`src/components`、`src/screens`（含 `import type` 禁令） |
| **微内核运行时** | `src/agent-core/`（含 `runtime/`、`plugin/`） | `src/agent-core/kernel/`、`src/agent-core/protocol/` | 任何静态引入 `src/ai`、`src/im`、`src/plugins`、`src/components`、`src/screens` |
| **插件生态层** | `src/plugins/<plugin-id>/` | `src/agent-core/`、`zod`（经 Host Facade 与允许白名单访问能力） | **插件间严禁相互引用**；禁直接引入 `expo-secure-store`、`expo-sqlite`、`src/database`、`expo/fetch`、全局 `fetch`、`Linking`（仅允许受审 T0 白名单） |
| **唯一装配入口** | `src/plugins/bootstrap.ts` | `src/agent-core/`、`src/plugins/*` | 严禁被 `src/agent-core/` 反向依赖 |
| **宿主聊天域** | `src/ai/`、`src/im/` | `src/agent-core/`、`src/core/`、`src/database/` | `src/im` ↔ `src/ai` 严禁新增任何直接交叉引用 |

---

## 三、插件信任分级与安全硬底线

### 3.1 四级信任模型（T0–T3）
- **T0（随包内置 TS 插件）**：经代码审计随应用发布，受静态边界与白名单约束。
- **T1（DeepSeek Harness 纯 TS 兼容插件）**：构建期适配移植纯 TS DSH 插件（`apply(ctx)` / `inject` / `ctx.tools` / `ctx.systemPrompt.section` / `ctx.on`），**禁止运行时下载执行任意 JS/TS 代码**。
- **T2（用户声明式扩展）**：远程 MCP Server（Streamable HTTP / SSE）、纯数据声明工具或提示包，由内核按 manifest 权限强制执行。
- **T3（预留沙箱 JS）**：仅预留协议枚举，须运行于无网络、无存储的 `about:blank` 能力令牌沙箱。

### 3.2 六条安全编码硬底线
1. **假设模型已被攻陷**：所有授权、外联检查、污点规则与写操作审批**必须在内核代码中强制执行**，严禁依赖 System Prompt 约束模型“听话”。
2. **禁止动态代码求值**：`src/agent-core` 与 `src/plugins` 严禁出现 `eval(`、`new Function`、非字面量动态 `import(`。
3. **单一外联出口**：外联插件必须统一经由内核 `ctx.net.fetch` 出口，内置 `egressGuard`（仅 `https`、拒凭据 URL、拦截内网/回环/变形 IP/IPv6 映射/元数据地址、逐跳检查重定向、流式字节上限与 Content-Type 白名单）。
4. **污点追踪与不可信信封**：网页/搜索/MCP 结果一律裹入不可信信封（含确定性 HMAC nonce 与闭合标签转义），且使当前 Run 单调置位 `taint = 1`；污点状态下禁止未授权外联与隐式记忆写入，高危/写操作必须经过带 `argsHash` 绑定的用户确认。
5. **MCP 工具钉扎与默认关闭**：首次连接校验 `toolsDigest`，结构/描述变更立即停用并要求用户重新确认；新发现工具默认关闭，严格命名空间隔离 `mcp__<server>__<tool>`。
6. **崩溃一致性与密钥保护**：有副作用的写操作严格写入 `ai_agent_tool_intents` 写前意图日志，崩溃恢复严禁盲目重放；密钥仅存 `SecureStore`（经 Host Facade 读写），配置仓储层拒绝持久化密钥字段，诊断脱敏全面过滤敏感键与凭据模式。

---

## 四、全链路控制与极简 UI 规约

- **真物理终止**：停止生成、切换/删除会话或锁定隐私空间必须通过层级 `AbortController` 立刻切断底层 `fetch` Socket、取消 SSE Reader、清理定时器，并以 `(space, runtimeEpoch, threadId, branchRouteHash, runId)` 丢弃一切迟到回调。
- **防死循环六重熔断**：步数硬顶（`maxSteps`）+ 优雅收敛总结、SHA-256 周期指纹检测（`p=1..4`）、同工具连续失败拉黑、无进展停滞检测、单次输出防爆截断（4000 chars）+ Tier 1 MicroCompact、单工具/整轮独立超时与审批挂起暂停计时。
- **UI 极简原语**：所有进度展示默认采用 Claude Code 风格 `●` 状态微点 + 单行动作 + `⎿` 树状结果挂钩；交互抽屉、弹窗与状态行统一复用 `src/components/unified/`；保持零冗余标语与低代码重复。

---

## 五、驱动状态机、流水线与扩展点规约（DeepSeek Harness 范式对齐）

借鉴 DeepSeek Harness 核心不变量并在移动端保持极简内聚，所有运行态循环与工具插件须遵守以下规则：

1. **显式三态驱动状态机与双车道收件箱**：
   - 运行驱动强制采用闭合三态判别联合：`idle`、`maintenance`（手动压缩/维护，互斥防冲突）、`running`（活跃轮次与步骤），配合 `whenIdle()` 收敛屏障与闭合 `AgentCancelCause`（`user` / `parent` / `disposed` / `hook`）。
   - 收件箱严格区分 `next-turn`（排队轮次 `followup`）与 `next-step`（运行中纠偏 `steer` 与静默上下文注入 `inject`），支持多步执行途中无缝引导下一步而无需从头中断。
2. **「Plugins, not loop changes」扩展点铁律**：
   - `CordisSpaceKernel` 提供 `emit`（广播观察）、`waterfall`（环绕中间件，`{ prepend }` 支持；必须 `next()` 委托）与 `serial`（串行终端检查点）三种分发机制。
   - 压缩触发、超时控制、重复调用提醒、大输出 Spill 等横切策略均挂载于 8 大标准钩子（`agent/{pre-step,request,request-error,turn-stopping}`、`tools/{pre-execute,execute,post-execute,result}`），不得将业务特判硬编码回循环主干。
3. **独占屏障 + 有界滚动并发工具流水线**：
   - 工具批调度按 `isConcurrencySafe(args)` Fail-Closed 分类：未声明或返回非严格 `true` 的调用一律视为 `exclusive` 独占屏障；纯只读工具进入有界滚动并发池，且 `tools/post-execute`、持久化与注入上下文严格按**模型原始顺序**确定性提交。
   - 入参/结果跨越执行边界均经无损快照并 `deepFreeze()`；SSRF、隐私空间隔离、污点致命三联与审批 `argsHash` 绑定作为**单调不可重排安全守卫**注册在内核中，任何上层 `waterfall` 中间件无法绕过。
   - 失败/崩溃/用户取消步骤严守三态 `ToolCallRecovery`（`ABORTED_BEFORE_DISPATCH` / `TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED`），并对已输出正文的取消流按 `interrupted: true` 结算，杜绝悬空 `tool_call` 与盲目重放。
4. **KV Cache 守恒与隐私极简边界**：
   - 系统提示词区段默认走追加式增量更新，仅在压缩重建表面后合并头节点；动态运行时上下文采用结构化 diff 投影；压缩切点须同时满足工具配对平衡且先执行无模型 Unicode 码点剪枝。
   - 主动克制不引入桌面/Node 重型设施（不引入 JSONL 多代日志、终端/SSH/LSP/PTC 子进程、`schemastery` 及 `dsh_session_log` 远端回传），严守 Android-First 轻量化与本地隐私底线。
