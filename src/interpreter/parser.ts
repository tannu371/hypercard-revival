/**
 * Parser — tokens to AST.
 *
 * Every HyperCard script is a set of handlers:
 *   on mouseUp ... end mouseUp
 * Each handler body is a list of statements. Statements are line-oriented,
 * except for block forms (if/end if, repeat/end repeat).
 */
import { HumanError } from './errors';
import { findCommand, suggestCommand } from './dialect';
import { toLines, tokenize, type Token } from './tokenizer';

export interface Script {
  handlers: Handler[];
}

export interface Handler {
  event: string;
  statements: Stmt[];
  line: number;
}

export type Stmt =
  | { kind: 'put'; value: Expr; target: Target; line: number }
  | { kind: 'go'; target: GoTarget; line: number }
  | { kind: 'answer'; value: Expr; line: number }
  | { kind: 'ask'; prompt: Expr; fallback?: Expr; line: number }
  | { kind: 'arith'; op: 'add' | 'subtract' | 'multiply' | 'divide'; value: Expr; variable: string; line: number }
  // NB: the branches are `consequent` / `alternate`, not `then` / `else`.
  // A property literally called `then` makes the node a thenable, which
  // breaks in surprising ways if it is ever awaited. oxlint caught this.
  | { kind: 'if'; test: Expr; consequent: Stmt[]; alternate?: Stmt[]; line: number }
  | { kind: 'repeat'; spec: RepeatSpec; body: Stmt[]; line: number }
  | { kind: 'find'; value: Expr; line: number }
  | { kind: 'log'; value: Expr; line: number }
  | { kind: 'return'; value: Expr; line: number }
  | { kind: 'exit'; line: number }

export type RepeatSpec =
  | { mode: 'count'; count: Expr }
  | { mode: 'range'; variable: string; from: Expr; to: Expr }
  | { mode: 'while'; test: Expr }
  | { mode: 'until'; test: Expr };

export type Target =
  | { kind: 'field'; name: string; mode: 'into' | 'before' | 'after' }
  | { kind: 'variable'; name: string; mode: 'into' | 'before' | 'after' };

export type GoTarget =
  | { kind: 'card'; name: string }
  | { kind: 'next' }
  | { kind: 'previous' }
  | { kind: 'first' }
  | { kind: 'last' }
  | { kind: 'back' };

export type Expr =
  | { kind: 'literal'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'field'; name: string }
  | { kind: 'variable'; name: string }
  | { kind: 'it' }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'unary'; op: string; operand: Expr }
  | { kind: 'call'; name: string; args: Expr[] }
  | { kind: 'chunk'; chunk: 'word' | 'char' | 'item'; index: Expr; of: Expr }
  | { kind: 'numberOfCards' }
  | { kind: 'valueOf'; name: string };

export function parse(source: string): Script {
  const lines = toLines(tokenize(source));
  const handlers: Handler[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const first = line[0]!;
    const word = first.type === 'word' ? first.value.toLowerCase() : '';

    if (word !== 'on') {
      throw HumanError.unknownCommand(first.value, first.line, suggestCommand(first.value));
    }

    const eventToken = line[1];
    if (!eventToken || eventToken.type !== 'word') {
      throw new HumanError({
        message: 'An "on" line needs an event name, like: on mouseUp',
        line: first.line,
        hint: 'Common events: mouseUp, openCard, closeCard, enterKey.',
        code: 'BAD_SYNTAX',
      });
    }
    const event = eventToken.value;
    const body: Token[][] = [];
    i += 1;
    let closed = false;
    while (i < lines.length) {
      const l = lines[i]!;
      const w = l[0]!.type === 'word' ? l[0]!.value.toLowerCase() : '';
      const isEnd = w === 'end' && l[1] && l[1].value.toLowerCase() === event.toLowerCase();
      if (isEnd) {
        closed = true;
        i += 1;
        break;
      }
      body.push(l);
      i += 1;
    }
    if (!closed) {
      throw HumanError.unbalancedBlock(`on ${event}`, first.line);
    }
    handlers.push({ event, statements: parseBlock(body), line: first.line });
  }

  return { handlers };
}

