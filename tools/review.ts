// Review gate enhancement: deterministic checks on chapter text, producing a structured report.
// Reports only; never edits the text or canon. Hooks into the commit gate (validateProposal merges this report in).
// Deterministic boundary: only mechanically decidable items (knowledge leaks / forbidden reveals / overdue foreshadows / timeline / proper names / duplicate paragraphs);
// pacing and style judgments belong to the review skill (the model) and are not faked here.
import { validateLedger } from "./ledger.ts";
import { flattenOutline } from "./outline.ts";
import { getChapter, type NovelProject } from "./project.ts";
import type { Issue } from "./types.ts";

export interface ReviewFinding {
  level: "error" | "warning";
  code: string;
  chapter: number;
  /** Location: paragraph number (1-based; 0 = whole chapter / ledger level), offset within the paragraph, excerpt of the original text. */
  location: { paragraph: number; offset: number; excerpt: string };
  evidence: string;
  suggestion: string;
  refs: string[];
}
export interface ReviewOptions {
  /** Knowledge newly added by this chapter's proposal (passed in by the commit gate, avoiding false positives for "just learned it this chapter and said it aloud"). */
  extraKnowledge?: { characterId: string; fact: string }[];
  /** Proper-name consistency glossary: canonical is authoritative; any variant occurrence is reported. */
  glossary?: { canonical: string; variants: string[] }[];
  /** Minimum duplicate-paragraph length (characters after normalization), default 20. */
  duplicateMinChars?: number;
}
export interface ReviewReport {
  chapter: number;
  findings: ReviewFinding[];
  errors: number;
  warnings: number;
}

