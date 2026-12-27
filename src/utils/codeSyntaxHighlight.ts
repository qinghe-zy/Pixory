export type CodeTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'type'
  | 'tag'
  | 'property';

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const KEYWORD_SET = new Set([
  // JS / TS / Java / C / Go / Rust / Swift / Kotlin
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'defer', 'delete', 'do', 'else', 'enum', 'export', 'extends',
  'false', 'finally', 'fn', 'for', 'from', 'fun', 'func', 'function', 'go',
  'if', 'impl', 'import', 'in', 'interface', 'is', 'let', 'loop', 'match',
  'mod', 'mut', 'new', 'nil', 'null', 'of', 'package', 'private', 'protected',
  'pub', 'public', 'readonly', 'return', 'select', 'self', 'static', 'struct',
  'super', 'switch', 'this', 'throw', 'trait', 'true', 'try', 'type', 'typeof',
  'undefined', 'use', 'val', 'var', 'void', 'where', 'while', 'yield',
  // Python
  'and', 'as', 'assert', 'def', 'elif', 'except', 'False', 'global', 'lambda',
  'None', 'nonlocal', 'not', 'or', 'pass', 'raise', 'True', 'with',
  // SQL
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON',
  'GROUP', 'BY', 'ORDER', 'LIMIT', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
  'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP', 'INDEX', 'AS', 'AND', 'OR', 'NOT',
  'NULL', 'DESC', 'ASC', 'DISTINCT', 'HAVING', 'UNION',
  // Shell
  'echo', 'exit', 'fi', 'then', 'done', 'esac', 'local', 'shift',
]);

export const CODE_TOKEN_COLORS: Record<CodeTokenKind, string> = {
  plain: '#E5E7EB',
  comment: '#7C8594',
  string: '#A5D6A7',
  keyword: '#93C5FD',
  number: '#FDBA74',
  type: '#67E8F9',
  tag: '#FCA5A5',
  property: '#C4B5FD',
};

const HASH_COMMENT_LANGS = new Set([
  'py', 'python', 'sh', 'bash', 'zsh', 'shell', 'yaml', 'yml', 'toml', 'ruby', 'rb', 'r', 'perl', 'dockerfile', 'makefile',
]);

const SQL_LANGS = new Set(['sql', 'sqlite', 'postgres', 'postgresql', 'mysql']);
const MARKUP_LANGS = new Set(['html', 'xml', 'svg', 'jsx', 'tsx', 'vue', 'svelte']);

function normalizeLang(language?: string): string {
  return (language ?? '').trim().toLowerCase();
}

const TOKEN_REGEX =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|<\/?[A-Za-z][A-Za-z0-9:-]*|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|\b[A-Z][A-Za-z0-9_]{1,}\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

/**
 * Lightweight, zero-dependency syntax tokenizer designed for React Native <Text> spans.
 * Caps per-codeblock work so large historical code snippets never stall the JS thread.
 */
export function tokenizeCodeText(code: string, language?: string): CodeToken[] {
  if (!code) return [];
  // Safety cap: very huge code blocks stay plain to protect mobile frame budget
  if (code.length > 16000) {
    return [{ kind: 'plain', text: code }];
  }

  const lang = normalizeLang(language);
  const isJson = lang === 'json' || lang === 'jsonc';
  const allowHashComment = HASH_COMMENT_LANGS.has(lang);
  const allowSqlComment = SQL_LANGS.has(lang);
  const allowMarkup = MARKUP_LANGS.has(lang);

  const tokens: CodeToken[] = [];
  let lastIndex = 0;
  TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(code)) !== null) {
    const raw = match[0];
    const start = match.index;

    if (start > lastIndex) {
      pushMerged(tokens, 'plain', code.slice(lastIndex, start));
    }

    let kind: CodeTokenKind = 'plain';
    if (raw.startsWith('//') || raw.startsWith('/*')) {
      kind = 'comment';
    } else if (raw.startsWith('#')) {
      kind = allowHashComment ? 'comment' : 'plain';
    } else if (raw.startsWith('--')) {
      kind = allowSqlComment ? 'comment' : 'plain';
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`')) {
      if (isJson && raw.startsWith('"')) {
        const after = code.slice(start + raw.length).trimStart();
        kind = after.startsWith(':') ? 'property' : 'string';
      } else {
        kind = 'string';
      }
    } else if (raw.startsWith('<')) {
      kind = allowMarkup ? 'tag' : 'plain';
    } else if (/^(?:0x[0-9a-fA-F]+|\d)/.test(raw)) {
      kind = 'number';
    } else if (KEYWORD_SET.has(raw) || (allowSqlComment && KEYWORD_SET.has(raw.toUpperCase()))) {
      kind = 'keyword';
    } else if (/^[A-Z][A-Za-z0-9_]+$/.test(raw)) {
      kind = 'type';
    }

    pushMerged(tokens, kind, raw);
    lastIndex = start + raw.length;
  }

  if (lastIndex < code.length) {
    pushMerged(tokens, 'plain', code.slice(lastIndex));
  }

  return tokens;
}

function pushMerged(tokens: CodeToken[], kind: CodeTokenKind, text: string): void {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    tokens.push({ kind, text });
  }
}

/**
 * Estimates visual character width (CJK = 1.85 units, ASCII = 1 unit) for mobile table column sizing.
 */
function estimateVisualUnits(text: string): number {
  const cleaned = text.replace(/[*_`~[\]()]/g, '').trim();
  let units = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    units += code > 0x2e7f ? 1.85 : 1;
  }
  return units;
}

/**
 * Computes consistent per-column widths (in dp) so Markdown tables align cleanly across rows
 * and scroll smoothly inside horizontal ScrollView instead of squashing into 1-char vertical columns.
 */
export function computeMarkdownTableColumnWidths(rows: string[][]): number[] {
  if (!rows.length) return [];
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return [];

  const widths: number[] = new Array<number>(colCount).fill(96);
  const sampleRows = rows.slice(0, 30);

  for (let col = 0; col < colCount; col += 1) {
    let maxUnits = 0;
    for (const row of sampleRows) {
      const cell = row[col] ?? '';
      const units = estimateVisualUnits(cell);
      if (units > maxUnits) maxUnits = units;
    }
    // ~7.5dp per Latin unit + 24dp horizontal cell padding, clamped to [88, 220]
    const estimated = Math.round(maxUnits * 7.6 + 24);
    widths[col] = Math.min(220, Math.max(88, estimated));
  }

  return widths;
}

/**
 * Builds a 3-stop transparent-to-surface bottom fade gradient matching any hex chat background.
 */
export function buildSameHueBottomFade(surfaceHex: string): readonly [string, string, string] {
  const normalized = (surfaceHex || '#FFFFFF').trim().replace('#', '');
  const full =
    normalized.length === 3
      ? normalized.split('').map((ch) => ch + ch).join('')
      : normalized;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.88)', '#FFFFFF'];
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [
    `rgba(${r}, ${g}, ${b}, 0)`,
    `rgba(${r}, ${g}, ${b}, 0.88)`,
    `#${full.toUpperCase()}`,
  ];
}
