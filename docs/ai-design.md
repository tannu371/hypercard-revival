# AI Design — where the model lives, and why it lives there

This is the document to point judges at. It answers the question every reviewer
of an "X but with AI" project asks: *is the AI load-bearing, or is it a wrapper?*

---

## The failure mode we designed against

The obvious version of "HyperCard with AI" is a chat box that emits a whole app.
It demos beautifully and fails in three ways:

1. **It hallucinates syntax.** HyperTalk is a small, dead language that is barely
   represented in training data. A model asked for HyperTalk will produce
   confident, plausible, wrong code — exactly the behaviour documented in
   *Why AI Coding Tools Hallucinate*.
2. **It hallucinates your app.** It invents field names, card names, and
   handlers that don't exist in the user's stack.
3. **It fails silently.** The user runs it, nothing happens, and there is no
   explanation. For a non-programmer, that is the end of the session.

## The architecture we chose

**AI writes scripts. The interpreter runs them. Nothing else touches state.**

```
   user intent (plain English)
            │
            ▼
   ┌──────────────────┐
   │  GROUNDED PROMPT  │  ← carries the live command table from dialect.ts
   └──────────────────┘
            │
            ▼
   ┌──────────────────┐
   │   GATE 1 GROUND  │  reject constructs outside the allowed surface
   └──────────────────┘     (repeat forever, send, call)
            │
            ▼
   ┌──────────────────┐
   │   GATE 2 COMPILE │  must parse; must contain the requested handler
   └──────────────────┘
            │
            ▼
   ┌──────────────────┐
   │  GATE 3 BEHAVE   │  run headlessly on a COPY of the stack,
   └──────────────────┘  under statement/iteration budgets
            │
            ▼
   script offered to the user as a visible draft
```

The user always sees the script before it runs. A wrong answer is a *visible
draft*, never a silent corruption.

## Why each gate exists

| Gate | Catches | Without it |
|---|---|---|
| **Grounding** | `repeat forever`, `send`, invented commands | the app hangs or the user sees a syntax error they can't read |
| **Compile** | unparseable output, wrong handler name | a script that "looks fine" and does nothing |
| **Behave** | referencing a field that doesn't exist, divide by zero, runaway loops | a runtime error the non-programmer cannot diagnose |

The behavioural gate is the one that matters most. It runs the generated script
against a **clone** of the current stack — so the check itself can never damage
the user's data — and it runs with the same budgets as production, so a
generated infinite loop is caught in the validator rather than in the UI.

## The retry policy: exactly one

`authorScript` attempts the generation once, and if validation fails, repairs
and retries **once**, feeding the validator's own error message back to the
model. Then it gives up and shows the user the error with a hint.

Two attempts, not a loop. Agent retry loops are how a hackathon project spends
its last evening chasing a model that will never converge. A visible failure
with a good `HumanError` is a better product than an invisible retry storm.

## Grounding is the interesting part

The prompt is not "write HyperTalk". It is:

> here is the exact table of commands that exist, here are the fields that
> actually exist on this card, here are the cards in this stack, use nothing
> else.

That is the same lesson from the transcripts: **a docs/context source beats
re-prompting.** The `dialect.ts` file is simultaneously the parser's grammar,
the AI's knowledge base, and the generated documentation. One source of truth,
three consumers. When Kiro added a command, the AI could use it the same
commit — no prompt edit required.

## What "full" means here, honestly

The category brief was "HyperCard, revived, with today's innovations". Full
fidelity to 1987's HyperTalk is not achievable in a week and was never the
point. What is delivered:

- a real interpreter (tokenizer → parser → evaluator) for a documented subset
- real error recovery with suggestions and line numbers
- termination guarantees by construction
- an AI authoring loop that cannot inject invalid syntax or damage state

What is not delivered, and is stated as such in the video: `repeat forever`,
custom functions, visual effects, multi-window stacks. Stating the boundary is
what separates a scoped product from an unfinished one.

## The property tests this design produced

Running `npx vitest run` gives 41 tests. Four of them exist because the gates
above are only as good as the interpreter underneath:

- `pbt: never throws on arbitrary input` — 1,000 random strings through the tokenizer
- `pbt: arbitrary script text either parses or fails with a hint` — 1,000 random scripts
- `pbt: a loop counting to N never executes more than N statements`
- `pbt: no arbitrary word makes the suggestion engine throw` — 2,000 random words

The last one found a real bug during the build: `suggestCommand("__proto__")`
resolved to `Object.prototype` and crashed. Fixed by giving `SYNONYMS` a null
prototype and using `Object.hasOwn`. That is a bug no example test would have
written, and it is the single most concrete "property-based testing earned its
keep" story available for the submission write-up.
