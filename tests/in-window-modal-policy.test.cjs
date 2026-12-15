const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const rootDir = path.resolve(__dirname, '..');

function collectTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(abs, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

test('all source files route Modals through InWindowModal instead of React Native Modal', () => {
  const files = [
    path.join(rootDir, 'App.tsx'),
    ...collectTsFiles(path.join(rootDir, 'src')),
  ];
  const offending = [];

  for (const absPath of files) {
    const code = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(absPath, code, ts.ScriptTarget.Latest, true);
    ts.forEachChild(sf, (node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === 'react-native' &&
        node.importClause &&
        !node.importClause.isTypeOnly &&
        node.importClause.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings)
      ) {
        for (const el of node.importClause.namedBindings.elements) {
          const importedName = el.propertyName ? el.propertyName.text : el.name.text;
          if (!el.isTypeOnly && importedName === 'Modal') {
            offending.push(path.relative(rootDir, absPath).replace(/\\/g, '/'));
          }
        }
      }
    });
  }

  assert.deepEqual(offending, [], 'No source file should import runtime Modal from react-native');
});

test('RootOverlayPortal preserves monotonic stacking and LIFO hardware-back dispatch, and InWindowModal supports Modal lifecycle', () => {
  const portalSrc = fs.readFileSync(path.join(rootDir, 'src/components/RootOverlayPortal.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(rootDir, 'src/components/InWindowModal.tsx'), 'utf8');
  const unlockSrc = fs.readFileSync(path.join(rootDir, 'src/components/PersonalUnlockModal.tsx'), 'utf8');

  assert.match(portalSrc, /nextSequenceRef/);
  assert.match(portalSrc, /a\.order - b\.order \|\| a\.sequence - b\.sequence/);
  assert.match(portalSrc, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(portalSrc, /interceptBackPress/);
  assert.match(portalSrc, /topEntry\.onRequestClose\?\.\(\)/);
  // Dual Context isolation prevents useLayoutEffect setEntries -> new ctx -> infinite update loop
  assert.match(portalSrc, /RootOverlayEntriesContext/);
  assert.match(portalSrc, /RootOverlayActionsContext/);
  // Separate update and unmount useLayoutEffects so parent re-renders never destroy modal state
  const layoutEffects = portalSrc.match(/useLayoutEffect\(/g) ?? [];
  assert.equal(layoutEffects.length, 2, 'RootOverlayPortal must split update and unmount into two useLayoutEffects');
  assert.match(portalSrc, /actionsCtx\?\.setOverlay\(id, 0, null\);[\s\S]{0,60}\[actionsCtx, id\]/);

  assert.match(modalSrc, /export function InWindowModal/);
  assert.match(modalSrc, /<RootOverlayPortal[\s\S]*interceptBackPress[\s\S]*onRequestClose=\{onRequestClose \? handleRequestClose : undefined\}[\s\S]*order=\{overlayOrder\}/);
  assert.match(modalSrc, /animationType = 'none'/);
  assert.match(modalSrc, /onShowRef\.current/);
  assert.match(modalSrc, /onDismissRef\.current/);
  assert.match(modalSrc, /accessibilityViewIsModal/);

  assert.match(unlockSrc, /overlayOrder=\{200\}/);
  assert.match(unlockSrc, /overlayOrder=\{210\}/);
});
