/**
 * Evaluator — AST to side effects on StackState.
 *
 * Contract:
 *   - Never throws anything but HumanError.
 *   - Never mutates the input state; returns a new one.
 *   - Terminates: statement and iteration budgets live in StackState.
 */
import { HumanError } from './errors';
import { parse, type Expr, type Script, type Stmt } from './parser';
import { LIMITS, StackState, type Effect, type EvaluationResult } from '../runtime/StackState';

export interface RunOptions {
  /** answer() is silently recorded instead of shown (tests, PBT) */
  headless?: boolean;
}

export function runHandler(
  script: string,
  event: string,
  state: StackState,
  options: RunOptions = {},
): EvaluationResult {
  if (typeof event !== 'string') {
    throw new HumanError({
      message: 'No event was given to run.',
      hint: 'The runtime should pass an event name such as "mouseUp" or "openCard".',
      code: 'UNKNOWN_HANDLER',
    });
  }
  const ast: Script = parse(script);
  const handler = ast.handlers.find((h) => h.event.toLowerCase() === event.toLowerCase());

  if (!handler) {
    throw new HumanError({
      message: `This script has no "on ${event}" handler.`,
      hint: ast.handlers.length
        ? `It defines: ${ast.handlers.map((h) => `on ${h.event}`).join(', ')}.`
        : 'The script is empty. Add one, e.g. on mouseUp / end mouseUp.',
      code: 'UNKNOWN_HANDLER',
    });
  }

  const next = state.clone();
  next.effects = [];
  execBlock(handler.statements, next, options);

  const result: EvaluationResult = {
    state: next,
    effects: next.effects,
    it: next.it,
  };

  const prompt = next.effects.find((e) => e.type === 'prompt');
  if (prompt) {
    result.pending = { kind: 'prompt' };
  }
  return result;
}

/** Execute a whole script, dispatching one named handler. Used by the runtime. */
export function dispatch(script: string, event: string, state: StackState): EvaluationResult {
  return runHandler(script, event, state);
}

function execBlock(stmts: Stmt[], state: StackState, opts: RunOptions): void {
  for (const stmt of stmts) {
    exec(stmt, state, opts);
  }
}

function exec(stmt: Stmt, state: StackState, opts: RunOptions): void {
  state.spendStatement();

  switch (stmt.kind) {
    case 'put': {
      const value = toText(evalExpr(stmt.value, state));
      if (stmt.target.kind === 'field') {
        state.writeField(stmt.target.name, value, stmt.target.mode);
      } else {
        // `put x into varname` / `put x before|after varname`
        const existing = state.readVariable(stmt.target.name);
        const next =
          stmt.target.mode === 'into' ? value
          : stmt.target.mode === 'before' ? value + existing
          : existing + value;
        state.writeVariable(stmt.target.name, next);
      }
      return;
    }

    case 'go':
      state.navigateTo(stmt.target);
      return;

    case 'answer': {
      const message = toText(evalExpr(stmt.value, state));
      if (!opts.headless) state.effects.push({ type: 'dialog', message });
      return;
    }

    case 'ask': {
      const prompt = toText(evalExpr(stmt.prompt, state));
      const fallback = stmt.fallback ? toText(evalExpr(stmt.fallback, state)) : undefined;
      if (!opts.headless) {
        state.effects.push({ type: 'prompt', message: prompt, defaultValue: fallback });
        state.it = fallback ?? '';
      } else {
        state.it = fallback ?? '';
      }
      return;
    }

    case 'arith': {
      const current = Number(state.readVariable(stmt.variable) || 0);
      const operand = toNumber(evalExpr(stmt.value, state));
      let next: number;
      switch (stmt.op) {
        case 'add': next = current + operand; break;
        case 'subtract': next = current - operand; break;
        case 'multiply': next = current * operand; break;
        case 'divide':
          if (operand === 0) throw HumanError.divideByZero();
          next = current / operand;
          break;
      }
      state.writeVariable(stmt.variable, formatNumber(next));
      return;
    }

    case 'if': {
      const test = truthy(evalExpr(stmt.test, state));
      if (test) execBlock(stmt.consequent, state, opts);
      else if (stmt.alternate) execBlock(stmt.alternate, state, opts);
      return;
    }

    case 'repeat': {
      switch (stmt.spec.mode) {
        case 'count': {
          const count = toNumber(evalExpr(stmt.spec.count, state));
          for (let i = 0; i < count; i += 1) {
            state.spendIteration();
            execBlock(stmt.body, state, opts);
          }
          return;
        }
        case 'range': {
          const from = toNumber(evalExpr(stmt.spec.from, state));
          const to = toNumber(evalExpr(stmt.spec.to, state));
          const step = to >= from ? 1 : -1;
          for (let v = from; step > 0 ? v <= to : v >= to; v += step) {
            state.spendIteration();
            state.writeVariable(stmt.spec.variable, formatNumber(v));
            execBlock(stmt.body, state, opts);
          }
          return;
        }
        case 'while': {
          while (truthy(evalExpr(stmt.spec.test, state))) {
            state.spendIteration();
            execBlock(stmt.body, state, opts);
          }
          return;
        }
        case 'until': {
          while (!truthy(evalExpr(stmt.spec.test, state))) {
            state.spendIteration();
            execBlock(stmt.body, state, opts);
          }
          return;
        }
      }
      return;
    }

    case 'find': {
      const needle = toText(evalExpr(stmt.value, state)).toLowerCase();
      const found = state.stack.cards.findIndex((card) =>
        card.objects.some((o) => {
          if (o.type !== 'field') return false;
          const key = state.fieldKey(card.id, o.id);
          return (state.fields[key] ?? '').toLowerCase().includes(needle);
        }),
      );
      if (found >= 0) {
        state.history.push(state.currentCardIndex);
        state.currentCardIndex = found;
        state.effects.push({ type: 'navigate', cardId: state.currentCard.id });
      } else {
        state.effects.push({ type: 'dialog', message: `No card contains "${needle}".` });
      }
      return;
    }

    case 'log': {
      state.effects.push({ type: 'log', message: toText(evalExpr(stmt.value, state)) });
      return;
    }

    case 'return': {
      state.it = toText(evalExpr(stmt.value, state));
      return;
    }

    case 'exit':
      return;
  }
}

