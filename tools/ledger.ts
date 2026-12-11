import type { CharacterStatus, ForeshadowStatus, Issue, Ledger } from "./types.ts";

const CHAR_TRANSITIONS: Record<CharacterStatus, CharacterStatus[]> = {
  alive: ["alive", "dead", "missing", "unknown"],
  missing: ["missing", "alive", "dead", "unknown"],
  unknown: ["unknown", "alive", "dead", "missing"],
  dead: ["dead"], // 死者复活必须走显式更正，不允许状态机直达
};
const FORESHADOW_TRANSITIONS: Record<ForeshadowStatus, ForeshadowStatus[]> = {
  open: ["open", "paid", "dropped"], paid: ["paid"], dropped: ["dropped", "open"],
};
export const canTransitionCharacter = (from: CharacterStatus, to: CharacterStatus) => CHAR_TRANSITIONS[from].includes(to);
export const canTransitionForeshadow = (from: ForeshadowStatus, to: ForeshadowStatus) => FORESHADOW_TRANSITIONS[from].includes(to);

function dup(ids: string[], label: string, issues: Issue[]) {
  const seen = new Set<string>();
  for (const id of ids) { if (seen.has(id)) issues.push({level:"error",code:"duplicate-id",message:`${label} id 重复: ${id}`,refs:[id]}); seen.add(id); }
}
/** 确定性校验：引用完整性、重复、状态字段冲突。 */
export function validateLedger(ledger: Ledger, currentChapter = 0): Issue[] {
  const issues: Issue[] = [];
  dup(ledger.characters.map(c=>c.id),"人物",issues);
  dup(ledger.foreshadows.map(f=>f.id),"伏笔",issues);
  dup(ledger.timeline.map(t=>t.id),"时间线",issues);
  dup(ledger.places.map(p=>p.id),"地点",issues);
  dup(ledger.items.map(i=>i.id),"物品",issues);
  const charIds = new Set(ledger.characters.map(c=>c.id));
  const placeIds = new Set(ledger.places.map(p=>p.id));
  for (const c of ledger.characters) {
    for (const r of c.relations) if (!charIds.has(r.to))
      issues.push({level:"error",code:"missing-ref",message:`人物 ${c.id} 的关系指向不存在人物 ${r.to}`,refs:[c.id,r.to]});
    if (new Set(c.knowledge).size !== c.knowledge.length)
      issues.push({level:"warning",code:"duplicate-knowledge",message:`人物 ${c.id} 知情集合有重复`,refs:[c.id]});
    const loc = c.state["locationId"];
    if (loc && !placeIds.has(loc))
      issues.push({level:"error",code:"missing-ref",message:`人物 ${c.id} 所在地点不存在: ${loc}`,refs:[c.id,loc]});
  }
  for (const f of ledger.foreshadows) {
    if (f.status === "paid" && f.paidChapter === undefined)
      issues.push({level:"error",code:"foreshadow-paid-no-chapter",message:`伏笔 ${f.id} 已回收但无回收章`,refs:[f.id]});
    if (f.paidChapter !== undefined && f.paidChapter < f.plantedChapter)
      issues.push({level:"error",code:"foreshadow-payoff-before-plant",message:`伏笔 ${f.id} 回收早于埋设`,refs:[f.id]});
    if (f.status === "open" && f.plannedPayoffChapter !== undefined && currentChapter > f.plannedPayoffChapter)
      issues.push({level:"warning",code:"foreshadow-overdue",message:`伏笔 ${f.id} 已超计划回收章 ${f.plannedPayoffChapter}（当前 ${currentChapter}）`,refs:[f.id]});
  }
  for (const t of ledger.timeline) for (const p of t.participants) if (!charIds.has(p))
    issues.push({level:"error",code:"missing-ref",message:`时间线 ${t.id} 参与者不存在: ${p}`,refs:[t.id,p]});
  // 时间线倒置：按揭示章排序后，storyOrder 应大体递增；闪回需在 description 标注，
  // 这里只报「揭示更晚但故事序大幅回退且未标闪回」。
  const sorted = [...ledger.timeline].sort((a,b)=>a.revealedChapter-b.revealedChapter);
  for (let i=1;i<sorted.length;i++) {
    if (sorted[i].storyOrder < sorted[i-1].storyOrder && !/闪回|回忆|flashback/i.test(sorted[i].description))
      issues.push({level:"warning",code:"timeline-inversion",message:`时间线 ${sorted[i].id} 故事序倒置且未标注闪回`,refs:[sorted[i-1].id,sorted[i].id]});
  }
  for (const item of ledger.items) {
    if (item.holderId && !charIds.has(item.holderId))
      issues.push({level:"error",code:"missing-ref",message:`物品 ${item.id} 持有者不存在: ${item.holderId}`,refs:[item.id,item.holderId]});
    if (item.locationId && !placeIds.has(item.locationId))
      issues.push({level:"error",code:"missing-ref",message:`物品 ${item.id} 所在地点不存在: ${item.locationId}`,refs:[item.id,item.locationId]});
    if (item.holderId && item.locationId)
      issues.push({level:"warning",code:"item-two-places",message:`物品 ${item.id} 同时有持有者与地点`,refs:[item.id]});
  }
  return issues;
}
export const findCharacter = (l: Ledger, idOrName: string) =>
  l.characters.find(c => c.id === idOrName || c.name === idOrName || c.aliases.includes(idOrName));
