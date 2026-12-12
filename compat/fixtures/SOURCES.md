# Fixture sample sources and licenses

## Samples in the repo

| File | Source | License | Notes |
|---|---|---|---|
| `elden-nightreign-master.json` | https://github.com/jeremy-green/elden-ring-nightreign-lorebook `lorebooks/nightreign_master_complete.json` | MIT (Copyright (c) 2025 Jeremy Green) | A real community world book committed as-is: 77 entries in character_book form (keys/secondary_keys/insertion_order/enabled/position as strings). Content is Elden Ring Nightreign fan settings |
| `st-structure-card.json` | Field shapes taken from SillyTavern's official default card Seraphina (https://github.com/SillyTavern/SillyTavern `default/content/default_Seraphina.png`, repo AGPL-3.0) | All text self-made; only the field structure is borrowed | Structurally desensitized: top-level legacy mirror fields, extensions.talkativeness/world/depth_prompt, ST runtime fields inside character_book entry extensions (selectiveLogic/scan_depth/case_sensitive, etc.). The AGPL original card is not in the repo |
| `sample-card.json` / `sample-world.json` | Self-made | — | Phase 1 fixtures |
| `v3-card.json` | Self-made, fields aligned with https://github.com/kwaroran/character-card-spec-v3 (MIT) | — | assets/nickname/source/group_only_greetings/creator_notes_multilingual/creation_date, entry use_regex and @@depth decorator lines |
| `mvu-ejs-card.json` | Self-made, shape modeled on the common MVU (MagVarUpdate) + EJS variable-card structure | — | regex_scripts, tavern_helper scripts, [initvar] disabled entries, {{getvar}} macros, EJS templates; registered only, never executed |
| `large-world-150.json` | Self-made, generated | — | 150 entries in ST dictionary form, chained recursion (地点NNN neighboring-island references), for budget/recursion/performance testing |
| `chinese-dense-world.json` | Self-made, generated | — | 30 entries dense with Chinese keywords, for substring-trigger testing |
| `sample-preset.json` | Self-made, shape aligned with SillyTavern presets (prompts + prompt_order) | — | marker slots, injection slots, disabled slots, sampling parameters, unknown top-level fields, {{getvar}} dynamic registration |
| CHARX fixture (constructed independently in `test/charx.test.ts`) | Self-made, structure aligned with the CHARX section of SPEC_V3.md in https://github.com/kwaroran/character-card-spec-v3 (MIT) | — | card.json at the root, assets/background\|emotion/images, app-specific JSON at the root, stored+deflate mix; malicious packages (path escape/symlink/encryption) constructed in the same file |

## Real samples used for local validation only, not committed

- **SillyTavern official default card Seraphina PNG + Eldoria world book** (AGPL-3.0 repo): run locally through import → assemble → export → re-import; PNG ccv3 round-trip deeply equal, Eldoria export deeply equal to the original file. The originals are not committed; their structure is desensitized into `st-structure-card.json`.
- **character-card-spec-v2** (https://github.com/malfoyslastname/character-card-spec-v2): the repo has no LICENSE file; spec examples are a local reference only, not committed.
- **character-card-spec-v3** (MIT): spec text used as a field reference; samples are self-made.

## Compatibility issues found on real samples (fixed)

1. World book export injected default fields absent from the original (selectiveLogic/caseSensitive/disable): real entries routinely omit these fields, and injecting them breaks round-trip losslessness. Changed to not injecting defaults.
2. ST character_book puts selectiveLogic/case_sensitive/scan_depth in the entry's `extensions`: during normalization, when the top level is missing them they must be read from extensions as a fallback, otherwise secondary-key logic is silently ignored; on export they are written back to the original extensions keys, not re-injected at the top level.
3. ST-exported world books have entries as an object dictionary, character_book as an array: export preserves the original form; the two are never converted into each other.
4. The official ST card carries top-level legacy mirror fields (name/description/avatar/chat/create_date/talkativeness/fav/creatorcomment/tags): parsing and export preserve them as-is; the PNG contains both chara (V2) and ccv3 (V3) chunks, with ccv3 taking precedence.
