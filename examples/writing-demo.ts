// 二期 demo：完整一章流程（brief → 写章 → 提议 → 批准入 canon）。
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, saveProject, upsertChapter } from "../tools/project.ts";
import { buildBrief } from "../tools/brief.ts";
import { proposeCommit, approveProposal } from "../tools/commit.ts";
import { normalizeWorldBook } from "../compat/worldbook.ts";

const dir = mkdtempSync(join(tmpdir(), "rally-novel-demo-"));
const p = initProject(dir, "雾港长明");
p.ledger.characters.push({ id:"shen", name:"沈砚", aliases:[], traits:[], status:"alive", state:{}, knowledge:[], relations:[], history:[] });
p.ledger.foreshadows.push({ id:"lamp", description:"长明灯的灯芯是活的", plantedChapter:1, plannedPayoffChapter:4, status:"open" });
p.outline = [{ id:"c1", level:"chapter", title:"雾起", summary:"沈砚抵达雾港", chapterNumber:1, forbiddenReveals:["灯芯真相"], status:"writing", children:[] }];
p.worldBook = normalizeWorldBook({ entries:[{ id:1, keys:["雾港"], content:"雾港终年大雾，长明灯不可熄。" }] });
saveProject(p);

console.log(buildBrief(p, 1).text);
upsertChapter(p, { number:1, title:"雾起", status:"draft", body:"沈砚抵达雾港，看见长明灯。" });
const { proposal, issues } = await proposeCommit(p, 1, { extract: () => [
  { kind:"character.knowledge", characterId:"shen", fact:"长明灯不可熄", evidence:"看见长明灯" },
]});
console.log("\n提议:", proposal.id, "门禁问题:", issues.length);
console.log("批准前台账知情:", p.ledger.characters[0].knowledge);
approveProposal(p, proposal.id);
console.log("批准后台账知情:", p.ledger.characters[0].knowledge);
console.log("项目目录:", dir);
