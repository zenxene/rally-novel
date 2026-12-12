// dsh 适配层：把宿主无关逻辑层注册进 deepseek-harness。
// 映射（线上旧版为准，待本地最新版复核）：
//   tools 台账/brief/commit/审校 -> ctx.tools.register(defineTool(...))
//   skills 三件套 -> skill-filesystem 发现（本层只声明目录清单）
//   engine 组装 -> context 注入（仅写作会话，避免污染普通对话）
//   commit canon 门禁 -> interaction/ui-approval 批准流，无批准流不自动入 canon
import { assemble } from "../../engine/assemble.ts";
import { buildBrief } from "../../tools/brief.ts";
import { approveProposal, proposeCommit, rejectProposal } from "../../tools/commit.ts";
import { loadProject, type NovelProject } from "../../tools/project.ts";
import { formatReview, reviewChapter } from "../../tools/review.ts";
import type { FactChange } from "../../tools/types.ts";
import type { DshContext, DshToolDefinition } from "./types.ts";

export type { DshApproval, DshContext, DshToolDefinition } from "./types.ts";

export interface DshAdapterOptions {
  /** 小说项目目录；或用 getProject 注入已加载项目（测试/宿主托管）。 */
  projectDir?: string;
  getProject?: () => NovelProject;
  /** 世界书组装预算（token），默认 2048。 */
  worldBudgetTokens?: number;
}

/** skills 发现清单：路径相对包根，宿主 skill-filesystem 扫描 SKILL.md。 */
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
    throw new Error("dsh adapter 需要 projectDir 或 getProject");
  };
  let approvalOf = (_ctx?: DshContext) => undefined as DshContext["approval"];

  const tools: DshToolDefinition[] = [
    {
      name: "novel_ledger",
      description: "查询小说台账摘要（人物/未回收伏笔/时间线计数与待审提议）。只读，写 canon 必须走 novel_commit_propose + 人批准。",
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
      description: "组装某章写前 brief（大纲锚点/禁止揭晓/相关人物/伏笔/世界书组装含预算丢弃报告/滚动摘要/上章结尾）。写章前必调。",
      inputSchema: obj({ chapter: num }, ["chapter"]),
      handler: async (input) => {
        const brief = buildBrief(project(), Number(input.chapter), { worldBudgetTokens: opts.worldBudgetTokens });
        return { chapter: brief.chapter, totalTokens: brief.totalTokens, text: brief.text,
          dropped: brief.world?.report.dropped ?? [] };
      },
    },
    {
      name: "novel_review",
      description: "对某章跑确定性审校（知情泄漏/禁止揭晓/伏笔超期/时间线/专名/重复段落），只报告不改文。",
      inputSchema: obj({ chapter: num }, ["chapter"]),
      handler: async (input) => {
        const report = reviewChapter(project(), Number(input.chapter));
        return { findings: report.findings, text: formatReview(report) };
      },
    },
    {
      name: "novel_commit_propose",
      description: "登记写后事实增量提议（每条附本章逐字证据）。只登记 proposal 并跑门禁，不入 canon；入 canon 需 novel_commit_decide 经人批准。",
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
      description: "决定一条 canon 提议：approve 必须经宿主批准流由人确认（无批准流时拒绝自动批准），reject 直接驳回。门禁 error 阻断批准。",
      inputSchema: obj({ proposalId: { type: "string" }, decision: { type: "string", enum: ["approve", "reject"] } },
        ["proposalId", "decision"]),
      handler: async (input) => {
        const p = project();
        const id = String(input.proposalId);
        if (input.decision === "reject") { rejectProposal(p, id); return { proposalId: id, status: "rejected" }; }
        const proposal = p.proposals.find(x => x.id === id);
        if (!proposal) throw new Error(`proposal 不存在: ${id}`);
        const approval = approvalOf();
        if (!approval) return { proposalId: id, status: "pending",
          error: "宿主无批准流，canon 提议不得自动批准（canon 权威归人）" };
        const ok = await approval.request({
          title: `批准入 canon：第${proposal.chapter}章 ${proposal.changes.length} 条事实增量`,
          detail: proposal.changes.map(c => `- ${c.kind}（证据：${c.evidence}）`).join("\n"),
        });
        if (!ok) { rejectProposal(p, id); return { proposalId: id, status: "rejected" }; }
        const issues = approveProposal(p, id);
        const after = p.proposals.find(x => x.id === id);
        return { proposalId: id, status: after?.status, issues };
      },
    },
  ];

  /** context 注入：仅写作会话（writing=true 或带 chapter）才组装世界书，普通对话不污染。 */
  function assembleContext(req: { messages?: string[]; chapter?: number; writing?: boolean }) {
    if (!req.writing && req.chapter === undefined) return { slots: [], report: null };
    const p = project();
    if (!p.worldBook) return { slots: [], report: null };
    const messages = req.messages?.length ? req.messages
      : [buildBrief(p, req.chapter ?? 1, { worldBudgetTokens: opts.worldBudgetTokens }).text];
    const result = assemble(p.worldBook, messages, { budgetTokens: opts.worldBudgetTokens ?? 2048 });
    return { slots: result.slots, report: result.report };
  }

  /** 注册进 dsh ctx（Cordis 插件 apply 形状；具体签名待本地最新版复核）。 */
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
