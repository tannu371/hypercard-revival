# Project Structure

src/
├── interpreter/
│   ├── tokenizer.ts        # source text -> tokens
│   ├── parser.ts           # tokens -> AST
│   ├── evaluator.ts        # AST -> side effects on StackState
│   ├── dialect.ts          # THE list of supported statements/commands
│   └── errors.ts           # HumanError: message + offending line + hint
├── runtime/
│   ├── StackState.ts       # cards, fields, variables, current card
│   └── handlers.ts         # event dispatch: mouseUp, openCard, etc.
├── editor/
│   ├── CardCanvas.tsx      # renders a card + its objects
│   ├── Inspector.tsx       # edit selected object's properties
│   └── HandlerEditor.tsx   # attach a handler to a button
├── ui/
│   ├── StackViewer.tsx
│   ├── Onboarding.tsx
│   └── States.tsx          # empty / error / loading
├── examples/
│   ├── reading-log.stack.json
│   └── clinic-triage.stack.json
└── main.tsx

## Naming
- Files: kebab-case. Components: PascalCase. Functions: camelCase.
- Every user-visible string lives in `src/ui/strings.ts`. No inline copy.
- Parsers never throw raw errors — always `HumanError` with a hint.

## Rules
- The interpreter has zero React imports. It must be testable in plain Node.
- The editor never generates JavaScript source. It only writes stack JSON.
- Any new supported HyperTalk statement requires: a line in `dialect.ts`,
  a property test, and a line in the language reference doc.