// 项目全量导出包：章节+bible+台账+大纲+摘要+角色卡/世界书，一包带走、再导入往返。
// 导出完整性是差异化：设定库不残缺。包形态为纯文本文件映射（path -> 内容），
// 可落盘为目录、可打包传输，不绑定压缩格式（零依赖）。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { exportCharacterCardJson, parseCharacterCard } from "../compat/card.ts";
import { exportWorldBook, normalizeWorldBook } from "../compat/worldbook.ts";
import type { CharacterCard } from "../compat/types.ts";
import { loadProject, saveProject, serializeChapter, type NovelProject } from "./project.ts";

export interface ProjectBundle {
  format: "rally-novel-bundle";
  version: 1;
  exportedAt: string;
  title: string;
  files: Record<string, string>;
}
const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const slug = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "card";

/** 全量导出。cards 为项目关联角色卡（项目模型外传入），以 V2 JSON 入包。 */
export function exportProjectBundle(p: NovelProject, opts: { cards?: CharacterCard[] } = {}): ProjectBundle {
  const files: Record<string, string> = {
    "project.json": json(p.meta),
    "ledger.json": json(p.ledger),
    "outline.json": json(p.outline),
    "summaries.json": json(p.summaries),
    "proposals.json": json(p.proposals),
  };
  for (const c of p.chapters)
    files[`chapters/${String(c.number).padStart(4, "0")}-${slug(c.title)}.md`] = serializeChapter(c);
  for (const [name, text] of Object.entries(p.bible)) files[`bible/${name}`] = text;
  // 世界书以 ST 形态导出（回酒馆可用），而非内部规范化形态。
  if (p.worldBook) files["bible/worldbook.json"] = json(exportWorldBook(p.worldBook));
  for (const card of opts.cards ?? [])
    files[`cards/${slug(String(card.data.name ?? "card"))}.json`] = json(exportCharacterCardJson(card));
  return { format: "rally-novel-bundle", version: 1, exportedAt: new Date().toISOString(), title: p.meta.title, files };
}

/** 再导入：写入目标目录并加载；世界书/角色卡经 compat 规范化回来。 */
export function importProjectBundle(bundle: ProjectBundle, dir: string): { project: NovelProject; cards: CharacterCard[] } {
  if (bundle.format !== "rally-novel-bundle" || bundle.version !== 1)
    throw new Error(`不支持的导出包格式: ${bundle.format} v${bundle.version}`);
  // 先全量校验路径再落盘：导出包可能来自他人，`../` 路径不得写出目标目录，
  // 且校验失败时不留下写了一半的项目。
  const root = resolve(dir);
  for (const path of Object.keys(bundle.files)) {
    const target = resolve(root, path);
    if (target !== root && !target.startsWith(root + sep))
      throw new Error(`导出包路径越界，拒绝导入: ${path}`);
  }
  const cards: CharacterCard[] = [];
  for (const [path, content] of Object.entries(bundle.files)) {
    if (path.startsWith("cards/")) { cards.push(parseCharacterCard(content).card); continue; }
    if (path === "bible/worldbook.json") continue; // 下面规范化后经 saveProject 落盘
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const project = loadProject(dir);
  const wb = bundle.files["bible/worldbook.json"];
  if (wb) { project.worldBook = normalizeWorldBook(JSON.parse(wb)); saveProject(project); }
  return { project, cards };
}
