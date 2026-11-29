# HyperTalk (Revival) — Language Reference

The complete surface this runtime accepts. Anything not listed here is a
`HumanError` with a suggestion. Generated from `src/interpreter/dialect.ts`,
which is the single source of truth.

---

## Shape of a script

A script is one or more handlers. One handler per event:

```hypercard
on mouseUp
  put "Hello" into field "greeting"
end mouseUp
```

Events: `mouseUp`, `mouseDown`, `openCard`, `closeCard`, `enterKey`, `tabKey`.

## Statements

| Command | Form | Notes |
|---|---|---|
| `put` | `put EXPR into field "NAME"` · `put EXPR into VAR` · `put EXPR after field "NAME"` · `put EXPR before field "NAME"` | `after`/`before` append or prepend. `put EXPR` alone writes to `it`. |
| `go` | `go to card "NAME"` · `go next card` · `go previous card` · `go to first card` · `go to last card` · `go back` | `go back` pops the navigation history. |
| `answer` | `answer "MESSAGE"` | Modal dialog, OK button. |
| `ask` | `ask "PROMPT"` · `ask "PROMPT" with "DEFAULT"` | Result lands in `it`. |
| `add` | `add EXPR to VAR` | Numeric. |
| `subtract` | `subtract EXPR from VAR` | Numeric. |
| `multiply` | `multiply VAR by EXPR` | Numeric. |
| `divide` | `divide VAR by EXPR` | Divide by zero is a `HumanError`, never `Infinity`. |
| `if` | `if EXPR then STATEMENT` · `if EXPR then / … / end if` | Single-line and block forms, optional `else`. |
| `repeat` | `repeat N times` · `repeat with i = A to B` · `repeat while EXPR` · `repeat until EXPR` | `repeat forever` is rejected. |
| `find` | `find "TEXT"` | Goes to the first card whose fields contain the text. |
| `log` | `log EXPR` | Revival-only: appends to the debug panel. |
| `return` | `return EXPR` | Sets `it`. |
| `exit` | `exit mouseUp` / `exit to top` | Leaves the handler. |

## Functions

| Function | Form | Notes |
|---|---|---|
| `length` | `length(EXPR)` or `length of EXPR` | Code points, not bytes. |
| `upper` / `lower` | `upper(EXPR)` | Revival-only additions. |
| `value` | `value(EXPR)` | Numeric coercion; raises `NOT_A_NUMBER` on failure. |

## Chunk expressions

`word N of EXPR` · `char N of EXPR` · `item N of EXPR` (comma-delimited)

Out-of-range indices return `""` — never an error. That matches HyperCard, and
it is property-tested (`char N of any string is empty or exactly one char`).

## Operators

Precedence, loosest to tightest:

```
or  <  and  <  not  <  is / is not / = / <> / < / > / <= / >=  <  &  <  + -  <  * /  <  unary -
```

- `&` concatenates. `is` compares numerically when both sides look numeric, otherwise case-insensitively as text.
- `not`, `and`, `or` treat `""`, `"0"`, and `"false"` as false.

## Errors

Every failure is a `HumanError` carrying a message, a line number, and a hint:

```
I don't know the command "increment". (line 2)
Did you mean: add?
```

Error codes: `UNKNOWN_COMMAND`, `MISSING_FIELD`, `BAD_SYNTAX`,
`UNBALANCED_BLOCK`, `UNKNOWN_CARD`, `NOT_A_NUMBER`, `DIVIDE_BY_ZERO`,
`UNKNOWN_HANDLER`, `LIMIT_EXCEEDED`, `BAD_STACK_FILE`.

## Safety budgets

No script can hang the app:

| Budget | Limit |
|---|---|
| Statements per handler invocation | 20,000 |
| Loop iterations per handler invocation | 10,000 |
| Characters per field | 100,000 |

Exceeding a budget raises `LIMIT_EXCEEDED` with the hint "It probably loops
forever. Check that your loop counter actually changes."

## The AI layer is not part of this dialect

`describe card` and the AI authoring panel generate scripts **in this
language**. The generator is grounded on this table, and every generated script
must compile and run headlessly before it is offered to a user. The interpreter
itself never calls a network.

## Deliberately not implemented (v1)

`repeat forever` · `send` / `call` · custom function definitions · visual
effects · menus, printing, sounds · multi-window stacks.

Each omission is a decision, not an oversight — see `docs/ai-design.md`.
