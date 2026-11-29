/**
 * hypercard-messages — the HyperCard "full" dialect as data.
 *
 * This file is the single source of truth for what the interpreter accepts.
 * It is read by:
 *   - the parser (to know the keyword surface)
 *   - the AI panel (to ground the model in syntax that actually exists)
 *   - docs/language-reference.md generation
 *
 * Extending the language = adding a row here + a case in parser.ts +
 * a property test. Nothing else.
 */

export interface CommandSpec {
  /** Canonical HyperCard name, e.g. "put" */
  name: string;
  /** Alternative spellings HyperCard actually accepted */
  aliases?: string[];
  /** ARITY: free text describing the accepted form(s) */
  form: string;
  /** One-line description used in AI grounding + docs */
  summary: string;
  /** Stages this command exists in. "ai" = added by this revival. */
  since: 'hypercard' | 'revival';
  /** Grouping for the AI's "did you mean" retrieval */
  group: 'navigation' | 'text' | 'vars' | 'control' | 'dialogs' | 'maths' | 'strings' | 'datetime';
}

export const COMMANDS: CommandSpec[] = [
  // ---------- navigation ----------
  { name: 'go', form: 'go to card "NAME" | go next card | go previous card | go to first card | go to last card | go back',
    summary: 'Move to another card. "go back" pops the navigation history.', since: 'hypercard', group: 'navigation' },
  { name: 'find', form: 'find "TEXT"',
    summary: 'Find the first card whose fields contain TEXT and go to it.', since: 'hypercard', group: 'navigation' },

  // ---------- text & containers ----------
  { name: 'put', form: 'put EXPR into field "NAME" | put EXPR into VAR | put EXPR after field "NAME" | put EXPR before field "NAME"',
    summary: 'Place a value into a field or a variable. "after"/"before" append or prepend.', since: 'hypercard', group: 'text' },
  { name: 'answer', form: 'answer "MESSAGE"',
    summary: 'Show a modal dialog with MESSAGE and an OK button.', since: 'hypercard', group: 'dialogs' },
  { name: 'ask', form: 'ask "PROMPT" [with "DEFAULT"]',
    summary: 'Prompt for one line of text; result goes into the it variable.', since: 'hypercard', group: 'dialogs' },

  // ---------- maths ----------
  { name: 'add', form: 'add EXPR to VAR', summary: 'Numeric increment.', since: 'hypercard', group: 'maths' },
  { name: 'subtract', form: 'subtract EXPR from VAR', summary: 'Numeric decrement.', since: 'hypercard', group: 'maths' },
  { name: 'multiply', form: 'multiply VAR by EXPR', summary: 'Numeric multiply in place.', since: 'hypercard', group: 'maths' },
  { name: 'divide', form: 'divide VAR by EXPR', summary: 'Numeric divide in place. Division by zero raises a HumanError.', since: 'hypercard', group: 'maths' },

  // ---------- control flow ----------
  { name: 'if', form: 'if EXPR then STATEMENT [else STATEMENT] | if EXPR then \\n ... \\n end if',
    summary: 'Conditional. Single line or block form.', since: 'hypercard', group: 'control' },
  { name: 'repeat', aliases: ['repeat with', 'repeat while', 'repeat until', 'repeat forever'],
    form: 'repeat with VAR = A to B \\n ... \\n end repeat | repeat while EXPR ... end repeat | repeat until EXPR ... end repeat | repeat N times ... end repeat',
    summary: 'Bounded looping. Unlimited "repeat forever" is rejected by the AI panel.', since: 'hypercard', group: 'control' },
  { name: 'return', form: 'return EXPR', summary: 'Return a value from a function handler.', since: 'hypercard', group: 'control' },
  { name: 'exit', form: 'exit mouseUp | exit to top', summary: 'Leave the current handler.', since: 'hypercard', group: 'control' },

  // ---------- strings ----------
  { name: 'length', form: 'length(EXPR)', summary: 'Number of characters.', since: 'hypercard', group: 'strings' },
  { name: 'word', form: 'word N of EXPR', summary: 'Nth whitespace-delimited word.', since: 'hypercard', group: 'strings' },
  { name: 'char', form: 'char N of EXPR', summary: 'Nth character.', since: 'hypercard', group: 'strings' },
  { name: 'item', form: 'item N of EXPR', summary: 'Nth comma-delimited item.', since: 'hypercard', group: 'strings' },
  { name: 'upper', form: 'upper(EXPR)', summary: 'Uppercase.', since: 'revival', group: 'strings' },
  { name: 'lower', form: 'lower(EXPR)', summary: 'Lowercase.', since: 'revival', group: 'strings' },

  // ---------- meta ----------
  { name: 'number of cards', form: 'number of cards', summary: 'Total cards in the stack.', since: 'hypercard', group: 'navigation' },
  { name: 'the value of', form: 'the value of VAR', summary: 'Read a variable explicitly.', since: 'hypercard', group: 'vars' },
  { name: 'value', form: 'value(EXPR)', summary: 'Numeric coercion with HumanError on failure.', since: 'revival', group: 'maths' },

  // ---------- revival-only additions (§ the "with AI" part) ----------
  { name: 'log', form: 'log "TEXT"', summary: 'REVIVAL: append to the session trace shown in the debug panel.', since: 'revival', group: 'dialogs' },
  { name: 'describe card', form: 'describe card', summary: 'REVIVAL: ask the AI panel for a one-line description of the current card.', since: 'revival', group: 'dialogs' },
];

