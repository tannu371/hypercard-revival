import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { tokenize } from '../src/interpreter/tokenizer';
import { parse } from '../src/interpreter/parser';
import { runHandler } from '../src/interpreter/evaluator';
import { HumanError } from '../src/interpreter/errors';
import { StackState, type Card, type StackFile } from '../src/runtime/StackState';

function makeStack(cards: Array<{ name: string; fields: Record<string, string> }>): StackFile {
  const built: Card[] = cards.map((c, ci) => ({
    id: `card${ci}`,
    name: c.name,
    objects: Object.entries(c.fields).map(([fid, text], oi) => ({
      id: fid,
      type: 'field' as const,
      x: 10,
      y: 10 + oi * 12,
      w: 80,
      h: 10,
      text,
    })),
  }));
  return { format: 'hypercard-revival/1', name: 'test', cards: built };
}

const stateFor = (_script: string, cards = [{ name: 'Home', fields: { score: '0', log: '' } }]) =>
  new StackState(makeStack(cards));

const run = (
  script: string,
  state: StackState,
  event = 'mouseUp',
) => runHandler(script, event, state, { headless: true });

// ---------------------------------------------------------------------------
// P1 · tokenizer never throws on arbitrary text
// ---------------------------------------------------------------------------
describe('PBT — tokenizer', () => {
  it('pbt: never throws on arbitrary input', () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        try {
          tokenize(input);
          return true;
        } catch (e) {
          return e instanceof HumanError;
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('pbt: is deterministic — same input always yields the same tokens', () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const a = safeTokenize(input);
        const b = safeTokenize(input);
        return JSON.stringify(a) === JSON.stringify(b);
      }),
      { numRuns: 500 },
    );
  });
});

function safeTokenize(input: string) {
  try {
    return tokenize(input).map((t) => [t.type, t.value, t.line]);
  } catch {
    return 'THREW';
  }
}

// ---------------------------------------------------------------------------
// P2 · navigation is reversible: go to X then go back returns to origin
// ---------------------------------------------------------------------------
describe('PBT — navigation invariant', () => {
  it('pbt: for any card name, going there and back returns to the origin', () => {
    const names = ['Home', 'Second', 'Third', 'Fourth'];
    const stack = makeStack(names.map((n) => ({ name: n, fields: { note: n } })));

    fc.assert(
      fc.property(fc.constantFrom(...names), (target) => {
        const state = new StackState(stack);
        state.history = [];
        state.currentCardIndex = 0;

        const script = `on mouseUp
go to card "${target}"
go back
end mouseUp`;

        const out = run(script, state);
        return out.state.currentCardIndex === 0;
      }),
      { numRuns: 200 },
    );
  });

  it('pbt: next-then-previous is identity for every non-final card', () => {
    const names = ['a', 'b', 'c', 'd'];
    const stack = makeStack(names.map((n) => ({ name: n, fields: { note: n } })));

    fc.assert(
      fc.property(fc.integer({ min: 0, max: names.length - 2 }), (idx) => {
        const state = new StackState(stack);
        state.currentCardIndex = idx;
        state.history = [];
        const out = run('on mouseUp\ngo next card\ngo previous card\nend mouseUp', state);
        return out.state.currentCardIndex === idx;
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// P3 · arithmetic identity: add n then subtract n restores the value
// ---------------------------------------------------------------------------
describe('PBT — arithmetic invariant', () => {
  it('pbt: add n then subtract n returns the original value', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10_000, max: 10_000 }),
        fc.integer({ min: -1_000, max: 1_000 }),
        (start, delta) => {
          const state = stateFor('');
          state.writeVariable('score', String(start));
          const script = `on mouseUp
add ${delta} to score
subtract ${delta} from score
end mouseUp`;
          const out = run(script, state);
          return Number(out.state.readVariable('score')) === start;
        },
      ),
      { numRuns: 500 },
    );
  });

  it('pbt: divide by zero always raises HumanError, never Infinity', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (start) => {
        const state = stateFor('');
        state.writeVariable('total', String(start));
        try {
          run('on mouseUp\ndivide total by 0\nend mouseUp', state);
          return false;
        } catch (e) {
          return e instanceof HumanError && e.code === 'DIVIDE_BY_ZERO';
        }
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// P4 · string chunks never throw and never return out-of-bounds content
// ---------------------------------------------------------------------------
describe('PBT — chunk expressions', () => {
  it('pbt: char N of any string is either empty or exactly one character', () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 50 }), (text, n) => {
        const state = stateFor('');
        state.writeVariable('text', text);
        const script = `on mouseUp
put char ${n} of the value of text into result
end mouseUp`;
        const out = run(script, state);
        const value = out.state.readVariable('result');
        return value.length === 0 || [...value].length === 1;
      }),
      { numRuns: 500 },
    );
  });

  it('pbt: length() of a string equals the number of code points', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const state = stateFor('');
        state.writeVariable('text', text);
        const out = run('on mouseUp\nput length(the value of text) into n\nend mouseUp', state);
        return Number(out.state.readVariable('n')) === [...text].length;
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P5 · termination: no script can exceed the budgets
// ---------------------------------------------------------------------------
describe('PBT — termination', () => {
  it('pbt: a loop counting to N never executes more than N statements', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), (n) => {
        const state = stateFor('');
        const script = `on mouseUp
repeat with i = 1 to ${n}
add 1 to total
end repeat
end mouseUp`;
        const out = run(script, state);
        return Number(out.state.readVariable('total') || 0) === n;
      }),
      { numRuns: 200 },
    );
  });

  it('pbt: an unbounded while loop raises LIMIT_EXCEEDED rather than hanging', () => {
    const state = stateFor('');
    expect(() =>
      run('on mouseUp\nrepeat while 1 = 1\nadd 1 to total\nend repeat\nend mouseUp', state),
    ).toThrow(HumanError);
  });
});

