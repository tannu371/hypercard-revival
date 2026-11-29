# Technology Stack & Constraints

## Required
- TypeScript (strict mode) — no `any`, no `@ts-ignore` without a comment
- React 19 + Vite
- Zustand for app state
- Tailwind CSS for styling
- Vitest for unit tests, fast-check for property-based tests
- Deploy target: Vercel (static build, no server)

## Forbidden — and the reason
- NO backend, NO database, NO auth. A HyperCard stack is a single file that
  works offline. Adding a server would betray the thing being revived.
- NO LLM API calls at runtime in the stack viewer. The point is that the
  artefact runs without a network.
- NO component library (no MUI, no shadcn). The visual identity is 1-bit Mac
  aesthetics; a modern component library fights it.
- NO new dependency added without asking me first.

## Performance budget
- Cold load under 1.5s on a mid-range Android phone
- A 20-card stack must open in under 300ms
- Interpreter must evaluate a simple handler in under 16ms (one frame)

## Testing rules
- Every parser function gets a property test, not just an example test
- Property tests must state the property as a universal claim, e.g.
  "for any valid card name, navigating to it then back returns to the origin"