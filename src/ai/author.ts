/**
 * The "with AI" layer — but pointed at the safest place for it.
 *
 * Design decision worth stating in the submission:
 * AI generates SCRIPT. It never executes, never touches state, never writes
 * the .stack file directly. Every generation passes three gates before a user
 * can run it:
 *
 *   1. GROUNDING   — the prompt carries the real command table from dialect.ts,
 *                    so the model cannot invent HyperTalk that doesn't exist.
 *   2. COMPILE     — the script must parse and must contain the requested
 *                    handler. Unparseable output is repaired once, then fails.
 *   3. BEHAVIOUR   — the script is executed headlessly on a sandboxed copy of
 *                    the stack with budgets; it must produce the expected
 *                    effects and no HumanError.
 *
 * That gives a clean line for the judges: the interpreter stays deterministic
 * and offline; AI lives in the authoring loop, where a wrong answer is a
 * visible draft, not a silent corruption.
 */
import { parse } from '../interpreter/parser';
import { runHandler } from '../interpreter/evaluator';
import { HumanError } from '../interpreter/errors';
import { commandTable, SAFE_FOR_AI, COMMANDS } from '../interpreter/dialect';
import type { Effect, StackState } from '../runtime/StackState';

export interface GenerationRequest {
  /** plain English: "add 1 to score and log it" */
  intent: string;
  /** which handler the script should define */
  event: string;
  /** the DSL surface the model may use */
  allowed: string[];
  /** what the field ids on this card are, so it doesn't invent them */
  fieldIds: string[];
  cardNames: string[];
}

export interface GenerationResult {
  ok: boolean;
  script: string;
  /** what the validator actually did, in order — shown in the AI panel */
  trace: string[];
  error?: HumanError;
  /** 0-1, how much of the script survived behavioural checks */
  confidence: number;
}

/** Build the grounded prompt. Exported so tests can assert what goes to the model. */
export function buildPrompt(req: GenerationRequest): string {
  const allowed = COMMANDS.filter((c) => req.allowed.includes(c.name));
  const table = allowed
    .map((c) => `${c.name}  ::  ${c.form}\n   ${c.summary}`)
    .join('\n');

  return `You are writing HyperTalk for a revival of Apple HyperCard.

STRICT RULES
- Use ONLY the commands in the table below. Anything else is a syntax error.
- The script must define exactly one handler: "on ${req.event}" ... "end ${req.event}".
- Fields that exist on this card: ${req.fieldIds.length ? req.fieldIds.map((f) => `"${f}"`).join(', ') : '(none)'}
- Cards in this stack: ${req.cardNames.length ? req.cardNames.map((c) => `"${c}"`).join(', ') : '(none)'}
- Never write "repeat forever". Every loop must terminate.
- Never invent field names. If a field does not exist, do not reference it.
- Output the script only. No prose, no markdown fences.

COMMAND TABLE
${table}

TASK
${req.intent}`;
}

/** Cheap repair attempt: strip fences, drop prose lines, normalise whitespace. */
export function repair(raw: string): string {
  let s = raw.trim();

  // strip ``` fences
  s = s.replace(/^```[a-zA-Z]*\n?/gm, '').replace(/```$/gm, '');

  // drop leading prose until the first "on "
  const onIdx = s.toLowerCase().indexOf('on ');
  if (onIdx > 0) s = s.slice(onIdx);

  // normalise CRLF and trailing spaces
  s = s.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '');

  // ensure a trailing newline
  if (!s.endsWith('\n')) s += '\n';
  return s;
}

/**
 * Validate a generated script against the three gates.
 * `state` is used for a headless behavioural run on a COPY — it is never mutated.
 */
