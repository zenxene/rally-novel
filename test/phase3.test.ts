// 三期测试：审校门禁 / 预设兼容 / 全量导出往返 / skills 流程包完整性。
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePreset, presetToAssemblySlots, exportPreset } from "../compat/preset.ts";
import { parseCharacterCard } from "../compat/card.ts";
import { normalizeWorldBook } from "../compat/worldbook.ts";
import { initProject, saveProject, upsertChapter } from "../tools/project.ts";
import { reviewChapter, formatReview } from "../tools/review.ts";
import { proposeCommit, approveProposal } from "../tools/commit.ts";
import { exportProjectBundle, importProjectBundle } from "../tools/bundle.ts";
import { readFixtureJson } from "./helpers.ts";

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), "rally-novel-p3-"));
  const p = initProject(dir, "雾港长明");
  p.ledger.characters.push(
    { id: "shen", name: "沈砚", aliases: ["阿砚"], traits: [], status: "alive", state: {}, knowledge: [], relations: [], history: [] },
    { id: "lin", name: "林雾", aliases: [], traits: [], status: "alive", state: {}, knowledge: ["灯芯要喂血"], relations: [], history: [] },
  );
  p.ledger.foreshadows.push({ id: "lamp", description: "长明灯灯芯", plantedChapter: 1, plannedPayoffChapter: 2, status: "open" });
  p.outline = [{ id: "c3", level: "chapter", title: "夜话", summary: "夜谈", chapterNumber: 3, forbiddenReveals: ["灯芯真相"], status: "writing", children: [] }];
  return p;
}

test("审校：知情泄漏/禁止揭晓/伏笔超期/专名/重复段落全检出", () => {
  const p = makeProject();
  const dup = "雾从海面上漫过来，灯塔的光一圈一圈扫过防波堤，渔船在锚地里轻轻摇晃。";
  upsertChapter(p, { number: 2, title: "前章", status: "final", body: dup });
  upsertChapter(p, { number: 3, title: "夜话", status: "draft", body: [
    "沈砚压低声音：「灯芯要喂血，这事不能让外人知道。」",
    "他想起灯芯真相，心里发沉。长明灯在雾里亮着。",
    dup,
  ].join("\n\n") });
  const r = reviewChapter(p, 3, { glossary: [{ canonical: "长明灯", variants: ["长命灯"] }] });
  const codes = r.findings.map(f => f.code);
  assert.ok(codes.includes("knowledge-leak"), codes.join(","));
  assert.ok(codes.includes("forbidden-reveal"));
  assert.ok(codes.includes("foreshadow-overdue"));
  assert.ok(codes.includes("duplicate-paragraph"));
  assert.ok(r.errors >= 2);
  const leak = r.findings.find(f => f.code === "knowledge-leak")!;
  assert.equal(leak.location.paragraph, 1);
  assert.ok(leak.evidence.includes("沈砚") && leak.suggestion.length > 0);
  assert.ok(formatReview(r).includes("knowledge-leak"));
  // 专名变体
  upsertChapter(p, { number: 3, title: "夜话", status: "draft", body: "长命灯在雾里亮着，沈砚站了很久。" });
  const r2 = reviewChapter(p, 3, { glossary: [{ canonical: "长明灯", variants: ["长命灯"] }] });
  assert.ok(r2.findings.some(f => f.code === "name-inconsistent"));
  // 旁白提及事实不算泄漏；本章刚学会（extraKnowledge）不误报
  upsertChapter(p, { number: 3, title: "夜话", status: "draft", body: "灯芯要喂血——这是林雾守了十年的秘密。\n\n沈砚说：「灯芯要喂血，我知道了。」" });
  const r3 = reviewChapter(p, 3, { extraKnowledge: [{ characterId: "shen", fact: "灯芯要喂血" }] });
  assert.ok(!r3.findings.some(f => f.code === "knowledge-leak"));
});

test("审校门禁与 commit 衔接：error 阻断批准入 canon", async () => {
  const p = makeProject();
  upsertChapter(p, { number: 3, title: "夜话", status: "draft", body: "沈砚说：「灯芯要喂血。」" });
  saveProject(p);
  const { proposal, issues } = await proposeCommit(p, 3, { extract: () => [
    { kind: "character.state", characterId: "shen", field: "mood", to: "沉重", evidence: "灯芯要喂血" },
  ]});
  assert.ok(issues.some(i => i.code === "knowledge-leak" && i.level === "error"));
  const after = approveProposal(p, proposal.id);
  assert.ok(after.some(i => i.level === "error"));
  assert.equal(p.ledger.characters[0].state["mood"], undefined, "error 时不得入 canon");
  assert.equal(proposal.status, "pending");
});

