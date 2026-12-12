# skills — workflow

The prompt package for the writing workflow and division of labor: planner/writer/reviewer roles, chapter workflow, style constitution template.

Responsibilities: defining "how to do it" — process order, artifact formats, review checklists, resident rules and indexes.

Boundaries: pure prompts and process, no code logic, no direct reads/writes of state files; state always goes through tools. Settings themselves do not enter the resident layer; the resident layer holds only rules and indexes.

## Phase 3 implementation

- `novel-planner/SKILL.md` planner （编剧）: outline/beats/foreshadowing planning, three tiers of information release.
- `novel-writer/SKILL.md` writer （写手）: writes chapters from the brief + style constitution, producing the text and fact-increment proposals.
- `novel-reviewer/SKILL.md` reviewer （审校）: consistency/pacing/style review reports; reports only, never edits the text.
- `style-constitution-template.md` style constitution template; copy it to the project's `bible/style.md` and fill it in.
- `chapter-workflow.md` chapter workflow overview and the arrive-with-a-card-and-start-writing path.
