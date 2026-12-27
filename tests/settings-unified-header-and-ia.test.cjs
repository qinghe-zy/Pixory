const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

const ALL_SETTINGS_SCREENS = [
  'src/screens/SettingsScreen.tsx',
  'src/screens/ProfileInfoScreen.tsx',
  'src/screens/PasswordAndSecurityScreen.tsx',
  'src/screens/AiProviderSettingsScreen.tsx',
  'src/im/screens/ImCompanionSettingsScreen.tsx',
  'src/screens/PerformanceSettingsScreen.tsx',
  'src/voice/ui/VoiceSettingsScreen.tsx',
  'src/screens/AppearanceSettingsScreen.tsx',
  'src/screens/ChatAppearanceSettingsScreen.tsx',
  'src/screens/NotificationSettingsScreen.tsx',
  'src/screens/DeveloperModeSettingsScreen.tsx',
  'src/screens/DiagnosticsSettingsScreen.tsx',
  'src/screens/AdvancedSettingsScreen.tsx',
  'src/screens/SystemSessionsSettingsScreen.tsx',
];

test('SettingsScaffold enforces fixed architectural 48dp sticky top bar, safe padding preservation, collapsing editorial title, and zero Android elevation', () => {
  const scaffold = read('src/components/settings/SettingsScaffold.tsx');

  assert.match(scaffold, /export const SETTINGS_TOP_BAR_HEIGHT = 48/);
  assert.match(scaffold, /headerMode\?: 'editorial' \| 'compact'/);
  assert.match(scaffold, /StyleSheet\.flatten\(contentContainerStyle\)/);
  assert.match(scaffold, /paddingTop:\s*topPadding\s*\+\s*extraTop/);
  assert.match(scaffold, /ARCHITECTURAL_HAIRLINE_WIDTH/);
  assert.match(scaffold, /useReducedMotion/);
  assert.match(scaffold, /SoftMistPageBackdrop/);
  assert.match(scaffold, /隐私空间/);
  assert.doesNotMatch(scaffold, /\belevation:\s*[1-9]/);
});

test('all settings screens adopt the unified SettingsScaffold top bar', () => {
  for (const relPath of ALL_SETTINGS_SCREENS) {
    const src = read(relPath);
    assert.match(src, /<SettingsScaffold\b/, `${relPath} must use unified SettingsScaffold`);
    assert.doesNotMatch(src, /<ScreenScaffold\b/, `${relPath} must not fall back to legacy ScreenScaffold`);
  }
});

test('SettingsScreen uses compact single-row header mode and unified mental-model taxonomy', () => {
  const settings = read('src/screens/SettingsScreen.tsx');

  assert.match(settings, /headerMode="compact"/);
  for (const expectedTitle of [
    '个人资料',
    '安全与身份',
    '模型与服务',
    '伴聊设置',
    '长聊设置',
    '声音与朗读',
    '页面外观',
    '对话气泡与排版',
    '通知与免打扰',
    '开发与诊断',
  ]) {
    assert.ok(settings.includes(`title: '${expectedTitle}'`), `SettingsScreen must include "${expectedTitle}"`);
  }

  // Legacy confusing labels must not reappear as top-level settings rows
  for (const retiredTitle of ['更多设置', '性能设置', '系统会话', '聊天设置', '全局默认模型']) {
    assert.equal(
      settings.includes(`title: '${retiredTitle}'`),
      false,
      `Retired ambiguous label "${retiredTitle}" should not appear in SettingsScreen`,
    );
  }
});

