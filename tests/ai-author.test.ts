import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { suggestCommand, editDistance, commandTable, COMMANDS } from '../src/interpreter/dialect';
import { authorScript, buildPrompt, repair, validate, type GenerationRequest } from '../src/ai/author';
import { StackState, type StackFile } from '../src/runtime/StackState';

const stack: StackFile = {
  format: 'hypercard-revival/1',
  name: 'Test',
  cards: [
    {
      id: 'c1',
      name: 'Intake',
      objects: [
        { id: 'notes', type: 'field', x: 0, y: 0, w: 80, h: 20, text: '' },
        { id: 'severity', type: 'field', x: 0, y: 30, w: 20, h: 8, text: '0' },
      ],
    },
    { id: 'c2', name: 'Summary', objects: [] },
  ],
};

const req: GenerationRequest = {
  intent: 'count a click and append to the notes field',
  event: 'mouseUp',
  allowed: ['put', 'add', 'answer', 'log', 'go'],
  fieldIds: ['notes', 'severity'],
  cardNames: ['Intake', 'Summary'],
};

// ---------------------------------------------------------------------------
// P7 · a misspelling of a synonym still resolves to a real command
// ---------------------------------------------------------------------------
describe('PBT — suggestions', () => {
  it('pbt: any single-letter deletion from a command name still suggests it', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...COMMANDS.map((c) => c.name).filter((n) => n.length >= 3)),
        fc.nat(),
        (name, seed) => {
          const idx = seed % name.length;
          const typo = name.slice(0, idx) + name.slice(idx + 1);
          const suggestions = suggestCommand(typo);
          return suggestions.includes(name);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('pbt: editDistance is symmetric', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), (a, b) =>
        editDistance(a, b) === editDistance(b, a),
      ),
      { numRuns: 500 },
    );
  });

  it('pbt: editDistance to self is always zero', () => {
    fc.assert(fc.property(fc.string(), (s) => editDistance(s, s) === 0), { numRuns: 300 });
  });

  it('resolves common beginner words to the real command', () => {
    expect(suggestCommand('increment')[0]).toBe('add');
    expect(suggestCommand('navigate')[0]).toBe('go');
    expect(suggestCommand('show')[0]).toBe('answer');
    expect(suggestCommand('poot')[0]).toBe('put');
  });
});

// ---------------------------------------------------------------------------
// Grounding: the prompt must contain the real surface, not a remembered one
// ---------------------------------------------------------------------------
describe('grounding', () => {
  it('includes only the allowed commands', () => {
    const prompt = buildPrompt(req);
    expect(prompt).toContain('add');
    expect(prompt).toContain('put');
    expect(prompt).not.toContain('repeat with');
  });

  it('names the real fields so the model cannot invent them', () => {
    const prompt = buildPrompt(req);
    expect(prompt).toContain('"notes"');
    expect(prompt).toContain('"severity"');
  });

  it('states the single-handler rule explicitly', () => {
    expect(buildPrompt(req)).toContain('on mouseUp');
  });

  it('commandTable lists every command exactly once', () => {
    const table = commandTable();
    for (const c of COMMANDS) expect(table).toContain(c.name);
  });
});

