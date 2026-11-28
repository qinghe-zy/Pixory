const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');

function loadModule(relativePath, mockRequire = {}) {
  let targetPath = path.resolve(__dirname, relativePath);
  if (!targetPath.endsWith('.ts') && !targetPath.endsWith('.js')) {
    if (fs.existsSync(targetPath + '.ts')) targetPath += '.ts';
    else if (fs.existsSync(targetPath + '.js')) targetPath += '.js';
  }
  const code = fs.readFileSync(targetPath, 'utf8');
  const transpiled = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const m = { exports: {} };
  const customRequire = (reqPath) => {
    if (mockRequire[reqPath]) return mockRequire[reqPath];
    if (reqPath.startsWith('.')) {
      return loadModule(path.join(path.dirname(targetPath), reqPath), mockRequire);
    }
    return require(reqPath);
  };
  new Function('module', 'exports', 'require', transpiled)(m, m.exports, customRequire);
  return m.exports;
}

const {
  resolveWeChatFileTypeStyle,
  inferFileExtension,
  formatDocumentDisplayTitle,
} = loadModule('../src/components/document/fileTypeResolver.ts');

test('inferFileExtension: correctly infers extensions from varied metadata sources', () => {
  // 1. Direct from filename
  assert.equal(inferFileExtension('年度汇报.docx'), 'docx');
  assert.equal(inferFileExtension('架构设计.pdf'), 'pdf');
  assert.equal(inferFileExtension('数据分析.xlsx'), 'xlsx');

  // 2. From originalFilename when filename is a bare stem
  assert.equal(inferFileExtension('年度汇报', { originalFilename: '年度汇报.docx' }), 'docx');
  assert.equal(inferFileExtension('系统设计', { originalFilename: '架构图.pdf' }), 'pdf');

  // 3. From localUri
  assert.equal(
    inferFileExtension('汇报', { localUri: 'file:///data/user/0/app/files/materials/deck_123.pptx' }),
    'pptx'
  );

  // 4. From sourceType
  assert.equal(inferFileExtension('项目规范', { sourceType: 'docx' }), 'docx');
  assert.equal(inferFileExtension('需求规格', { sourceType: 'pdf' }), 'pdf');
  assert.equal(inferFileExtension('幻灯片', { sourceType: 'pptx' }), 'pptx');
  assert.equal(inferFileExtension('说明文档', { sourceType: 'markdown' }), 'md');
  assert.equal(inferFileExtension('备忘录', { sourceType: 'txt' }), 'txt');
  assert.equal(inferFileExtension('随手记', { sourceType: 'manual_text' }), 'txt');

  // 5. From mimeType
  assert.equal(
    inferFileExtension('文档', { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    'docx'
  );
  assert.equal(inferFileExtension('文档', { mimeType: 'application/pdf' }), 'pdf');
  assert.equal(
    inferFileExtension('表格', { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'xlsx'
  );
  assert.equal(
    inferFileExtension('幻灯', { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
    'pptx'
  );
  assert.equal(inferFileExtension('说明', { mimeType: 'text/markdown' }), 'md');
  assert.equal(inferFileExtension('笔记', { mimeType: 'text/plain' }), 'txt');
  assert.equal(inferFileExtension('代码', { mimeType: 'application/json' }), 'json');
  assert.equal(inferFileExtension('归档', { mimeType: 'application/zip' }), 'zip');
});

test('resolveWeChatFileTypeStyle: resolves distinct colors and labels for bare title with metadata', () => {
  // Word (.docx) -> Blue #1877F2 with W
  const wordStyle = resolveWeChatFileTypeStyle('产品需求说明书', { originalFilename: '产品需求说明书.docx' });
  assert.equal(wordStyle.label, 'W');
  assert.equal(wordStyle.bgColor, '#1877F2');
  assert.equal(wordStyle.textColor, '#FFFFFF');

  // PDF (.pdf) -> Red #E53935 with PDF
  const pdfStyle = resolveWeChatFileTypeStyle('系统技术方案', { sourceType: 'pdf' });
  assert.equal(pdfStyle.label, 'PDF');
  assert.equal(pdfStyle.bgColor, '#E53935');
  assert.equal(pdfStyle.textColor, '#FFFFFF');

  // Excel (.xlsx) -> Green #20A055 with X
  const excelStyle = resolveWeChatFileTypeStyle('财务年度预算', {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  assert.equal(excelStyle.label, 'X');
  assert.equal(excelStyle.bgColor, '#20A055');
  assert.equal(excelStyle.textColor, '#FFFFFF');

  // PowerPoint (.pptx) -> Orange #EA5B2B with P
  const pptStyle = resolveWeChatFileTypeStyle('项目复盘汇报', { sourceType: 'pptx' });
  assert.equal(pptStyle.label, 'P');
  assert.equal(pptStyle.bgColor, '#EA5B2B');
  assert.equal(pptStyle.textColor, '#FFFFFF');

  // Markdown (.md) -> Gray-blue #CAD3E2 with MD
  const mdStyle = resolveWeChatFileTypeStyle('README', { sourceType: 'markdown' });
  assert.equal(mdStyle.label, 'MD');
  assert.equal(mdStyle.bgColor, '#CAD3E2');
  assert.equal(mdStyle.textColor, '#657591');

  // Plain Text (.txt) -> Gray-blue #CAD3E2 with TXT
  const txtStyle = resolveWeChatFileTypeStyle('快速笔记', { sourceType: 'manual_text' });
  assert.equal(txtStyle.label, 'TXT');
  assert.equal(txtStyle.bgColor, '#CAD3E2');
  assert.equal(txtStyle.textColor, '#657591');

  // Fallback -> FILE when no extension can be inferred
  const fallbackStyle = resolveWeChatFileTypeStyle('纯文本未知');
  assert.equal(fallbackStyle.label, 'FILE');
  assert.equal(fallbackStyle.bgColor, '#CAD3E2');
});

test('formatDocumentDisplayTitle: preserves and appends proper file extensions', () => {
  // Title already has extension -> unchanged
  assert.equal(formatDocumentDisplayTitle('项目规划.docx'), '项目规划.docx');
  assert.equal(formatDocumentDisplayTitle('技术架构.pdf'), '技术架构.pdf');

  // Title is stem, originalFilename has extension -> uses originalFilename
  assert.equal(
    formatDocumentDisplayTitle('项目规划', { originalFilename: '项目规划.docx' }),
    '项目规划.docx'
  );

  // Title is stem, sourceType is pdf -> appends .pdf
  assert.equal(formatDocumentDisplayTitle('系统设计', { sourceType: 'pdf' }), '系统设计.pdf');

  // Title is stem, sourceType is pptx -> appends .pptx
  assert.equal(formatDocumentDisplayTitle('述职报告', { sourceType: 'pptx' }), '述职报告.pptx');

  // Title is stem, sourceType is ip_generated -> appends .md
  assert.equal(formatDocumentDisplayTitle('角色背景设定', { sourceType: 'ip_generated' }), '角色背景设定.md');

  // Title is stem, no options -> keeps bare title
  assert.equal(formatDocumentDisplayTitle('临时笔记'), '临时笔记');
});

test('DocumentBubbleCard and chat renderers wire metadata and accessibilityLabel properly', () => {
  const cardSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/document/DocumentBubbleCard.tsx'), 'utf8');
  const bubbleSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/ai/AiMessageBubble.tsx'), 'utf8');
  const imRendererSrc = fs.readFileSync(path.resolve(__dirname, '../src/im/components/renderers/DocumentBubbleRenderer.tsx'), 'utf8');

  // Card uses effectiveTitle in accessibilityLabel
  assert.match(cardSrc, /accessibilityLabel=\{`文档：\$\{effectiveTitle\}，大小：\$\{sizeText\}`\}/);

  // AiMessageBubble passes localUri and mimeType for attachments
  assert.match(bubbleSrc, /localUri=\{attachment\.localUri\}/);
  assert.match(bubbleSrc, /mimeType=\{attachment\.mimeType\}/);

  // IM DocumentBubbleRenderer passes localUri and mimeType
  assert.match(imRendererSrc, /localUri=\{docUri\}/);
  assert.match(imRendererSrc, /mimeType=\{docMeta\.mimeType\}/);
});

test('AiMaterialListScreen passes full file metadata and renders discrete cards without flatStyle', () => {
  const screenSrc = fs.readFileSync(path.resolve(__dirname, '../src/screens/AiMaterialListScreen.tsx'), 'utf8');

  // 1. Must pass file metadata props to DocumentBubbleCard
  assert.match(screenSrc, /originalFilename=\{item\.originalFilename\}/);
  assert.match(screenSrc, /mimeType=\{item\.mimeType\}/);
  assert.match(screenSrc, /sourceType=\{item\.sourceType\}/);
  assert.match(screenSrc, /localUri=\{item\.localUri\}/);
  assert.match(screenSrc, /pinState=\{pinState\}/);

  // 2. Must not use flatStyle in renderMaterialRow so it renders as a card
  const rowFunc = screenSrc.slice(screenSrc.indexOf('function renderMaterialRow'), screenSrc.indexOf('const affectedOwnerCount'));
  assert.doesNotMatch(rowFunc, /flatStyle/);

  // 3. Full bleed list and card wrap must have proper padding and spacing
  assert.match(screenSrc, /fullBleedList:\s*\{[\s\S]{0,120}paddingHorizontal:\s*16/);
  assert.match(screenSrc, /groupCardsWrap:\s*\{[\s\S]{0,120}paddingHorizontal:\s*16/);
  assert.match(screenSrc, /list:\s*\{[\s\S]{0,80}gap:\s*rhythm\.listCardGap/);
});