test("预设兼容：导入槽位管线、采样透传、动态登记、导出无损", () => {
  const fixture = readFixtureJson("sample-preset.json");
  const preset = parsePreset(fixture);
  assert.equal(preset.slots.length, 9);
  assert.equal(preset.sampling["temperature"], 0.85);
  assert.ok(preset.dynamicContent.some(d => d.identifier === "styleNote" && d.kind === "variable_macro"));
  const slots = presetToAssemblySlots(preset);
  assert.ok(!slots.some(s => s.source === "disabledExtra"), "停用槽位不进组装");
  assert.equal(slots.find(s => s.source === "worldInfoBefore")?.position, "world_before");
  assert.equal(slots.find(s => s.source === "chatHistory")?.marker, true);
  assert.equal(slots.find(s => s.source === "styleNote")?.position, "in_chat");
  assert.deepEqual(exportPreset(preset), fixture, "未改动导出与原文件深相等");
  // 改动写回：改 content + 停用 main，其余无损
  preset.slots.find(s => s.identifier === "main")!.content = "新主提示词";
  preset.slots.find(s => s.identifier === "main")!.enabled = false;
  const out = exportPreset(preset);
  assert.equal(out.prompts.find((x: any) => x.identifier === "main").content, "新主提示词");
  assert.equal(out.prompt_order[0].order.find((x: any) => x.identifier === "main").enabled, false);
  assert.deepEqual(out.custom_unknown_field, { keep: "me" });
  assert.equal(out.temperature, 0.85);
});

test("全量导出包：章节+bible+台账+大纲+摘要+角色卡/世界书往返无损", () => {
  const p = makeProject();
  p.bible["style.md"] = "# 文风宪法\n短句优先。\n";
  p.worldBook = normalizeWorldBook(readFixtureJson("sample-world.json"));
  p.summaries = { global: "雾港故事", chapters: [{ chapter: 1, summary: "抵达", tokens: 3 }] };
  upsertChapter(p, { number: 1, title: "雾起", status: "final", body: "沈砚抵达雾港。" });
  saveProject(p);
  const card = parseCharacterCard(readFixtureJson("sample-card.json")).card;
  const bundle = exportProjectBundle(p, { cards: [card] });
  assert.ok(bundle.files["bible/worldbook.json"] && bundle.files["cards/沈砚.json"]);
  const dir2 = mkdtempSync(join(tmpdir(), "rally-novel-p3-import-"));
  const { project: q, cards } = importProjectBundle(bundle, dir2);
  assert.deepEqual(q.ledger, p.ledger);
  assert.deepEqual(q.outline, p.outline);
  assert.deepEqual(q.summaries, p.summaries);
  assert.deepEqual(q.chapters, p.chapters);
  assert.equal(q.bible["style.md"], p.bible["style.md"]);
  assert.equal(q.worldBook?.entries.length, p.worldBook?.entries.length);
  assert.deepEqual(
    q.worldBook?.entries.map(e => [e.id, e.content]),
    p.worldBook?.entries.map(e => [e.id, e.content]),
  );
  assert.equal(cards.length, 1);
  assert.equal(cards[0].data.name, card.data.name);
  assert.deepEqual(cards[0].data.extensions, card.data.extensions);
});

test("skills 流程包：三 skill + 文风宪法模板 + 章节流程齐全且含红线", () => {
  const root = new URL("../skills/", import.meta.url);
  for (const rel of ["novel-planner/SKILL.md", "novel-writer/SKILL.md", "novel-reviewer/SKILL.md",
                     "style-constitution-template.md", "chapter-workflow.md"]) {
    const text = readFileSync(new URL(rel, root), "utf8");
    assert.ok(text.length > 200, rel);
  }
  for (const rel of ["novel-planner/SKILL.md", "novel-writer/SKILL.md", "novel-reviewer/SKILL.md"]) {
    const text = readFileSync(new URL(rel, root), "utf8");
    assert.ok(text.includes("## 输入") && text.includes("## 输出") && text.includes("## 禁止"), rel);
    assert.ok(/canon/.test(text) && /动态脚本|MVU/.test(text), rel);
  }
  assert.ok(existsSync(new URL("chapter-workflow.md", root)));
});

test("导出包导入：越界路径整包拒绝且不落盘", () => {
  const dir = mkdtempSync(join(tmpdir(), "rally-novel-p3-"));
  const bundle = {
    format: "rally-novel-bundle" as const, version: 1 as const,
    exportedAt: "", title: "t",
    files: { "project.json": "{}", "../evil.txt": "pwned" },
  };
  assert.throws(() => importProjectBundle(bundle, join(dir, "proj")), /越界/);
  assert.equal(existsSync(join(dir, "evil.txt")), false);
  assert.equal(existsSync(join(dir, "proj", "project.json")), false);
});
