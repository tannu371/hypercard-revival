/**
 * Tokenizer — source text to tokens.
 *
 * Deliberately small and deterministic so it can be property-tested:
 *   P1: tokenizing never throws on arbitrary input.
 *   P2: every non-whitespace character of input appears in exactly one token.
 */
import { HumanError } from './errors';

export type TokenType =
  | 'word'      // a bare keyword or identifier
  | 'string'    // "quoted"
  | 'number'    // 12, -3.5
  | 'operator'  // = <> < > is is not and or & + - * /
  | 'newline'
  | 'eof';

export interface Token {
  type: TokenType;
  value: string;
  /** 1-based line, so errors land where the user is looking */
  line: number;
  /** character offset of the first character */
  start: number;
  end: number;
}

const OPERATOR_WORDS = new Set(['is', 'not', 'and', 'or', 'is not']);

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;

  const push = (type: TokenType, value: string, start: number) => {
    tokens.push({ type, value, line, start, end: start + value.length });
  };

  while (i < source.length) {
    const ch = source[i]!;

    // newline — significant: HyperCard statement separator is end-of-line
    if (ch === '\n') {
      push('newline', '\n', i);
      i += 1;
      line += 1;
      continue;
    }

    // carriage returns are normalised away (old HyperCard files!)
    if (ch === '\r') {
      i += 1;
      continue;
    }

    // spaces & tabs
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }

    // comments: -- to end of line, or a line starting with #
    if (ch === '-' && source[i + 1] === '-') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && (i === 0 || source[i - 1] === '\n')) {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }

    // quoted strings
    if (ch === '"') {
      const start = i;
      i += 1;
      let value = '';
      let closed = false;
      while (i < source.length) {
        if (source[i] === '"') {
          closed = true;
          i += 1;
          break;
        }
        if (source[i] === '\n') break; // unterminated
        value += source[i];
        i += 1;
      }
      if (!closed) {
        throw new HumanError({
          message: 'This quote is never closed.',
          line,
          hint: 'Add a closing " at the end of the text.',
          code: 'BAD_SYNTAX',
        });
      }
      push('string', value, start);
      continue;
    }

    // numbers (allow a leading minus only when it starts a token)
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const start = i;
      if (ch === '-') i += 1;
      while (i < source.length && /[0-9.]/.test(source[i]!)) i += 1;
      push('number', source.slice(start, i), start);
      continue;
    }

    // multi-char operators
    const two = source.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=') {
      push('operator', two, i);
      i += 2;
      continue;
    }
    if (ch === '=' || ch === '<' || ch === '>' || ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '&' || ch === '(' || ch === ')' || ch === ',') {
      push('operator', ch, i);
      i += 1;
      continue;
    }

    // bare words
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i]!)) i += 1;
      const word = source.slice(start, i);
      // "is not" is a single operator in HyperTalk
      if (word.toLowerCase() === 'is' && source.slice(i).match(/^\s+not\b/i)) {
        const m = source.slice(i).match(/^(\s+)not\b/i)!;
        i += m[0].length;
        push('operator', 'is not', start);
        continue;
      }
      if (OPERATOR_WORDS.has(word.toLowerCase())) {
        push('operator', word.toLowerCase(), start);
        continue;
      }
      push('word', word, start);
      continue;
    }

    // anything else: skip it rather than throw (P1). Record as a word so the
    // parser can produce a useful "I don't understand this" error.
    push('word', ch, i);
    i += 1;
  }

  tokens.push({ type: 'eof', value: '', line, start: source.length, end: source.length });
  return tokens;
}

/** Group tokens into logical statements (lines), dropping blank lines. */
export function toLines(tokens: Token[]): Token[][] {
  const lines: Token[][] = [];
  let current: Token[] = [];
  for (const t of tokens) {
    if (t.type === 'newline' || t.type === 'eof') {
      if (current.length) lines.push(current);
      current = [];
    } else {
      current.push(t);
    }
  }
  if (current.length) lines.push(current);
  return lines;
}
