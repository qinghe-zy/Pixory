/**
 * 无 eval / 无 new Function 的纯 TypeScript ES6 安全子集 AST 解释器
 *
 * 严格遵循 Pixory 安全边界：
 * - 零 eval / new Function / 动态 import；
 * - 强制词法作用域与原型链拦截（禁止读写 __proto__ / prototype / constructor 等危险属性）；
 * - 强制 AST 执行步数上限（50,000 步）+ 调用栈深度上限（128 层）+ AbortSignal 实时中止；
 * - 完整支持中文/Unicode 标识符、数值分隔符、模板字符串、let/const/var、解构、for/for..of/for..in/while/switch/try-catch、函数与箭头函数闭包，以及 console.log 捕获。
 */

export const MAX_SAFE_SCRIPT_LENGTH = 16 * 1024;
export const MAX_SAFE_AST_STEPS = 50_000;
export const MAX_SAFE_ARRAY_LENGTH = 100_000;
export const MAX_SAFE_STRING_LENGTH = 1_000_000;
const MAX_CALL_DEPTH = 128;
const MAX_LOGS_COUNT = 100;

export const BLOCKED_SANDBOX_PROPS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  'mainModule',
  'process',
  'globalThis',
  'window',
  'global',
  'Function',
  'eval',
]);

type TokenType =
  | 'num'
  | 'str'
  | 'tpl_full'
  | 'tpl_head'
  | 'tpl_mid'
  | 'tpl_tail'
  | 'regex'
  | 'id'
  | 'op'
  | 'punc'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  flags?: string;
}

const REGEX_PREV_OPS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '**=', '&&=', '||=', '??=',
  '==', '!=', '===', '!==', '<', '<=', '>', '>=',
  '+', '-', '*', '/', '%', '**', '&', '|', '^', '~', '!',
  '<<', '>>', '>>>', '&&', '||', '??', '?', ':', '=>',
]);
const REGEX_PREV_KEYWORDS = new Set(['return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'instanceof', 'of']);

function isUnicodeIdentifierStart(ch: string): boolean {
  if (!ch) return false;
  if (/[a-zA-Z_$]/.test(ch)) return true;
  const code = ch.codePointAt(0) ?? 0;
  if (code < 0x80) return false;
  if (/\s/.test(ch)) return false;
  // Exclude common CJK/fullwidth punctuation ranges while allowing letters & ideographs
  if (
    (code >= 0x2000 && code <= 0x206f) ||
    (code >= 0x2e00 && code <= 0x2e7f) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  ) {
    return false;
  }
  return true;
}

function isUnicodeIdentifierContinue(ch: string): boolean {
  if (!ch) return false;
  if (/[0-9]/.test(ch)) return true;
  return isUnicodeIdentifierStart(ch);
}

function decodeEscape(input: string, indexAfterSlash: number): { char: string; nextIndex: number } {
  const esc = input[indexAfterSlash];
  if (esc === undefined) return { char: '\\', nextIndex: indexAfterSlash };
  if (esc === 'n') return { char: '\n', nextIndex: indexAfterSlash + 1 };
  if (esc === 'r') return { char: '\r', nextIndex: indexAfterSlash + 1 };
  if (esc === 't') return { char: '\t', nextIndex: indexAfterSlash + 1 };
  if (esc === 'b') return { char: '\b', nextIndex: indexAfterSlash + 1 };
  if (esc === 'f') return { char: '\f', nextIndex: indexAfterSlash + 1 };
  if (esc === '0') return { char: '\0', nextIndex: indexAfterSlash + 1 };
  if (esc === 'x') {
    const hex = input.slice(indexAfterSlash + 1, indexAfterSlash + 3);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      return { char: String.fromCharCode(parseInt(hex, 16)), nextIndex: indexAfterSlash + 3 };
    }
  }
  if (esc === 'u') {
    if (input[indexAfterSlash + 1] === '{') {
      const closeIdx = input.indexOf('}', indexAfterSlash + 2);
      if (closeIdx !== -1) {
        const hex = input.slice(indexAfterSlash + 2, closeIdx);
        if (/^[0-9a-fA-F]{1,6}$/.test(hex)) {
          return { char: String.fromCodePoint(parseInt(hex, 16)), nextIndex: closeIdx + 1 };
        }
      }
    } else {
      const hex = input.slice(indexAfterSlash + 1, indexAfterSlash + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { char: String.fromCharCode(parseInt(hex, 16)), nextIndex: indexAfterSlash + 5 };
      }
    }
  }
  return { char: esc, nextIndex: indexAfterSlash + 1 };
}

const THREE_CHAR_OPS = new Set(['===', '!==', '>>>', '**=', '&&=', '||=', '??=', '<<=', '>>=', '...']);
const TWO_CHAR_OPS = new Set([
  '==', '!=', '<=', '>=', '&&', '||', '??', '**', '<<', '>>',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--', '=>', '?.',
]);

function canRegexFollow(lastToken: Token | undefined): boolean {
  if (!lastToken) return true;
  if (lastToken.type === 'punc') {
    return lastToken.value !== ')' && lastToken.value !== ']' && lastToken.value !== '}';
  }
  if (lastToken.type === 'op') {
    return lastToken.value !== '++' && lastToken.value !== '--' && REGEX_PREV_OPS.has(lastToken.value);
  }
  if (lastToken.type === 'id') {
    return REGEX_PREV_KEYWORDS.has(lastToken.value);
  }
  return false;
}

export function tokenizeSafeScript(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  function scanTemplateSegment(isHead: boolean): void {
    let text = '';
    while (i < n) {
      const ch = input[i];
      if (ch === '`') {
        i += 1;
        tokens.push({ type: isHead ? 'tpl_full' : 'tpl_tail', value: text });
        return;
      }
      if (ch === '$' && input[i + 1] === '{') {
        i += 2;
        tokens.push({ type: isHead ? 'tpl_head' : 'tpl_mid', value: text });
        scanRangeUntilClosingBrace();
        text = '';
        isHead = false;
        continue;
      }
      if (ch === '\\' && i + 1 < n) {
        const decoded = decodeEscape(input, i + 1);
        text += decoded.char;
        i = decoded.nextIndex;
        continue;
      }
      text += ch;
      i += 1;
    }
    throw new Error('模板字符串未闭合');
  }

  function scanRangeUntilClosingBrace(): void {
    let braceDepth = 1;
    while (i < n && braceDepth > 0) {
      const ch = input[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === '/' && input[i + 1] === '/') {
        while (i < n && input[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && input[i + 1] === '*') {
        i += 2;
        while (i < n && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
        if (i >= n) throw new Error('注释未闭合');
        i += 2;
        continue;
      }
      if (ch === '}') {
        braceDepth -= 1;
        if (braceDepth === 0) {
          i += 1;
          return;
        }
        tokens.push({ type: 'punc', value: '}' });
        i += 1;
        continue;
      }
      if (ch === '{') {
        braceDepth += 1;
        tokens.push({ type: 'punc', value: '{' });
        i += 1;
        continue;
      }
      scanSingleToken();
    }
    if (braceDepth > 0) {
      throw new Error('模板插值表达式未闭合');
    }
  }

  function scanSingleToken(): void {
    const ch = input[i];
    if (ch === '`') {
      i += 1;
      scanTemplateSegment(true);
      return;
    }
    if (ch === '/' && canRegexFollow(tokens[tokens.length - 1]) && input[i + 1] !== '/' && input[i + 1] !== '*') {
      i += 1;
      let pattern = '';
      let inClass = false;
      while (i < n) {
        const rc = input[i];
        if (rc === '\\' && i + 1 < n) {
          pattern += rc + input[i + 1];
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) break;
        else if (rc === '\n' || rc === '\r') throw new Error('正则表达式不能跨行');
        pattern += rc;
        i += 1;
      }
      if (i >= n || input[i] !== '/') throw new Error('正则表达式未闭合');
      i += 1;
      let flags = '';
      while (i < n && /[a-zA-Z]/.test(input[i])) {
        flags += input[i];
        i += 1;
      }
      tokens.push({ type: 'regex', value: pattern, flags });
      return;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] ?? ''))) {
      const start = i;
      if (ch === '0' && (input[i + 1] === 'x' || input[i + 1] === 'X')) {
        i += 2;
        while (i < n && /[0-9a-fA-F_]/.test(input[i])) i += 1;
      } else if (ch === '0' && (input[i + 1] === 'b' || input[i + 1] === 'B')) {
        i += 2;
        while (i < n && /[01_]/.test(input[i])) i += 1;
      } else if (ch === '0' && (input[i + 1] === 'o' || input[i + 1] === 'O')) {
        i += 2;
        while (i < n && /[0-7_]/.test(input[i])) i += 1;
      } else {
        while (i < n && /[0-9._]/.test(input[i])) i += 1;
        if ((input[i] === 'e' || input[i] === 'E') && /[0-9+\-]/.test(input[i + 1] ?? '')) {
          i += 1;
          if (input[i] === '+' || input[i] === '-') i += 1;
          while (i < n && /[0-9_]/.test(input[i])) i += 1;
        }
      }
      tokens.push({ type: 'num', value: input.slice(start, i).replace(/_/g, '') });
      return;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let str = '';
      while (i < n && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < n) {
          const decoded = decodeEscape(input, i + 1);
          str += decoded.char;
          i = decoded.nextIndex;
        } else {
          str += input[i];
          i += 1;
        }
      }
      if (i >= n) throw new Error('字符串字面量未闭合');
      i += 1;
      tokens.push({ type: 'str', value: str });
      return;
    }
    if (isUnicodeIdentifierStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isUnicodeIdentifierContinue(input[i])) i += 1;
      tokens.push({ type: 'id', value: input.slice(start, i) });
      return;
    }
    if (input.slice(i, i + 4) === '>>>=') {
      tokens.push({ type: 'op', value: '>>>=' });
      i += 4;
      return;
    }
    const three = input.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(three)) {
      tokens.push({ type: 'op', value: three });
      i += 3;
      return;
    }
    const two = input.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      return;
    }
    if ('+-*/%<>=!&|^~?:'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      return;
    }
    if ('()[]{},.;'.includes(ch)) {
      tokens.push({ type: 'punc', value: ch });
      i += 1;
      return;
    }
    throw new Error(`不支持的字符: "${ch}"`);
  }

  while (i < n) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && input[i + 1] === '/') {
      while (i < n && input[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < n && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      if (i >= n) throw new Error('注释未闭合');
      i += 2;
      continue;
    }
    scanSingleToken();
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

// ============================================================================
// AST 节点定义
// ============================================================================

type PatternNode =
  | { kind: 'id'; name: string; defaultValue?: ExprNode }
  | { kind: 'array'; elements: Array<PatternNode | null>; rest?: string }
  | {
      kind: 'object';
      props: Array<{ key: string | ExprNode; computed: boolean; value: PatternNode; defaultValue?: ExprNode }>;
      rest?: string;
    };

interface ParamNode {
  pattern: PatternNode;
  isRest: boolean;
}

type StmtNode =
  | { kind: 'empty' }
  | { kind: 'block'; body: StmtNode[] }
  | { kind: 'var'; declKind: 'const' | 'let' | 'var'; declarations: Array<{ pattern: PatternNode; init?: ExprNode }> }
  | { kind: 'fn_decl'; name: string; params: ParamNode[]; body: StmtNode[] }
  | { kind: 'return'; expr?: ExprNode }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'throw'; expr: ExprNode }
  | { kind: 'if'; test: ExprNode; consequent: StmtNode; alternate?: StmtNode }
  | { kind: 'while'; test: ExprNode; body: StmtNode }
  | { kind: 'do_while'; body: StmtNode; test: ExprNode }
  | { kind: 'for'; init?: StmtNode | ExprNode; test?: ExprNode; update?: ExprNode; body: StmtNode }
  | { kind: 'for_of'; declKind?: 'const' | 'let' | 'var'; pattern: PatternNode; iterable: ExprNode; body: StmtNode }
  | { kind: 'for_in'; declKind?: 'const' | 'let' | 'var'; pattern: PatternNode; object: ExprNode; body: StmtNode }
  | { kind: 'switch'; discriminant: ExprNode; cases: Array<{ test?: ExprNode; consequent: StmtNode[] }> }
  | { kind: 'try'; block: StmtNode[]; catchParam?: PatternNode; catchBlock?: StmtNode[]; finallyBlock?: StmtNode[] }
  | { kind: 'expr'; expr: ExprNode };

type ExprNode =
  | { kind: 'lit'; value: unknown }
  | { kind: 'regex'; pattern: string; flags: string }
  | { kind: 'template'; quasis: string[]; exprs: ExprNode[] }
  | { kind: 'id'; name: string }
  | { kind: 'array'; elements: Array<{ expr: ExprNode; spread: boolean } | null> }
  | {
      kind: 'object';
      properties: Array<
        | { spread: true; expr: ExprNode }
        | { spread: false; key: string | ExprNode; computed: boolean; value: ExprNode }
      >;
    }
  | { kind: 'fn'; name?: string; params: ParamNode[]; body: StmtNode[] | ExprNode; isBlock: boolean }
  | { kind: 'member'; object: ExprNode; property: string | ExprNode; computed: boolean; optional: boolean }
  | { kind: 'call'; callee: ExprNode; args: Array<{ expr: ExprNode; spread: boolean }>; optional: boolean }
  | { kind: 'new'; callee: ExprNode; args: Array<{ expr: ExprNode; spread: boolean }> }
  | { kind: 'unary'; op: string; arg: ExprNode }
  | { kind: 'update'; op: '++' | '--'; prefix: boolean; arg: ExprNode }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'logical'; op: '&&' | '||' | '??'; left: ExprNode; right: ExprNode }
  | { kind: 'assign'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'assign_pattern'; pattern: PatternNode; right: ExprNode }
  | { kind: 'cond'; test: ExprNode; consequent: ExprNode; alternate: ExprNode }
  | { kind: 'seq'; exprs: ExprNode[] };

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else',
  'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'new', 'typeof', 'void', 'delete',
  'in', 'instanceof', 'of', 'true', 'false', 'null', 'undefined',
]);

