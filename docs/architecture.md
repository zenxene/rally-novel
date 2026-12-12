# rally-novel architecture

Status: draft v0.2 (2026-12-12). The phase 1–3 logic layer is implemented; positioning is now a host-agnostic logic layer + dual host adapters (Rally / deepseek-harness).

## 1. Positioning and boundaries

rally-novel is a host-agnostic novel-writing plugin package (npm name @rally/novel), with its own repo and its own versioning. The host (Rally / deepseek-harness) provides the agent runtime, model access, memory, and plugin system; this package provides the writing vertical: tavern ecosystem compatibility, context assembly, consistency state, writing workflow, and the writing surface. The logic layer has zero host dependencies; host differences converge in adapters/<host>/.

Boundary principles:

- This package depends only on the host's public plugin surface (the host-agnostic interface expectations in section 3) and never imports any host's internal modules. The point of a separate repo is precisely to force clean interfaces — building it into the core invites backdoors and makes pluginization nominal only.
- Tavern assets contribute only static settings and the trigger/budget model; dynamic runtimes (MVU/EJS/regex) are not executed, and RP-oriented text does not enter canon.
- Canon authority belongs to the human: AI proposals carry evidence, and a human approves them into the ledger.

## 2. Five-layer architecture

### 2.1 compat — compatibility layer

Import/export of character cards, world books, and presets. Pure data conversion, no UI, no runtime dependencies, independently testable.

- Character cards: V2 is canonical (PNG `tEXt` chunk keyword `chara`, or JSON), V3 is read as a compatible superset (`ccv3`/CHARX); export writes V2 + backfills the V3 block. Unknown `extensions` keys pass through losslessly.
- World books: the entry model aligns with World Info (keys/secondary_keys/constant/position/insertion_order/budget/recursion/timed effects); ST-private fields pass through via extensions.
- Presets: compatible import of the `prompts + prompt_order` fragment pipeline; sampling parameters optional.
- Static/dynamic separation: classification on import — settings go to the setting library, RP text is archived as reference, dynamic scripts are only registered, never executed, and low-confidence entries stay pending review.

### 2.2 engine — assembly engine

Rally's take on World Info, and the core asset. Pure logic, deterministic, unit-testable. Input: the setting library + the current writing context. Output: the assembly result and an inspection report.

- Triggering: constant always-on / keyed keywords (secondary-key AND/NOT logic, regex, scan depth) / vectorized vector assistance (hit source labeled, off by default).
- Insertion positions: semantics aligned with the tavern's 8 positions, mapped to Rally context slots (resident layer / recall layer / near layer / trailing steering).
- Token budget: percentage or absolute value; overflow **explicitly reports** the drop list and reasons — silent dropping is forbidden.
- Recursive chaining: an entry's content triggers other entries, with a depth cap and cycle protection.
- Probability/grouping/timed effects: Trigger %, Inclusion Group, sticky/cooldown/delay — implemented as needed, semantics aligned with the tavern.
- Inspection report: each hit's reason, token usage, insertion position, and dropped items — the data source for the assembly preview.

### 2.3 tools — state tools

The controlled read/write surface for the consistency toolkit. The agent may change state only through tools, never by editing files directly.

- Ledgers: characters (state/injuries/possessions/knowledge/relations), foreshadowing (planted chapter/planned payoff/status), timeline (story-true vs. reader-revealed recorded separately), outline anchors (master outline → volume outline → chapter outline → beat, including forbidden_reveals against premature reveals).
- Three stages: pre-write brief (length-capped slice assembly) → post-write commit (fact-increment proposals with verbatim evidence) → review gate (deterministic checks: information isolation, overdue foreshadowing, timeline contradictions, style drift).
- Canon gate: increments start as a proposal and take effect only after human approval; nothing is written to disk before approval.
- Rolling summaries: chapter summaries + a global summary, updated after finalization.

### 2.4 skills — workflow

Planner/writer/reviewer division of labor, chapter workflow, style constitution template. Pure prompts and process, no code logic. Skills govern "how to do it"; tools govern "where the state is and how it is read/written under control".

### 2.5 surface — writing surface

Chapter tree, editor, setting library, assembly preview. Registered into the host workspace (Rally tab / dsh right-sidebar slot); streaming rendering, theme tokens, and the quiet design reuse host infrastructure — no parallel system of our own.

## 3. Host interfaces (dual adapters)

This package's entire dependency surface on the host: workspace-surface registration / tool registration / context assembly injection / canon approval flow. On the Rally side, the three interfaces still await a minimal core implementation (expected shape in surface/types.ts, Host* naming); on the deepseek-harness side the mechanisms already exist, and the adapter layer adapters/dsh/ already integrates tools/skills/context/approval flow (API re-verified 2026-12-12 against zenxene/deepseek-harness master acf9e35753), with a bundle layer at adapters/dsh/bundle/cordis.patch.yml and an exported `Config` Schemastery schema (the adapter layer's only dependency, `@deepseek-ai/schemastery`; the logic layer stays zero-dependency) so the loader validates the bundle patch `config:` block and fills defaults (`projectDir`, `worldBudgetTokens`, optional `skillsDir`) at load time — a plain install loads with no code changes. Mock-host load is tested; a real dsh host run is still pending, and no `engines.dsh` range is declared until the supported host version is confirmed (a wrong range would make installation refuse the bundle). The surface shares no code between the two hosts (Rally tab workspace vs. dsh React slot); the logic layer is shared.