export function evalExpr(expr: Expr, state: StackState): string {
  switch (expr.kind) {
    case 'literal': return expr.value;
    case 'number': return formatNumber(expr.value);
    case 'it': return state.it;

    case 'field': {
      const value = state.readField(expr.name);
      if (value === undefined) {
        const available = state.currentCard.objects.filter((o) => o.type === 'field').map((o) => o.id);
        throw new HumanError({
          message: `There is no field called "${expr.name}" on this card.`,
          hint: available.length ? `Fields here: ${available.join(', ')}.` : 'This card has no fields yet.',
          code: 'MISSING_FIELD',
        });
      }
      return value;
    }

    case 'variable': return state.readVariable(expr.name);
    case 'valueOf': return state.readVariable(expr.name);
    case 'numberOfCards': return String(state.stack.cards.length);

    case 'unary': {
      if (expr.op === 'not') return truthy(evalExpr(expr.operand, state)) ? 'false' : 'true';
      return formatNumber(-toNumber(evalExpr(expr.operand, state)));
    }

    case 'binary': return evalBinary(expr.op, expr.left, expr.right, state);

    case 'chunk': {
      const index = toNumber(evalExpr(expr.index, state));
      const source = toText(evalExpr(expr.of, state));
      let parts: string[] | string;
      switch (expr.chunk) {
        case 'char': parts = [...source]; break;
        case 'word': parts = source.split(/\s+/).filter(Boolean); break;
        case 'item': parts = source.split(','); break;
      }
      if (index < 1 || index > parts.length) return '';
      return parts[index - 1] ?? '';
    }

    case 'call': return evalCall(expr.name, expr.args, state);
  }
}

function evalCall(name: string, args: Expr[], state: StackState): string {
  const values = args.map((a) => evalExpr(a, state));

  switch (name) {
    case 'length': return String([...toText(values[0] ?? '')].length);
    case 'upper': return toText(values[0] ?? '').toUpperCase();
    case 'lower': return toText(values[0] ?? '').toLowerCase();
    case 'value': {
      const raw = toText(values[0] ?? '');
      if (raw.trim() === '') return '0';
      const n = Number(raw);
      if (Number.isNaN(n)) throw HumanError.notANumber(raw);
      return formatNumber(n);
    }
    default:
      throw new HumanError({
        message: `I don't know a function called "${name}".`,
        hint: 'Functions available: length(), upper(), lower(), value().',
        code: 'UNKNOWN_COMMAND',
      });
  }
}

function evalBinary(op: string, leftExpr: Expr, rightExpr: Expr, state: StackState): string {
  const l = toText(evalExpr(leftExpr, state));
  const r = toText(evalExpr(rightExpr, state));

  switch (op) {
    case '&': return l + r;

    case '+': case '-': case '*': case '/': {
      const a = toNumber(l);
      const b = toNumber(r);
      switch (op) {
        case '+': return formatNumber(a + b);
        case '-': return formatNumber(a - b);
        case '*': return formatNumber(a * b);
        case '/':
          if (b === 0) throw HumanError.divideByZero();
          return formatNumber(a / b);
      }
      break;
    }

    case '=': case 'is': return String(compareEq(l, r));
    case 'is not': case '<>': return String(!compareEq(l, r));
    case '<': return String(compareNum(l, r) < 0);
    case '>': return String(compareNum(l, r) > 0);
    case '<=': return String(compareNum(l, r) <= 0);
    case '>=': return String(compareNum(l, r) >= 0);
    case 'and': return String(truthy(l) && truthy(r));
    case 'or': return String(truthy(l) || truthy(r));
  }

  throw new HumanError({
    message: `I don't understand the operator "${op}".`,
    code: 'BAD_SYNTAX',
  });
}

/** HyperCard coerced aggressively: "is" on numbers compares numerically. */
function compareEq(a: string, b: string): boolean {
  const na = Number(a);
  const nb = Number(b);
  if (a.trim() !== '' && b.trim() !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) {
    return na === nb;
  }
  return a.toLowerCase() === b.toLowerCase();
}

function compareNum(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && a.trim() !== '' && b.trim() !== '') {
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function truthy(value: string | boolean | number): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const v = value.trim().toLowerCase();
  if (v === '' || v === 'false' || v === '0') return false;
  return true;
}

export function toText(value: string): string {
  return value;
}

export function toNumber(value: string): number {
  const trimmed = value.trim();
  if (trimmed === '') return 0;
  const n = Number(trimmed);
  if (Number.isNaN(n)) throw HumanError.notANumber(value);
  return n;
}

/** 3 → "3" but 3.5 → "3.5"; never "3.0000000001" */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(10)));
}

export const runtimeLimits = LIMITS;
export type { Effect };
