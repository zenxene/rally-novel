// dsh adapter layer: registers the host-agnostic logic layer into deepseek-harness.
// Re-verified 2026-12-12 against zenxene/deepseek-harness master acf9e35753:
//   tools -> ctx.tools.register(raw ToolDefinition) (defineTool lives in
//     @deepseek-ai/dsh-tools, not on ctx; raw definitions are accepted, so
//     this layer takes no host dependency and validates its own arguments)
//   skills -> ctx.skills.register(full SkillRegistration incl. body), read
//     from this package's skills/ directory at apply time
//   engine assembly -> ctx.systemPrompt.context() dynamic context, empty
//     unless a writing context is set (ordinary conversation is not polluted);
//     the system-prompt/assemble waterfall is an expert whole-assembly
//     transform and is deliberately not used
//   commit canon gate -> ctx.approval.request({agent, toolName, reason}),
//     only the `allowed-once` outcome enters canon; no approval service or
//     no calling agent means refuse (canon authority belongs to the human)
//   config -> exported `Config` (interface + same-named Schemastery schema,
//     the dsh plugin convention): the loader validates the cordis.yml /
//     bundle-patch `config:` block against it and fills defaults before
//     apply runs, so a plain install loads with no code changes.
//     @deepseek-ai/schemastery is this adapter layer's only dependency;
//     the logic layer (compat/engine/tools/skills) stays zero-dependency.
// The right-sidebar tab surface is a separate client plugin
// (@deepseek-ai/dsh-client-ui-sidebar-right, ctx.sidebarRightTabs) and is
// not part of this host adapter.
import Schema from "@deepseek-ai/schemastery";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "../../engine/assemble.ts";
import { buildBrief } from "../../tools/brief.ts";
import { approveProposal, proposeCommit, rejectProposal } from "../../tools/commit.ts";
import { loadProject, type NovelProject } from "../../tools/project.ts";
import { formatReview, reviewChapter } from "../../tools/review.ts";
import type { FactChange } from "../../tools/types.ts";
import type { DshContext, DshSkillRegistration, DshToolDefinition } from "./types.ts";

export type { DshApproval, DshApprovalOutcome, DshContext, DshSkillRegistration, DshToolDefinition, DshToolExec } from "./types.ts";

/**
 * Plugin configuration contract (cordis.yml / bundle patch `config:` block).
 * Every field has a default, so installing the bundle and enabling it with
 * no config at all still loads; point `projectDir` at a real novel project
 * before calling the tools.
 */
export interface Config {
  /** Novel project directory (plain-text project: one Markdown file per chapter + bible/ + ledger JSON). */
  projectDir: string;
  /** World book assembly budget (tokens). */
  worldBudgetTokens: number;
  /** Override the skills directory (defaults to this package's skills/). */
  skillsDir?: string;
}

export const Config: Schema<Partial<Config>, Config> = Schema.object({
  projectDir: Schema.string().default("./novel-project")
    .description("Novel project directory (one Markdown file per chapter + bible/ + ledger JSON)"),
  worldBudgetTokens: Schema.number().min(1).step(1).default(2048)
    .description("World book assembly budget in tokens; overflow drops are reported explicitly"),
  skillsDir: Schema.string()
    .description("Override the bundled skills directory (defaults to this package's skills/)"),
});

/** Programmatic options: the serializable Config plus host/test injection. */
export interface DshAdapterOptions extends Partial<Config> {
  /** Inject an already-loaded project instead of loading projectDir (tests / host-managed); not settable from cordis.yml. */
  getProject?: () => NovelProject;
}

/** Skills manifest: paths are relative to the package root. */
export const DSH_SKILLS = [
  { name: "novel-planner", path: "skills/novel-planner/SKILL.md" },
  { name: "novel-writer", path: "skills/novel-writer/SKILL.md" },
  { name: "novel-reviewer", path: "skills/novel-reviewer/SKILL.md" },
] as const;

const params = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false });
const num = { type: "number" };
const out = {
  schema: { type: "object", additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: "text" as const, text: JSON.stringify(value) }],
};

