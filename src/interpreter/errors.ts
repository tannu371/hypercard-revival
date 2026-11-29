/**
 * HumanError — the only error type the interpreter throws.
 *
 * Every failure carries: what went wrong, where, and what to try.
 * A raw stack trace is a bug in this file, not in the user's script.
 */

export interface HumanErrorInit {
  message: string;
  line?: number;
  source?: string;
  hint?: string;
  code?: ErrorCode;
}

export type ErrorCode =
  | 'UNKNOWN_COMMAND'
  | 'MISSING_FIELD'
  | 'BAD_SYNTAX'
  | 'UNBALANCED_BLOCK'
  | 'UNKNOWN_CARD'
  | 'NOT_A_NUMBER'
  | 'DIVIDE_BY_ZERO'
  | 'UNKNOWN_HANDLER'
  | 'LIMIT_EXCEEDED'
  | 'BAD_STACK_FILE';

export class HumanError extends Error {
  readonly line?: number;
  readonly source?: string;
  readonly hint?: string;
  readonly code: ErrorCode;

  constructor(init: HumanErrorInit) {
    super(init.message);
    this.name = 'HumanError';
    this.line = init.line;
    this.source = init.source;
    this.hint = init.hint;
    this.code = init.code ?? 'BAD_SYNTAX';
  }

  /** The message shown next to a card, in the editor. Never a stack trace. */
  toUserString(): string {
    const where = this.line !== undefined ? ` (line ${this.line})` : '';
    const hint = this.hint ? `\n${this.hint}` : '';
    return `${this.message}${where}${hint}`;
  }

  static unknownCommand(word: string, line: number, suggestions: string[]): HumanError {
    const hint = suggestions.length
      ? `Did you mean: ${suggestions.join(', ')}?`
      : `Run "log" or open the language reference to see what exists.`;
    return new HumanError({
      message: `I don't know the command "${word}".`,
      line,
      hint,
      code: 'UNKNOWN_COMMAND',
    });
  }

  static unknownCard(name: string, known: string[]): HumanError {
    return new HumanError({
      message: `There is no card called "${name}".`,
      hint: known.length ? `Cards in this stack: ${known.join(', ')}.` : 'This stack has no named cards.',
      code: 'UNKNOWN_CARD',
    });
  }

  static notANumber(value: string): HumanError {
    return new HumanError({
      message: `"${value}" isn't a number, and this needs one.`,
      hint: 'Check for a field that looks numeric but contains text, or wrap it in value().',
      code: 'NOT_A_NUMBER',
    });
  }

  static divideByZero(): HumanError {
    return new HumanError({
      message: 'Dividing by zero.',
      hint: 'Guard it: if the value of divisor is not 0 then divide total by the value of divisor',
      code: 'DIVIDE_BY_ZERO',
    });
  }

  static unbalancedBlock(opener: string, line: number): HumanError {
    return new HumanError({
      message: `This "${opener}" is never closed.`,
      hint: opener === 'if' ? 'Add "end if" on its own line.' : 'Add "end repeat" on its own line.',
      line,
      code: 'UNBALANCED_BLOCK',
    });
  }

  static limitExceeded(what: string, limit: number): HumanError {
    return new HumanError({
      message: `This script hit the ${what} limit (${limit}).`,
      hint: 'It probably loops forever. Check that your loop counter actually changes.',
      code: 'LIMIT_EXCEEDED',
    });
  }
}
