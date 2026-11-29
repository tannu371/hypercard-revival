/**
 * StackState — the plain data model. No React, no DOM, no I/O.
 * Everything the interpreter can observe lives here, so the interpreter
 * stays testable in plain Node.
 */
import { HumanError } from '../interpreter/errors';

export interface StackObject {
  id: string;
  type: 'field' | 'button' | 'label';
  /** percent-based, so a stack looks the same on any screen */
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  /** button only: the handler invoked on click */
  script?: string;
}

export interface Card {
  id: string;
  /** optional human name, used by `go to card "Name"` */
  name: string;
  background?: 'plain' | 'ruled' | 'grid' | 'card';
  objects: StackObject[];
}

export interface StackFile {
  format: 'hypercard-revival/1';
  name: string;
  cards: Card[];
  createdAt?: string;
  /** anything the author wants to remember between sessions */
  meta?: Record<string, string>;
}

export interface Effect {
  type: 'dialog' | 'prompt' | 'log' | 'navigate' | 'fieldChanged';
  message?: string;
  defaultValue?: string;
  value?: string;
  cardId?: string;
}

export interface EvaluationResult {
  state: StackState;
  effects: Effect[];
  /** value of `it`, returned to the host so `ask` can feed the next statement */
  it: string;
  /** true when a dialog is waiting: the host must resume with the answer */
  pending?: { kind: 'dialog' | 'prompt'; resolveWith?: string };
}

export const LIMITS = {
  /** max statements executed in one handler invocation */
  statements: 20_000,
  /** max loop iterations in one handler invocation */
  iterations: 10_000,
  /** max characters a single field can hold */
  fieldLength: 100_000,
} as const;

export class StackState {
  readonly stack: StackFile;
  currentCardIndex: number;
  variables: Record<string, string>;
  fields: Record<string, string>;
  history: number[];
  effects: Effect[] = [];
  it = '';
  private statementBudget = LIMITS.statements;
  private iterationBudget = LIMITS.iterations;

  constructor(stack: StackFile) {
    this.stack = stack;
    this.currentCardIndex = 0;
    this.variables = {};
    this.fields = {};
    this.history = [];
    // field values start from the authored text
    for (const card of stack.cards) {
      for (const obj of card.objects) {
        if (obj.type === 'field') this.fields[`${card.id}:${obj.id}`] = obj.text;
      }
    }
  }

  get currentCard(): Card {
    return this.stack.cards[this.currentCardIndex]!;
  }

  get cardNames(): string[] {
    return this.stack.cards.filter((c) => c.name).map((c) => c.name);
  }

  fieldKey(cardId: string, fieldId: string): string {
    return `${cardId}:${fieldId}`;
  }

  findFieldByName(name: string, preferCurrentCard = true): { cardId: string; objectId: string } | undefined {
    const lookup = (card: Card) =>
      card.objects.find(
        (o) => o.type === 'field' && o.id === name || o.type === 'field' && o.text === undefined && false,
      );

    const byIdOnCurrent = lookup(this.currentCard);
    if (preferCurrentCard && byIdOnCurrent) {
      return { cardId: this.currentCard.id, objectId: byIdOnCurrent.id };
    }
    for (const card of this.stack.cards) {
      const hit = lookup(card);
      if (hit) return { cardId: card.id, objectId: hit.id };
    }
    return undefined;
  }

  /** Field names in HyperCard are object names; we match on id then on label. */
  resolveField(name: string): { cardId: string; objectId: string; key: string } | undefined {
    const match = (card: Card) =>
      card.objects.find((o) => o.type === 'field' && (o.id === name || o.id.toLowerCase() === name.toLowerCase()));

    const onCurrent = match(this.currentCard);
    if (onCurrent) {
      return { cardId: this.currentCard.id, objectId: onCurrent.id, key: this.fieldKey(this.currentCard.id, onCurrent.id) };
    }
    for (const card of this.stack.cards) {
      const hit = match(card);
      if (hit) return { cardId: card.id, objectId: hit.id, key: this.fieldKey(card.id, hit.id) };
    }
    return undefined;
  }

  readField(name: string): string | undefined {
    const resolved = this.resolveField(name);
    return resolved ? (this.fields[resolved.key] ?? '') : undefined;
  }

  writeField(name: string, value: string, mode: 'into' | 'before' | 'after'): void {
    const resolved = this.resolveField(name);
    if (!resolved) {
      const available = this.currentCard.objects.filter((o) => o.type === 'field').map((o) => o.id);
      throw new HumanError({
        message: `There is no field called "${name}" on this card.`,
        hint: available.length ? `Fields here: ${available.join(', ')}.` : 'This card has no fields yet — add one in the inspector.',
        code: 'MISSING_FIELD',
      });
    }
    const existing = this.fields[resolved.key] ?? '';
    const next =
      mode === 'into' ? value : mode === 'before' ? value + existing : existing + value;
    this.fields[resolved.key] = next.slice(0, LIMITS.fieldLength);
    this.effects.push({ type: 'fieldChanged', value: resolved.key });
  }

  readVariable(name: string): string {
    if (name.toLowerCase() === 'it') return this.it;
    return this.variables[name] ?? '';
  }

  writeVariable(name: string, value: string): void {
    if (name.toLowerCase() === 'it') {
      this.it = value;
      return;
    }
    this.variables[name] = value;
  }

  navigateTo(target: { kind: string; name?: string }): void {
    // 'back' consumes history; every other navigation records it.
    if (target.kind !== 'back') this.history.push(this.currentCardIndex);

    const goToIndex = (idx: number) => {
      this.currentCardIndex = Math.max(0, Math.min(this.stack.cards.length - 1, idx));
      this.effects.push({ type: 'navigate', cardId: this.currentCard.id });
    };

    switch (target.kind) {
      case 'next': goToIndex(this.currentCardIndex + 1); return;
      case 'previous': goToIndex(this.currentCardIndex - 1); return;
      case 'first': goToIndex(0); return;
      case 'last': goToIndex(this.stack.cards.length - 1); return;
      case 'back': {
        const prev = this.history.pop();
        this.currentCardIndex = prev ?? 0;
        this.effects.push({ type: 'navigate', cardId: this.currentCard.id });
        return;
      }
      case 'card': {
        const name = target.name ?? '';
        // numeric index form: go to card 3
        if (/^\d+$/.test(name)) {
          goToIndex(Number(name) - 1);
          return;
        }
        const idx = this.stack.cards.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
        if (idx === -1) throw HumanError.unknownCard(name, this.cardNames);
        goToIndex(idx);
        return;
      }
      default:
        throw new HumanError({ message: 'I don\'t know where to go.', code: 'BAD_SYNTAX' });
    }
  }

  spendStatement(): void {
    this.statementBudget -= 1;
    if (this.statementBudget < 0) {
      throw HumanError.limitExceeded('statement', LIMITS.statements);
    }
  }

  spendIteration(): void {
    this.iterationBudget -= 1;
    if (this.iterationBudget < 0) {
      throw HumanError.limitExceeded('iteration', LIMITS.iterations);
    }
  }

  clone(): StackState {
    const copy = new StackState(this.stack);
    copy.currentCardIndex = this.currentCardIndex;
    copy.variables = { ...this.variables };
    copy.fields = { ...this.fields };
    copy.history = [...this.history];
    copy.effects = [...this.effects];
    copy.it = this.it;
    return copy;
  }
}
