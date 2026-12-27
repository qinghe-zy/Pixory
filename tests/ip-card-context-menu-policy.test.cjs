const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('HomeLibraryScreen IP card more menu uses 2-row grid layout, reordered actions, and portal presentation', () => {
  const home = readProjectFile('src/screens/HomeLibraryScreen.tsx');
  const menuStart = home.indexOf('<AnchoredContextMenu');
  const menuEnd = home.indexOf('/>', menuStart);
  assert.ok(menuStart >= 0 && menuEnd > menuStart, 'Expected <AnchoredContextMenu> in HomeLibraryScreen');
  const menuBlock = home.slice(menuStart, menuEnd);

  assert.match(menuBlock, /layout="grid"/);
  assert.match(menuBlock, /presentation="portal"/);
  assert.match(menuBlock, /space=\{space\}/);

  // Primary row actions must appear before secondary/low-priority actions (chat, move-up, move-down).
  // Permanent delete must NOT appear in the IP card context menu (soft-delete to recycle bin only).
  const idxEdit = menuBlock.indexOf("key: 'edit'");
  const idxPin = menuBlock.indexOf("key: 'pin'");
  const idxSpace = menuBlock.indexOf("key: 'space'");
  const idxTrash = menuBlock.indexOf("key: 'trash'");
  const idxChat = menuBlock.indexOf("key: 'chat'");
  const idxMoveUp = menuBlock.indexOf("key: 'move-up'");
  const idxMoveDown = menuBlock.indexOf("key: 'move-down'");

  assert.ok(idxEdit >= 0 && idxPin > idxEdit && idxSpace > idxPin && idxTrash > idxSpace);
  assert.ok(idxChat > idxTrash && idxMoveUp > idxChat && idxMoveDown > idxMoveUp);
  assert.equal(menuBlock.indexOf("key: 'permanent'"), -1, 'IP card menu must not expose permanent delete');

  // All grid labels stay concise (<= 4 Chinese characters).
  assert.match(menuBlock, /label:\s*'编辑'/);
  assert.match(menuBlock, /'取消置顶'\s*:\s*'置顶'/);
  assert.match(menuBlock, /'隐私空间'\s*:\s*'移出隐私'/);
  assert.match(menuBlock, /label:\s*'回收站'/);
  assert.match(menuBlock, /label:\s*'聊天'/);
  assert.doesNotMatch(menuBlock, /永久删除|彻底删除/);

  // Personal space confirmation dialogs triggered from IP card menu also stay in-window via portal.
  assert.match(home, /presentation=\{space === 'personal' \? 'portal' : 'modal'\}/);
});

test('AnchoredContextMenu and AppDialog keep list/modal defaults while supporting 2-row grid and RootOverlayPortal', () => {
  const menuSource = readProjectFile('src/components/AnchoredContextMenu.tsx');
  const dialogSource = readProjectFile('src/components/AppDialog.tsx');
  const portalSource = readProjectFile('src/components/RootOverlayPortal.tsx');
  const appSource = readProjectFile('App.tsx');

  assert.match(menuSource, /layout = 'list'/);
  assert.match(menuSource, /presentation = 'modal'/);
  assert.match(menuSource, /GRID_COLUMNS = 4/);
  assert.doesNotMatch(menuSource, /gridIconBadge/);
  assert.match(menuSource, /Math\.min\(256,/);
  assert.match(menuSource, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(menuSource, /<RootOverlayPortal order=\{50\} visible=\{visible\}>/);

  assert.match(dialogSource, /presentation = 'modal'/);
  assert.match(dialogSource, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(dialogSource, /<RootOverlayPortal order=\{60\} visible=\{visible\}>/);

  assert.match(portalSource, /export function RootOverlayProvider/);
  assert.match(portalSource, /export function RootOverlayHost/);
  assert.match(portalSource, /export function RootOverlayPortal/);

  // RootOverlayHost must sit inside the root tree above FloatingRootFooter and before PersonalStealthCurtain.
  const hostIdx = appSource.indexOf('<RootOverlayHost />');
  const curtainIdx = appSource.indexOf('<PersonalStealthCurtain');
  assert.ok(hostIdx > 0 && curtainIdx > hostIdx, 'RootOverlayHost must mount before PersonalStealthCurtain');
  assert.match(appSource, /<RootOverlayProvider>/);

  // Other callers of AnchoredContextMenu remain unaffected (default list/modal).
  for (const otherCaller of [
    'src/screens/AiHomeScreen.tsx',
    'src/screens/AiHistoryScreen.tsx',
    'src/screens/AiChatScreen.tsx',
    'src/screens/GlobalGroupsScreen.tsx',
    'src/im/components/modals/ImThreadContextMenu.tsx',
    'src/im/components/modals/ImMessageActionMenu.tsx',
  ]) {
    const src = readProjectFile(otherCaller);
    assert.doesNotMatch(src, /layout="grid"/, `${otherCaller} must not switch to grid layout`);
  }
});
