# tools — state tools

The controlled read/write surface for consistency state, registered as Rally tools for the agent to call.

Responsibilities: ledgers (characters/foreshadowing/timeline/knowledge), outline anchors, rolling summaries; pre-write brief, post-write commit fact-increment proposals, review gates (information isolation/overdue foreshadowing/timeline contradictions).

Boundaries: the agent may change state only through tools; canon changes start as a proposal with evidence and are written to disk only after human approval — unapproved changes do not take effect. Tool output is length-capped; unbounded context dumps are forbidden.

## Phase 2 implementation

- `project.ts` project model: `project.json` + `chapters/NNNN-标题.md` + `bible/` + `ledger.json`/`outline.json`/`summaries.json`/`proposals.json`, plain text and git-friendly.
- `ledger.ts` ledger validation: referential integrity, state machines, overdue foreshadowing, timeline inversion.
- `brief.ts` pre-write brief: outline anchors + relevant ledgers + world book assembly (reusing engine) + rolling summaries + the previous chapter's ending.
- `commit.ts` post-write proposals and gate: evidence must come verbatim from this chapter's text; only approval enters canon and writes to disk; rejection/non-approval leaves the ledger unchanged.
- `summary.ts` rolling summary storage and budget trimming; generation is injected by an external model.
- `review.ts` review gate: knowledge leakage/forbidden reveals/overdue foreshadowing/timeline/proper nouns/duplicate paragraphs, structured report (level/location/evidence/suggestion), folded into the commit gate.
- `bundle.ts` full export package: chapters+bible+ledgers+outline+summaries+character cards/world books (ST form), re-import round-trip.
