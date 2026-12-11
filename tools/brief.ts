import { assemble, estimateTokens, type AssembleResult } from "../engine/assemble.ts";
import { outlineForChapter } from "./outline.ts";
import type { NovelProject } from "./project.ts";
import { getChapter } from "./project.ts";
import { selectSummaries } from "./summary.ts";
import type { Character, Foreshadow, OutlineNode } from "./types.ts";

export interface Brief {
  chapter: number; outline: OutlineNode[]; forbiddenReveals: string[];
  characters: Character[]; openForeshadows: Foreshadow[];
  world?: AssembleResult;
  summaries: ReturnType<typeof selectSummaries>;
  previousEnding: string; totalTokens: number; text: string;
}
export interface BriefOptions { worldBudgetTokens?: number; summaryBudgetTokens?: number; endingChars?: number }
/** 写前 brief：大纲锚点 + 相关台账 + 世界书组装 + 滚动摘要 + 上章结尾。可检视、限长。 */
export function buildBrief(p: NovelProject, chapter: number, opts: BriefOptions = {}): Brief {
  const outline = outlineForChapter(p.outline, chapter);
  const forbiddenReveals = outline.flatMap(n=>n.forbiddenReveals);
  const prev = getChapter(p, chapter-1);
  const previousEnding = prev ? prev.body.slice(-(opts.endingChars ?? 800)) : "";
  const contextText = [...outline.map(n=>`${n.title} ${n.summary}`), previousEnding].join("\n");
  const characters = p.ledger.characters.filter(c =>
    contextText.includes(c.name) || c.aliases.some(a=>a && contextText.includes(a)));
  const openForeshadows = p.ledger.foreshadows.filter(f => f.status === "open");
  const world = p.worldBook
    ? assemble(p.worldBook, [contextText], { budgetTokens: opts.worldBudgetTokens ?? 2048 })
    : undefined;
  const summaries = selectSummaries(p.summaries, opts.summaryBudgetTokens ?? 1024, chapter);
  const lines: string[] = [`# 写前 brief · 第${chapter}章`, "", "## 大纲锚点"];
  for (const n of outline) lines.push(`- [${n.level}] ${n.title}：${n.summary}`);
  if (forbiddenReveals.length) lines.push("", "## 禁止提前揭晓", ...forbiddenReveals.map(x=>`- ${x}`));
  lines.push("", "## 相关人物");
  for (const c of characters) lines.push(`- ${c.name}（${c.status}）状态 ${JSON.stringify(c.state)} 知情：${c.knowledge.join("；") || "无"}`);
  lines.push("", "## 未回收伏笔");
  for (const f of openForeshadows) lines.push(`- ${f.id}：${f.description}（埋于第${f.plantedChapter}章${f.plannedPayoffChapter?`，计划第${f.plannedPayoffChapter}章回收`:""}）`);
  if (world) { lines.push("", "## 世界书组装"); for (const s of world.slots) lines.push(`- [${s.source}] ${s.content}`);
    if (world.report.dropped.length) lines.push(`（预算丢弃 ${world.report.dropped.length} 条：${world.report.dropped.map(d=>d.entryId).join(", ")}）`); }
  lines.push("", "## 滚动摘要");
  for (const s of summaries.picked) lines.push(`- ${s.chapter==="global"?"全局":`第${s.chapter}章`}：${s.summary}`);
  if (previousEnding) lines.push("", "## 上章结尾", previousEnding);
  const text = lines.join("\n");
  return { chapter, outline, forbiddenReveals, characters, openForeshadows, world, summaries, previousEnding, totalTokens: estimateTokens(text), text };
}