### 3.1 Workspace-surface registration

```ts
interface SurfaceRegistry {
  registerSurface(def: {
    id: string;              // "rally-novel"
    title: string;
    icon?: string;
    mount: (host: SurfaceHost) => SurfaceHandle;
  }): Disposable;
}
```

The surface opens/closes in a Rally tab and its lifecycle is managed by Rally; this package is unaware of Rally's internal layout.

### 3.2 Tool registration

```ts
interface ToolRegistry {
  registerTool(def: {
    name: string;            // "novel_brief" / "novel_commit" / ...
    description: string;     // description for the LLM: when to use it, when not to
    inputSchema: JSONSchema;
    handler: (input: unknown, ctx: ToolContext) => Promise<ToolResult>;
  }): Disposable;
}
```

Tool output must be length-capped (a summary, or head + a continuation entry point); unbounded context dumps are forbidden. Tools that write canon must go through the proposal gate; handlers must not write to disk directly.

### 3.3 Context assembly injection

```ts
interface ContextAssembler {
  registerAssembler(def: {
    id: string;
    assemble: (req: AssembleRequest) => Promise<AssembleResult>;
  }): Disposable;
}

interface AssembleResult {
  slots: { position: SlotPosition; content: string; source: string }[];
  report: {
    hits: { entryId: string; reason: string; tokens: number }[];
    dropped: { entryId: string; reason: string }[];  // budget overflow reported explicitly
    totalTokens: number;
    budgetTokens: number;
  };
}
```

Before generation, Rally calls the registered assemblers and injects the slots into the corresponding context positions; the report feeds the assembly preview's inspection. An assembler must not rewrite user messages; it may only contribute setting slots.

## 4. Data model

### 4.1 Character cards (canonical V2)

A `spec/spec_version` envelope + `data`: name, description, personality, scenario, first_mes, mes_example, system_prompt, post_history_instructions, alternate_greetings, tags, creator, character_version, character_book, extensions (lossless pass-through). V3-only fields (nickname/assets/source, etc.) are stored in an extensions namespace on read and backfilled on export.

### 4.2 World book entries

keys, secondary_keys, selective_logic, content, constant, enabled, insertion_order, position, scan_depth, token_budget (book-level), recursion-related flags, trigger_percent, inclusion_group, timed_effects, extensions. content must be self-contained — only content enters the context.

### 4.3 Ledgers

- Characters: id, name, aliases, traits, state (chapter-varying fields carry chapter evidence), knowledge (the set of what they know), relations.
- Foreshadowing: id, description, planted_at (chapter), planned_payoff, status (open/paid/overdue).
- Timeline events: id, story_time, revealed_at (chapter), participants, description.
- Outline nodes: level (master/volume/chapter/beat), summary, forbidden_reveals, allowed_range.
- Fact-increment proposals: changes[], evidence (verbatim quotes), status (pending/approved/rejected).

### 4.4 Chapters

One Markdown file per chapter is the authoritative text source; frontmatter carries chapter number/title/status (draft/final)/summary reference. Git-friendly and diffable. Ledgers and the setting library are structured files (JSON), likewise diffable; no database as canonical — portability first.

## 5. Design rules

- Quiet, low-intrusion, low-disturbance: neutral greys, hierarchy by font size/grey level, no yellow-family or excessive accent colors, no accent borders/glow/gradients/shadows/decorative symbols/bright inverse blocks; the only accent color is a low-saturation grey-blue, borders are extremely weak neutrals.
- Restrained transitions on switching, 120–250ms ease-out; no hard cuts; respect prefers-reduced-motion.
- Inspectable context: the assembly preview is a core interface, not an accessory feature.
- Absorb references, don't copy them: tavern/NovelCrafter mechanisms are absorbed into Rally's style; their UI is not carried over.

## 6. Five-izations mapping

| Five-ization | Where it lands |
|---|---|
| Pluginization | This package as a whole is a dual-host writing plugin; each of compat/engine/tools/skills/surface can be toggled and versioned independently |
| Interfacization | Depends on the host only through its public plugin surface; layers communicate only through the defined data model and assembly report |
| Componentization | Surface components reuse host infrastructure (theme tokens, streaming rendering); no home-grown widget system |
| Modularization | Five layers with one-way dependencies: surface → tools/engine → compat; skills depend only on tool names and workflow conventions |
| Tokenization | Budget is a first-class citizen of the assembly engine; tool output is length-capped; briefs are length-capped slices — no full-volume injection |

## 7. MVP scope and acceptance

- **Phase 1 (prove the pipeline)**: compat import/export + engine assembly + assembly preview (minimal surface). Acceptance: a real tavern card + world book goes import → assemble → inspectable preview → export → usable back in the tavern, lossless round-trip.
- **Phase 2 (able to write)**: chapter editing surface + tools ledgers and the three stages + canon gate. Acceptance: 5 consecutive chapters with no character/foreshadowing drift; unapproved increments never reach disk.
- **Phase 3 (pleasant to use)**: skills workflow package + review gates + preset compatibility. Acceptance: a new user arriving with a card can start writing within 10 minutes.

Non-goals: standalone operation (detached from a host), executing tavern dynamic runtimes, vector triggering on by default, cloud sync, multi-user collaboration.