/** Parse a list of token-lines into statements, handling nested blocks. */
function parseBlock(lines: Token[][]): Stmt[] {
  const out: Stmt[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const first = line[0]!;
    const word = first.type === 'word' ? first.value.toLowerCase() : '';

    if (word === 'end') {
      // handled by caller; a stray end here is an authoring mistake
      throw new HumanError({
        message: `Unexpected "end".`,
        line: first.line,
        hint: 'If you meant to close a block, check it matches the opener.',
        code: 'UNBALANCED_BLOCK',
      });
    }

    if (word === 'if') {
      const { stmt, next } = parseIf(lines, i);
      out.push(stmt);
      i = next;
      continue;
    }

    if (word === 'repeat') {
      const { stmt, next } = parseRepeat(lines, i);
      out.push(stmt);
      i = next;
      continue;
    }

    out.push(parseSimple(line));
    i += 1;
  }

  return out;
}

function parseIf(lines: Token[][], start: number): { stmt: Stmt; next: number } {
  const line = lines[start]!;
  const opener = line[0]!;
  const thenIdx = line.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'then');

  if (thenIdx === -1) {
    throw new HumanError({
      message: '"if" needs a "then".',
      line: opener.line,
      hint: 'Try: if the value of score > 10 then answer "Well done"',
      code: 'BAD_SYNTAX',
    });
  }

  const testTokens = line.slice(1, thenIdx);
  const afterThen = line.slice(thenIdx + 1);

  // block form: nothing after "then"
  if (afterThen.length === 0) {
    const thenBody: Token[][] = [];
    let i = start + 1;
    let elseBody: Token[][] | undefined;
    let inElse = false;
    let closed = false;

    while (i < lines.length) {
      const l = lines[i]!;
      const w = l[0]!.type === 'word' ? l[0]!.value.toLowerCase() : '';
      const second = l[1]?.type === 'word' ? l[1]!.value.toLowerCase() : '';
      if (w === 'else') {
        inElse = true;
        elseBody = [];
        i += 1;
        continue;
      }
      if (w === 'end' && second === 'if') {
        closed = true;
        i += 1;
        break;
      }
      (inElse ? elseBody! : thenBody).push(l);
      i += 1;
    }
    if (!closed) throw HumanError.unbalancedBlock('if', opener.line);

    return {
      stmt: {
        kind: 'if',
        test: parseExpr(testTokens),
        consequent: parseBlock(thenBody),
        alternate: elseBody ? parseBlock(elseBody) : undefined,
        line: opener.line,
      },
      next: i,
    };
  }

  // single-line form, with optional inline else
  const elseIdx = afterThen.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'else');
  const thenTokens = elseIdx === -1 ? afterThen : afterThen.slice(0, elseIdx);
  const elseTokens = elseIdx === -1 ? undefined : afterThen.slice(elseIdx + 1);

  return {
    stmt: {
      kind: 'if',
      test: parseExpr(testTokens),
      consequent: [parseSimple(thenTokens)],
      alternate: elseTokens ? [parseSimple(elseTokens)] : undefined,
      line: opener.line,
    },
    next: start + 1,
  };
}