function loadSkillRegistrations(skillsDir?: string): DshSkillRegistration[] {
  const here = dirname(fileURLToPath(import.meta.url));
  // Source layout adapters/dsh/ and build layout dist/adapters/dsh/ both
  // resolve to the package-root skills/ directory.
  const roots = skillsDir ? [skillsDir] : [join(here, "../../skills"), join(here, "../../../skills")];
  return DSH_SKILLS.map(({ name, path }) => {
    let raw: string | undefined;
    let file = "";
    for (const root of roots) {
      file = join(root, name, "SKILL.md");
      try { raw = readFileSync(file, "utf8"); break; } catch { /* try next root */ }
    }
    if (raw === undefined) throw new Error(`dsh adapter: skill file not found for ${name} (${path})`);
    const description = raw.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? name;
    const content = raw.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
    return { name, description, content, source: "bundled", path: file };
  });
}

export function createDshAdapter(opts: DshAdapterOptions) {
  const project = (): NovelProject => {
    if (opts.getProject) return opts.getProject();
    if (opts.projectDir) return loadProject(opts.projectDir);
    throw new Error("dsh adapter requires projectDir or getProject");
  };
  let approvalOf = (_ctx?: DshContext) => undefined as DshContext["approval"];
  let writing: { chapter?: number; messages?: string[] } | null = null;
  let lastReport: unknown = null;

  const tools: DshToolDefinition[] = [
    {
      name: "novel_ledger",
      description: "Query a novel ledger summary (characters / open foreshadows / timeline counts and proposals awaiting review). Read-only; writing canon must go through novel_commit_propose + human approval.",
      parameters: params({}),
      output: out,
      execute: async () => {
        const p = project();
        return {
          title: p.meta.title,
          characters: p.ledger.characters.map(c => ({ id: c.id, name: c.name, status: c.status, knowledge: c.knowledge })),
          openForeshadows: p.ledger.foreshadows.filter(f => f.status === "open"),
          timelineCount: p.ledger.timeline.length,
          pendingProposals: p.proposals.filter(x => x.status === "pending").map(x => x.id),
        };
      },
    },
    {
      name: "novel_brief",
      description: "Assemble the pre-write brief for a chapter (outline anchor / do-not-reveal items / relevant characters / foreshadows / world book assembly with budget-drop report / rolling summaries / previous chapter ending). Must be called before writing a chapter.",
      parameters: params({ chapter: num }, ["chapter"]),
      output: out,
      execute: async (input) => {
        const brief = buildBrief(project(), Number(input.chapter), { worldBudgetTokens: opts.worldBudgetTokens });
        return { chapter: brief.chapter, totalTokens: brief.totalTokens, text: brief.text,
          dropped: brief.world?.report.dropped ?? [] };
      },
    },
    {
      name: "novel_review",
      description: "Run deterministic review on a chapter (knowledge leaks / forbidden reveals / overdue foreshadows / timeline / proper names / duplicate paragraphs); reports only, never edits the text.",
      parameters: params({ chapter: num }, ["chapter"]),
      output: out,
      execute: async (input) => {
        const report = reviewChapter(project(), Number(input.chapter));
        return { findings: report.findings, text: formatReview(report) };
      },
    },
    {
      name: "novel_commit_propose",
      description: "Register a post-write fact-delta proposal (each change with verbatim evidence from this chapter). Only registers the proposal and runs the gate; does not enter canon. Entering canon requires novel_commit_decide with human approval.",
      parameters: params({ chapter: num, changes: { type: "array", items: { type: "object", additionalProperties: true } } }, ["chapter", "changes"]),
      output: out,
      execute: async (input) => {
        const changes = input.changes as FactChange[];
        const { proposal, issues } = await proposeCommit(project(), Number(input.chapter),
          { extract: () => changes });
        return { proposalId: proposal.id, status: proposal.status, issues };
      },
    },
    {
      name: "novel_commit_decide",
      description: "Decide a canon proposal: approve must be confirmed by a human through the host approval flow (auto-approval is refused when there is no approval flow); reject dismisses it directly. Gate errors block approval.",
      parameters: params({ proposalId: { type: "string" }, decision: { type: "string", enum: ["approve", "reject"] } },
        ["proposalId", "decision"]),
      output: out,
      execute: async (input, exec) => {
        const p = project();
        const id = String(input.proposalId);
        if (input.decision === "reject") { rejectProposal(p, id); return { proposalId: id, status: "rejected" }; }
        const proposal = p.proposals.find(x => x.id === id);
        if (!proposal) throw new Error(`Proposal does not exist: ${id}`);
        const approval = approvalOf();
        if (!approval || exec.agent === undefined) return { proposalId: id, status: "pending",
          error: "Host has no approval flow; a canon proposal must not be auto-approved （不得自动批准） (canon authority belongs to the human)" };
        const outcome = await approval.request({
          agent: exec.agent,
          toolName: "novel_commit_decide",
          callId: exec.callId,
          reason: `Approve into canon: chapter ${proposal.chapter}, ${proposal.changes.length} fact changes\n` +
            proposal.changes.map(c => `- ${c.kind} (evidence: ${c.evidence})`).join("\n"),
          signal: exec.signal,
        });
        if (outcome !== "allowed-once") {
          if (outcome === "rejected") rejectProposal(p, id);
          return { proposalId: id, status: outcome === "rejected" ? "rejected" : "pending", approvalOutcome: outcome };
        }
        const issues = approveProposal(p, id);
        const after = p.proposals.find(x => x.id === id);
        return { proposalId: id, status: after?.status, issues };
      },
    },
  ];

  /** Context injection: only writing sessions (writing=true or carrying a chapter) assemble the world book; ordinary conversation is not polluted. */
  function assembleContext(req: { messages?: string[]; chapter?: number; writing?: boolean }) {
    if (!req.writing && req.chapter === undefined) return { slots: [], report: null };
    const p = project();
    if (!p.worldBook) return { slots: [], report: null };
    const messages = req.messages?.length ? req.messages
      : [buildBrief(p, req.chapter ?? 1, { worldBudgetTokens: opts.worldBudgetTokens }).text];
    const result = assemble(p.worldBook, messages, { budgetTokens: opts.worldBudgetTokens ?? 2048 });
    lastReport = result.report;
    return { slots: result.slots, report: result.report };
  }

  /** Mark the current session as a writing session for context injection; null clears it. */
  function setWritingContext(ctx: { chapter?: number; messages?: string[] } | null): void {
    writing = ctx;
  }

  /** Cordis plugin apply shape: registrations are effects, disposed on unload. */
  function apply(ctx: DshContext): void {
    approvalOf = () => ctx.approval;
    for (const def of tools) ctx.tools.register(def);
    if (ctx.skills) for (const s of loadSkillRegistrations(opts.skillsDir)) ctx.skills.register(s);
    if (ctx.systemPrompt) ctx.systemPrompt.context({
      name: "rally-novel:world-book",
      order: 2000,
      interpolate: false,
      text: () => {
        if (!writing) return "";
        const { slots } = assembleContext({ ...writing, writing: true });
        return slots.map(s => s.content).join("\n\n");
      },
    });
  }

  return { tools, skills: DSH_SKILLS, assembleContext, setWritingContext, apply,
    get lastAssemblyReport() { return lastReport; } };
}

/** Cordis plugin entry (bundle row name `@rally/novel/adapters/dsh`). */
export const name = "rally-novel";
export const inject = ["tools"];
export function apply(ctx: DshContext, config: Partial<Config> & Pick<DshAdapterOptions, "getProject"> = {}): void {
  // The loader normally hands apply a Config-validated, defaults-filled
  // object; re-validating here keeps a direct apply() (no config, partial
  // config, or a host that skips validation) loading the same way, and
  // invalid config still fails loud at load instead of half-configured.
  const { getProject, ...serializable } = config;
  createDshAdapter({ ...Config(serializable), getProject }).apply(ctx);
}

export default createDshAdapter;
