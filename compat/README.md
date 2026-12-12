# compat — compatibility layer

Import/export of character cards V2/V3, world books, and presets. Pure data conversion, no UI, no runtime dependencies, independently testable.

Responsibilities: reading/writing PNG `tEXt` chunks (`chara`/`ccv3`) and JSON/CHARX; V2 canonical, V3 superset-compatible; lossless pass-through of unknown `extensions` keys; static/dynamic separation on import (settings go to the setting library, RP text is archived, dynamic scripts are only registered, never executed, low-confidence entries stay pending review).

Boundaries: no trigger decisions (that is engine's job), no ledger writes (that is tools' job), no executing any in-card script. Acceptance: lossless import → export round-trips on real samples; samples go in `fixtures/` (only self-made or licensed samples; sources and licenses in `fixtures/SOURCES.md`; AGPL/unlicensed real samples are used for local validation only, structurally desensitized before entering the repo).

Phase 3: `preset.ts` ST preset compatibility — the prompts+prompt_order slot pipeline maps to assembly slots, sampling parameters pass through with annotation, dynamic content is only registered, export is lossless.

CHARX (`charx.ts`): `card.json` at the zip root + `assets/{type}/{images|audio|video|l2d|3d|ai|fonts|code|other}/`, referenced in-card as `embeded://path` (the spec spelling is one d short; `embedded://`/`__asset:` are also accepted on read). On import, the central directory is validated in full before extraction: path escape/absolute/drive-letter/backslash/duplicates/symlinks/encryption/over-limit reject the whole package; missing asset references are only reported. Unreferenced files and app-specific JSON at the root are preserved as-is and written back losslessly on export; exporting a V2 card as CHARX upgrades it to a V3 envelope.