function parseRepeat(lines: Token[][], start: number): { stmt: Stmt; next: number } {
  const line = lines[start]!;
  const opener = line[0]!;
  const rest = line.slice(1);

  let spec: RepeatSpec;
  const w0 = rest[0]?.type === 'word' ? rest[0]!.value.toLowerCase() : '';

  if (w0 === 'with') {
    // repeat with i = 1 to 10
    const eq = rest.findIndex((t) => t.type === 'operator' && t.value === '=');
    const toIdx = rest.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'to');
    if (eq === -1 || toIdx === -1) {
      throw new HumanError({
        message: '"repeat with" needs a range, like: repeat with i = 1 to 10',
        line: opener.line,
        hint: 'The form is: repeat with COUNTER = START to END',
        code: 'BAD_SYNTAX',
      });
    }
    spec = {
      mode: 'range',
      variable: rest[eq - 1]?.value ?? 'i',
      from: parseExpr(rest.slice(eq + 1, toIdx)),
      to: parseExpr(rest.slice(toIdx + 1)),
    };
  } else if (w0 === 'while') {
    spec = { mode: 'while', test: parseExpr(rest.slice(1)) };
  } else if (w0 === 'until') {
    spec = { mode: 'until', test: parseExpr(rest.slice(1)) };
  } else if (w0 === 'forever') {
    throw new HumanError({
      message: '"repeat forever" is not allowed.',
      line: opener.line,
      hint: 'Use "repeat while" with a condition that eventually becomes false.',
      code: 'LIMIT_EXCEEDED',
    });
  } else {
    // repeat N times
    const timesIdx = rest.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'times');
    const countTokens = timesIdx === -1 ? rest : rest.slice(0, timesIdx);
    spec = { mode: 'count', count: parseExpr(countTokens) };
  }

  const body: Token[][] = [];
  let i = start + 1;
  let closed = false;
  while (i < lines.length) {
    const l = lines[i]!;
    const w = l[0]!.type === 'word' ? l[0]!.value.toLowerCase() : '';
    const second = l[1]?.type === 'word' ? l[1]!.value.toLowerCase() : '';
    if (w === 'end' && (second === 'repeat' || second === '')) {
      closed = true;
      i += 1;
      break;
    }
    body.push(l);
    i += 1;
  }
  if (!closed) throw HumanError.unbalancedBlock('repeat', opener.line);

  return { stmt: { kind: 'repeat', spec, body: parseBlock(body), line: opener.line }, next: i };
}

function parseSimple(tokens: Token[]): Stmt {
  const first = tokens[0]!;
  const word = first.type === 'word' ? first.value.toLowerCase() : '';

  if (!findCommand(word) && !isReserved(word)) {
    throw HumanError.unknownCommand(first.value, first.line, suggestCommand(first.value));
  }

  switch (word) {
    case 'put':
      return parsePut(tokens);
    case 'go':
      return parseGo(tokens);
    case 'answer':
      return { kind: 'answer', value: parseExpr(tokens.slice(1)), line: first.line };
    case 'ask': {
      const withIdx = tokens.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'with');
      if (withIdx === -1) return { kind: 'ask', prompt: parseExpr(tokens.slice(1)), line: first.line };
      return {
        kind: 'ask',
        prompt: parseExpr(tokens.slice(1, withIdx)),
        fallback: parseExpr(tokens.slice(withIdx + 1)),
        line: first.line,
      };
    }
    case 'add': {
      const toIdx = tokens.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'to');
      if (toIdx === -1) throw needsWord('add', 'to', first.line);
      return {
        kind: 'arith', op: 'add',
        value: parseExpr(tokens.slice(1, toIdx)),
        variable: tokens[toIdx + 1]?.value ?? '',
        line: first.line,
      };
    }
    case 'subtract': {
      const fromIdx = tokens.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'from');
      if (fromIdx === -1) throw needsWord('subtract', 'from', first.line);
      return {
        kind: 'arith', op: 'subtract',
        value: parseExpr(tokens.slice(1, fromIdx)),
        variable: tokens[fromIdx + 1]?.value ?? '',
        line: first.line,
      };
    }
    case 'multiply': {
      const byIdx = tokens.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'by');
      if (byIdx === -1) throw needsWord('multiply', 'by', first.line);
      return {
        kind: 'arith', op: 'multiply',
        value: parseExpr(tokens.slice(byIdx + 1)),
        variable: tokens[1]?.value ?? '',
        line: first.line,
      };
    }
    case 'divide': {
      const byIdx = tokens.findIndex((t) => t.type === 'word' && t.value.toLowerCase() === 'by');
      if (byIdx === -1) throw needsWord('divide', 'by', first.line);
      return {
        kind: 'arith', op: 'divide',
        value: parseExpr(tokens.slice(byIdx + 1)),
        variable: tokens[1]?.value ?? '',
        line: first.line,
      };
    }
    case 'find':
      return { kind: 'find', value: parseExpr(tokens.slice(1)), line: first.line };
    case 'log':
      return { kind: 'log', value: parseExpr(tokens.slice(1)), line: first.line };
    case 'return':
      return { kind: 'return', value: parseExpr(tokens.slice(1)), line: first.line };
    case 'exit':
      return { kind: 'exit', line: first.line };
    default:
      throw HumanError.unknownCommand(first.value, first.line, suggestCommand(first.value));
  }
}

