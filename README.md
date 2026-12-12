# rally-novel

A host-agnostic novel-writing plugin package (@rally/novel) with dual adapters for Rally / deepseek-harness. The tavern ecosystem (character cards / world books / presets) plugs in through a compatibility layer, the agent writing workflow through skills and state tools, and the frontend is a writing surface inside Rally's tab workspace.

## Positioning

- **Not a standalone writing app**: the agent runtime, model access, memory, and plugin system are provided by the host; this package does not rebuild them.
- **Not a Rally core feature**: writing is a vertical scenario — separate repo, separate versioning, separate on/off switch. It plugs in only through the host's public plugin surface (workspace surface / tools / context assembly / approval flow) and never imports any host's internal modules; for the dsh adapter layer, see adapters/dsh/.
- **The ecosystem entry point is data**: users arrive carrying character cards and world books; lossless import and complete export are this package's differentiator — incomplete setting-library export is an industry-wide shortcoming.

## Five-layer architecture

| Layer | Directory | Responsibility |
|---|---|---|
| Compatibility layer | `compat/` | Import/export of character cards V2/V3, world books, and presets, with lossless pass-through of extensions. Pure data conversion, no UI, no runtime dependencies |
| Assembly engine | `engine/` | Rally's take on World Info: triggering, token budget, insertion positions, recursion; budget overflow is reported explicitly and assembly results are inspectable |
| State tools | `tools/` | Controlled read/write and validation of ledgers (characters/foreshadowing/timeline/knowledge), outline, and rolling summaries; pre-write brief, post-write commit, review gates |
| Workflow skills | `skills/` | Planner/writer/reviewer division of labor, chapter workflow, style constitution template. Pure prompts and process |
| Writing surface | `surface/` | Chapter tree, editor, setting library, assembly preview, registered into Rally's tab workspace |

See [docs/architecture.md](docs/architecture.md) for details.

## MVP in three phases

- **Phase 1 (prove the pipeline)**: character card/world book import + assembly engine + assembly preview, lossless export. Acceptance: a real tavern card goes import → assemble → export → usable back in the tavern.
- **Phase 2 (able to write)**: chapter editing surface + ledger tools + pre-write brief/post-write commit; ledger increments are proposed by the AI and enter canon only with human approval. Acceptance: 5 consecutive chapters with no drift in characters/foreshadowing.
- **Phase 3 (pleasant to use)**: skills workflow package, review gates, preset compatibility. Acceptance: a new user arriving with a card can start writing within 10 minutes.

Each phase is independently releasable; host interfaces converge through the dual adapters (Rally's three interfaces still pending in the core, the dsh adapter layer already landed).

## Relationship to Rally

Rally is the agent base; this package is its workspace-surface plugin. Rally core only adds the minimal implementation of three interfaces; this package's iteration, releases, and issues all live in this repo. Once the interfaces are stable and validated, we can decide whether to stay independent long-term or merge into the core — merging is just moving a directory, splitting is much harder, so independent first.

## Status

Phase 1 is implemented: compat import/export + engine assembly engine + preview, with lossless round-trips on real samples. Phase 2 is implemented (tools): a plain-text project model (one Markdown file per chapter + bible/ + ledger JSON), ledgers/outline/rolling summaries, pre-write brief, post-write commit proposals with a canon gate (nothing is written to disk before approval), and consistency review; the 5-chapter end-to-end test passes. Phase 3 is implemented: the skills workflow package (planner/writer/reviewer + style constitution template + chapter workflow), review gates (knowledge leakage/forbidden reveals/overdue foreshadowing/timeline/proper nouns/duplicate paragraphs, with structured reports folded into the commit gate), ST preset compatibility (slot pipeline → assembly slots, sampling pass-through, lossless export), and full project export-package round-trip. The surface is only host-agnostic interface definitions plus a minimal prototype model (Rally's three interfaces do not exist yet); the dsh adapter layer implements tools/skills/context/approval-flow integration (mock tests; API still to be re-checked against the latest local version), and packaging is fixed (@rally/novel + exports + dist, verified importable via a file: dependency). Fact extraction/summary generation are injected interfaces, not yet wired to a real model.