const paragraphsOf = (body: string) => body.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
const excerpt = (s: string) => (s.length > 80 ? s.slice(0, 80) + "…" : s);
const DIALOGUE = /[「『“"][^」』”"]*[」』”"]/;

/** Review one chapter: deterministic cross-check of text x ledger x outline. */
export function reviewChapter(p: NovelProject, chapter: number, opts: ReviewOptions = {}): ReviewReport {
  const findings: ReviewFinding[] = [];
  const body = getChapter(p, chapter)?.body ?? "";
  const paras = paragraphsOf(body);
  const push = (f: ReviewFinding) => findings.push(f);

  // 1) Character knowledge leak: a character says in dialogue a fact phrase they do not know but others do.
  //    Narration mentions do not count as leaks (reader's viewpoint); only check co-occurrence in one paragraph of "name/alias + quoted dialogue + fact phrase".
  const knownBy = new Map<string, Set<string>>();
  for (const c of p.ledger.characters) for (const fact of c.knowledge) {
    if (!knownBy.has(fact)) knownBy.set(fact, new Set());
    knownBy.get(fact)!.add(c.id);
  }
  for (const e of opts.extraKnowledge ?? []) {
    if (!knownBy.has(e.fact)) knownBy.set(e.fact, new Set());
    knownBy.get(e.fact)!.add(e.characterId);
  }
  paras.forEach((para, i) => {
    if (!DIALOGUE.test(para)) return;
    for (const c of p.ledger.characters) {
      const named = [c.name, ...c.aliases].some(n => n && para.includes(n));
      if (!named) continue;
      for (const [fact, holders] of knownBy) {
        if (holders.has(c.id) || fact.length < 4) continue;
        const at = para.indexOf(fact);
        if (at >= 0) push({
          level: "error", code: "knowledge-leak", chapter,
          location: { paragraph: i + 1, offset: at, excerpt: excerpt(para) },
          evidence: `${c.name} mentions "${fact}" in dialogue, but their knowledge set does not contain this fact (known by: ${[...holders].join(", ")})`,
          suggestion: `Let ${c.name} learn it through the plot first, have someone who knows it say it instead, or remove the information`,
          refs: [c.id, ...holders],
        });
      }
    }
  });

  // 2) Forbidden reveal hit: forbiddenReveals from this and future chapter outlines appearing in the text.
  const forbidden = new Map<string, string>();
  for (const n of flattenOutline(p.outline))
    if (n.chapterNumber === undefined || n.chapterNumber >= chapter)
      for (const r of n.forbiddenReveals) if (!forbidden.has(r)) forbidden.set(r, n.id);
  paras.forEach((para, i) => {
    for (const [reveal, nodeId] of forbidden) {
      const at = reveal.length >= 2 ? para.indexOf(reveal) : -1;
      if (at >= 0) push({
        level: "error", code: "forbidden-reveal", chapter,
        location: { paragraph: i + 1, offset: at, excerpt: excerpt(para) },
        evidence: `Text contains a do-not-reveal-early item "${reveal}" (outline node ${nodeId})`,
        suggestion: "Remove it or rewrite it as a hint; if it truly must be revealed early, change the outline first and get human confirmation",
        refs: [nodeId],
      });
    }
  });

  // 3) Ledger level: overdue foreshadows / timeline contradictions etc. (reuses validateLedger, mapped into the structured report).
  for (const issue of validateLedger(p.ledger, chapter)) {
    if (!["foreshadow-overdue", "timeline-inversion", "foreshadow-payoff-before-plant"].includes(issue.code)) continue;
    push({
      level: issue.level, code: issue.code, chapter,
      location: { paragraph: 0, offset: 0, excerpt: "" },
      evidence: issue.message,
      suggestion: issue.code === "foreshadow-overdue" ? "Pay it off this chapter, postpone it and change the planned payoff chapter, or mark it dropped with an explanation"
        : issue.code === "timeline-inversion" ? "Mark it as a flashback/recollection, or fix storyOrder"
        : "Fix the planting/payoff chapter numbers",
      refs: issue.refs,
    });
  }

  // 4) Address/proper-name consistency: any glossary variant occurrence is reported (character aliases are legitimate forms of address and are not listed here).
  paras.forEach((para, i) => {
    for (const g of opts.glossary ?? []) for (const v of g.variants) {
      if (!v || v === g.canonical) continue;
      const at = para.indexOf(v);
      if (at >= 0) push({
        level: "warning", code: "name-inconsistent", chapter,
        location: { paragraph: i + 1, offset: at, excerpt: excerpt(para) },
        evidence: `Proper-name spelling "${v}" differs from the unified spelling "${g.canonical}"`,
        suggestion: `Unify to "${g.canonical}"`,
        refs: [g.canonical, v],
      });
    }
  });

  // 5) Duplicate paragraphs: whole-paragraph repeats within this chapter or against earlier chapters (compared after whitespace normalization).
  const min = opts.duplicateMinChars ?? 20;
  const norm = (s: string) => s.replace(/\s+/g, "");
  const seen = new Map<string, string>();
  for (const c of p.chapters.filter(c => c.number < chapter))
    paragraphsOf(c.body).forEach((para, i) => { const k = norm(para); if (k.length >= min && !seen.has(k)) seen.set(k, `chapter ${c.number}, paragraph ${i + 1}`); });
  paras.forEach((para, i) => {
    const k = norm(para);
    if (k.length < min) return;
    const prev = seen.get(k);
    if (prev) push({
      level: "warning", code: "duplicate-paragraph", chapter,
      location: { paragraph: i + 1, offset: 0, excerpt: excerpt(para) },
      evidence: `Whole paragraph duplicates ${prev}`,
      suggestion: "Remove the duplicate paragraph, or rewrite it as an echo/recap and confirm it is intentional",
      refs: [prev],
    });
    else seen.set(k, `chapter ${chapter}, paragraph ${i + 1}`);
  });

  return {
    chapter, findings,
    errors: findings.filter(f => f.level === "error").length,
    warnings: findings.filter(f => f.level === "warning").length,
  };
}

/** Map into the commit gate's Issue shape. */
export const reviewIssues = (r: ReviewReport): Issue[] =>
  r.findings.map(f => ({ level: f.level, code: f.code, message: `${f.evidence} (${f.location.paragraph ? `paragraph ${f.location.paragraph}` : "ledger level"})`, refs: f.refs }));

export function formatReview(r: ReviewReport): string {
  const lines = [`Review report, chapter ${r.chapter}: error ${r.errors} / warning ${r.warnings}`];
  for (const f of r.findings)
    lines.push(`- [${f.level}] ${f.code} ${f.location.paragraph ? `paragraph ${f.location.paragraph}` : "ledger level"}: ${f.evidence}; suggestion: ${f.suggestion}`);
  return lines.join("\n");
}
