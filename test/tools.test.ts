import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, loadProject, saveProject, upsertChapter } from "../tools/project.ts";
import { validateLedger, canTransitionCharacter } from "../tools/ledger.ts";
import { buildBrief } from "../tools/brief.ts";
import { proposeCommit, approveProposal, rejectProposal, reviewConsistency } from "../tools/commit.ts";
import { setChapterSummary, selectSummaries } from "../tools/summary.ts";
import { normalizeWorldBook } from "../compat/worldbook.ts";
import type { FactChange } from "../tools/types.ts";

function seedProject() {
  const dir = mkdtempSync(join(tmpdir(), "rally-novel-"));
  const p = initProject(dir, "雾港长明", "测试");
  p.ledger.characters.push(
    { id:"shen", name:"沈砚", aliases:["砚哥"], traits:["寡言"], status:"alive",
      state:{locationId:"harbor"}, knowledge:[], relations:[{to:"lin",kind:"同伴"}], history:[] },
    { id:"lin", name:"林雾", aliases:[], traits:[], status:"alive", state:{}, knowledge:[], relations:[], history:[] },
  );
  p.ledger.places.push({ id:"harbor", name:"雾港", description:"", state:{} });
  p.ledger.foreshadows.push({ id:"lamp", description:"长明灯的灯芯是活的", plantedChapter:1, plannedPayoffChapter:4, status:"open" });
  p.outline = [{ id:"v1", level:"volume", title:"第一卷", summary:"雾港", forbiddenReveals:["灯芯真相"], status:"writing",
    children: [1,2,3,4,5].map(n=>({ id:`c${n}`, level:"chapter" as const, title:`第${n}章`, summary:`沈砚在雾港推进第${n}步`,
      chapterNumber:n, forbiddenReveals: n<4?["灯芯真相"]:[], status:"planned" as const, children:[] })) }];
  p.worldBook = normalizeWorldBook({ name:"雾港", entries:[
    { id:1, keys:["雾港"], content:"雾港终年大雾，长明灯不可熄。", constant:false, insertion_order:100 },
  ]});
  saveProject(p);
  return p;
}
const extractor = (changes: FactChange[]) => ({ extract: () => changes });

test("项目初始化/保存/加载往返", () => {
  const p = seedProject();
  upsertChapter(p, { number:1, title:"雾起", status:"draft", body:"沈砚站在雾港。" });
  saveProject(p);
  const q = loadProject(p.dir);
  assert.equal(q.meta.title, "雾港长明");
  assert.equal(q.chapters[0].body, "沈砚站在雾港。");
  assert.equal(q.ledger.characters.length, 2);
  assert.ok(q.worldBook);
});

test("台账校验：引用完整性与伏笔超期", () => {
  const p = seedProject();
  p.ledger.characters[0].relations.push({to:"ghost",kind:"仇敌"});
  const issues = validateLedger(p.ledger, 6);
  assert.ok(issues.some(i=>i.code==="missing-ref" && i.level==="error"));
  assert.ok(issues.some(i=>i.code==="foreshadow-overdue"));
  assert.equal(canTransitionCharacter("dead","alive"), false);
  assert.equal(canTransitionCharacter("alive","dead"), true);
});

test("brief：大纲/人物/伏笔/世界书/摘要/上章结尾齐全", () => {
  const p = seedProject();
  upsertChapter(p, { number:1, title:"雾起", status:"final", body:"沈砚站在雾港，灯还亮着。" });
  setChapterSummary(p.summaries, 1, "沈砚抵达雾港。");
  const brief = buildBrief(p, 2);
  assert.match(brief.text, /大纲锚点/);
  assert.match(brief.text, /沈砚/);
  assert.match(brief.text, /长明灯的灯芯/);
  assert.match(brief.text, /雾港终年大雾/);
  assert.match(brief.text, /灯芯真相/);
  assert.match(brief.text, /灯还亮着/);
  assert.ok(brief.totalTokens > 0);
});