function assertAllowedIdentifier(name: string, kindLabel = '标识符'): void {
  if (BLOCKED_SANDBOX_PROPS.has(name)) {
    throw new Error(`安全拦截: 禁止访问或绑定保留${kindLabel} ${name}`);
  }
}

export function parseSafeScript(tokens: Token[]): StmtNode[] {
  let pos = 0;

  const peek = (offset = 0): Token => tokens[pos + offset] ?? { type: 'eof', value: '' };
  const next = (): Token => {
    const t = peek();
    if (t.type !== 'eof') pos += 1;
    return t;
  };
  const match = (type: TokenType, value?: string): boolean => {
    const t = peek();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    pos += 1;
    return true;
  };
  const expect = (type: TokenType, value?: string): Token => {
    const t = peek();
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new Error(`语法错误: 期望 "${value ?? type}" 但遇到 "${t.value || t.type}"`);
    }
    pos += 1;
    return t;
  };
  const consumeOptionalSemicolon = () => {
    match('punc', ';');
  };

  function parsePattern(allowDefault = true): PatternNode {
    if (match('punc', '[')) {
      const elements: Array<PatternNode | null> = [];
      let rest: string | undefined;
      while (!match('punc', ']')) {
        if (peek().type === 'eof') throw new Error('数组解构模式未闭合');
        if (match('punc', ',')) {
          elements.push(null);
          continue;
        }
        if (match('op', '...')) {
          const restName = expect('id').value;
          assertAllowedIdentifier(restName);
          rest = restName;
          match('punc', ',');
          expect('punc', ']');
          break;
        }
        elements.push(parsePattern(true));
        if (!match('punc', ',')) {
          expect('punc', ']');
          break;
        }
      }
      return { kind: 'array', elements, rest };
    }

    if (match('punc', '{')) {
      const props: Array<{ key: string | ExprNode; computed: boolean; value: PatternNode; defaultValue?: ExprNode }> = [];
      let rest: string | undefined;
      while (!match('punc', '}')) {
        if (peek().type === 'eof') throw new Error('对象解构模式未闭合');
        if (match('op', '...')) {
          const restName = expect('id').value;
          assertAllowedIdentifier(restName);
          rest = restName;
          match('punc', ',');
          expect('punc', '}');
          break;
        }
        let computed = false;
        let key: string | ExprNode;
        if (match('punc', '[')) {
          computed = true;
          key = parseAssignment();
          expect('punc', ']');
        } else {
          const keyTok = peek();
          if (keyTok.type === 'id' || keyTok.type === 'str' || keyTok.type === 'num') {
            key = next().value;
            if (typeof key === 'string') assertAllowedIdentifier(key, '属性');
          } else {
            throw new Error(`对象解构属性名无效: "${keyTok.value || keyTok.type}"`);
          }
        }
        if (match('op', ':')) {
          const valuePat = parsePattern(true);
          props.push({ key, computed, value: valuePat });
        } else {
          if (typeof key !== 'string') throw new Error('解构缩写必须为有效标识符');
          let defaultValue: ExprNode | undefined;
          if (allowDefault && match('op', '=')) {
            defaultValue = parseAssignment();
          }
          props.push({ key, computed: false, value: { kind: 'id', name: key, defaultValue } });
        }
        if (!match('punc', ',')) {
          expect('punc', '}');
          break;
        }
      }
      return { kind: 'object', props, rest };
    }

    const idTok = expect('id');
    assertAllowedIdentifier(idTok.value);
    let defaultValue: ExprNode | undefined;
    if (allowDefault && match('op', '=')) {
      defaultValue = parseAssignment();
    }
    return { kind: 'id', name: idTok.value, defaultValue };
  }

  function parseParamList(): ParamNode[] {
    const params: ParamNode[] = [];
    if (!match('punc', ')')) {
      do {
        if (peek().type === 'punc' && peek().value === ')') break;
        const isRest = match('op', '...');
        const pattern = parsePattern(!isRest);
        params.push({ pattern, isRest });
        if (isRest) {
          match('punc', ',');
          break;
        }
      } while (match('punc', ','));
      expect('punc', ')');
    }
    return params;
  }

  function parseBlockBody(): StmtNode[] {
    expect('punc', '{');
    const stmts: StmtNode[] = [];
    while (!match('punc', '}')) {
      if (peek().type === 'eof') throw new Error('代码块未闭合');
      stmts.push(parseStatement());
    }
    return stmts;
  }

  function parseVariableDecl(declKind: 'const' | 'let' | 'var', consumeSemi = true): Extract<StmtNode, { kind: 'var' }> {
    const declarations: Array<{ pattern: PatternNode; init?: ExprNode }> = [];
    do {
      const pattern = parsePattern(false);
      let init: ExprNode | undefined;
      if (match('op', '=')) {
        init = parseAssignment();
      }
      declarations.push({ pattern, init });
    } while (match('punc', ','));
    if (consumeSemi) consumeOptionalSemicolon();
    return { kind: 'var', declKind, declarations };
  }

  function parseForHeaderTarget(): { declKind?: 'const' | 'let' | 'var'; pattern: PatternNode; isInOrOf: 'of' | 'in' } | null {
    const saved = pos;
    try {
      let declKind: 'const' | 'let' | 'var' | undefined;
      if (peek().type === 'id' && (peek().value === 'const' || peek().value === 'let' || peek().value === 'var')) {
        declKind = next().value as 'const' | 'let' | 'var';
      }
      const pattern = parsePattern(false);
      if (peek().type === 'id' && peek().value === 'of') {
        next();
        return { declKind, pattern, isInOrOf: 'of' };
      }
      if (peek().type === 'id' && peek().value === 'in') {
        next();
        return { declKind, pattern, isInOrOf: 'in' };
      }
    } catch {
      // fallback to classic for(;;)
    }
    pos = saved;
    return null;
  }

  function parseStatement(): StmtNode {
    if (match('punc', ';')) return { kind: 'empty' };
    if (peek().type === 'punc' && peek().value === '{') {
      return { kind: 'block', body: parseBlockBody() };
    }

    const t = peek();
    if (t.type === 'id') {
      if (t.value === 'const' || t.value === 'let' || t.value === 'var') {
        next();
        return parseVariableDecl(t.value as 'const' | 'let' | 'var', true);
      }
      if (t.value === 'function') {
        next();
        const name = expect('id').value;
        assertAllowedIdentifier(name);
        expect('punc', '(');
        const params = parseParamList();
        const body = parseBlockBody();
        return { kind: 'fn_decl', name, params, body };
      }
      if (t.value === 'return') {
        next();
        if (match('punc', ';') || peek().type === 'eof' || (peek().type === 'punc' && peek().value === '}')) {
          return { kind: 'return' };
        }
        const expr = parseExpression();
        consumeOptionalSemicolon();
        return { kind: 'return', expr };
      }
      if (t.value === 'break') {
        next();
        consumeOptionalSemicolon();
        return { kind: 'break' };
      }
      if (t.value === 'continue') {
        next();
        consumeOptionalSemicolon();
        return { kind: 'continue' };
      }
      if (t.value === 'throw') {
        next();
        const expr = parseExpression();
        consumeOptionalSemicolon();
        return { kind: 'throw', expr };
      }
      if (t.value === 'if') {
        next();
        expect('punc', '(');
        const test = parseExpression();
        expect('punc', ')');
        const consequent = parseStatement();
        let alternate: StmtNode | undefined;
        if (peek().type === 'id' && peek().value === 'else') {
          next();
          alternate = parseStatement();
        }
        return { kind: 'if', test, consequent, alternate };
      }
      if (t.value === 'while') {
        next();
        expect('punc', '(');
        const test = parseExpression();
        expect('punc', ')');
        const body = parseStatement();
        return { kind: 'while', test, body };
      }
      if (t.value === 'do') {
        next();
        const body = parseStatement();
        expect('id', 'while');
        expect('punc', '(');
        const test = parseExpression();
        expect('punc', ')');
        consumeOptionalSemicolon();
        return { kind: 'do_while', body, test };
      }
      if (t.value === 'for') {
        next();
        expect('punc', '(');
        const iterHeader = parseForHeaderTarget();
        if (iterHeader) {
          const rhs = parseExpression();
          expect('punc', ')');
          const body = parseStatement();
          if (iterHeader.isInOrOf === 'of') {
            return {
              kind: 'for_of',
              declKind: iterHeader.declKind,
              pattern: iterHeader.pattern,
              iterable: rhs,
              body,
            };
          }
          return {
            kind: 'for_in',
            declKind: iterHeader.declKind,
            pattern: iterHeader.pattern,
            object: rhs,
            body,
          };
        }

        let init: StmtNode | ExprNode | undefined;
        if (!match('punc', ';')) {
          if (peek().type === 'id' && (peek().value === 'const' || peek().value === 'let' || peek().value === 'var')) {
            const dk = next().value as 'const' | 'let' | 'var';
            init = parseVariableDecl(dk, false);
          } else {
            init = parseExpression();
          }
          expect('punc', ';');
        }
        let test: ExprNode | undefined;
        if (!match('punc', ';')) {
          test = parseExpression();
          expect('punc', ';');
        }
        let update: ExprNode | undefined;
        if (!match('punc', ')')) {
          update = parseExpression();
          expect('punc', ')');
        }
        const body = parseStatement();
        return { kind: 'for', init, test, update, body };
      }
      if (t.value === 'switch') {
        next();
        expect('punc', '(');
        const discriminant = parseExpression();
        expect('punc', ')');
        expect('punc', '{');
        const cases: Array<{ test?: ExprNode; consequent: StmtNode[] }> = [];
        while (!match('punc', '}')) {
          if (peek().type === 'eof') throw new Error('switch 语句未闭合');
          let caseTest: ExprNode | undefined;
          if (peek().type === 'id' && peek().value === 'case') {
            next();
            caseTest = parseExpression();
            expect('op', ':');
          } else if (peek().type === 'id' && peek().value === 'default') {
            next();
            expect('op', ':');
          } else {
            throw new Error(`switch 期望 case 或 default，但遇到 "${peek().value}"`);
          }
          const consequent: StmtNode[] = [];
          while (
            peek().type !== 'eof' &&
            !(peek().type === 'punc' && peek().value === '}') &&
            !(peek().type === 'id' && (peek().value === 'case' || peek().value === 'default'))
          ) {
            consequent.push(parseStatement());
          }
          cases.push({ test: caseTest, consequent });
        }
        return { kind: 'switch', discriminant, cases };
      }
      if (t.value === 'try') {
        next();
        const block = parseBlockBody();
        let catchParam: PatternNode | undefined;
        let catchBlock: StmtNode[] | undefined;
        let finallyBlock: StmtNode[] | undefined;
        if (peek().type === 'id' && peek().value === 'catch') {
          next();
          if (match('punc', '(')) {
            catchParam = parsePattern(false);
            expect('punc', ')');
          }
          catchBlock = parseBlockBody();
        }
        if (peek().type === 'id' && peek().value === 'finally') {
          next();
          finallyBlock = parseBlockBody();
        }
        if (!catchBlock && !finallyBlock) {
          throw new Error('try 语句必须包含 catch 或 finally');
        }
        return { kind: 'try', block, catchParam, catchBlock, finallyBlock };
      }
    }

    const expr = parseExpression();
    consumeOptionalSemicolon();
    return { kind: 'expr', expr };
  }

  function parseExpression(): ExprNode {
    const first = parseAssignment();
    if (!match('punc', ',')) return first;
    const exprs = [first];
    do {
      exprs.push(parseAssignment());
    } while (match('punc', ','));
    return { kind: 'seq', exprs };
  }

  const ASSIGN_OPS = new Set([
    '=', '+=', '-=', '*=', '/=', '%=', '**=', '&&=', '||=', '??=', '<<=', '>>=', '>>>=', '&=', '|=', '^=',
  ]);

  function tryParseArrowFunction(): ExprNode | null {
    const saved = pos;
    // 1. Single identifier arrow: id => ...
    if (peek().type === 'id' && !KEYWORDS.has(peek().value) && peek(1).type === 'op' && peek(1).value === '=>') {
      const paramName = next().value;
      assertAllowedIdentifier(paramName);
      next(); // =>
      if (peek().type === 'punc' && peek().value === '{') {
        return { kind: 'fn', params: [{ pattern: { kind: 'id', name: paramName }, isRest: false }], body: parseBlockBody(), isBlock: true };
      }
      return { kind: 'fn', params: [{ pattern: { kind: 'id', name: paramName }, isRest: false }], body: parseAssignment(), isBlock: false };
    }

    // 2. Parenthesized param list arrow: (a, b = 1, ...rest) => ...
    if (peek().type === 'punc' && peek().value === '(') {
      try {
        next();
        const params = parseParamList();
        if (peek().type === 'op' && peek().value === '=>') {
          next();
          if (peek().type === 'punc' && peek().value === '{') {
            return { kind: 'fn', params, body: parseBlockBody(), isBlock: true };
          }
          return { kind: 'fn', params, body: parseAssignment(), isBlock: false };
        }
      } catch {
        // Not a valid arrow param list; backtrack
      }
    }

    pos = saved;
    return null;
  }

  function exprToAssignPattern(node: ExprNode): PatternNode {
    if (node.kind === 'id') {
      assertAllowedIdentifier(node.name);
      return { kind: 'id', name: node.name };
    }
    if (node.kind === 'array') {
      const elements: Array<PatternNode | null> = [];
      let rest: string | undefined;
      for (let i = 0; i < node.elements.length; i += 1) {
        const el = node.elements[i];
        if (!el) {
          elements.push(null);
          continue;
        }
        if (el.spread) {
          if (i !== node.elements.length - 1 || el.expr.kind !== 'id') {
            throw new Error('数组解构赋值仅支持末尾标识符 ...rest');
          }
          assertAllowedIdentifier(el.expr.name);
          rest = el.expr.name;
          break;
        }
        if (el.expr.kind === 'assign' && el.expr.op === '=') {
          const inner = exprToAssignPattern(el.expr.left);
          if (inner.kind !== 'id') {
            throw new Error('数组解构默认值左值必须为标识符');
          }
          elements.push({ ...inner, defaultValue: el.expr.right });
        } else {
          elements.push(exprToAssignPattern(el.expr));
        }
      }
      return { kind: 'array', elements, rest };
    }
    if (node.kind === 'object') {
      const props: Array<{ key: string | ExprNode; computed: boolean; value: PatternNode; defaultValue?: ExprNode }> = [];
      let rest: string | undefined;
      for (let i = 0; i < node.properties.length; i += 1) {
        const p = node.properties[i];
        if (p.spread) {
          if (i !== node.properties.length - 1 || p.expr.kind !== 'id') {
            throw new Error('对象解构赋值仅支持末尾标识符 ...rest');
          }
          assertAllowedIdentifier(p.expr.name);
          rest = p.expr.name;
          break;
        }
        if (typeof p.key === 'string') {
          assertAllowedIdentifier(p.key, '属性');
        }
        props.push({
          key: p.key,
          computed: p.computed,
          value: exprToAssignPattern(p.value),
        });
      }
      return { kind: 'object', props, rest };
    }
    throw new Error('无效的解构赋值左值');
  }

  function parseAssignment(): ExprNode {
    const arrow = tryParseArrowFunction();
    if (arrow) return arrow;

    const left = parseConditional();
    if (peek().type === 'op' && ASSIGN_OPS.has(peek().value)) {
      const op = next().value;
      if (op === '=' && (left.kind === 'array' || left.kind === 'object')) {
        const pattern = exprToAssignPattern(left);
        const right = parseAssignment();
        return { kind: 'assign_pattern', pattern, right };
      }
      if (left.kind !== 'id' && left.kind !== 'member') {
        throw new Error('无效的赋值左值');
      }
      const right = parseAssignment();
      return { kind: 'assign', op, left, right };
    }
    return left;
  }

  function parseConditional(): ExprNode {
    const test = parseNullishOr();
    if (match('op', '?')) {
      const consequent = parseAssignment();
      expect('op', ':');
      const alternate = parseAssignment();
      return { kind: 'cond', test, consequent, alternate };
    }
    return test;
  }

  function parseNullishOr(): ExprNode {
    let left = parseAnd();
    while (peek().type === 'op' && (peek().value === '||' || peek().value === '??')) {
      const op = next().value as '||' | '??';
      const right = parseAnd();
      left = { kind: 'logical', op, left, right };
    }
    return left;
  }

  function parseAnd(): ExprNode {
    let left = parseBitOr();
    while (match('op', '&&')) {
      const right = parseBitOr();
      left = { kind: 'logical', op: '&&', left, right };
    }
    return left;
  }

  function parseBitOr(): ExprNode {
    let left = parseBitXor();
    while (match('op', '|')) {
      left = { kind: 'binary', op: '|', left, right: parseBitXor() };
    }
    return left;
  }

  function parseBitXor(): ExprNode {
    let left = parseBitAnd();
    while (match('op', '^')) {
      left = { kind: 'binary', op: '^', left, right: parseBitAnd() };
    }
    return left;
  }

  function parseBitAnd(): ExprNode {
    let left = parseEquality();
    while (match('op', '&')) {
      left = { kind: 'binary', op: '&', left, right: parseEquality() };
    }
    return left;
  }

  function parseEquality(): ExprNode {
    let left = parseRelational();
    while (
      peek().type === 'op' &&
      (peek().value === '===' || peek().value === '!==' || peek().value === '==' || peek().value === '!=')
    ) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseRelational() };
    }
    return left;
  }

  function parseRelational(): ExprNode {
    let left = parseShift();
    while (
      (peek().type === 'op' && (peek().value === '<' || peek().value === '<=' || peek().value === '>' || peek().value === '>=')) ||
      (peek().type === 'id' && (peek().value === 'in' || peek().value === 'instanceof'))
    ) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseShift() };
    }
    return left;
  }

  function parseShift(): ExprNode {
    let left = parseAdditive();
    while (peek().type === 'op' && (peek().value === '<<' || peek().value === '>>' || peek().value === '>>>')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseAdditive() };
    }
    return left;
  }

  function parseAdditive(): ExprNode {
    let left = parseMultiplicative();
    while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseMultiplicative() };
    }
    return left;
  }

  function parseMultiplicative(): ExprNode {
    let left = parsePower();
    while (peek().type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parsePower() };
    }
    return left;
  }

  function parsePower(): ExprNode {
    const left = parseUnary();
    if (match('op', '**')) {
      return { kind: 'binary', op: '**', left, right: parsePower() };
    }
    return left;
  }

  function parseUnary(): ExprNode {
    if (peek().type === 'op' && (peek().value === '!' || peek().value === '~' || peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      return { kind: 'unary', op, arg: parseUnary() };
    }
    if (peek().type === 'op' && (peek().value === '++' || peek().value === '--')) {
      const op = next().value as '++' | '--';
      return { kind: 'update', op, prefix: true, arg: parseUnary() };
    }
    if (peek().type === 'id' && (peek().value === 'typeof' || peek().value === 'void' || peek().value === 'delete')) {
      const op = next().value;
      return { kind: 'unary', op, arg: parseUnary() };
    }
    if (peek().type === 'id' && peek().value === 'new') {
      next();
      const callee = parseMemberOnly();
      const args: Array<{ expr: ExprNode; spread: boolean }> = [];
      if (match('punc', '(')) {
        if (!match('punc', ')')) {
          do {
            if (peek().type === 'punc' && peek().value === ')') break;
            const spread = match('op', '...');
            args.push({ expr: parseAssignment(), spread });
          } while (match('punc', ','));
          expect('punc', ')');
        }
      }
      return parsePostfixChain({ kind: 'new', callee, args });
    }
    return parseUpdatePostfix();
  }

  function parseUpdatePostfix(): ExprNode {
    const expr = parsePostfix();
    if (peek().type === 'op' && (peek().value === '++' || peek().value === '--')) {
      const op = next().value as '++' | '--';
      return { kind: 'update', op, prefix: false, arg: expr };
    }
    return expr;
  }

  function parseMemberOnly(): ExprNode {
    let current = parsePrimary();
    while (true) {
      if (match('punc', '.')) {
        const prop = expect('id').value;
        assertAllowedIdentifier(prop, '属性');
        current = { kind: 'member', object: current, property: prop, computed: false, optional: false };
        continue;
      }
      if (match('punc', '[')) {
        const idx = parseExpression();
        expect('punc', ']');
        current = { kind: 'member', object: current, property: idx, computed: true, optional: false };
        continue;
      }
      break;
    }
    return current;
  }

  function parseCallArgs(): Array<{ expr: ExprNode; spread: boolean }> {
    const args: Array<{ expr: ExprNode; spread: boolean }> = [];
    if (!match('punc', ')')) {
      do {
        if (peek().type === 'punc' && peek().value === ')') break;
        const spread = match('op', '...');
        args.push({ expr: parseAssignment(), spread });
      } while (match('punc', ','));
      expect('punc', ')');
    }
    return args;
  }

  function parsePostfix(): ExprNode {
    return parsePostfixChain(parsePrimary());
  }

  function parsePostfixChain(initial: ExprNode): ExprNode {
    let current = initial;
    while (true) {
      if (match('op', '?.')) {
        if (match('punc', '[')) {
          const idx = parseExpression();
          expect('punc', ']');
          current = { kind: 'member', object: current, property: idx, computed: true, optional: true };
        } else if (match('punc', '(')) {
          current = { kind: 'call', callee: current, args: parseCallArgs(), optional: true };
        } else {
          const prop = expect('id').value;
          assertAllowedIdentifier(prop, '属性');
          current = { kind: 'member', object: current, property: prop, computed: false, optional: true };
        }
        continue;
      }
      if (match('punc', '.')) {
        const prop = expect('id').value;
        assertAllowedIdentifier(prop, '属性');
        current = { kind: 'member', object: current, property: prop, computed: false, optional: false };
        continue;
      }
      if (match('punc', '[')) {
        const idx = parseExpression();
        expect('punc', ']');
        current = { kind: 'member', object: current, property: idx, computed: true, optional: false };
        continue;
      }
      if (match('punc', '(')) {
        current = { kind: 'call', callee: current, args: parseCallArgs(), optional: false };
        continue;
      }
      break;
    }
    return current;
  }

  function parsePrimary(): ExprNode {
    const t = peek();
    if (t.type === 'num') {
      next();
      return { kind: 'lit', value: Number(t.value) };
    }
    if (t.type === 'str') {
      next();
      return { kind: 'lit', value: t.value };
    }
    if (t.type === 'regex') {
      next();
      return { kind: 'regex', pattern: t.value, flags: t.flags ?? '' };
    }
    if (t.type === 'tpl_full') {
      next();
      return { kind: 'lit', value: t.value };
    }
    if (t.type === 'tpl_head') {
      next();
      const quasis = [t.value];
      const exprs: ExprNode[] = [];
      while (true) {
        exprs.push(parseExpression());
        const seg = peek();
        if (seg.type === 'tpl_mid') {
          next();
          quasis.push(seg.value);
          continue;
        }
        if (seg.type === 'tpl_tail') {
          next();
          quasis.push(seg.value);
          break;
        }
        throw new Error(`模板字符串语法异常: 遇到 "${seg.value || seg.type}"`);
      }
      return { kind: 'template', quasis, exprs };
    }
    if (t.type === 'id') {
      if (t.value === 'function') {
        next();
        let fnName: string | undefined;
        if (peek().type === 'id') {
          fnName = next().value;
          assertAllowedIdentifier(fnName);
        }
        expect('punc', '(');
        const params = parseParamList();
        const body = parseBlockBody();
        return { kind: 'fn', name: fnName, params, body, isBlock: true };
      }
      next();
      if (t.value === 'true') return { kind: 'lit', value: true };
      if (t.value === 'false') return { kind: 'lit', value: false };
      if (t.value === 'null') return { kind: 'lit', value: null };
      if (t.value === 'undefined') return { kind: 'lit', value: undefined };
      assertAllowedIdentifier(t.value);
      return { kind: 'id', name: t.value };
    }
    if (match('punc', '(')) {
      const inner = parseExpression();
      expect('punc', ')');
      return inner;
    }
    if (match('punc', '[')) {
      const elements: Array<{ expr: ExprNode; spread: boolean } | null> = [];
      while (!match('punc', ']')) {
        if (peek().type === 'eof') throw new Error('数组字面量未闭合');
        if (match('punc', ',')) {
          elements.push(null);
          continue;
        }
        const spread = match('op', '...');
        elements.push({ expr: parseAssignment(), spread });
        if (!match('punc', ',')) {
          expect('punc', ']');
          break;
        }
      }
      return { kind: 'array', elements };
    }
    if (match('punc', '{')) {
      const properties: Extract<ExprNode, { kind: 'object' }>['properties'] = [];
      while (!match('punc', '}')) {
        if (peek().type === 'eof') throw new Error('对象字面量未闭合');
        if (match('op', '...')) {
          properties.push({ spread: true, expr: parseAssignment() });
          if (!match('punc', ',')) {
            expect('punc', '}');
            break;
          }
          continue;
        }
        let computed = false;
        let key: string | ExprNode;
        if (match('punc', '[')) {
          computed = true;
          key = parseAssignment();
          expect('punc', ']');
        } else {
          const keyTok = peek();
          if (keyTok.type === 'id' || keyTok.type === 'str' || keyTok.type === 'num') {
            key = next().value;
            assertAllowedIdentifier(key, '键名');
          } else {
            throw new Error(`对象键名语法无效: "${keyTok.value || keyTok.type}"`);
          }
        }
        if (match('punc', '(')) {
          const params = parseParamList();
          const body = parseBlockBody();
          properties.push({
            spread: false,
            key,
            computed,
            value: { kind: 'fn', params, body, isBlock: true },
          });
        } else if (match('op', ':')) {
          properties.push({ spread: false, key, computed, value: parseAssignment() });
        } else {
          if (computed || typeof key !== 'string') {
            throw new Error('对象字面量缩写必须为有效标识符');
          }
          properties.push({
            spread: false,
            key,
            computed: false,
            value: { kind: 'id', name: key },
          });
        }
        if (!match('punc', ',')) {
          expect('punc', '}');
          break;
        }
      }
      return { kind: 'object', properties };
    }
    throw new Error(`意外的语法单元: "${t.value || t.type}"`);
  }

  const stmts: StmtNode[] = [];
  while (peek().type !== 'eof') {
    stmts.push(parseStatement());
  }
  return stmts;
}

