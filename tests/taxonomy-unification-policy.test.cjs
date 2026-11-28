const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('all tag entry screens share UnifiedTagPicker instead of ad-hoc or IP-isolated tag inputs', () => {
  const tagScreens = [
    'src/screens/EditImageScreen.tsx',
    'src/components/BatchImageOrganizePanel.tsx',
    'src/screens/ImportImagesScreen.tsx',
    'src/screens/QuickOrganizeScreen.tsx',
    'src/screens/ShareCollectScreen.tsx',
  ];

  for (const relPath of tagScreens) {
    const content = readProjectFile(relPath);
    assert.ok(
      content.includes('UnifiedTagPicker'),
      `${relPath} must use UnifiedTagPicker for unified global smart completion`
    );
  }

  // BatchImageOrganizePanel must not isolate or wipe global tags on cross-IP selection
  const batchPanel = readProjectFile('src/components/BatchImageOrganizePanel.tsx');
  assert.ok(!batchPanel.includes('findUsageOverviewByIpId'), 'BatchImageOrganizePanel must not restrict tags to single IP');
  assert.ok(batchPanel.includes("mode === 'remove-tags'"), 'BatchImageOrganizePanel must support batch removing tags');
});

test('all group creation and editing flows share GroupFormFields, QuickCreateGroupDialog, and SmartCompletionInput', () => {
  const createGroup = readProjectFile('src/screens/CreateGroupScreen.tsx');
  const editGroup = readProjectFile('src/screens/EditGroupScreen.tsx');
  assert.ok(createGroup.includes('GroupFormFields'), 'CreateGroupScreen must compose GroupFormFields');
  assert.ok(editGroup.includes('GroupFormFields'), 'EditGroupScreen must compose GroupFormFields');
  assert.ok(!createGroup.includes('GROUP_TYPE_OPTIONS.map'), 'CreateGroupScreen must not hardcode static GROUP_TYPE_OPTIONS');
  assert.ok(!editGroup.includes('GROUP_TYPE_OPTIONS.map'), 'EditGroupScreen must not hardcode static GROUP_TYPE_OPTIONS');

  const quickCreateUsers = [
    'src/components/BatchImageOrganizePanel.tsx',
    'src/screens/EditImageScreen.tsx',
    'src/screens/ImportImagesScreen.tsx',
    'src/screens/QuickOrganizeScreen.tsx',
    'src/screens/MoveImageGroupScreen.tsx',
    'src/screens/ShareCollectScreen.tsx',
  ];
  for (const relPath of quickCreateUsers) {
    const content = readProjectFile(relPath);
    assert.ok(
      content.includes('QuickCreateGroupDialog'),
      `${relPath} must use QuickCreateGroupDialog for inline group creation`
    );
  }

  const groupRename = readProjectFile('src/components/GroupRenameDialog.tsx');
  assert.ok(groupRename.includes('SmartCompletionInput'), 'GroupRenameDialog must use SmartCompletionInput');
  assert.ok(groupRename.includes('updateGroupValidated'), 'GroupRenameDialog must validate same-IP duplicate group names');
});

test('QuickOrganizeScreen and ShareCollectScreen remove artificial truncation limits', () => {
  const quickOrganize = readProjectFile('src/screens/QuickOrganizeScreen.tsx');
  assert.ok(!quickOrganize.includes('.slice(0, 8)'), 'QuickOrganizeScreen must not truncate available groups to 8');

  const shareCollect = readProjectFile('src/screens/ShareCollectScreen.tsx');
  assert.ok(!shareCollect.includes('ips.slice(0, 6)'), 'ShareCollectScreen must not truncate target IPs to 6');
});

test('GroupFormFields readonly IP row stays vertically centered and all UI components forbid sparkles AI icons', () => {
  const formFields = readProjectFile('src/components/taxonomy/GroupFormFields.tsx');
  const readonlyBlock = formFields.match(/readonlyRow:\s*\{[\s\S]*?\}/);
  assert.ok(readonlyBlock, 'GroupFormFields must define readonlyRow style');
  assert.match(readonlyBlock[0], /flexDirection:\s*'row'/);
  assert.match(readonlyBlock[0], /alignItems:\s*'center'/);

  function collectSourceFiles(dirRel) {
    const absDir = path.join(rootDir, dirRel);
    const results = [];
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const childRel = path.join(dirRel, entry.name);
      if (entry.isDirectory()) {
        if (childRel.replace(/\\/g, '/') === 'src/components/emoji') {
          continue;
        }
        results.push(...collectSourceFiles(childRel));
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        results.push(childRel);
      }
    }
    return results;
  }

  for (const relPath of collectSourceFiles('src')) {
    const content = readProjectFile(relPath);
    assert.ok(!/sparkles/.test(content), `${relPath} must not contain sparkles AI icon`);
    assert.ok(!content.includes('✨'), `${relPath} must not contain ✨ AI sparkle symbol`);
  }
});
