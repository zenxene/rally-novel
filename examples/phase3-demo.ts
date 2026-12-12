// 三期 demo：预设导入 → 写章 → 审校门禁 → commit → 全量导出往返。
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePreset, presetToAssemblySlots } from "../compat/preset.ts";
import { parseCharacterCard } from "../compat/card.ts";
import { normalizeWorldBook } from "../compat/worldbook.ts";
import { initProject, saveProject, upsertChapter } from "../tools/project.ts";
import { buildBrief } from "../tools/brief.ts";
import { reviewChapter, formatReview } from "../tools/review.ts";
import { proposeCommit, approveProposal } from "../tools/commit.ts";
import { exportProjectBundle, importProjectBundle } from "../tools/bundle.ts";

const fixture = (n: string) => JSON.parse(readFileSync(new URL(`../compat/fixtures/${n}`, import.meta.url), "utf8"));

// 1) 预设兼容：ST 预设 → 组装槽位
const preset = parsePreset(fixture("sample-preset.json"));
console.log("预设槽位:", presetToAssemblySlots(preset).map(s => `${s.source}->${s.position}`).join(" | "));
console.log("采样透传:", preset.sampling["temperature"], "动态登记:", JSON.stringify(preset.dynamicContent));

// 2) 建项目（带卡+世界书进来）→ brief → 写章（故意埋知情泄漏）
const dir = mkdtempSync(join(tmpdir(), "rally-novel-p3-demo-"));
const p = initProject(dir, "雾港长明");
const card = parseCharacterCard(fixture("sample-card.json")).card;
p.worldBook = normalizeWorldBook(fixture("sample-world.json"));
p.ledger.characters.push(
  { id: "shen", name: "沈砚", aliases: [], traits: [], status: "alive", state: {}, knowledge: [], relations: [], history: [] },
  { id: "lin", name: "林雾", aliases: [], traits: [], status: "alive", state: {}, knowledge: ["灯芯要喂血"], relations: [], history: [] },
);
p.outline = [{ id: "c1", level: "chapter", title: "雾起", summary: "沈砚抵达雾港", chapterNumber: 1, forbiddenReveals: ["灯芯真相"], status: "writing", children: [] }];
saveProject(p);
console.log("\n" + buildBrief(p, 1).text.split("\n").slice(0, 6).join("\n"));
upsertChapter(p, { number: 1, title: "雾起", status: "draft", body: "沈砚抵达雾港，看见长明灯。\n\n沈砚说：「灯芯要喂血，我早知道。」" });

// 3) 审校门禁：泄漏被拦，commit 不入 canon
console.log("\n" + formatReview(reviewChapter(p, 1)));
const bad = await proposeCommit(p, 1, { extract: () => [
  { kind: "character.knowledge", characterId: "shen", fact: "长明灯不可熄", evidence: "看见长明灯" },
]});
console.log("commit 门禁 error:", approveProposal(p, bad.proposal.id).filter(i => i.level === "error").map(i => i.code).join(",") || "无");

// 4) 改掉泄漏后正常入 canon，再全量导出往返
upsertChapter(p, { number: 1, title: "雾起", status: "draft", body: "沈砚抵达雾港，看见长明灯。林雾说：「灯芯要喂血。」" });
const good = await proposeCommit(p, 1, { extract: () => [
  { kind: "character.knowledge", characterId: "shen", fact: "灯芯要喂血", evidence: "灯芯要喂血" },
]});
approveProposal(p, good.proposal.id);
console.log("\n批准后台账知情:", p.ledger.characters[0].knowledge);
const bundle = exportProjectBundle(p, { cards: [card] });
const { project: q, cards } = importProjectBundle(bundle, mkdtempSync(join(tmpdir(), "rally-novel-p3-import-")));
console.log("导出包文件:", Object.keys(bundle.files).join(", "));
console.log("往返校验: 章节", q.chapters.length, "台账人物", q.ledger.characters.length,
  "世界书条目", q.worldBook?.entries.length, "角色卡", cards[0]?.data.name);
