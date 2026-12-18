const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  collectAiChatGalleryImages,
  resolveChatGalleryState,
} = loadTsModule('src/utils/chatImageGallery.ts');

const {
  collectImGalleryImages,
  buildImImageViewerState,
} = loadTsModule('src/im/utils/imImageGallery.ts');

test('collectAiChatGalleryImages extracts image attachments in chronological order and resolves exact index', () => {
  const messages = [
    {
      id: 'm1',
      attachments: [
        { id: 'a1', kind: 'image', name: 'first.png', localUri: 'file:///a/first.png' },
        { id: 'a2', kind: 'document', name: 'spec.pdf', mimeType: 'application/pdf', localUri: 'file:///a/spec.pdf' },
      ],
    },
    {
      id: 'm2',
      attachments: [
        { id: 'a3', kind: 'document', name: 'diagram.svg', mimeType: 'image/svg+xml', localUri: 'file:///a/diagram.svg' },
        { id: 'a4', kind: 'image', name: 'dup.png', localUri: 'file:///a/first.png' },
      ],
    },
  ];

  const collected = collectAiChatGalleryImages(messages);
  assert.equal(collected.length, 3);
  assert.deepEqual(
    collected.map((item) => item.uri),
    ['file:///a/first.png', 'file:///a/diagram.svg', 'file:///a/first.png'],
  );

  // Disambiguates duplicate URI by attachment id suffix
  const stateForSecondOccurrence = resolveChatGalleryState(collected, {
    idSuffix: ':a4',
    uri: 'file:///a/first.png',
  });
  assert.ok(stateForSecondOccurrence);
  assert.equal(stateForSecondOccurrence.initialIndex, 2);
  assert.equal(stateForSecondOccurrence.images.length, 3);

  // Fallback for URI outside collected messages
  const fallback = resolveChatGalleryState(collected, {
    uri: 'file:///a/external.jpg',
    title: 'external.jpg',
  });
  assert.ok(fallback);
  assert.equal(fallback.initialIndex, 0);
  assert.equal(fallback.images.length, 1);
  assert.equal(fallback.images[0].uri, 'file:///a/external.jpg');
});

test('collectImGalleryImages filters hidden staged/cancelled messages and anchors by messageId', () => {
  const messages = [
    { id: 'im1', threadId: 't1', role: 'user', content: '', type: 'image', imageUri: 'file:///im/1.jpg', status: 'sent', deliveryStatus: 'delivered', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'im2', threadId: 't1', role: 'assistant', content: '', type: 'image', imageUri: 'file:///im/hidden.jpg', status: 'sent', deliveryStatus: 'staged', createdAt: '2026-01-01T00:00:01Z' },
    { id: 'im3', threadId: 't1', role: 'assistant', content: '', type: 'document', metadata: { document: { uri: 'file:///im/2.png', title: '2.png' } }, status: 'sent', deliveryStatus: 'delivered', createdAt: '2026-01-01T00:00:02Z' },
    { id: 'im4', threadId: 't1', role: 'user', content: '', type: 'image', imageUri: 'file:///im/1.jpg', status: 'sent', deliveryStatus: 'delivered', createdAt: '2026-01-01T00:00:03Z' },
  ];

  const items = collectImGalleryImages(messages);
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((x) => x.id),
    ['im1', 'im3:doc', 'im4'],
  );

  const state = buildImImageViewerState(messages, { messageId: 'im4', uri: 'file:///im/1.jpg' });
  assert.ok(state);
  assert.equal(state.initialIndex, 2);
  assert.equal(state.images.length, 3);
});

test('IM screen and modal stay within architecture line-count limits and wire horizontal gallery paging', () => {
  const rootDir = path.resolve(__dirname, '..');
  const imScreenLines = fs.readFileSync(path.join(rootDir, 'src/im/screens/ImChatScreen.tsx'), 'utf8').split('\n').length;
  const imModalLines = fs.readFileSync(path.join(rootDir, 'src/im/components/modals/ImImageViewerModal.tsx'), 'utf8').split('\n').length;
  const galleryModalSrc = fs.readFileSync(path.join(rootDir, 'src/components/common/ChatImageGalleryModal.tsx'), 'utf8');

  assert.ok(imScreenLines <= 150, `ImChatScreen.tsx exceeded 150 lines (${imScreenLines})`);
  assert.ok(imModalLines <= 300, `ImImageViewerModal.tsx exceeded 300 lines (${imModalLines})`);
  assert.match(galleryModalSrc, /pagingEnabled/);
  assert.match(galleryModalSrc, /horizontal/);
  assert.match(galleryModalSrc, /currentIndex \+ 1\} \/ \{resolvedImages\.length/);
  // Regression guards from code-reviewer pass:
  // 1) pinch.onFinalize must sync onZoomChange so cancelled 2-finger touches never lock FlatList scroll
  assert.match(galleryModalSrc, /onFinalize\(\(\) => \{\s*'worklet';\s*isPinching\.value = false;\s*runOnJS\(onZoomChange\)\(scale\.value > ZOOM_EPSILON\);/);
  // 2) pan.onEnd must clear panMode before onDismiss so onFinalize does not spring back mid-close
  assert.match(galleryModalSrc, /if \(panMode\.value === 'dismiss'\) \{\s*panMode\.value = 'none';/);
});