// ============================================================================
// 词法作用域与安全执行引擎
// ============================================================================

interface ScopeBinding {
  value: unknown;
  constant: boolean;
}

class LexicalScope {
  private readonly bindings = new Map<string, ScopeBinding>();
  private readonly parent: LexicalScope | null;

  constructor(parent: LexicalScope | null = null) {
    this.parent = parent;
  }

  declare(name: string, value: unknown, constant: boolean): void {
    this.bindings.set(name, { value, constant });
  }

  hasOwn(name: string): boolean {
    return this.bindings.has(name);
  }

  get(name: string): { found: true; value: unknown } | { found: false } {
    if (this.bindings.has(name)) {
      return { found: true, value: this.bindings.get(name)!.value };
    }
    if (this.parent) {
      return this.parent.get(name);
    }
    return { found: false };
  }

  set(name: string, value: unknown): boolean {
    if (this.bindings.has(name)) {
      const b = this.bindings.get(name)!;
      if (b.constant) {
        throw new Error(`禁止修改 const 常量 "${name}"`);
      }
      b.value = value;
      return true;
    }
    if (this.parent) {
      return this.parent.set(name, value);
    }
    return false;
  }
}

type StmtCompletion =
  | { type: 'normal'; value: unknown }
  | { type: 'return'; value: unknown }
  | { type: 'break' }
  | { type: 'continue' };