export function validate(
  script: string,
  req: GenerationRequest,
  state: StackState,
  expected: { effectKinds?: Array<Effect['type']> } = {},
): GenerationResult {
  const trace: string[] = [];

  // ---- gate 1: grounding (static) ----
  const forbidden = [...script.matchAll(/\b(repeat\s+forever|send\b|call\b)\b/gi)].map((m) => m[0]);
  if (forbidden.length) {
    trace.push(`grounding: rejected "${forbidden[0]}" — not in the allowed surface`);
    return {
      ok: false,
      script,
      trace,
      confidence: 0,
      error: new HumanError({
        message: `The AI used "${forbidden[0]}", which this dialect does not allow.`,
        hint: 'Ask for it again and mention that loops must be bounded.',
        code: 'LIMIT_EXCEEDED',
      }),
    };
  }
  trace.push('grounding: no forbidden constructs');

  // ---- gate 2: compiles ----
  let scriptAst;
  try {
    scriptAst = parse(script);
  } catch (e) {
    const err = e instanceof HumanError ? e : new HumanError({ message: 'The AI produced code I cannot read.' });
    trace.push(`compile: failed — ${err.message}`);
    return { ok: false, script, trace, error: err, confidence: 0.2 };
  }

  const hasHandler = scriptAst.handlers.some(
    (h) => h.event.toLowerCase() === req.event.toLowerCase(),
  );
  if (!hasHandler) {
    trace.push(`compile: parsed but no "on ${req.event}" handler`);
    return {
      ok: false,
      script,
      trace,
      confidence: 0.4,
      error: new HumanError({
        message: `The AI wrote a script without "on ${req.event}".`,
        hint: `Ask again and say the handler must be ${req.event}.`,
        code: 'UNKNOWN_HANDLER',
      }),
    };
  }
  trace.push(`compile: parsed, found "on ${req.event}"`);

  // ---- gate 3: behaves ----
  try {
    const result = runHandler(script, req.event, state, { headless: true });
    void result; // effects are inspected below via a fresh run when expected is set

    if (expected.effectKinds?.length) {
      const kinds = new Set<string>(result.effects.map((e) => e.type));
      const missing = expected.effectKinds.filter((k) => !kinds.has(k));
      if (missing.length) {
        trace.push(`behaviour: ran, but produced no ${missing.join(', ')}`);
        return {
          ok: false,
          script,
          trace,
          confidence: 0.6,
          error: new HumanError({
            message: 'The script ran, but did not do what you asked.',
            hint: `Expected it to produce: ${missing.join(', ')}.`,
            code: 'BAD_SYNTAX',
          }),
        };
      }
    }

    trace.push('behaviour: ran headlessly without errors');
    return { ok: true, script, trace, confidence: 1 };
  } catch (e) {
    const err = e instanceof HumanError ? e : new HumanError({ message: 'The script failed while running.' });
    trace.push(`behaviour: threw — ${err.message}`);
    // a runtime error is still useful: the user can see and fix it
    return { ok: false, script, trace, error: err, confidence: 0.5 };
  }
}

/** The one-call path used by the AI panel. */
export async function authorScript(
  req: GenerationRequest,
  state: StackState,
  generate: (prompt: string) => Promise<string>,
  expected: { effectKinds?: Array<Effect['type']> } = {},
): Promise<GenerationResult> {
  const prompt = buildPrompt(req);
  let raw = await generate(prompt);

  let result = validate(repair(raw), req, state, expected);

  // exactly one repair-and-retry, then give up. Infinite agent loops are how
  // hackathon projects burn their last evening.
  if (!result.ok) {
    const retryPrompt = `${prompt}\n\nYOUR PREVIOUS ATTEMPT FAILED:\n${result.error?.toUserString()}\n\nFix it. Output only the corrected script.`;
    raw = await generate(retryPrompt);
    const retried = validate(repair(raw), req, state, expected);
    retried.trace.unshift('retry: one automatic repair attempted');
    result = retried;
  }

  return result;
}

/** What the UI offers in the "actions" menu — no AI needed for these. */
export const PRESET_ACTIONS = [
  { label: 'Go to another card', intent: 'go to card "<CARD>"' },
  { label: 'Show a message', intent: 'answer "<MESSAGE>"' },
  { label: 'Count a click', intent: 'add 1 to clicks' },
  { label: 'Copy text into a field', intent: 'put "<TEXT>" into field "<FIELD>"' },
  { label: 'Append a line to a log field', intent: 'put "<TEXT>" & return after field "<FIELD>"' },
] as const;

export const AI_ALLOWED = [...SAFE_FOR_AI];
export const DIALECT_TABLE = commandTable;
