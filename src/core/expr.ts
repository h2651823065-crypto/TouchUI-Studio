/**
 * 安全表达式脚本引擎：用于变量「表达式」模拟模式。
 * 同一份 AST 同时支持：
 *  - 浏览器 / 仿真器端求值（evalExpr）
 *  - 生成 C 代码（toCExpr，映射到 sinf/cosf/...，变量 t -> ui_replay_t）
 * 支持：+ - * / % ^、括号、一元负号、常量 pi、变量 t（秒）、函数 sin/cos/tan/abs/min/max/floor/ceil/round/sqrt/pow。
 * 不支持赋值、逗号表达式、任意标识符或函数，避免生成任意 C 代码。
 */
export type ExprNode =
  | { t: 'num'; v: number }
  | { t: 'var'; name: 't' | 'pi' }
  | { t: 'un'; op: '-' | '+'; a: ExprNode }
  | { t: 'bin'; op: '+' | '-' | '*' | '/' | '%' | '^'; a: ExprNode; b: ExprNode }
  | { t: 'call'; name: string; args: ExprNode[] };

const FUNCS: Record<string, { min: number; max: number }> = {
  sin: { min: 1, max: 1 }, cos: { min: 1, max: 1 }, tan: { min: 1, max: 1 }, abs: { min: 1, max: 1 },
  floor: { min: 1, max: 1 }, ceil: { min: 1, max: 1 }, round: { min: 1, max: 1 }, sqrt: { min: 1, max: 1 },
  min: { min: 2, max: 2 }, max: { min: 2, max: 2 }, pow: { min: 2, max: 2 },
};
const VARS = new Set(['t', 'pi']);

interface Token { k: 'num' | 'id' | 'op' | '(' | ')' | ','; v: string; pos: number }

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new Error(`位置 ${i + 1} 的数字格式无效`);
      out.push({ k: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if ('+-*/%^'.includes(ch)) { out.push({ k: 'op', v: ch, pos: i }); i++; continue; }
    if (ch === '(' || ch === ')' || ch === ',') { out.push({ k: ch, v: ch, pos: i }); i++; continue; }
    throw new Error(`位置 ${i + 1} 出现不支持的字符「${ch}」`);
  }
  return out;
}

export function parseExpr(src: string): ExprNode {
  const tokens = tokenize(src);
  if (!tokens.length) throw new Error('表达式为空');
  let p = 0;
  const peek = () => tokens[p];
  const eat = (k: Token['k'], v?: string) => {
    const t = tokens[p];
    if (!t || t.k !== k || (v !== undefined && t.v !== v)) throw new Error(`位置 ${(t?.pos ?? src.length) + 1} 语法错误：期望 ${v ?? k}`);
    p++;
    return t;
  };
  function parseAdd(): ExprNode {
    let a = parseMul();
    while (peek()?.k === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = tokens[p++].v as '+' | '-';
      a = { t: 'bin', op, a, b: parseMul() };
    }
    return a;
  }
  function parseMul(): ExprNode {
    let a = parseUnary();
    while (peek()?.k === 'op' && (peek().v === '*' || peek().v === '/' || peek().v === '%')) {
      const op = tokens[p++].v as '*' | '/' | '%';
      a = { t: 'bin', op, a, b: parseUnary() };
    }
    return a;
  }
  function parseUnary(): ExprNode {
    const t = peek();
    if (t?.k === 'op' && (t.v === '-' || t.v === '+')) {
      p++;
      return { t: 'un', op: t.v as '-' | '+', a: parseUnary() };
    }
    return parsePow();
  }
  function parsePow(): ExprNode {
    const base = parsePrimary();
    const t = peek();
    if (t?.k === 'op' && t.v === '^') {
      p++;
      return { t: 'bin', op: '^', a: base, b: parseUnary() };
    }
    return base;
  }
  function parsePrimary(): ExprNode {
    const t = peek();
    if (!t) throw new Error('表达式不完整');
    if (t.k === 'num') { p++; return { t: 'num', v: Number(t.v) }; }
    if (t.k === 'id') {
      p++;
      if (peek()?.k === '(') {
        const spec = FUNCS[t.v];
        if (!spec) throw new Error(`不支持的函数「${t.v}」，可用：${Object.keys(FUNCS).join(' / ')}`);
        p++;
        const args: ExprNode[] = [];
        if (peek()?.k !== ')') {
          args.push(parseAdd());
          while (peek()?.k === ',') { p++; args.push(parseAdd()); }
        }
        eat(')');
        if (args.length < spec.min || args.length > spec.max) throw new Error(`函数 ${t.v} 需要 ${spec.min === spec.max ? spec.min : `${spec.min}~${spec.max}`} 个参数`);
        return { t: 'call', name: t.v, args };
      }
      if (!VARS.has(t.v)) throw new Error(`不支持的变量「${t.v}」，可用变量：t（秒）、pi`);
      return { t: 'var', name: t.v as 't' | 'pi' };
    }
    if (t.k === '(') {
      p++;
      const e = parseAdd();
      eat(')');
      return e;
    }
    throw new Error(`位置 ${t.pos + 1} 语法错误`);
  }
  const ast = parseAdd();
  if (p < tokens.length) throw new Error(`位置 ${tokens[p].pos + 1} 有多余内容「${tokens[p].v}」`);
  return ast;
}

