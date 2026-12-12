# surface — writing surface

The writing interface registered into Rally's tab workspace: chapter tree, editor, setting library, assembly preview.

Responsibilities: presentation and interaction; the assembly preview visualizes engine's inspection report (hit reasons, budget, drop list).

Boundaries: reuse Rally infrastructure (theme tokens, streaming rendering, the quiet design rules); no home-grown widget system. No direct ledger edits — go through tools. No assembly decisions — go through engine.

## Phase 2 status

Only the `types.ts` interface definitions (the expected shape of Rally's three interfaces) and the `buildSurfaceModel` minimal prototype projection. Rally's three interfaces do not exist yet; nothing is wired up, and we do not pretend otherwise.