const SAFE_CONSTRUCTORS: Readonly<Record<string, unknown>> = Object.freeze({
  Array,
  Object,
  Map,
  Set,
  Date,
  Number,
  String,
  Boolean,
  Error,
  TypeError,
  RangeError,
  RegExp,
});

function toAddPrimitive(val: unknown): string | number {
  if (typeof val === 'string' || typeof val === 'number') return val;
  if (typeof val === 'boolean' || val === null || val === undefined) return Number(val);
  if (val instanceof Date) return val.toString();
  return String(val);
}

function addJsOperands(left: unknown, right: unknown): number | string {
  const lp = toAddPrimitive(left);
  const rp = toAddPrimitive(right);
  if (typeof lp === 'string' || typeof rp === 'string') {
    const combined = `${String(lp)}${String(rp)}`;
    assertSafeStringLength(combined.length);
    return combined;
  }
  return lp + rp;
}

function compareOrderedOperands(
  left: unknown,
  right: unknown,
  op: '<' | '<=' | '>' | '>=',
): boolean {
  if (typeof left === 'string' && typeof right === 'string') {
    if (op === '<') return left < right;
    if (op === '<=') return left <= right;
    if (op === '>') return left > right;
    return left >= right;
  }
  const ln = Number(left);
  const rn = Number(right);
  if (op === '<') return ln < rn;
  if (op === '<=') return ln <= rn;
  if (op === '>') return ln > rn;
  return ln >= rn;
}

