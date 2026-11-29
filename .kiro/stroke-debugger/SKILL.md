---
name: stroke-debugger
description: Diagnose interpreter bugs in the HyperCard runtime by isolating tokenizer, parser, and evaluator stages. Use when a stack misbehaves, a handler doesn't fire, or a property test fails.
---

## Diagnosis order (never skip a stage)

1. **Reproduce the smallest input.** Write the shortest handler that shows the bug.
   If you can't make it shorter, you haven't found the bug yet.
2. **Tokenizer**: dump tokens for the input. Are the words and strings right?
3. **Parser**: dump the AST. Is the shape right, or right-words-wrong-tree?
4. **Evaluator**: trace state changes. Is the tree right but the effect wrong?
5. **Runtime**: is the handler even dispatched? Check the event name against
   `dialect.ts`.

## Stop conditions
- If the fix requires a new statement, STOP and ask. Widening the dialect is a
  product decision, not a bug fix.

## Always finish with
- A property test that fails before the fix and passes after.
- One line in `docs/language-reference.md` if behaviour was ambiguous.