const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CordisSpaceKernel,
  DEFAULT_SESSION_PROFILES,
  decideToolExecution,
} = loadTsModule('src/agent-core/index.ts');
const { createSystemAssistantPlugin } = loadTsModule('src/plugins/system-assistant/index.ts');

test('SA-01: system_assistant Profile 下 taint=0 直接执行可逆写操作并返回最小变更卡片与撤销令牌；taint=1 自动降级确认', async () => {
  let activeName = '旧管家';
  const roleCards = new Map();

  const mockHost = {
    async listIps(space) {
      return [{ id: 1, name: `IP_${space}`, createdAt: '2026-01-01T00:00:00.000Z' }];
    },
    listRoutes() {
      return [{ route: 'ai-settings', title: 'AI 设置', requiresIp: false }];
    },
    async prepareNavigation(input) {
      return {
        route: input.route,
        title: 'AI 设置',
        ipId: input.ipId,
        command: { route: input.route, ipId: input.ipId },
      };
    },
    async renameAssistant(input) {
      const prev = activeName;
      activeName = input.newTitle;
      return {
        operation: 'rename_assistant',
        previousName: prev,
        appliedName: input.newTitle,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
    async undoRenameAssistant(input) {
      if (Date.parse(input.undoToken.expiresAt) <= Date.now()) {
        throw new Error('UNDO_EXPIRED: 令牌过期');
      }
      if (activeName !== input.undoToken.appliedName) {
        throw new Error('UNDO_CONFLICT: 昵称已被二次修改');
      }
      activeName = input.undoToken.previousName ?? '默认';
      return { restoredName: activeName };
    },
    async createRoleCard(input) {
      const id = 'role_test_1';
      const updatedAt = '2026-11-23T00:00:00.000Z';
      roleCards.set(id, { id, name: input.name, updatedAt, archived: false, usedInThreads: 0 });
      return {
        operation: 'create_role_card',
        roleCardId: id,
        roleName: input.name,
        updatedAt,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
    async undoRoleCard(input) {
      const card = roleCards.get(input.undoToken.roleCardId);
      if (!card || card.updatedAt !== input.undoToken.updatedAt || card.usedInThreads > 0) {
        throw new Error('UNDO_CONFLICT: 角色卡已被使用或变更');
      }
      card.archived = true;
      return { archivedRoleId: card.id };
    },
  };

  const kernel = new CordisSpaceKernel('normal');
  await kernel.registerPlugin(createSystemAssistantPlugin(mockHost));

  const renameTool = kernel.getToolByName('system_rename_assistant');
  const createRoleTool = kernel.getToolByName('system_create_role_card');
  const undoTool = kernel.getToolByName('system_undo_action');
  assert.equal(renameTool.isConcurrencySafe({ newTitle: '小星' }), false);

  // 1. system_assistant + taint=0 -> 直接允许执行，无需阻塞确认
  const cleanDecision = decideToolExecution({
    tool: renameTool,
    args: { newTitle: '小星' },
    space: 'normal',
    profile: DEFAULT_SESSION_PROFILES.system_assistant,
    taintLevel: 0,
  });
  assert.equal(cleanDecision.decision, 'allow');

  // 2. taint=1 -> 即使在 system_assistant 也强制降级为 require_approval
  const taintedDecision = decideToolExecution({
    tool: renameTool,
    args: { newTitle: '小星' },
    space: 'normal',
    profile: DEFAULT_SESSION_PROFILES.system_assistant,
    taintLevel: 1,
  });
  assert.equal(taintedDecision.decision, 'require_approval');

  const execCtx = {
    runId: 'run_sa_1',
    stepIndex: 1,
    callId: 'c1',
    space: 'normal',
    threadId: 'pixory-system-assistant',
    profileId: 'system_assistant',
    signal: new AbortController().signal,
    taintLevel: 0,
  };

  const renameOut = await renameTool.execute({ newTitle: '小星' }, execCtx);
  assert.equal(renameOut.ok, true);
  assert.equal(activeName, '小星');
  assert.equal(renameOut.uiPayload.cardType, 'system_change');
  assert.deepEqual(renameOut.uiPayload.before, { name: '旧管家' });
  assert.deepEqual(renameOut.uiPayload.after, { name: '小星' });

  // 3. 事务性撤销成功
  const undoOut = await undoTool.execute({ undoToken: renameOut.undoToken }, execCtx);
  assert.equal(undoOut.ok, true);
  assert.equal(activeName, '旧管家');

  // 4. 外部已被二次修改 -> 乐观并发冲突 (UNDO_CONFLICT)
  activeName = '外部新名称';
  const conflictUndo = await undoTool.execute({ undoToken: renameOut.undoToken }, execCtx);
  assert.equal(conflictUndo.ok, false);
  assert.equal(conflictUndo.error.code, 'UNDO_CONFLICT');

  // 5. 过期撤销令牌 -> UNDO_EXPIRED
  const expiredUndo = await undoTool.execute(
    { undoToken: { ...renameOut.undoToken, expiresAt: '2020-01-01T00:00:00.000Z' } },
    execCtx,
  );
  assert.equal(expiredUndo.ok, false);
  assert.equal(expiredUndo.error.code, 'UNDO_EXPIRED');

  // 6. 角色卡直接创建与撤销
  const roleOut = await createRoleTool.execute(
    { name: '晨曦', description: '温和顾问', prompt: '始终以用户利益为先' },
    execCtx,
  );
  assert.equal(roleOut.ok, true);
  assert.equal(roleCards.get('role_test_1').archived, false);

  const roleUndo = await undoTool.execute({ undoToken: roleOut.undoToken }, execCtx);
  assert.equal(roleUndo.ok, true);
  assert.equal(roleCards.get('role_test_1').archived, true);
});
