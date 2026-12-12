// Phase 3 demo: preset import -> write chapter -> review gate -> commit -> full export round-trip.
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

// 1) Preset compat: ST preset -> assembly slots
const preset = parsePreset(fixture("sample-preset.json"));
console.log("Preset slots:", presetToAssemblySlots(preset).map(s => `${s.source}->${s.position}`).join(" | "));
console.log("Sampling passthrough:", preset.sampling["temperature"], "dynamic registrations:", JSON.stringify(preset.dynamicContent));

// 2) Create the project (bringing card + world book in) -> brief -> write chapter (with a deliberate knowledge leak)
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

// 3) Review gate: the leak is blocked, commit does not enter canon
console.log("\n" + formatReview(reviewChapter(p, 1)));
const bad = await proposeCommit(p, 1, { extract: () => [
  { kind: "character.knowledge", characterId: "shen", fact: "长明灯不可熄", evidence: "看见长明灯" },
]});
console.log("Commit gate errors:", approveProposal(p, bad.proposal.id).filter(i => i.level === "error").map(i => i.code).join(",") || "none");

// 4) After fixing the leak it enters canon normally, then a full export round-trip
upsertChapter(p, { number: 1, title: "雾起", status: "draft", body: "沈砚抵达雾港，看见长明灯。林雾说：「灯芯要喂血。」" });
const good = await proposeCommit(p, 1, { extract: () => [
  { kind: "character.knowledge", characterId: "shen", fact: "灯芯要喂血", evidence: "灯芯要喂血" },
]});
approveProposal(p, good.proposal.id);
console.log("\nLedger knowledge after approval:", p.ledger.characters[0].knowledge);
const bundle = exportProjectBundle(p, { cards: [card] });
const { project: q, cards } = importProjectBundle(bundle, mkdtempSync(join(tmpdir(), "rally-novel-p3-import-")));
console.log("Export bundle files:", Object.keys(bundle.files).join(", "));
console.log("Round-trip check: chapters", q.chapters.length, "ledger characters", q.ledger.characters.length,
  "world book entries", q.worldBook?.entries.length, "character card", cards[0]?.data.name);
