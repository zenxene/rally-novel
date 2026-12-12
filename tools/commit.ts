import { canTransitionCharacter, canTransitionForeshadow, validateLedger } from "./ledger.ts";
import type { NovelProject } from "./project.ts";
import { getChapter, saveProject } from "./project.ts";
import type { FactChange, FactExtractor, Issue, Ledger, Proposal } from "./types.ts";
import { reviewChapter, reviewIssues } from "./review.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 审查门禁：对（提议应用后的）台账做确定性一致性检查。 */
export function reviewConsistency(ledger: Ledger, currentChapter: number): Issue[] {
  const issues = validateLedger(ledger, currentChapter);
  // 人物状态矛盾：已死人物出现在死亡章之后的 timeline 参与者
  for (const c of ledger.characters) {
    const death = c.history.find(h=>h.field==="status" && h.to==="dead");
    if (c.status === "dead" && death) {
      for (const t of ledger.timeline)
        if (t.revealedChapter > death.chapter && t.participants.includes(c.id) && !/闪回|回忆|尸|遗/.test(t.description))
          issues.push({level:"error",code:"dead-character-acts",message:`已死人物 ${c.id} 出现在第${t.revealedChapter}章事件 ${t.id}`,refs:[c.id,t.id]});
    }
  }
  return issues;
}
function applyChange(ledger: Ledger, chapter: number, ch: FactChange, issues: Issue[]): void {
  const err = (code: string, message: string, refs: string[]): void => { issues.push({level:"error",code,message,refs}); };
  switch (ch.kind) {
    case "character.add": {
      if (ledger.characters.some(c=>c.id===ch.character.id)) return err("duplicate-id",`人物已存在: ${ch.character.id}`,[ch.character.id]);
      ledger.characters.push(clone(ch.character)); return;
    }
    case "character.status": case "character.state": case "character.knowledge": case "character.relation": {
      const c = ledger.characters.find(x=>x.id===ch.characterId);
      if (!c) return err("missing-ref",`人物不存在: ${ch.characterId}`,[ch.characterId]);
      if (ch.kind === "character.status") {
        if (!canTransitionCharacter(c.status, ch.to)) return err("illegal-transition",`人物 ${c.id} 状态 ${c.status} -> ${ch.to} 不合法`,[c.id]);
        c.history.push({chapter, field:"status", from:c.status, to:ch.to, evidence:ch.evidence}); c.status = ch.to;
      } else if (ch.kind === "character.state") {
        c.history.push({chapter, field:ch.field, from:c.state[ch.field], to:ch.to, evidence:ch.evidence}); c.state[ch.field] = ch.to;
      } else if (ch.kind === "character.knowledge") {
        if (!c.knowledge.includes(ch.fact)) c.knowledge.push(ch.fact);
      } else {
        const i = c.relations.findIndex(r=>r.to===ch.relation.to && r.kind===ch.relation.kind);
        if (i>=0) c.relations[i] = ch.relation; else c.relations.push(ch.relation);
      }
      return;
    }
    case "foreshadow.plant": {
      if (ledger.foreshadows.some(f=>f.id===ch.foreshadow.id)) return err("duplicate-id",`伏笔已存在: ${ch.foreshadow.id}`,[ch.foreshadow.id]);
      ledger.foreshadows.push(clone(ch.foreshadow)); return;
    }
    case "foreshadow.payoff": {
      const f = ledger.foreshadows.find(x=>x.id===ch.foreshadowId);
      if (!f) return err("missing-ref",`伏笔不存在: ${ch.foreshadowId}`,[ch.foreshadowId]);
      if (f.status !== "open" || !canTransitionForeshadow(f.status, "paid")) return err("illegal-transition",`伏笔 ${f.id} 状态 ${f.status} -> paid 不合法`,[f.id]);
      f.status = "paid"; f.paidChapter = chapter; return;
    }
    case "timeline.add": {
      if (ledger.timeline.some(t=>t.id===ch.event.id)) return err("duplicate-id",`时间线事件已存在: ${ch.event.id}`,[ch.event.id]);
      ledger.timeline.push(clone(ch.event)); return;
    }
    case "item.holder": {
      const item = ledger.items.find(x=>x.id===ch.itemId);
      if (!item) return err("missing-ref",`物品不存在: ${ch.itemId}`,[ch.itemId]);
      item.holderId = ch.holderId; item.locationId = ch.locationId; return;
    }
    case "place.state": {
      const place = ledger.places.find(x=>x.id===ch.placeId);
      if (!place) return err("missing-ref",`地点不存在: ${ch.placeId}`,[ch.placeId]);
      place.state[ch.field] = ch.to; return;
    }
  }
}
/** 校验提议：证据必须是本章原文逐字引用；应用到副本后跑门禁，不动 canon。 */
export function validateProposal(p: NovelProject, chapter: number, changes: FactChange[]): Issue[] {
  const issues: Issue[] = [];
  const text = getChapter(p, chapter)?.body ?? "";
  for (const ch of changes)
    if (!ch.evidence || !text.includes(ch.evidence))
      issues.push({level:"error",code:"evidence-not-in-text",message:`证据不在第${chapter}章原文中: ${ch.evidence?.slice(0,40)}`,refs:[String(chapter)]});
  const draft = clone(p.ledger);
  for (const ch of changes) applyChange(draft, chapter, ch, issues);
  issues.push(...reviewConsistency(draft, chapter));
  // 审校门禁并入：正文级确定性检查（知情泄漏/禁止揭晓/专名/重复段落）。
  // 本章提议新增知情视为已获知，避免「刚学会就说出口」误报。
  const extraKnowledge = changes
    .filter((c): c is Extract<FactChange, { kind: "character.knowledge" }> => c.kind === "character.knowledge")
    .map(c => ({ characterId: c.characterId, fact: c.fact }));
  issues.push(...reviewIssues(reviewChapter(p, chapter, { extraKnowledge })));
  return issues;
}
/** 写后 commit 提议：只登记 proposal，不改 canon、不落盘台账。 */
export async function proposeCommit(p: NovelProject, chapter: number, extractor: FactExtractor): Promise<{proposal: Proposal; issues: Issue[]}> {
  const text = getChapter(p, chapter)?.body;
  if (text === undefined) throw new Error(`章节不存在: ${chapter}`);
  const changes = await extractor.extract({ chapter, text, ledger: clone(p.ledger) });
  const proposal: Proposal = {
    id: `prop-${chapter}-${p.proposals.length+1}`, chapter, changes,
    status: "pending", createdAt: new Date().toISOString(),
  };
  p.proposals.push(proposal);
  return { proposal, issues: validateProposal(p, chapter, changes) };
}
/** 人批准后才入 canon 并落盘；门禁有 error 时拒绝批准（warning 可由人放行）。 */
export function approveProposal(p: NovelProject, proposalId: string): Issue[] {
  const proposal = p.proposals.find(x=>x.id===proposalId);
  if (!proposal) throw new Error(`proposal 不存在: ${proposalId}`);
  if (proposal.status !== "pending") throw new Error(`proposal 已决定: ${proposal.status}`);
  const issues = validateProposal(p, proposal.chapter, proposal.changes);
  if (issues.some(i=>i.level==="error")) return issues; // 不入 canon
  const draft = clone(p.ledger);
  const applyIssues: Issue[] = [];
  for (const ch of proposal.changes) applyChange(draft, proposal.chapter, ch, applyIssues);
  if (applyIssues.some(i=>i.level==="error")) return [...issues, ...applyIssues];
  p.ledger = draft;
  proposal.status = "approved"; proposal.decidedAt = new Date().toISOString();
  saveProject(p);
  return issues;
}
export function rejectProposal(p: NovelProject, proposalId: string): void {
  const proposal = p.proposals.find(x=>x.id===proposalId);
  if (!proposal) throw new Error(`proposal 不存在: ${proposalId}`);
  if (proposal.status !== "pending") throw new Error(`proposal 已决定: ${proposal.status}`);
  proposal.status = "rejected"; proposal.decidedAt = new Date().toISOString();
  saveProject(p); // 只落 proposal 状态，台账未动
}
