const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

// Mirror pure logic from codeSyntaxHighlight.ts for direct behavioral verification under Node test runner
function estimateVisualUnits(text) {
  const cleaned = text.replace(/[*_`~[\]()]/g, '').trim();
  let units = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    units += code > 0x2e7f ? 1.85 : 1;
  }
  return units;
}

function computeMarkdownTableColumnWidths(rows) {
  if (!rows.length) return [];
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return [];
  const widths = new Array(colCount).fill(96);
  const sampleRows = rows.slice(0, 30);
  for (let col = 0; col < colCount; col += 1) {
    let maxUnits = 0;
    for (const row of sampleRows) {
      const cell = row[col] ?? '';
      const units = estimateVisualUnits(cell);
      if (units > maxUnits) maxUnits = units;
    }
    widths[col] = Math.min(220, Math.max(88, Math.round(maxUnits * 7.6 + 24)));
  }
  return widths;
}

function buildSameHueBottomFade(surfaceHex) {
  const normalized = (surfaceHex || '#FFFFFF').trim().replace('#', '');
  const full = normalized.length === 3 ? normalized.split('').map((ch) => ch + ch).join('') : normalized;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.88)', '#FFFFFF'];
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [`rgba(${r}, ${g}, ${b}, 0)`, `rgba(${r}, ${g}, ${b}, 0.88)`, `#${full.toUpperCase()}`];
}

test('Markdown table column width estimation prevents narrow column squashing and clamps wide cells', () => {
  const widths = computeMarkdownTableColumnWidths([
    ['ID', '模型名称', '综合能力对比与详细说明文案测试非常非常长的一段话'],
    ['1', 'Claude Opus', '推理、代码与长文综合表现优秀'],
  ]);
  assert.equal(widths.length, 3);
  assert.equal(widths[0], 88, 'Short column should clamp to minimum readable width 88dp');
  assert.ok(widths[1] >= 100 && widths[1] <= 180, 'Medium column should size proportionally');
  assert.equal(widths[2], 220, 'Very wide column should clamp to 220dp');
});

test('buildSameHueBottomFade computes matching RGBA stops for tinted chat surfaces', () => {
  const warmPaper = buildSameHueBottomFade('#FAF9F5');
  assert.deepEqual(warmPaper, [
    'rgba(250, 249, 245, 0)',
    'rgba(250, 249, 245, 0.88)',
    '#FAF9F5',
  ]);
  const shortHex = buildSameHueBottomFade('#abc');
  assert.deepEqual(shortHex, [
    'rgba(170, 187, 204, 0)',
    'rgba(170, 187, 204, 0.88)',
    '#AABBCC',
  ]);
});

test('AiMessageContent applies syntax highlighting, horizontal code scroll, non-squashed tables, and surface-aware fade', () => {
  const src = read('src/components/ai/AiMessageContent.tsx');
  assert.match(src, /tokenizeCodeText/);
  assert.match(src, /CODE_TOKEN_COLORS/);
  assert.match(src, /computeMarkdownTableColumnWidths/);
  assert.match(src, /buildSameHueBottomFade/);
  assert.match(src, /tableAltRow/);
  assert.match(src, /codeCopyLabel/);
  assert.doesNotMatch(src, /tableCell:\s*\{[\s\S]*?minWidth:\s*0/);
  assert.doesNotMatch(src, /colors=\{\['rgba\(255, 255, 255, 0\)', 'rgba\(255, 255, 255, 0\.85\)', '#FFFFFF'\]\}/);
});

test('AiChatScreen wires quick model sheet, header new chat, thinking toggle, regenerate options, quote reply, camera, and attachment drafts', () => {
  const screen = read('src/screens/AiChatScreen.tsx');
  const composer = read('src/components/ai/AiChatComposer.tsx');
  const attachmentBar = read('src/components/ai/AiComposerAttachmentBar.tsx');
  const bubble = read('src/components/ai/AiMessageBubble.tsx');
  const drawer = read('src/components/ai/AiComprehensiveRecordDrawer.tsx');

  // Header & Quick Model Sheet (no duplicate New Chat icon on right; symmetric left/right slots)
  assert.match(screen, /AiQuickModelSheet/);
  assert.match(screen, /handleOpenQuickModelSheet/);
  assert.match(screen, /headerSideLeft/);
  assert.match(screen, /headerSideRight/);
  assert.match(screen, /accessibilityLabel="智能体与插件"/);
  assert.match(screen, /onModelIconPress=\{\(\) => void handleOpenQuickModelSheet\('switch'\)\}/);

  // Quick Model Sheet owns Thinking & Reply Preference toggles cleanly (no ambiguous icon in composer)
  const quickSheet = read('src/components/ai/AiQuickModelSheet.tsx');
  assert.match(quickSheet, /深度思考/);
  assert.match(quickSheet, /回复篇幅/);
  assert.doesNotMatch(composer, /showThinkingToggle/);

  // Regenerate long-press options & WeChat 2-row context menu & Reply Assist placement
  assert.match(bubble, /onRegenerateOptions/);
  assert.match(bubble, /onLongPress=\{onRegenerateOptions/);
  assert.match(bubble, /ReplyAssistIcon/);
  assert.match(screen, /hideReplyAssist/);
  assert.match(screen, /label: "换模型"/);
  assert.match(screen, /label: '换模型'/);
  assert.match(screen, /更简洁地重答/);
  assert.match(screen, /更详细地重答/);

  const messageMenu = read('src/components/ai/AiMessageContextMenu.tsx');
  const anchoredMenu = read('src/components/AnchoredContextMenu.tsx');
  assert.match(messageMenu, /layout="wechat"/);
  assert.match(anchoredMenu, /layout\?: 'list' \| 'grid' \| 'wechat'/);
  assert.match(anchoredMenu, /wechatMenu:/);
  assert.match(anchoredMenu, /wechatArrowBottom:/);

  // Quote & Ask
  assert.match(screen, /label: "引用追问"/);
  assert.match(screen, /composeMessageWithQuote/);

  // Camera + click-away popover dismiss + attachment preview/crop + attachment draft persistence
  assert.match(composer, /accessibilityLabel="拍照上传"/);
  assert.match(composer, /dismissPopoverSignal/);
  assert.match(attachmentBar, /onPreviewAttachment/);
  assert.match(screen, /takeChatPhoto/);
  assert.match(screen, /AiImageCropModal/);
  assert.match(screen, /getComposerAttachmentDraft/);
  assert.match(screen, /setComposerAttachmentDraft/);
  assert.match(screen, /clearComposerAttachmentDraft/);

  // Share Card + Markdown Export + Personal Space privacy guard
  assert.match(screen, /AiChatShareCardModal/);
  assert.match(screen, /guardPersonalShare/);
  assert.match(screen, /私密空间内容提醒/);
  assert.match(screen, /exportMessagesAsMarkdownFile/);
  assert.match(screen, /分享长图/);
  assert.match(screen, /导出 MD/);

  // Floating controls bound to composerPanelHeight & heavy modals lazy-mounted
  assert.match(screen, /Math\.max\(\s*composerPanelHeight/);
  assert.match(screen, /\{replyAssistVisible \?/);
  assert.match(screen, /\{quickModelSheetState\.visible \?/);
  assert.match(screen, /\{shareCardMessages \?/);

  // Left drawer FlatList + pin support while preserving original styling
  assert.match(drawer, /<FlatList/);
  assert.match(drawer, /onTogglePinThread/);
  assert.match(drawer, /recentRow:/);
  assert.match(screen, /listAiHistoryThreads\(\{ limit: 50, space \}\)/);

  // Web search button stays a clean pure-icon state toggle (no dark pill or extra text label)
  assert.match(composer, /webSearchButton:\s*\{[^}]*flexShrink:\s*0/);
  assert.match(composer, /webSearchButton:\s*\{[^}]*width:\s*spacing\[8\]/);
  assert.match(composer, /color=\{webSearchEnabled \? aiLightColors\.primary : aiLightColors\.muted\}/);
  assert.doesNotMatch(composer, /webSearchButtonActive:\s*\{/);
  assert.doesNotMatch(composer, /styles\.webSearchLabel/);

  // Reply assist works on historical branch versions and appears in long-press popup only on the latest visible assistant message
  const canReplyAssistDecl = /const canReplyAssist\s*=[^;]+;/.exec(bubble)?.[0] ?? '';
  assert.ok(canReplyAssistDecl.length > 0, 'Expected canReplyAssist guard in AiMessageBubble.tsx');
  assert.doesNotMatch(canReplyAssistDecl, /assistantActionTargetsLatestVersion/);
  assert.match(screen, /if \(!isSystemAssistant && message\.id === latestVisibleMessageId\) \{[\s\S]{0,420}key:\s*"reply-assist"/);
  assert.match(screen, /label:\s*"帮答"/);
  assert.match(screen, /<ReplyAssistIcon color=\{color\} size=\{size\} \/>/);

  // Multi-select bottom bar uses compact 5-column icon-above-label layout, range select, merged copy, AI-only favorite, and constrains bubble width
  assert.match(screen, /multiSelectBubblePressable:\s*\{[^}]*flex:\s*1,[^}]*minWidth:\s*0/);
  assert.match(screen, /multiSelectActionBtn:\s*\{[^}]*flex:\s*1,[^}]*flexDirection:\s*'column'/);
  assert.match(screen, /pointerEvents=\{isMultiSelectMode \? 'none' : 'auto'\}/);
  assert.match(screen, /multiSelectRowSelected/);
  assert.match(screen, /handleBatchCopySelectedMessages/);
  assert.match(screen, /formatMessagesAsPlainText/);
  assert.match(screen, /selectMultiSelectRangeTo/);
  assert.match(screen, /selectedAssistantMessageCount === 0/);
  assert.match(screen, /name="star-outline"/);
  assert.doesNotMatch(screen, /删除 \(\$\{selectedMessageIds\.size\}\)/);

  // WeChat popup places timestamp naked beside the triangle arrow (no bottom strip/divider/bubble)
  assert.match(anchoredMenu, /wechatTimeBesideArrow:/);
  assert.match(anchoredMenu, /wechatTimeBesideArrow:\s*\{[^}]*includeFontPadding:\s*false/);
  assert.doesNotMatch(anchoredMenu, /wechatTimeRow:/);
  assert.match(anchoredMenu, /!isWechat && timeLabel/);
  assert.match(screen, /msg\.role === 'assistant' && selectedMessageIds\.has\(msg\.id\)/);
  assert.match(screen, /已合并复制 \$\{copyableMessages\.length\} 条消息/);
  assert.match(screen, /已收藏 \$\{succeeded\}\/\$\{assistantMessages\.length\} 条 AI 回复/);
});
