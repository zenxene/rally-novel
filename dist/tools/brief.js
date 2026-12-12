import { assemble, estimateTokens } from "../engine/assemble.js";
import { outlineForChapter } from "./outline.js";
import { getChapter } from "./project.js";
import { selectSummaries } from "./summary.js";
/** Pre-write brief: outline anchor + relevant ledger entries + world book assembly + rolling summaries + previous chapter ending. Inspectable and length-capped. */
export function buildBrief(p, chapter, opts = {}) {
    const outline = outlineForChapter(p.outline, chapter);
    const forbiddenReveals = outline.flatMap(n => n.forbiddenReveals);
    const prev = getChapter(p, chapter - 1);
    const previousEnding = prev ? prev.body.slice(-(opts.endingChars ?? 800)) : "";
    const contextText = [...outline.map(n => `${n.title} ${n.summary}`), previousEnding].join("\n");
    const characters = p.ledger.characters.filter(c => contextText.includes(c.name) || c.aliases.some(a => a && contextText.includes(a)));
    const openForeshadows = p.ledger.foreshadows.filter(f => f.status === "open");
    const world = p.worldBook
        ? assemble(p.worldBook, [contextText], { budgetTokens: opts.worldBudgetTokens ?? 2048 })
        : undefined;
    const summaries = selectSummaries(p.summaries, opts.summaryBudgetTokens ?? 1024, chapter);
    const lines = [`# Pre-write brief （写前 brief） · Chapter ${chapter} （第${chapter}章）`, "", "## Outline anchor （大纲锚点）"];
    for (const n of outline)
        lines.push(`- [${n.level}] ${n.title}: ${n.summary}`);
    if (forbiddenReveals.length)
        lines.push("", "## Do not reveal early", ...forbiddenReveals.map(x => `- ${x}`));
    lines.push("", "## Relevant characters");
    for (const c of characters)
        lines.push(`- ${c.name} (${c.status}) state ${JSON.stringify(c.state)} knowledge: ${c.knowledge.join("; ") || "none"}`);
    lines.push("", "## Open foreshadows");
    for (const f of openForeshadows)
        lines.push(`- ${f.id}: ${f.description} (planted in chapter ${f.plantedChapter}${f.plannedPayoffChapter ? `, planned payoff in chapter ${f.plannedPayoffChapter}` : ""})`);
    if (world) {
        lines.push("", "## World book assembly");
        for (const s of world.slots)
            lines.push(`- [${s.source}] ${s.content}`);
        if (world.report.dropped.length)
            lines.push(`(budget dropped ${world.report.dropped.length} entries: ${world.report.dropped.map(d => d.entryId).join(", ")})`);
    }
    lines.push("", "## Rolling summaries");
    for (const s of summaries.picked)
        lines.push(`- ${s.chapter === "global" ? "Global" : `Chapter ${s.chapter}`}: ${s.summary}`);
    if (previousEnding)
        lines.push("", "## Previous chapter ending", previousEnding);
    const text = lines.join("\n");
    return { chapter, outline, forbiddenReveals, characters, openForeshadows, world, summaries, previousEnding, totalTokens: estimateTokens(text), text };
}