const RESERVED_AT_STATEMENT_START = new Set(['end']);
function isReserved(word: string): boolean {
  return RESERVED_AT_STATEMENT_START.has(word);
}

function needsWord(cmd: string, word: string, line: number): HumanError {
  return new HumanError({
    message: `"${cmd}" needs the word "${word}".`,
    line,
    hint: `Check the language reference for the exact form of "${cmd}".`,
    code: 'BAD_SYNTAX',
  });
}

function parsePut(tokens: Token[]): Stmt {
  const line = tokens[0]!.line;
  // put EXPR (into|after|before) (field "NAME" | VAR)
  const targetIdx = tokens.findIndex(
    (t) =>
      t.type === 'word' &&
      ['into', 'after', 'before'].includes(t.value.toLowerCase()) &&
      // skip a "into" that belongs to a nested expression? HyperCard has none.
      true,
  );

  if (targetIdx === -1) {
    // "put EXPR" with no target: HyperCard put it into `it`
    return {
      kind: 'put',
      value: parseExpr(tokens.slice(1)),
      target: { kind: 'variable', name: 'it', mode: 'into' },
      line,
    };
  }

  const mode = tokens[targetIdx]!.value.toLowerCase() as 'into' | 'after' | 'before';
  const rest = tokens.slice(targetIdx + 1);

  if (rest[0]?.type === 'word' && rest[0]!.value.toLowerCase() === 'field') {
    const nameToken = rest[1];
    return {
      kind: 'put',
      value: parseExpr(tokens.slice(1, targetIdx)),
      target: { kind: 'field', name: nameToken?.value ?? '', mode },
      line,
    };
  }

  return {
    kind: 'put',
    value: parseExpr(tokens.slice(1, targetIdx)),
    target: { kind: 'variable', name: rest[0]?.value ?? 'it', mode },
    line,
  };
}

function parseGo(tokens: Token[]): Stmt {
  const line = tokens[0]!.line;
  const rest = tokens.slice(1);
  const w = rest[0]?.type === 'word' ? rest[0]!.value.toLowerCase() : '';

  if (w === 'to') {
    const next = rest[1];
    const nw = next?.type === 'word' ? next.value.toLowerCase() : '';
    if (nw === 'card') {
      const name = rest[2]?.value ?? '';
      // allow "go to card 3" (index) as well as a name
      if (rest[2]?.type === 'number') return { kind: 'go', target: { kind: 'card', name }, line };
      return { kind: 'go', target: { kind: 'card', name }, line };
    }
    if (nw === 'first') return { kind: 'go', target: { kind: 'first' }, line };
    if (nw === 'last') return { kind: 'go', target: { kind: 'last' }, line };
    return { kind: 'go', target: { kind: 'card', name: next?.value ?? '' }, line };
  }

  if (w === 'next') return { kind: 'go', target: { kind: 'next' }, line };
  if (w === 'previous' || w === 'prev') return { kind: 'go', target: { kind: 'previous' }, line };
  if (w === 'back') return { kind: 'go', target: { kind: 'back' }, line };

  throw new HumanError({
    message: 'I don\'t understand where to go.',
    line,
    hint: 'Try: go to card "Name", go next card, go previous card, go to first card, go to last card, or go back.',
    code: 'BAD_SYNTAX',
  });
}

// ---------------------------------------------------------------------------
// Expressions — precedence climbing
//   or < and < not < comparison < & < additive < multiplicative < unary < primary
// ---------------------------------------------------------------------------

export function parseExpr(tokens: Token[]): Expr {
  if (tokens.length === 0) {
    return { kind: 'literal', value: '' };
  }
  const { expr, next } = parseBinary(tokens, 0, 0);
  void next; // trailing tokens are tolerated: HyperCard was forgiving
  return expr;
}

const PRECEDENCE: Record<string, number> = {
  or: 1,
  and: 2,
  'is': 3, 'is not': 3, '=': 3, '<>': 3, '<': 3, '>': 3, '<=': 3, '>=': 3,
  '&': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6,
};

