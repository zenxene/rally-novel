import { estimateTokens } from "../engine/assemble.js";
export function setChapterSummary(s, chapter, summary) {
    const entry = { chapter, summary, tokens: estimateTokens(summary) };
    const i = s.chapters.findIndex(c => c.chapter === chapter);
    if (i >= 0)
        s.chapters[i] = entry;
    else
        s.chapters.push(entry);
    s.chapters.sort((a, b) => a.chapter - b.chapter);
}
/** Select summaries within budget: global summary first, then most recent chapters; dropped ones are listed explicitly. */
export function selectSummaries(s, budgetTokens, beforeChapter = Infinity) {
    const picked = [];
    const dropped = [];
    let used = 0;
    if (s.global) {
        const t = estimateTokens(s.global);
        picked.push({ chapter: "global", summary: s.global, tokens: t });
        used += t;
    }
    const recent = s.chapters.filter(c => c.chapter < beforeChapter).sort((a, b) => b.chapter - a.chapter);
    for (const c of recent) {
        if (used + c.tokens <= budgetTokens) {
            picked.push(c);
            used += c.tokens;
        }
        else
            dropped.push(c.chapter);
    }
    picked.sort((a, b) => (a.chapter === "global" ? -1 : a.chapter) - (b.chapter === "global" ? -1 : b.chapter));
    return { picked, dropped, totalTokens: used, budgetTokens };
}
/** When chapter summaries exceed the token threshold, ask the external model to compress them into the global summary and drop the oldest chapter summaries. */
export async function compactSummaries(s, summarizer, maxChapterTokens) {
    const total = s.chapters.reduce((n, c) => n + c.tokens, 0);
    if (total <= maxChapterTokens || !summarizer.compressGlobal)
        return false;
    const half = Math.ceil(s.chapters.length / 2);
    const old = s.chapters.slice(0, half);
    s.global = await summarizer.compressGlobal({ global: s.global, recent: old.map(c => `Chapter ${c.chapter}: ${c.summary}`) });
    s.chapters = s.chapters.slice(half);
    return true;
}