test("摘要预算裁剪显式报告", () => {
  const p = seedProject();
  for (let n=1;n<=5;n++) setChapterSummary(p.summaries, n, "雾".repeat(200));
  const sel = selectSummaries(p.summaries, 250, 6);
  assert.ok(sel.dropped.length >= 3);
  assert.ok(sel.totalTokens <= 250);
});

test("端到端连写 5 章：台账不漂移、未批准不入 canon、门禁抓矛盾", async () => {
  const p = seedProject();
  const scripts: { body: string; changes: FactChange[] }[] = [
    { body:"沈砚抵达雾港，看见长明灯。", changes:[
      {kind:"character.knowledge",characterId:"shen",fact:"长明灯不可熄",evidence:"看见长明灯"} ]},
    { body:"林雾告诉沈砚，灯芯每月要喂一次血。", changes:[
      {kind:"character.knowledge",characterId:"shen",fact:"灯芯要喂血",evidence:"灯芯每月要喂一次血"} ]},
    { body:"沈砚受伤，左臂缠上绷带。", changes:[
      {kind:"character.state",characterId:"shen",field:"health",to:"左臂受伤",evidence:"左臂缠上绷带"} ]},
    { body:"灯芯睁开眼睛，长明灯的秘密揭晓。", changes:[
      {kind:"foreshadow.payoff",foreshadowId:"lamp",evidence:"灯芯睁开眼睛"} ]},
    { body:"沈砚离开雾港，林雾留在灯下。", changes:[
      {kind:"character.state",characterId:"shen",field:"locationId",to:"harbor",evidence:"离开雾港"} ]},
  ];
  for (let n=1;n<=5;n++) {
    const brief = buildBrief(p, n);
    assert.ok(brief.text.includes(`第${n}章`));
    upsertChapter(p, { number:n, title:`第${n}章`, status:"draft", body:scripts[n-1].body });
    const before = readFileSync(join(p.dir,"ledger.json"),"utf8");
    const { proposal, issues } = await proposeCommit(p, n, extractor(scripts[n-1].changes));
    assert.equal(issues.filter(i=>i.level==="error").length, 0, JSON.stringify(issues));
    // 未批准：磁盘台账未变
    assert.equal(readFileSync(join(p.dir,"ledger.json"),"utf8"), before);
    if (n === 3) { // 拒绝一次，验证不入 canon 后重新提议批准
      rejectProposal(p, proposal.id);
      assert.equal(p.ledger.characters[0].state["health"], undefined);
      const again = await proposeCommit(p, n, extractor(scripts[n-1].changes));
      approveProposal(p, again.proposal.id);
    } else {
      approveProposal(p, proposal.id);
    }
    setChapterSummary(p.summaries, n, `第${n}章摘要`);
    saveProject(p);
  }
  const q = loadProject(p.dir);
  assert.deepEqual(q.ledger.characters[0].knowledge, ["长明灯不可熄","灯芯要喂血"]);
  assert.equal(q.ledger.characters[0].state["health"], "左臂受伤");
  assert.equal(q.ledger.foreshadows[0].status, "paid");
  assert.equal(q.ledger.foreshadows[0].paidChapter, 4);
  assert.equal(reviewConsistency(q.ledger, 5).filter(i=>i.level==="error").length, 0);

  // 门禁：证据不在原文 + 死者复活 + 伏笔重复回收 都应被拦
  upsertChapter(q, { number:6, title:"第六章", status:"draft", body:"风平浪静。" });
  const bad = await proposeCommit(q, 6, extractor([
    {kind:"character.knowledge",characterId:"shen",fact:"假事实",evidence:"原文没有这句"},
    {kind:"foreshadow.payoff",foreshadowId:"lamp",evidence:"风平浪静"},
  ]));
  assert.ok(bad.issues.some(i=>i.code==="evidence-not-in-text"));
  assert.ok(bad.issues.some(i=>i.code==="illegal-transition"));
  const res = approveProposal(q, bad.proposal.id);
  assert.ok(res.some(i=>i.level==="error"));
  assert.equal(q.proposals.find(x=>x.id===bad.proposal.id)?.status, "pending");
  assert.ok(!q.ledger.characters[0].knowledge.includes("假事实"));
});
