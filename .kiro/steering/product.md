# Product Overview

## What this is
A browser-based HyperCard runtime and authoring environment. Users open a
`.stack` file, interact with a working stack of cards, and — critically — can
create their own stack by placing buttons and fields and attaching behaviour,
without writing JavaScript.

## Why it exists
HyperCard (Apple, 1987–2004) let non-programmers build working software for
their own community: classroom trackers, clinic checklists, library catalogues,
club rosters. When Apple discontinued it, the *product* disappeared but so did
a *capability*: ordinary people authoring their own tools.

The software that replaced it (Notion, Airtable, Google Sheets) is hosted,
account-gated, and cloud-dependent. That is fine for an office and useless for a
rural clinic with intermittent connectivity, or a teacher who wants one file she
owns and can change herself.

## Who this is for (in priority order)
1. **A rural clinic health worker** who needs an offline 6-card patient intake
   tool and cannot commission software.
2. **A school teacher** who wants a reading log her students can use on a
   classroom tablet with no accounts.
3. **A hobbyist archivist** who wants to preserve and run an old HyperCard stack.

## What "done" means for this project
- A first-time user can open a stack and understand it in under 10 seconds.
- A non-technical user can add a button to a card and make it go to another
  card, in under 2 minutes, with no error message.
- A stack exports to one file and runs identically after import on another
  device.

## What this project is NOT
- It is not a full HyperTalk implementation. A documented subset is the goal.
- It is not a cloud product. No accounts, no server, no sync.
- It is not a HyperCard emulator. We revive the idea, not the 1984 Macintosh.