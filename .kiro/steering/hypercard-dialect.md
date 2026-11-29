# The HyperTalk Subset We Implement — AUTHORITATIVE

Any code that uses syntax outside this list is WRONG. Do not invent syntax.

## Statements supported (this is the complete list)
    put EXPR into field "NAME"
    put EXPR into VAR
    go to card "NAME"
    go to next card
    go to previous card
    add EXPR to VAR
    answer "MESSAGE"
    if EXPR then STATEMENT
    if EXPR then ... else ...

## Functions supported (complete list)
    length(x)
    number of cards
    the value of VAR
    random(n)

## Handlers you may script (complete list)
    on mouseUp
    on openCard
    on closeCard

## Deliberately NOT implemented — if asked for these, say so and refuse
    repeat/end repeat      (not in scope for v1)
    send / call            (not in scope)
    custom functions       (not in scope)
    visual effects         (not in scope)
    menus, printing, sounds

## Historical accuracy note
Real HyperTalk field references are `field "Name"` (space, not dot).
There is no `set ... to ...` form. `set` is not part of this dialect.
If you write `field.name` or `set field x to y`, it is a bug.