function formatLogArg(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === undefined) return 'undefined';
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export interface SafeScriptExecutionResult {
  value: unknown;
  logs: string[];
}

const HOST_READONLY_OBJECTS = new Set<unknown>([
  Math,
  JSON,
  Object,
  Array,
  Function,
  Object.prototype,
  Array.prototype,
  Function.prototype,
  String.prototype,
  Number.prototype,
  Boolean.prototype,
  Date.prototype,
  RegExp.prototype,
  Map.prototype,
  Set.prototype,
  Error.prototype,
  TypeError.prototype,
  RangeError.prototype,
  ...(typeof Intl !== 'undefined'
    ? [
        Intl,
        Intl.NumberFormat,
        Intl.NumberFormat?.prototype,
        Intl.DateTimeFormat,
        Intl.DateTimeFormat?.prototype,
      ]
    : []),
  ...(typeof globalThis !== 'undefined' ? [globalThis] : []),
]);

function assertSafeArrayLength(len: number): void {
  if (!Number.isFinite(len) || len < 0 || len > MAX_SAFE_ARRAY_LENGTH) {
    throw new Error('安全拦截: 数组分配长度超出沙箱安全上限');
  }
}

function assertSafeStringLength(len: number): void {
  if (!Number.isFinite(len) || len > MAX_SAFE_STRING_LENGTH) {
    throw new Error('安全拦截: 字符串长度超过沙箱安全上限');
  }
}

