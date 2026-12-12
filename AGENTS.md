# AGENTS.md

Collaboration conventions for this repository. Communicate in English; keep technical terms in English.

## Positioning red lines

- This package's logic layer (compat/engine/tools/skills) is host-agnostic and plugs in only through the host's public plugin surface (Rally's three interfaces / deepseek-harness tools·skills·context·approval flow). Importing any host's internal modules or bypassing the surface with a backdoor connection is forbidden; host types may appear only in adapters/<host>/. When an interface is insufficient, change the interface definition first and record the rationale — do not work around it.
- Tavern assets contribute only static settings and the trigger/budget model. In-card dynamic runtimes (MVU/EJS/regex scripts) are not executed, only archived; RP-oriented text (first_mes, etc.) is not treated as canon.
- Canon authority belongs to the human: AI-proposed facts must carry evidence and enter the ledger only after human approval. Any path that writes canon automatically is a bug.

## Trap list (only pits actually fallen into; add as they are hit)

- Re-encoding a character-card PNG (converting to JPEG, platform compression) strips the `tEXt` chunk, leaving only the avatar — when an import fails, check this first; do not misdiagnose it as an unsupported format.
- Silent dropping on budget overflow is the tavern community's biggest source of confusion: this package's assembly engine must explicitly report what was dropped on overflow. Silence is forbidden.
- Vector triggering is unpredictable (stated officially by the tavern): deterministic triggering by default; vectors are auxiliary only and must label the hit source.
- Whole-word matching basically fails for Chinese keywords: Chinese keys default to substring/segmented matching; do not copy the English default.
- Unknown `extensions` keys must not be destroyed: import → export must pass them through losslessly. This is a compatibility-layer acceptance criterion, not an optional optimization.
- A project export package may come from someone else: on import, first validate in full that file paths do not escape the target directory (`../` once wrote outside the project, measured in the 2026-12-12 audit); on validation failure, reject the whole package and leave no half-finished output.
- Real entries routinely omit fields such as selectiveLogic/caseSensitive/disable; injecting defaults on export breaks round-trip losslessness (measured on real samples, 2026-12-11). ST character_book puts selectiveLogic/case_sensitive/scan_depth in the entry's extensions: when the top level is missing them, fall back to reading extensions, and on export write them back where they came from. The entries dictionary/array forms are preserved as-is on export, never converted into each other.

## Design rules

- Quiet, low-intrusion, low-disturbance: neutral greys, hierarchy by font size/grey level, no yellow-family or excessive accent colors, no accent borders/glow/gradients/shadows/decorative symbols/bright inverse blocks. The only accent color is a low-saturation grey-blue; borders are only extremely weak neutrals.
- Restrained transitions on switching, 120–250ms ease-out; no hard cuts; respect prefers-reduced-motion.
- Assembly results must be inspectable: the user can see what the model saw, why each entry hit, and what the budget dropped.

## Verification requirements

- Compatibility-layer changes: lossless import → export round-trip tests on real tavern card/world book samples; samples go in `compat/fixtures/` (mind copyright — only self-made or licensed samples).
- Assembly-engine changes: deterministic unit tests for triggering/budget/recursion, including overflow-report assertions.
- State-tool changes: gate tests for ledger increment proposal → approval → canon entry; nothing may be written to disk before approval.
- Reports must state: what changed, what was actually tested, what was not tested, and known degradations. Visual acceptance is judged by the maintainer on a real device; green CI is no substitute.
- Report new dependencies first (name, license, size, maintenance status) and wait for approval; zero dependencies preferred.

## Commit conventions

- `git add` with explicit paths; `git add -A`, reset --hard, clean, stash, force push, and skipping hooks are forbidden.
- Commit only when the maintainer asks; commit messages in English, explaining the change and the rationale.
- CHARX is a zip handed over by someone else: as with export packages, on import first validate the central directory paths in full (`../`/absolute/drive-letter/backslash/symlink/encryption/total decompressed size) before extracting; any hit rejects the whole package. `embeded://` is the spec spelling (one d short) — do not "correct" it to embedded on write-back.
