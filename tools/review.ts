// 审校门禁增强：对章节正文做确定性检查，产出结构化报告。
// 只报告不改文、不改 canon；与 commit 门禁衔接（validateProposal 并入本报告）。
// 确定性边界：只查可机械判定项（知情泄漏/禁止揭晓/伏笔超期/时间线/专名/重复段落），
// 节奏与文风判断归审校 skill（模型），不在此冒充。
import { validateLedger } from "./ledger.ts";
import { flattenOutline } from "./outline.ts";
import { getChapter, type NovelProject } from "./project.ts";
import type { Issue } from "./types.ts";

export interface ReviewFinding {
  level: "error" | "warning";
  code: string;
  chapter: number;
  /** 位置：第几段（1 起，0=全章/台账级）、段内偏移、原文摘录。 */
  location: { paragraph: number; offset: number; excerpt: string };
  evidence: string;
  suggestion: string;
  refs: string[];
}
export interface ReviewOptions {
  /** 本章提议新增的知情（commit 门禁传入，避免「本章刚学会就说出口」误报）。 */
  extraKnowledge?: { characterId: string; fact: string }[];
  /** 专名一致性词表：canonical 为准，variants 出现即报。 */
  glossary?: { canonical: string; variants: string[] }[];
  /** 重复段落最小长度（归一化后字符数），默认 20。 */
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

/** 审校一章：正文 × 台账 × 大纲的确定性交叉检查。 */
export function reviewChapter(p: NovelProject, chapter: number, opts: ReviewOptions = {}): ReviewReport {
  const findings: ReviewFinding[] = [];
  const body = getChapter(p, chapter)?.body ?? "";
  const paras = paragraphsOf(body);
  const push = (f: ReviewFinding) => findings.push(f);

  // 1) 人物知情泄漏：角色在对白中说出自己不知情、但他人知情的事实短句。
  //    旁白提及不算泄漏（读者视角）；只查「人名/别名 + 引号对白 + 事实短句」同段共现。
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
          evidence: `${c.name} 在对白中提及「${fact}」，但其知情集合不含此事实（知情者：${[...holders].join(",")}）`,
          suggestion: `让 ${c.name} 先经剧情获知，或改由知情者说出，或删去该信息`,
          refs: [c.id, ...holders],
        });
      }
    }
  });

  // 2) 禁止揭晓命中：本章及未来章纲的 forbiddenReveals 出现在正文。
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
        evidence: `正文出现禁止提前揭晓项「${reveal}」（大纲节点 ${nodeId}）`,
        suggestion: "删去或改写为暗示；确需提前揭晓先改大纲并经人确认",
        refs: [nodeId],
      });
    }
  });

  // 3) 台账级：伏笔超期 / 时间线矛盾等（复用 validateLedger，映射为结构化报告）。
  for (const issue of validateLedger(p.ledger, chapter)) {
    if (!["foreshadow-overdue", "timeline-inversion", "foreshadow-payoff-before-plant"].includes(issue.code)) continue;
    push({
      level: issue.level, code: issue.code, chapter,
      location: { paragraph: 0, offset: 0, excerpt: "" },
      evidence: issue.message,
      suggestion: issue.code === "foreshadow-overdue" ? "本章回收、延期并改计划回收章，或标记 dropped 并说明"
        : issue.code === "timeline-inversion" ? "标注闪回/回忆，或修正 storyOrder"
        : "修正埋设/回收章号",
      refs: issue.refs,
    });
  }

  // 4) 称呼/专名一致性：词表变体出现即报（人物别名是合法称呼，不在此列）。
  paras.forEach((para, i) => {
    for (const g of opts.glossary ?? []) for (const v of g.variants) {
      if (!v || v === g.canonical) continue;
      const at = para.indexOf(v);
      if (at >= 0) push({
        level: "warning", code: "name-inconsistent", chapter,
        location: { paragraph: i + 1, offset: at, excerpt: excerpt(para) },
        evidence: `专名写法「${v}」与统一写法「${g.canonical}」不一致`,
        suggestion: `统一为「${g.canonical}」`,
        refs: [g.canonical, v],
      });
    }
  });

  // 5) 重复段落：本章内或与既往章节整段重复（归一化空白后比较）。
  const min = opts.duplicateMinChars ?? 20;
  const norm = (s: string) => s.replace(/\s+/g, "");
  const seen = new Map<string, string>();
  for (const c of p.chapters.filter(c => c.number < chapter))
    paragraphsOf(c.body).forEach((para, i) => { const k = norm(para); if (k.length >= min && !seen.has(k)) seen.set(k, `第${c.number}章第${i + 1}段`); });
  paras.forEach((para, i) => {
    const k = norm(para);
    if (k.length < min) return;
    const prev = seen.get(k);
    if (prev) push({
      level: "warning", code: "duplicate-paragraph", chapter,
      location: { paragraph: i + 1, offset: 0, excerpt: excerpt(para) },
      evidence: `与${prev}整段重复`,
      suggestion: "删去重复段，或改写为呼应/复述并确认是有意为之",
      refs: [prev],
    });
    else seen.set(k, `第${chapter}章第${i + 1}段`);
  });

  return {
    chapter, findings,
    errors: findings.filter(f => f.level === "error").length,
    warnings: findings.filter(f => f.level === "warning").length,
  };
}

/** 映射为 commit 门禁的 Issue 形态。 */
export const reviewIssues = (r: ReviewReport): Issue[] =>
  r.findings.map(f => ({ level: f.level, code: f.code, message: `${f.evidence}（${f.location.paragraph ? `第${f.location.paragraph}段` : "台账级"}）`, refs: f.refs }));

export function formatReview(r: ReviewReport): string {
  const lines = [`审校报告 第${r.chapter}章：error ${r.errors} / warning ${r.warnings}`];
  for (const f of r.findings)
    lines.push(`- [${f.level}] ${f.code} ${f.location.paragraph ? `第${f.location.paragraph}段` : "台账级"}：${f.evidence}；建议：${f.suggestion}`);
  return lines.join("\n");
}