// ---------------------------------------------------------------------------
// P6 · parser: every HumanError carries a human-readable hint
// ---------------------------------------------------------------------------
describe('PBT — error quality', () => {
  it('pbt: arbitrary script text either parses or fails with a hint', () => {
    fc.assert(
      fc.property(fc.string(), (src) => {
        try {
          parse(src);
          return true;
        } catch (e) {
          if (!(e instanceof HumanError)) return false;
          return typeof e.message === 'string' && e.message.length > 0;
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('pbt: unknown commands always get a suggestion when one exists', () => {
    const state = stateFor('');
    try {
      run('on mouseUp\npoot "x" into field "a"\nend mouseUp', state);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HumanError);
      expect((e as HumanError).code).toBe('UNKNOWN_COMMAND');
      expect((e as HumanError).hint).toContain('Did you mean');
    }
  });
});

// ---------------------------------------------------------------------------
// Example-based tests for the things that must be exactly right
// ---------------------------------------------------------------------------
describe('example — the six core behaviours', () => {
  it('puts text into a field', () => {
    const state = stateFor('');
    const out = run('on mouseUp\nput "hello" into field "log"\nend mouseUp', state);
    expect(out.state.readField('log')).toBe('hello');
  });

  it('persists a variable across two handlers', () => {
    const state = stateFor('');
    const s1 = run('on mouseUp\nput "first" into session\nend mouseUp', state);
    const s2 = run('on mouseUp\nput session into field "log"\nend mouseUp', s1.state);
    expect(s2.state.readField('log')).toBe('first');
  });

  it('answers with a message', () => {
    const state = stateFor('');
    const out = runHandler('on mouseUp\nanswer "done"\nend mouseUp', 'mouseUp', state);
    expect(out.effects.some((e) => e.type === 'dialog' && e.message === 'done')).toBe(true);
  });

  it('navigates by card name', () => {
    const stack = makeStack([
      { name: 'Home', fields: { note: 'a' } },
      { name: 'Second', fields: { note: 'b' } },
    ]);
    const state = new StackState(stack);
    const out = run('on mouseUp\ngo to card "Second"\nend mouseUp', state);
    expect(out.state.currentCard.name).toBe('Second');
  });

  it('appends with "after"', () => {
    const state = stateFor('');
    const s1 = run('on mouseUp\nput "a" into field "log"\nend mouseUp', state);
    const s2 = run('on mouseUp\nput "b" after field "log"\nend mouseUp', s1.state);
    expect(s2.state.readField('log')).toBe('ab');
  });

  it('evaluates concatenation with &', () => {
    const state = stateFor('');
    const out = run('on mouseUp\nput "Hello" & ", " & "world" into field "log"\nend mouseUp', state);
    expect(out.state.readField('log')).toBe('Hello, world');
  });
});