export function evaluateSafeScript(code: string, signal?: AbortSignal): SafeScriptExecutionResult {
  if (typeof code !== 'string' || !code.trim()) {
    throw new Error('表达式不能为空');
  }
  if (code.length > MAX_SAFE_SCRIPT_LENGTH) {
    throw new Error(`代码长度超过 ${MAX_SAFE_SCRIPT_LENGTH} 字符上限`);
  }

  const tokens = tokenizeSafeScript(code);
  const program = parseSafeScript(tokens);
  const logs: string[] = [];
  const sandboxMutableObjects = new WeakSet<object>();

  const markSandboxMutable = <T,>(val: T): T => {
    if (val !== null && typeof val === 'object' && !HOST_READONLY_OBJECTS.has(val) && !Object.isFrozen(val)) {
      sandboxMutableObjects.add(val as object);
    }
    return val;
  };

  const markFreshSandboxValue = (val: unknown, depth = 0): void => {
    if (depth > 8 || val === null || typeof val !== 'object') return;
    if (HOST_READONLY_OBJECTS.has(val) || Object.isFrozen(val)) return;
    if (sandboxMutableObjects.has(val as object)) return;
    sandboxMutableObjects.add(val as object);
    if (Array.isArray(val)) {
      const limit = Math.min(val.length, 256);
      for (let i = 0; i < limit; i += 1) {
        markFreshSandboxValue(val[i], depth + 1);
      }
    } else if (
      Object.getPrototypeOf(val) === Object.prototype ||
      Object.getPrototypeOf(val) === null
    ) {
      for (const k of Object.keys(val as Record<string, unknown>)) {
        if (!BLOCKED_SANDBOX_PROPS.has(k)) {
          markFreshSandboxValue((val as Record<string, unknown>)[k], depth + 1);
        }
      }
    }
  };

  const sanitizeParsedJson = (val: unknown, depth = 0): unknown => {
    if (val === null || typeof val !== 'object') return val;
    if (depth > 32) return val;
    if (Array.isArray(val)) {
      sandboxMutableObjects.add(val);
      for (let i = 0; i < val.length; i += 1) {
        val[i] = sanitizeParsedJson(val[i], depth + 1);
      }
      return val;
    }
    const clean: Record<string, unknown> = {};
    sandboxMutableObjects.add(clean);
    for (const k of Object.keys(val as Record<string, unknown>)) {
      if (BLOCKED_SANDBOX_PROPS.has(k)) continue;
      Object.defineProperty(clean, k, {
        value: sanitizeParsedJson((val as Record<string, unknown>)[k], depth + 1),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return clean;
  };

  const assertMutableSandboxTarget = (target: unknown): Record<string, unknown> => {
    if (
      target === null ||
      typeof target !== 'object' ||
      HOST_READONLY_OBJECTS.has(target) ||
      !sandboxMutableObjects.has(target as object)
    ) {
      throw new Error('安全拦截: 禁止修改沙箱外部或内置只读对象属性');
    }
    return target as Record<string, unknown>;
  };

  const pushLog = (prefix: string, args: unknown[]) => {
    if (logs.length >= MAX_LOGS_COUNT) return;
    const line = args.map(formatLogArg).join(' ');
    logs.push(prefix ? `${prefix}${line}` : line);
  };

  const safeConsole = Object.freeze({
    log: (...args: unknown[]) => pushLog('', args),
    info: (...args: unknown[]) => pushLog('', args),
    warn: (...args: unknown[]) => pushLog('[warn] ', args),
    error: (...args: unknown[]) => pushLog('[error] ', args),
  });

  const safeArrayGlobal = Object.assign(
    (...args: unknown[]) => {
      if (args.length === 1 && typeof args[0] === 'number') {
        assertSafeArrayLength(args[0]);
      } else {
        assertSafeArrayLength(args.length);
      }
      return markSandboxMutable(new Array(...(args as [])));
    },
    {
      isArray: Array.isArray,
      from: (iterableOrArrayLike: unknown, mapFn?: (v: unknown, k: number) => unknown) => {
        if (iterableOrArrayLike != null && typeof (iterableOrArrayLike as { length?: unknown }).length === 'number') {
          assertSafeArrayLength(Number((iterableOrArrayLike as { length: unknown }).length));
        }
        const arr = mapFn
          ? Array.from(iterableOrArrayLike as ArrayLike<unknown>, mapFn)
          : Array.from(iterableOrArrayLike as Iterable<unknown>);
        assertSafeArrayLength(arr.length);
        return markSandboxMutable(arr);
      },
      of: (...items: unknown[]) => {
        assertSafeArrayLength(items.length);
        return markSandboxMutable(Array.of(...items));
      },
    },
  );
  Object.freeze(safeArrayGlobal);

  const safeObjectGlobal = Object.freeze({
    keys: (target: object) => markSandboxMutable(Object.keys(target)),
    values: (target: object) => markSandboxMutable(Object.values(target)),
    entries: (target: object) => {
      const pairs = Object.entries(target);
      for (const pair of pairs) {
        markSandboxMutable(pair);
      }
      return markSandboxMutable(pairs);
    },
    fromEntries: (entries: Iterable<readonly [PropertyKey, unknown]>) => {
      const out: Record<string, unknown> = {};
      sandboxMutableObjects.add(out);
      for (const entry of entries) {
        if (!entry || (typeof entry !== 'object' && typeof entry !== 'function')) {
          throw new TypeError('Iterator value is not an entry object');
        }
        const key = String((entry as readonly [PropertyKey, unknown])[0]);
        if (BLOCKED_SANDBOX_PROPS.has(key)) {
          throw new Error(`安全拦截: 禁止创建受限属性 ${key}`);
        }
        Object.defineProperty(out, key, {
          value: (entry as readonly [PropertyKey, unknown])[1],
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      return out;
    },
    assign: (target: unknown, ...sources: unknown[]) => {
      const dst = assertMutableSandboxTarget(target);
      for (const src of sources) {
        if (src == null || typeof src !== 'object') continue;
        for (const k of Object.keys(src as Record<string, unknown>)) {
          if (BLOCKED_SANDBOX_PROPS.has(k)) continue;
          Object.defineProperty(dst, k, {
            value: (src as Record<string, unknown>)[k],
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
      return dst;
    },
    hasOwn: Object.hasOwn,
  });

  const safeJsonGlobal = Object.freeze({
    parse: (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) => {
      const parsed = reviver ? JSON.parse(text, reviver) : JSON.parse(text);
      return sanitizeParsedJson(parsed);
    },
    stringify: JSON.stringify,
  });

  const safeIntl = typeof Intl !== 'undefined'
    ? Object.freeze({
        NumberFormat: Intl.NumberFormat,
        DateTimeFormat: Intl.DateTimeFormat,
      })
    : undefined;

  const SAFE_GLOBALS: Readonly<Record<string, unknown>> = Object.freeze({
    Math,
    Number,
    String,
    Boolean,
    JSON: safeJsonGlobal,
    Array: safeArrayGlobal,
    Object: safeObjectGlobal,
    ...(safeIntl ? { Intl: safeIntl } : {}),
    Map,
    Set,
    Date,
    Error,
    TypeError,
    RangeError,
    RegExp,
    parseInt: Number.parseInt,
    parseFloat: Number.parseFloat,
    isNaN: Number.isNaN,
    isFinite: Number.isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Infinity,
    NaN,
    console: safeConsole,
  });

  HOST_READONLY_OBJECTS.add(SAFE_GLOBALS);
  HOST_READONLY_OBJECTS.add(safeArrayGlobal);
  HOST_READONLY_OBJECTS.add(safeObjectGlobal);
  HOST_READONLY_OBJECTS.add(safeJsonGlobal);
  HOST_READONLY_OBJECTS.add(safeConsole);
  if (safeIntl) HOST_READONLY_OBJECTS.add(safeIntl);

  let steps = 0;
  let callDepth = 0;

  const bump = () => {
    steps += 1;
    if (steps > MAX_SAFE_AST_STEPS) {
      throw new Error('沙箱计算步数超过安全上限');
    }
    if (signal?.aborted) {
      throw new Error('沙箱计算已中止');
    }
  };

  function resolveMemberKey(prop: string | ExprNode, computed: boolean, scope: LexicalScope): string {
    const keyStr = computed ? String(evalExpr(prop as ExprNode, scope)) : (prop as string);
    if (BLOCKED_SANDBOX_PROPS.has(keyStr)) {
      throw new Error(`安全拦截: 禁止访问属性 ${keyStr}`);
    }
    return keyStr;
  }

  function assertSafeCallable(target: unknown): (...args: unknown[]) => unknown {
    if (typeof target !== 'function') {
      throw new Error('目标不可调用或不在沙箱安全白名单内');
    }
    if (BLOCKED_SANDBOX_PROPS.has(target.name)) {
      throw new Error('安全拦截: 禁止调用受限内置函数');
    }
    return target as (...args: unknown[]) => unknown;
  }

  function bindPattern(
    scope: LexicalScope,
    pattern: PatternNode,
    value: unknown,
    constant: boolean,
    mode: 'declare' | 'assign',
  ): void {
    if (pattern.kind === 'id') {
      assertAllowedIdentifier(pattern.name);
      const finalVal =
        value === undefined && pattern.defaultValue ? evalExpr(pattern.defaultValue, scope) : value;
      if (mode === 'declare') {
        scope.declare(pattern.name, finalVal, constant);
      } else if (!scope.set(pattern.name, finalVal)) {
        throw new Error(`未定义标识符: "${pattern.name}"`);
      }
      return;
    }

    if (pattern.kind === 'array') {
      if (value == null || typeof (value as Iterable<unknown>)[Symbol.iterator] !== 'function') {
        throw new Error('无法对非可迭代对象进行数组解构');
      }
      const items = Array.from(value as Iterable<unknown>);
      for (let i = 0; i < pattern.elements.length; i += 1) {
        const el = pattern.elements[i];
        if (!el) continue;
        bindPattern(scope, el, items[i], constant, mode);
      }
      if (pattern.rest) {
        assertAllowedIdentifier(pattern.rest);
        const restVal = markSandboxMutable(items.slice(pattern.elements.length));
        if (mode === 'declare') {
          scope.declare(pattern.rest, restVal, constant);
        } else if (!scope.set(pattern.rest, restVal)) {
          throw new Error(`未定义标识符: "${pattern.rest}"`);
        }
      }
      return;
    }

    if (value == null || (typeof value !== 'object' && typeof value !== 'function')) {
      throw new Error('无法对 null/undefined 或原始值进行对象解构');
    }
    const rec = value as Record<string, unknown>;
    const consumedKeys = new Set<string>();
    for (const p of pattern.props) {
      const k = p.computed ? String(evalExpr(p.key as ExprNode, scope)) : (p.key as string);
      if (BLOCKED_SANDBOX_PROPS.has(k)) {
        throw new Error(`安全拦截: 禁止解构属性 ${k}`);
      }
      consumedKeys.add(k);
      const rawPropVal = Object.hasOwn(rec, k) ? rec[k] : undefined;
      const finalPropVal =
        rawPropVal === undefined && p.defaultValue ? evalExpr(p.defaultValue, scope) : rawPropVal;
      bindPattern(scope, p.value, finalPropVal, constant, mode);
    }
    if (pattern.rest) {
      assertAllowedIdentifier(pattern.rest);
      const restObj: Record<string, unknown> = {};
      sandboxMutableObjects.add(restObj);
      for (const k of Object.keys(rec)) {
        if (!consumedKeys.has(k) && !BLOCKED_SANDBOX_PROPS.has(k)) {
          restObj[k] = rec[k];
        }
      }
      if (mode === 'declare') {
        scope.declare(pattern.rest, restObj, constant);
      } else if (!scope.set(pattern.rest, restObj)) {
        throw new Error(`未定义标识符: "${pattern.rest}"`);
      }
    }
  }

  function createCallable(
    params: ParamNode[],
    body: StmtNode[] | ExprNode,
    isBlock: boolean,
    closureScope: LexicalScope,
    selfName?: string,
  ): (...callArgs: unknown[]) => unknown {
    const fn = function (this: unknown, ...callArgs: unknown[]): unknown {
      bump();
      callDepth += 1;
      if (callDepth > MAX_CALL_DEPTH) {
        callDepth -= 1;
        throw new Error('沙箱函数递归调用深度超出上限');
      }
      const fnScope = new LexicalScope(closureScope);
      if (selfName) {
        fnScope.declare(selfName, fn, true);
      }
      try {
        for (let i = 0; i < params.length; i += 1) {
          const p = params[i];
          if (p.isRest) {
            bindPattern(fnScope, p.pattern, callArgs.slice(i), false, 'declare');
            break;
          }
          bindPattern(fnScope, p.pattern, callArgs[i], false, 'declare');
        }
        if (!isBlock) {
          return evalExpr(body as ExprNode, fnScope);
        }
        const stmts = body as StmtNode[];
        hoistFunctions(stmts, fnScope);
        const res = execStmtList(stmts, fnScope);
        return res.type === 'return' ? res.value : undefined;
      } finally {
        callDepth -= 1;
      }
    };
    return fn;
  }

  function hoistFunctions(stmts: StmtNode[], scope: LexicalScope): void {
    for (const s of stmts) {
      if (s.kind === 'fn_decl') {
        const callable = createCallable(s.params, s.body, true, scope, s.name);
        scope.declare(s.name, callable, false);
      }
    }
  }

  function expandArgs(args: Array<{ expr: ExprNode; spread: boolean }>, scope: LexicalScope): unknown[] {
    const out: unknown[] = [];
    for (const item of args) {
      const val = evalExpr(item.expr, scope);
      if (item.spread) {
        if (val == null || typeof (val as Iterable<unknown>)[Symbol.iterator] !== 'function') {
          throw new Error('无法展开非可迭代对象');
        }
        for (const el of val as Iterable<unknown>) out.push(el);
      } else {
        out.push(val);
      }
    }
    return out;
  }

  function applyCompoundOp(op: string, current: unknown, rightVal: unknown): unknown {
    switch (op) {
      case '=':
        return rightVal;
      case '+=': {
        return addJsOperands(current, rightVal);
      }
      case '-=':
        return Number(current) - Number(rightVal);
      case '*=':
        return Number(current) * Number(rightVal);
      case '/=':
        return Number(current) / Number(rightVal);
      case '%=':
        return Number(current) % Number(rightVal);
      case '**=':
        return Number(current) ** Number(rightVal);
      case '<<=':
        return (Number(current) | 0) << (Number(rightVal) & 31);
      case '>>=':
        return (Number(current) | 0) >> (Number(rightVal) & 31);
      case '>>>=':
        return (Number(current) >>> 0) >>> (Number(rightVal) & 31);
      case '&=':
        return Number(current) & Number(rightVal);
      case '|=':
        return Number(current) | Number(rightVal);
      case '^=':
        return Number(current) ^ Number(rightVal);
      default:
        throw new Error(`不支持的赋值运算符: ${op}`);
    }
  }

  function evalExpr(node: ExprNode, scope: LexicalScope): unknown {
    bump();
    switch (node.kind) {
      case 'lit':
        return node.value;
      case 'regex':
        if (node.pattern.length > 256) throw new Error('正则表达式过长');
        return markSandboxMutable(new RegExp(node.pattern, node.flags));
      case 'template': {
        let out = node.quasis[0] ?? '';
        for (let i = 0; i < node.exprs.length; i += 1) {
          out += String(evalExpr(node.exprs[i], scope)) + (node.quasis[i + 1] ?? '');
          assertSafeStringLength(out.length);
        }
        return out;
      }
      case 'id': {
        if (node.name === 'undefined') return undefined;
        const hit = scope.get(node.name);
        if (hit.found) return hit.value;
        if (Object.hasOwn(SAFE_GLOBALS, node.name)) return SAFE_GLOBALS[node.name];
        throw new Error(`未定义或被沙箱禁止访问的标识符: "${node.name}"`);
      }
      case 'array': {
        const arr: unknown[] = [];
        sandboxMutableObjects.add(arr);
        for (const el of node.elements) {
          if (!el) {
            arr.length += 1;
            continue;
          }
          const v = evalExpr(el.expr, scope);
          if (el.spread) {
            if (v == null || typeof (v as Iterable<unknown>)[Symbol.iterator] !== 'function') {
              throw new Error('数组展开仅支持可迭代对象');
            }
            for (const item of v as Iterable<unknown>) {
              arr.push(item);
              assertSafeArrayLength(arr.length);
            }
          } else {
            arr.push(v);
            assertSafeArrayLength(arr.length);
          }
        }
        return arr;
      }
      case 'object': {
        const obj: Record<string, unknown> = {};
        sandboxMutableObjects.add(obj);
        for (const prop of node.properties) {
          if (prop.spread) {
            const src = evalExpr(prop.expr, scope);
            if (src && typeof src === 'object') {
              for (const k of Object.keys(src as Record<string, unknown>)) {
                if (!BLOCKED_SANDBOX_PROPS.has(k)) {
                  obj[k] = (src as Record<string, unknown>)[k];
                }
              }
            }
            continue;
          }
          const keyStr = resolveMemberKey(prop.key, prop.computed, scope);
          obj[keyStr] = evalExpr(prop.value, scope);
        }
        return obj;
      }
      case 'fn':
        return createCallable(node.params, node.body, node.isBlock, scope, node.name);
      case 'member': {
        const target = evalExpr(node.object, scope);
        const keyStr = resolveMemberKey(node.property, node.computed, scope);
        if (target === null || target === undefined) {
          if (node.optional) return undefined;
          throw new Error(`无法读取 null/undefined 的属性 ${keyStr}`);
        }
        return (target as Record<string, unknown>)[keyStr];
      }
      case 'call': {
        if (node.callee.kind === 'member') {
          const parent = evalExpr(node.callee.object, scope);
          const keyStr = resolveMemberKey(node.callee.property, node.callee.computed, scope);
          if (parent === null || parent === undefined) {
            if (node.callee.optional || node.optional) return undefined;
            throw new Error(`无法调用 null/undefined 的方法 ${keyStr}`);
          }
          const fnVal = (parent as Record<string, unknown>)[keyStr];
          if ((fnVal === null || fnVal === undefined) && node.optional) return undefined;
          const callable = assertSafeCallable(fnVal);
          const args = expandArgs(node.args, scope);
          if (typeof parent === 'string') {
            if (keyStr === 'repeat') {
              const count = Number(args[0] ?? 0);
              if (Number.isFinite(count) && count > 0) {
                assertSafeStringLength(parent.length * count);
              }
            } else if (keyStr === 'padStart' || keyStr === 'padEnd') {
              const targetLen = Number(args[0] ?? 0);
              if (Number.isFinite(targetLen)) {
                assertSafeStringLength(targetLen);
              }
            }
          }
          const callRes = callable.apply(parent, args);
          if (typeof callRes === 'string') assertSafeStringLength(callRes.length);
          markFreshSandboxValue(callRes);
          return callRes;
        }
        const fnVal = evalExpr(node.callee, scope);
        if ((fnVal === null || fnVal === undefined) && node.optional) return undefined;
        const callable = assertSafeCallable(fnVal);
        const args = expandArgs(node.args, scope);
        const callRes = callable.apply(undefined, args);
        if (typeof callRes === 'string') assertSafeStringLength(callRes.length);
        markFreshSandboxValue(callRes);
        return callRes;
      }
      case 'new': {
        if (
          node.callee.kind === 'member' &&
          !node.callee.computed &&
          node.callee.object.kind === 'id' &&
          node.callee.object.name === 'Intl' &&
          (node.callee.property === 'NumberFormat' || node.callee.property === 'DateTimeFormat') &&
          safeIntl
        ) {
          const IntlCtor = safeIntl[node.callee.property];
          const args = expandArgs(node.args, scope);
          return markSandboxMutable(new (IntlCtor as new (...ctorArgs: unknown[]) => unknown)(...args));
        }
        if (node.callee.kind !== 'id' || !Object.hasOwn(SAFE_CONSTRUCTORS, node.callee.name)) {
          throw new Error('禁止使用受限或未授权构造器');
        }
        const Ctor = SAFE_CONSTRUCTORS[node.callee.name] as new (...ctorArgs: unknown[]) => unknown;
        const args = expandArgs(node.args, scope);
        if (Ctor === Array) {
          if (args.length === 1 && typeof args[0] === 'number') {
            assertSafeArrayLength(args[0]);
          } else {
            assertSafeArrayLength(args.length);
          }
        }
        if (Ctor === RegExp && typeof args[0] === 'string' && args[0].length > 256) {
          throw new Error('正则表达式过长');
        }
        return markSandboxMutable(new Ctor(...args));
      }
      case 'unary': {
        if (node.op === 'typeof') {
          if (node.arg.kind === 'id') {
            const hit = scope.get(node.arg.name);
            if (!hit.found && !Object.hasOwn(SAFE_GLOBALS, node.arg.name)) {
              return 'undefined';
            }
          }
          return typeof evalExpr(node.arg, scope);
        }
        if (node.op === 'delete') {
          if (node.arg.kind === 'member') {
            const rawTarget = evalExpr(node.arg.object, scope);
            const keyStr = resolveMemberKey(node.arg.property, node.arg.computed, scope);
            if (rawTarget == null) return true;
            const target = assertMutableSandboxTarget(rawTarget);
            return delete target[keyStr];
          }
          return false;
        }
        const val = evalExpr(node.arg, scope);
        if (node.op === '!') return !val;
        if (node.op === '~') return ~Number(val);
        if (node.op === '+') return +Number(val);
        if (node.op === '-') return -Number(val);
        if (node.op === 'void') return undefined;
        throw new Error(`不支持的一元运算符: ${node.op}`);
      }
      case 'update': {
        const delta = node.op === '++' ? 1 : -1;
        if (node.arg.kind === 'id') {
          const hit = scope.get(node.arg.name);
          if (!hit.found) throw new Error(`未定义标识符: "${node.arg.name}"`);
          const prev = Number(hit.value);
          const next = prev + delta;
          scope.set(node.arg.name, next);
          return node.prefix ? next : prev;
        }
        if (node.arg.kind === 'member') {
          const rawTarget = evalExpr(node.arg.object, scope);
          if (rawTarget == null) throw new Error('无法对 null/undefined 属性执行自增/自减');
          const target = assertMutableSandboxTarget(rawTarget);
          const keyStr = resolveMemberKey(node.arg.property, node.arg.computed, scope);
          const prev = Number(target[keyStr]);
          const next = prev + delta;
          target[keyStr] = next;
          return node.prefix ? next : prev;
        }
        throw new Error('无效的 ++/-- 目标');
      }
      case 'logical': {
        const l = evalExpr(node.left, scope);
        if (node.op === '&&') return l ? evalExpr(node.right, scope) : l;
        if (node.op === '||') return l ? l : evalExpr(node.right, scope);
        return l ?? evalExpr(node.right, scope);
      }
      case 'binary': {
        const l = evalExpr(node.left, scope);
        const r = evalExpr(node.right, scope);
        switch (node.op) {
          case '+':
            return addJsOperands(l, r);
          case '-': return Number(l) - Number(r);
          case '*': return Number(l) * Number(r);
          case '/': return Number(l) / Number(r);
          case '%': return Number(l) % Number(r);
          case '**': return Number(l) ** Number(r);
          case '<<': return (Number(l) | 0) << (Number(r) & 31);
          case '>>': return (Number(l) | 0) >> (Number(r) & 31);
          case '>>>': return (Number(l) >>> 0) >>> (Number(r) & 31);
          case '&': return Number(l) & Number(r);
          case '|': return Number(l) | Number(r);
          case '^': return Number(l) ^ Number(r);
          case '===': return l === r;
          case '!==': return l !== r;
          case '==': return l == r;
          case '!=': return l != r;
          case '<': return compareOrderedOperands(l, r, '<');
          case '<=': return compareOrderedOperands(l, r, '<=');
          case '>': return compareOrderedOperands(l, r, '>');
          case '>=': return compareOrderedOperands(l, r, '>=');
          case 'in': {
            const propKey = String(l);
            if (BLOCKED_SANDBOX_PROPS.has(propKey)) return false;
            if ((typeof r !== 'object' || r === null) && typeof r !== 'function') {
              throw new Error('in 运算符右侧必须为对象');
            }
            return propKey in r;
          }
          case 'instanceof': {
            if (r === safeArrayGlobal) return Array.isArray(l);
            if (r === safeObjectGlobal) return l !== null && (typeof l === 'object' || typeof l === 'function');
            if (typeof r !== 'function') {
              throw new Error('instanceof 运算符右侧必须为构造函数');
            }
            if (typeof (r as { prototype?: unknown }).prototype !== 'object' && typeof (r as { prototype?: unknown }).prototype !== 'function') {
              return false;
            }
            return l instanceof r;
          }
          default: throw new Error(`不支持的二元运算符: ${node.op}`);
        }
      }
      case 'assign_pattern': {
        const rhs = evalExpr(node.right, scope);
        bindPattern(scope, node.pattern, rhs, false, 'assign');
        return rhs;
      }
      case 'assign': {
        const left = node.left as ExprNode;
        if (left.kind === 'id') {
          if (node.op === '&&=' || node.op === '||=' || node.op === '??=') {
            const hit = scope.get(left.name);
            if (!hit.found) throw new Error(`未定义标识符: "${left.name}"`);
            const cur = hit.value;
            const shouldAssign =
              node.op === '&&=' ? Boolean(cur) : node.op === '||=' ? !cur : cur === null || cur === undefined;
            if (!shouldAssign) return cur;
            const rhs = evalExpr(node.right, scope);
            scope.set(left.name, rhs);
            return rhs;
          }
          const rhs = evalExpr(node.right, scope);
          if (node.op === '=') {
            if (!scope.set(left.name, rhs)) {
              throw new Error(`未定义标识符: "${left.name}"`);
            }
            return rhs;
          }
          const hit = scope.get(left.name);
          if (!hit.found) throw new Error(`未定义标识符: "${left.name}"`);
          const nextVal = applyCompoundOp(node.op, hit.value, rhs);
          scope.set(left.name, nextVal);
          return nextVal;
        }
        if (left.kind === 'member') {
          const rawTarget = evalExpr(left.object, scope);
          if (rawTarget == null) throw new Error('无法对 null/undefined 写入属性');
          const target = assertMutableSandboxTarget(rawTarget);
          const keyStr = resolveMemberKey(left.property, left.computed, scope);
          if (node.op === '&&=' || node.op === '||=' || node.op === '??=') {
            const cur = target[keyStr];
            const shouldAssign =
              node.op === '&&=' ? Boolean(cur) : node.op === '||=' ? !cur : cur === null || cur === undefined;
            if (!shouldAssign) return cur;
            const rhs = evalExpr(node.right, scope);
            target[keyStr] = rhs;
            return rhs;
          }
          const rhs = evalExpr(node.right, scope);
          const nextVal = node.op === '=' ? rhs : applyCompoundOp(node.op, target[keyStr], rhs);
          target[keyStr] = nextVal;
          return nextVal;
        }
        throw new Error('无效的赋值左值');
      }
      case 'cond':
        return evalExpr(node.test, scope)
          ? evalExpr(node.consequent, scope)
          : evalExpr(node.alternate, scope);
      case 'seq': {
        let last: unknown = undefined;
        for (const e of node.exprs) {
          last = evalExpr(e, scope);
        }
        return last;
      }
    }
  }

  function execStmt(stmt: StmtNode, scope: LexicalScope): StmtCompletion {
    bump();
    switch (stmt.kind) {
      case 'empty':
        return { type: 'normal', value: undefined };
      case 'block': {
        const blockScope = new LexicalScope(scope);
        hoistFunctions(stmt.body, blockScope);
        return execStmtList(stmt.body, blockScope);
      }
      case 'var': {
        let last: unknown = undefined;
        for (const decl of stmt.declarations) {
          const val = decl.init ? evalExpr(decl.init, scope) : undefined;
          bindPattern(scope, decl.pattern, val, stmt.declKind === 'const', 'declare');
          last = val;
        }
        return { type: 'normal', value: last };
      }
      case 'fn_decl':
        if (!scope.hasOwn(stmt.name)) {
          scope.declare(stmt.name, createCallable(stmt.params, stmt.body, true, scope, stmt.name), false);
        }
        return { type: 'normal', value: undefined };
      case 'return':
        return { type: 'return', value: stmt.expr ? evalExpr(stmt.expr, scope) : undefined };
      case 'break':
        return { type: 'break' };
      case 'continue':
        return { type: 'continue' };
      case 'throw':
        throw evalExpr(stmt.expr, scope);
      case 'expr':
        return { type: 'normal', value: evalExpr(stmt.expr, scope) };
      case 'if':
        if (evalExpr(stmt.test, scope)) {
          return execStmt(stmt.consequent, scope);
        }
        if (stmt.alternate) {
          return execStmt(stmt.alternate, scope);
        }
        return { type: 'normal', value: undefined };
      case 'while': {
        let last: unknown = undefined;
        while (evalExpr(stmt.test, scope)) {
          bump();
          const res = execStmt(stmt.body, scope);
          if (res.type === 'return') return res;
          if (res.type === 'break') break;
          if (res.type === 'normal') last = res.value;
        }
        return { type: 'normal', value: last };
      }
      case 'do_while': {
        let last: unknown = undefined;
        do {
          bump();
          const res = execStmt(stmt.body, scope);
          if (res.type === 'return') return res;
          if (res.type === 'break') break;
          if (res.type === 'normal') last = res.value;
        } while (evalExpr(stmt.test, scope));
        return { type: 'normal', value: last };
      }
      case 'for': {
        const forScope = new LexicalScope(scope);
        if (stmt.init) {
          if ('kind' in stmt.init && stmt.init.kind === 'var') {
            execStmt(stmt.init, forScope);
          } else {
            evalExpr(stmt.init as ExprNode, forScope);
          }
        }
        let last: unknown = undefined;
        while (!stmt.test || evalExpr(stmt.test, forScope)) {
          bump();
          const iterScope = new LexicalScope(forScope);
          const res = execStmt(stmt.body, iterScope);
          if (res.type === 'return') return res;
          if (res.type === 'break') break;
          if (res.type === 'normal') last = res.value;
          if (stmt.update) evalExpr(stmt.update, forScope);
        }
        return { type: 'normal', value: last };
      }
      case 'for_of': {
        const iterable = evalExpr(stmt.iterable, scope);
        if (iterable == null || typeof (iterable as Iterable<unknown>)[Symbol.iterator] !== 'function') {
          throw new Error('for...of 目标不可迭代');
        }
        let last: unknown = undefined;
        for (const item of iterable as Iterable<unknown>) {
          bump();
          const iterScope = new LexicalScope(scope);
          bindPattern(
            iterScope,
            stmt.pattern,
            item,
            stmt.declKind === 'const',
            stmt.declKind ? 'declare' : 'assign',
          );
          const res = execStmt(stmt.body, iterScope);
          if (res.type === 'return') return res;
          if (res.type === 'break') break;
          if (res.type === 'normal') last = res.value;
        }
        return { type: 'normal', value: last };
      }
      case 'for_in': {
        const obj = evalExpr(stmt.object, scope);
        if (obj == null || typeof obj !== 'object') {
          return { type: 'normal', value: undefined };
        }
        let last: unknown = undefined;
        for (const key of Object.keys(obj)) {
          bump();
          if (BLOCKED_SANDBOX_PROPS.has(key)) continue;
          const iterScope = new LexicalScope(scope);
          bindPattern(
            iterScope,
            stmt.pattern,
            key,
            stmt.declKind === 'const',
            stmt.declKind ? 'declare' : 'assign',
          );
          const res = execStmt(stmt.body, iterScope);
          if (res.type === 'return') return res;
          if (res.type === 'break') break;
          if (res.type === 'normal') last = res.value;
        }
        return { type: 'normal', value: last };
      }
      case 'switch': {
        const disc = evalExpr(stmt.discriminant, scope);
        const switchScope = new LexicalScope(scope);
        let matched = false;
        let defaultIdx = -1;
        let last: unknown = undefined;
        for (let i = 0; i < stmt.cases.length; i += 1) {
          const c = stmt.cases[i];
          if (!c.test) {
            defaultIdx = i;
            if (!matched) continue;
          } else if (!matched && evalExpr(c.test, switchScope) === disc) {
            matched = true;
          }
          if (matched) {
            const res = execStmtList(c.consequent, switchScope);
            if (res.type === 'return') return res;
            if (res.type === 'break') return { type: 'normal', value: last };
            if (res.type === 'continue') return res;
            last = res.value;
          }
        }
        if (!matched && defaultIdx >= 0) {
          for (let i = defaultIdx; i < stmt.cases.length; i += 1) {
            const res = execStmtList(stmt.cases[i].consequent, switchScope);
            if (res.type === 'return') return res;
            if (res.type === 'break') return { type: 'normal', value: last };
            if (res.type === 'continue') return res;
            last = res.value;
          }
        }
        return { type: 'normal', value: last };
      }
      case 'try': {
        let completion: StmtCompletion = { type: 'normal', value: undefined };
        try {
          const tryScope = new LexicalScope(scope);
          hoistFunctions(stmt.block, tryScope);
          completion = execStmtList(stmt.block, tryScope);
        } catch (err) {
          if (stmt.catchBlock) {
            const catchScope = new LexicalScope(scope);
            if (stmt.catchParam) {
              bindPattern(catchScope, stmt.catchParam, err, false, 'declare');
            }
            hoistFunctions(stmt.catchBlock, catchScope);
            completion = execStmtList(stmt.catchBlock, catchScope);
          } else {
            if (stmt.finallyBlock) {
              const finScope = new LexicalScope(scope);
              hoistFunctions(stmt.finallyBlock, finScope);
              execStmtList(stmt.finallyBlock, finScope);
            }
            throw err;
          }
        }
        if (stmt.finallyBlock) {
          const finScope = new LexicalScope(scope);
          hoistFunctions(stmt.finallyBlock, finScope);
          const finComp = execStmtList(stmt.finallyBlock, finScope);
          if (finComp.type !== 'normal') return finComp;
        }
        return completion;
      }
    }
  }

  function execStmtList(stmts: StmtNode[], scope: LexicalScope): StmtCompletion {
    let last: unknown = undefined;
    for (const s of stmts) {
      const res = execStmt(s, scope);
      if (res.type === 'return' || res.type === 'break' || res.type === 'continue') {
        return res;
      }
      last = res.value;
    }
    return { type: 'normal', value: last };
  }

  const rootScope = new LexicalScope(null);
  hoistFunctions(program, rootScope);
  const finalCompletion = execStmtList(program, rootScope);
  const value = finalCompletion.type === 'return' ? finalCompletion.value : finalCompletion.type === 'normal' ? finalCompletion.value : undefined;
  return { value, logs };
}
