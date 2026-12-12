// dsh adapter layer: registers the host-agnostic logic layer into deepseek-harness.
// Mapping (based on the older online version; to be re-verified against the latest local version):
//   tools ledger/brief/commit/review -> ctx.tools.register(defineTool(...))
//   the three skills -> skill-filesystem discovery (this layer only declares the directory manifest)
//   engine assembly -> context injection (writing sessions only, to avoid polluting ordinary conversation)
//   commit canon gate -> interaction/ui-approval approval flow; without an approval flow nothing auto-enters canon
import { assemble } from "../../engine/assemble.ts";
import { buildBrief } from "../../tools/brief.ts";
import { approveProposal, proposeCommit, rejectProposal } from "../../tools/commit.ts";
import { loadProject, type NovelProject } from "../../tools/project.ts";
import { formatReview, reviewChapter } from "../../tools/review.ts";
import type { FactChange } from "../../tools/types.ts";
import type { DshContext, DshToolDefinition } from "./types.ts";

export type { DshApproval, DshContext, DshToolDefinition } from "./types.ts";

export interface DshAdapterOptions {
  /** Novel project directory; or inject an already-loaded project via getProject (tests / host-managed). */
  projectDir?: string;
  getProject?: () => NovelProject;
  /** World book assembly budget (tokens), default 2048. */
  worldBudgetTokens?: number;
}

/** Skills discovery manifest: paths are relative to the package root; the host skill-filesystem scans for SKILL.md. */
export const DSH_SKILLS = [
  { name: "novel-planner", path: "skills/novel-planner/SKILL.md" },
  { name: "novel-writer", path: "skills/novel-writer/SKILL.md" },
  { name: "novel-reviewer", path: "skills/novel-reviewer/SKILL.md" },
] as const;

const obj = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false });
const num = { type: "number" };

export function createDshAdapter(opts: DshAdapterOptions) {
  const project = (): NovelProject => {
    if (opts.getProject) return opts.getProject();
    if (opts.projectDir) return loadProject(opts.projectDir);
    throw new Error("dsh adapter requires projectDir or getProject");
  };
  let approvalOf = (_ctx?: DshContext) => undefined as DshContext["approval"];

  const tools: DshToolDefinition[] = [
    {
      name: "novel_ledger",
      description: "Query a novel ledger summary (characters / open foreshadows / timeline counts and proposals awaiting review). Read-only; writing canon must go through novel_commit_propose + human approval.",
      inputSchema: obj({}),
      handler: async () => {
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
      inputSchema: obj({ chapter: num }, ["chapter"]),
      handler: async (input) => {
        const brief = buildBrief(project(), Number(input.chapter), { worldBudgetTokens: opts.worldBudgetTokens });
        return { chapter: brief.chapter, totalTokens: brief.totalTokens, text: brief.text,
          dropped: brief.world?.report.dropped ?? [] };
      },
    },
    {
      name: "novel_review",
      description: "Run deterministic review on a chapter (knowledge leaks / forbidden reveals / overdue foreshadows / timeline / proper names / duplicate paragraphs); reports only, never edits the text.",
      inputSchema: obj({ chapter: num }, ["chapter"]),
      handler: async (input) => {
        const report = reviewChapter(project(), Number(input.chapter));
        return { findings: report.findings, text: formatReview(report) };
      },
    },
    {
      name: "novel_commit_propose",
      description: "Register a post-write fact-delta proposal (each change with verbatim evidence from this chapter). Only registers the proposal and runs the gate; does not enter canon. Entering canon requires novel_commit_decide with human approval.",
      inputSchema: obj({ chapter: num, changes: { type: "array", items: { type: "object" } } }, ["chapter", "changes"]),
      handler: async (input) => {
        const changes = input.changes as FactChange[];
        const { proposal, issues } = await proposeCommit(project(), Number(input.chapter),
          { extract: () => changes });
        return { proposalId: proposal.id, status: proposal.status, issues };
      },
    },
    {
      name: "novel_commit_decide",
      description: "Decide a canon proposal: approve must be confirmed by a human through the host approval flow (auto-approval is refused when there is no approval flow); reject dismisses it directly. Gate errors block approval.",
      inputSchema: obj({ proposalId: { type: "string" }, decision: { type: "string", enum: ["approve", "reject"] } },
        ["proposalId", "decision"]),
      handler: async (input) => {
        const p = project();
        const id = String(input.proposalId);
        if (input.decision === "reject") { rejectProposal(p, id); return { proposalId: id, status: "rejected" }; }
        const proposal = p.proposals.find(x => x.id === id);
        if (!proposal) throw new Error(`Proposal does not exist: ${id}`);
        const approval = approvalOf();
        if (!approval) return { proposalId: id, status: "pending",
          error: "Host has no approval flow; a canon proposal must not be auto-approved （不得自动批准） (canon authority belongs to the human)" };
        const ok = await approval.request({
          title: `Approve into canon: chapter ${proposal.chapter}, ${proposal.changes.length} fact changes`,
          detail: proposal.changes.map(c => `- ${c.kind} (evidence: ${c.evidence})`).join("\n"),
        });
        if (!ok) { rejectProposal(p, id); return { proposalId: id, status: "rejected" }; }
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
    return { slots: result.slots, report: result.report };
  }

  /** Register into the dsh ctx (Cordis plugin apply shape; exact signature to be re-verified against the latest local version). */
  function apply(ctx: DshContext): void {
    approvalOf = () => ctx.approval ?? ctx.interaction?.approval;
    for (const def of tools) ctx.tools.register(ctx.defineTool ? ctx.defineTool(def) : def);
    if (ctx.skills) for (const s of DSH_SKILLS) ctx.skills.register({ ...s });
    if (ctx.on) ctx.on("system-prompt/assemble", (payload) => {
      const req = (payload ?? {}) as { messages?: string[]; chapter?: number; writing?: boolean };
      return assembleContext(req);
    });
  }

  return { tools, skills: DSH_SKILLS, assembleContext, apply };
}

export default createDshAdapter;