function parseBinary(tokens: Token[], start: number, minPrec: number): { expr: Expr; next: number } {
  let { expr: left, next } = parseUnary(tokens, start);

  while (next < tokens.length) {
    const t = tokens[next]!;
    const op = t.type === 'operator' ? t.value : null;
    if (!op) break;
    const prec = PRECEDENCE[op];
    if (prec === undefined || prec < minPrec) break;
    const rhs = parseBinary(tokens, next + 1, prec + 1);
    left = { kind: 'binary', op, left, right: rhs.expr };
    next = rhs.next;
  }

  return { expr: left, next };
}

function parseUnary(tokens: Token[], start: number): { expr: Expr; next: number } {
  const t = tokens[start];
  if (t && t.type === 'operator' && (t.value === '-' || t.value === 'not')) {
    const inner = parseUnary(tokens, start + 1);
    return { expr: { kind: 'unary', op: t.value, operand: inner.expr }, next: inner.next };
  }
  return parsePrimary(tokens, start);
}

function parsePrimary(tokens: Token[], start: number): { expr: Expr; next: number } {
  const t = tokens[start];
  if (!t) return { expr: { kind: 'literal', value: '' }, next: start + 1 };

  if (t.type === 'number') {
    return { expr: { kind: 'number', value: Number(t.value) }, next: start + 1 };
  }

  if (t.type === 'string') {
    return { expr: { kind: 'literal', value: t.value }, next: start + 1 };
  }

  if (t.type === 'operator' && t.value === '(') {
    const inner = parseBinary(tokens, start + 1, 0);
    let next = inner.next;
    if (tokens[next]?.value === ')') next += 1;
    return { expr: inner.expr, next };
  }

  if (t.type === 'word') {
    const w = t.value.toLowerCase();

    if (w === 'it') return { expr: { kind: 'it' }, next: start + 1 };

    if (w === 'field') {
      const name = tokens[start + 1];
      return { expr: { kind: 'field', name: name?.value ?? '' }, next: start + 2 };
    }

    if (w === 'the' && tokens[start + 1]?.value.toLowerCase() === 'value' && tokens[start + 2]?.value.toLowerCase() === 'of') {
      return { expr: { kind: 'valueOf', name: tokens[start + 3]?.value ?? '' }, next: start + 4 };
    }

    if (w === 'number' && tokens[start + 1]?.value.toLowerCase() === 'of' && tokens[start + 2]?.value.toLowerCase() === 'cards') {
      return { expr: { kind: 'numberOfCards' }, next: start + 3 };
    }

    if (['word', 'char', 'item'].includes(w)) {
      const index = parsePrimary(tokens, start + 1);
      let next = index.next;
      if (tokens[next]?.value.toLowerCase() === 'of') next += 1;
      const of = parseBinary(tokens, next, PRECEDENCE['&']!);
      return {
        expr: { kind: 'chunk', chunk: w as 'word' | 'char' | 'item', index: index.expr, of: of.expr },
        next: of.next,
      };
    }

    // function call form: length(x), upper(x), value(x)
    if (tokens[start + 1]?.value === '(') {
      const args: Expr[] = [];
      let i = start + 2;
      let current: Token[] = [];
      let depth = 0;
      while (i < tokens.length) {
        const tok = tokens[i]!;
        if (tok.value === '(') depth += 1;
        if (tok.value === ')') {
          if (depth === 0) {
            if (current.length) args.push(parseExpr(current));
            i += 1;
            break;
          }
          depth -= 1;
        }
        if (tok.value === ',' && depth === 0) {
          args.push(parseExpr(current));
          current = [];
          i += 1;
          continue;
        }
        current.push(tok);
        i += 1;
      }
      return { expr: { kind: 'call', name: w, args }, next: i };
    }

    // the special HyperCard "length of X" form
    if (w === 'length' && tokens[start + 1]?.value.toLowerCase() === 'of') {
      const inner = parseBinary(tokens, start + 2, PRECEDENCE['&']!);
      return { expr: { kind: 'call', name: 'length', args: [inner.expr] }, next: inner.next };
    }

    // bare variable
    return { expr: { kind: 'variable', name: t.value }, next: start + 1 };
  }

  return { expr: { kind: 'literal', value: t.value }, next: start + 1 };
}