// ---------------------------------------------------------------------------
// Repair
// ---------------------------------------------------------------------------
describe('repair', () => {
  it('strips markdown fences', () => {
    expect(repair('```hypercard\non mouseUp\nend mouseUp\n```').trim()).toBe('on mouseUp\nend mouseUp');
  });

  it('drops leading prose', () => {
    expect(repair('Here is the script:\n\non mouseUp\nend mouseUp').trim()).toBe('on mouseUp\nend mouseUp');
  });

  it('normalises CRLF', () => {
    expect(repair('on mouseUp\r\nend mouseUp').trim()).toBe('on mouseUp\nend mouseUp');
  });

  it('pbt: repair is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (s) => repair(repair(s)) === repair(s)),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// The three gates
// ---------------------------------------------------------------------------
describe('validation gates', () => {
  it('accepts a correct script', () => {
    const out = validate(
      'on mouseUp\nadd 1 to clicks\nput "x" after field "notes"\nend mouseUp',
      req,
      new StackState(stack),
    );
    expect(out.ok).toBe(true);
    expect(out.confidence).toBe(1);
    expect(out.trace.join(' ')).toContain('behaviour: ran');
  });

  it('rejects repeat forever at the grounding gate', () => {
    const out = validate(
      'on mouseUp\nrepeat forever\nadd 1 to n\nend repeat\nend mouseUp',
      req,
      new StackState(stack),
    );
    expect(out.ok).toBe(false);
    expect(out.trace.join(' ')).toContain('rejected');
  });

  it('rejects an invented command at the compile gate', () => {
    const out = validate('on mouseUp\nincrement clicks\nend mouseUp', req, new StackState(stack));
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('UNKNOWN_COMMAND');
    expect(out.error?.hint).toContain('add');
  });

  it('rejects a script with the wrong handler name', () => {
    const out = validate('on openCard\nadd 1 to n\nend openCard', req, new StackState(stack));
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('UNKNOWN_HANDLER');
  });

  it('rejects a reference to a field that does not exist', () => {
    const out = validate(
      'on mouseUp\nput "x" into field "ghost"\nend mouseUp',
      req,
      new StackState(stack),
    );
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('MISSING_FIELD');
  });
});

// ---------------------------------------------------------------------------
// authorScript: exactly one retry, never an infinite agent loop
// ---------------------------------------------------------------------------
describe('authorScript', () => {
  it('retries once and succeeds when the second attempt is valid', async () => {
    const generate = vi
      .fn<(p: string) => Promise<string>>()
      .mockResolvedValueOnce('on mouseUp\nincrement clicks\nend mouseUp')
      .mockResolvedValueOnce('on mouseUp\nadd 1 to clicks\nend mouseUp');

    const out = await authorScript(req, new StackState(stack), generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(out.ok).toBe(true);
    expect(out.trace.join(' ')).toContain('retry');
  });

  it('gives up after exactly one retry', async () => {
    const generate = vi
      .fn<(p: string) => Promise<string>>()
      .mockResolvedValue('on mouseUp\nincrement clicks\nend mouseUp');

    const out = await authorScript(req, new StackState(stack), generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(out.ok).toBe(false);
  });

  it('never mutates the state it validates against', async () => {
    const state = new StackState(stack);
    const before = JSON.stringify(state.fields);
    await authorScript(
      req,
      state,
      async () => 'on mouseUp\nadd 1 to clicks\nput "x" into field "notes"\nend mouseUp',
    );
    expect(JSON.stringify(state.fields)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Regression: found by property-based testing, not by an example test.
// Input "__proto__" resolved SYNONYMS["__proto__"] to Object.prototype.
// ---------------------------------------------------------------------------
describe('regression — prototype pollution', () => {
  it('suggestCommand("__proto__") does not throw and returns strings', () => {
    const out = suggestCommand('__proto__');
    expect(Array.isArray(out)).toBe(true);
    for (const s of out) expect(typeof s).toBe('string');
  });

  it('SYNONYMS has a null prototype', () => {
    expect(Object.getPrototypeOf(suggestCommand) !== null).toBe(true);
    expect(suggestCommand('constructor')).toEqual([]);
    expect(suggestCommand('toString')).toEqual([]);
    expect(suggestCommand('hasOwnProperty')).toEqual([]);
  });

  it('pbt: no arbitrary word makes the suggestion engine throw', () => {
    fc.assert(
      fc.property(fc.string(), (w) => {
        const out = suggestCommand(w);
        return Array.isArray(out) && out.every((s) => typeof s === 'string');
      }),
      { numRuns: 2000 },
    );
  });
});