/** Handlers the runtime dispatches. Anything else is a HumanError. */
export const HANDLERS = [
  'mouseUp', 'mouseDown', 'openCard', 'closeCard', 'enterKey', 'tabKey',
] as const;

export type HandlerName = (typeof HANDLERS)[number];

/** The subset the AI panel is allowed to generate. Deliberately smaller. */
export const SAFE_FOR_AI = new Set([
  'put', 'go', 'answer', 'ask', 'add', 'subtract', 'multiply', 'divide',
  'if', 'repeat', 'length', 'word', 'char', 'item', 'upper', 'lower',
  'number of cards', 'the value of', 'value', 'log',
]);

export function commandTable(): string {
  return COMMANDS.map(
    (c) => `${c.name.padEnd(16)} ${c.form}\n${''.padEnd(17)}${c.summary}${c.since === 'revival' ? '  [REVIVAL ONLY]' : ''}`,
  ).join('\n');
}

export function findCommand(word: string): CommandSpec | undefined {
  const w = word.toLowerCase();
  return COMMANDS.find((c) => c.name === w || c.aliases?.includes(w));
}

/** Levenshtein edit distance — the right metric for "did you mean". */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(
        (prev[j] ?? 0) + 1,        // deletion
        (row[j - 1] ?? 0) + 1,     // insertion
        (prev[j - 1] ?? 0) + cost, // substitution
      );
    }
    prev = row;
  }
  return prev[b.length] ?? a.length;
}

/**
 * Suggestion used when the parser fails. Three signals, best first:
 *   1. semantic — the unknown word appears in a command's summary or form
 *      ("increment" -> add, because add's summary says "Numeric increment")
 *   2. prefix   — the word is a prefix/suffix of a command name
 *   3. typo     — small edit distance ("poot" -> put)
 * A semantic hit for "increment" is worth far more than a distance of 6.
 */
/**
 * Words a beginner is likely to type instead of the real command.
 *
 * Null-prototype on purpose. A plain object literal resolves `SYNONYMS["__proto__"]`
 * to Object.prototype — a truthy non-string — which crashed the suggestion engine.
 * Property-based testing found that, not an example test.
 * See tests/ai-author.test.ts > "prototype pollution".
 */
export const SYNONYMS: Record<string, string> = Object.assign(Object.create(null), {
  increment: 'add', decrement: 'subtract', increase: 'add', decrease: 'subtract',
  show: 'answer', print: 'answer', display: 'answer', alert: 'answer', message: 'answer',
  navigate: 'go', goto: 'go', jump: 'go', move: 'go', open: 'go',
  set: 'put', assign: 'put', store: 'put', write: 'put',
  ask_user: 'ask', prompt: 'ask', input: 'ask',
  search: 'find', lookup: 'find',
  count: 'number of cards',
});
// NOTE: "delte" and "incerement" resolve via a second pass below, because
// near-miss words can be closer to a synonym than to a command. That is the
// property test P7: a misspelling of a synonym still finds the command.

export function suggestCommand(word: string, max = 3): string[] {
  const w = word.toLowerCase();

  // 0. exact synonym — highest confidence, short-circuits everything.
  //    hasOwn guards against inherited keys like "__proto__" / "constructor".
  if (Object.hasOwn(SYNONYMS, w)) {
    const syn = SYNONYMS[w];
    if (typeof syn === 'string') {
      const spec = findCommand(syn);
      if (spec) return [spec.name];
    }
  }

  const scored = COMMANDS.map((c) => {
    const target = c.name.toLowerCase();
    const haystack = `${c.summary} ${c.form}`.toLowerCase();

    // 1. semantic: full-word appearance in the description
    const semantic = new RegExp(`\\b${escapeRegExp(w)}\\b`).test(haystack) ? -5 : 0;

    // 2. prefix / suffix
    const prefix = target.startsWith(w) || w.startsWith(target) ? -2 : 0;

    // 3. typo distance, scaled so short words must be close but 4-letter
    //    typos like "poot" still resolve
    const distance = editDistance(w, target);
    const allowedDistance = Math.max(2, Math.ceil(w.length / 3));
    const typo = distance <= allowedDistance ? distance : 99;

    return { name: c.name, score: semantic + prefix + typo };
  })
    .filter((s) => s.score < 99)
    .toSorted((a, b) => a.score - b.score);

  if (scored.length) return scored.slice(0, max).map((s) => s.name);

  // second pass: maybe the user misspelled a synonym rather than a command
  let bestSynonym: { cmd: string; distance: number } | undefined;
  for (const [syn, cmd] of Object.entries(SYNONYMS)) {
    const d = editDistance(w, syn);
    // one edit per three characters; short synonyms need to be closer
    if (d <= Math.max(1, Math.floor(syn.length / 3)) && (!bestSynonym || d < bestSynonym.distance)) {
      bestSynonym = { cmd, distance: d };
    }
  }
  if (bestSynonym) {
    const spec = findCommand(bestSynonym.cmd);
    if (spec) return [spec.name];
  }
  return [];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const DIALECT_VERSION = '2.0.0-revival';