test('AppearanceSettingsScreen focuses purely on page styles with clear 16px section titles and keeps chat typography separate', () => {
  const appearance = read('src/screens/AppearanceSettingsScreen.tsx');
  const tabBarSection = read('src/components/appearance/BottomTabBarAppearanceSection.tsx');

  assert.match(appearance, /title="页面外观"/);
  assert.match(appearance, /sectionHeader:\s*\{[\s\S]*?fontSize:\s*16/);
  assert.match(tabBarSection, /sectionHeader:\s*\{[\s\S]*?fontSize:\s*16/);
  assert.doesNotMatch(appearance, /聊天视觉与排版定制/);
});

test('merged subpages preserve merged capabilities and DND sync across NotificationSettings and ImCompanionSettings', () => {
  const security = read('src/screens/PasswordAndSecurityScreen.tsx');
  const longChat = read('src/screens/PerformanceSettingsScreen.tsx');
  const devDiag = read('src/screens/DeveloperModeSettingsScreen.tsx');
  const notif = read('src/screens/NotificationSettingsScreen.tsx');
  const companion = read('src/im/screens/ImCompanionSettingsScreen.tsx');

  // Security merges Digital Identity Credentials, hides SettingsTopBar during entry gate, and stacks route overlays above SettingsTopBar
  assert.match(security, /导出数字身份凭证/);
  assert.match(security, /载入数字身份凭证/);
  assert.match(security, /hideTopBar=\{gateVisible\}/);
  assert.match(security, /topActionIcon="back"/);
  const scaffoldCloseIdx = security.indexOf('</SettingsScaffold>');
  const modalIdx = security.indexOf('<PersonalChangePasswordModal');
  assert.ok(scaffoldCloseIdx > 0 && modalIdx > scaffoldCloseIdx, 'PasswordAndSecurityScreen modals must mount outside SettingsScaffold ScrollView');
  const appSrc = read('App.tsx');
  const portalSrc = read('src/components/RootOverlayPortal.tsx');
  assert.match(appSrc, /<RootOverlayHost scope=\{routeWrapperKey\} style=\{\{ zIndex: 500 \}\} \/>/);
  assert.match(portalSrc, /scopedHost:\s*\{[\s\S]*?zIndex:\s*500/);

  // Long chat merges System Sessions
  assert.match(longChat, /title="长聊设置"/);
  assert.match(longChat, /Pixory 系统管家/);
  assert.match(longChat, /文件传输助手/);

  // Developer mode & legacy Diagnostics keep numeric TextInputs editable via onChangeText
  const legacyDiag = read('src/screens/DiagnosticsSettingsScreen.tsx');
  const advanced = read('src/screens/AdvancedSettingsScreen.tsx');
  assert.match(devDiag, /title="开发与诊断"/);
  assert.match(devDiag, /下载标准诊断包到设备/);
  assert.match(devDiag, /关闭开发者模式/);
  assert.match(devDiag, /onChangeText=.*setRetentionDaysDraft/);
  assert.match(devDiag, /onChangeText=.*setMaxEventsDraft/);
  assert.doesNotMatch(devDiag, /Alert\.alert\(/);
  assert.match(legacyDiag, /onChangeText=.*setRetentionDaysDraft/);
  assert.match(legacyDiag, /onChangeText=.*setMaxEventsDraft/);

  // Zero double-indent on EditorialSectionHeader screens (scrollContent must keep paddingHorizontal: 0)
  assert.match(longChat, /scrollContent:\s*\{[\s\S]*?paddingHorizontal:\s*0/);
  assert.match(advanced, /scrollContent:\s*\{[\s\S]*?paddingHorizontal:\s*0/);

  // DND settings stay synchronized in both directions (including dndEnabled persistence & route focus reload)
  assert.match(notif, /setImGlobalSettings/);
  assert.match(notif, /useRouteFocus/);
  assert.doesNotMatch(notif, /#006948/);
  assert.match(companion, /saveNotificationSettings/);
  assert.match(companion, /dndEnabled:\s*effectiveEnabled/);
  assert.match(companion, /useRouteFocus/);
  for (const preset of ['22:00', '23:00', '07:30', '08:00', '01:00', '09:00']) {
    assert.ok(notif.includes(preset), `NotificationSettingsScreen missing DND time ${preset}`);
    assert.ok(companion.includes(preset), `ImCompanionSettingsScreen missing DND time ${preset}`);
  }
});

test('security and privacy hardening across PasswordAndSecurity, UidService, DeveloperMode, and DND sync', () => {
  const security = read('src/screens/PasswordAndSecurityScreen.tsx');
  const uidSvc = read('src/services/uidService.ts');
  const devDiag = read('src/screens/DeveloperModeSettingsScreen.tsx');
  const notif = read('src/screens/NotificationSettingsScreen.tsx');
  const companion = read('src/im/screens/ImCompanionSettingsScreen.tsx');

  // PasswordAndSecurity re-locks on unlocked->locked transition and scrubs recovery key in background / close
  assert.match(security, /prevPersonalUnlockedRef/);
  assert.match(security, /else if \(wasUnlocked\)/);
  assert.match(security, /setGateVerified\(false\)/);
  assert.match(security, /AppState\.addEventListener/);
  assert.match(security, /setRecoveryModalVisible\(false\);\s*setCurrentRecoveryKey\(''\)/);

  // UidService writes directly to SAF without leaving cacheDirectory temp credential files & validates import fields
  assert.doesNotMatch(uidSvc, /FileSystem\.cacheDirectory/);
  assert.match(uidSvc, /MAX_IDENTITY_FILE_BASE64_LENGTH/);
  assert.match(uidSvc, /nacl\.sign\.signatureLength/);
  assert.match(uidSvc, /typeof idValue !== 'string'/);

  // DeveloperMode resets threads & includeResponseSnippets on space change and gates personal standard export
  assert.match(devDiag, /setThreads\(\[\]\);\s*setIncludeResponseSnippets\(false\);/);
  assert.match(devDiag, /导出隐私空间诊断包/);
  assert.match(devDiag, /handleStandardExportPress/);

  // DND bidirectional sync serializes concurrent writes and rolls back on persistence failure
  assert.match(notif, /writeQueueRef/);
  assert.match(notif, /setSettings\(prevSettings\)/);
  assert.match(companion, /dndWriteQueueRef/);
});