export function tryParseExpr(src: string): { ast: ExprNode | null; error: string | null } {
  try {
    return { ast: parseExpr(src), error: null };
  } catch (err) {
    return { ast: null, error: (err as Error).message };
  }
}

export function evalExpr(node: ExprNode, scope: { t: number }): number {
  switch (node.t) {
    case 'num': return node.v;
    case 'var': return node.name === 't' ? scope.t : Math.PI;
    case 'un': return node.op === '-' ? -evalExpr(node.a, scope) : evalExpr(node.a, scope);
    case 'bin': {
      const a = evalExpr(node.a, scope);
      const b = evalExpr(node.b, scope);
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? 0 : a / b;
        case '%': return b === 0 ? 0 : a % b;
        case '^': return Math.pow(a, b);
      }
    }
    // falls through
    case 'call': {
      const a = node.args.map((x) => evalExpr(x, scope));
      switch (node.name) {
        case 'sin': return Math.sin(a[0]);
        case 'cos': return Math.cos(a[0]);
        case 'tan': return Math.tan(a[0]);
        case 'abs': return Math.abs(a[0]);
        case 'floor': return Math.floor(a[0]);
        case 'ceil': return Math.ceil(a[0]);
        case 'round': return Math.round(a[0]);
        case 'sqrt': return Math.sqrt(Math.max(0, a[0]));
        case 'min': return Math.min(a[0], a[1]);
        case 'max': return Math.max(a[0], a[1]);
        case 'pow': return Math.pow(a[0], a[1]);
        default: return 0;
      }
    }
  }
}

function cFloatLit(n: number): string {
  if (!Number.isFinite(n)) return '0.0f';
  const s = String(n);
  return /[.eE]/.test(s) ? `${s}f` : `${s}.0f`;
}

/** 把 AST 转成 C 浮点表达式；变量 t 对应 ui_replay.c 中的 float ui_replay_t */
export function toCExpr(node: ExprNode): string {
  switch (node.t) {
    case 'num': return cFloatLit(node.v);
    case 'var': return node.name === 't' ? 'ui_replay_t' : '3.14159265f';
    case 'un': return node.op === '-' ? `(-(${toCExpr(node.a)}))` : `(${toCExpr(node.a)})`;
    case 'bin': {
      const a = toCExpr(node.a);
      const b = toCExpr(node.b);
      if (node.op === '^') return `powf(${a}, ${b})`;
      if (node.op === '%') return `fmodf(${a}, ${b})`;
      return `(${a} ${node.op} ${b})`;
    }
    case 'call': {
      const args = node.args.map(toCExpr).join(', ');
      const map: Record<string, string> = {
        sin: 'sinf', cos: 'cosf', tan: 'tanf', abs: 'fabsf', floor: 'floorf', ceil: 'ceilf', round: 'roundf',
        sqrt: 'sqrtf', min: 'fminf', max: 'fmaxf', pow: 'powf',
      };
      return `${map[node.name] ?? 'sinf'}(${args})`;
    }
  }
}

export function evalScript(src: string, t: number): number | null {
  const parsed = tryParseExpr(src);
  if (!parsed.ast) return null;
  const v = evalExpr(parsed.ast, { t });
  return Number.isFinite(v) ? v : null;
}
