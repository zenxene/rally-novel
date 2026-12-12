import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Chapter, Ledger, OutlineNode, Proposal, Summaries } from "./types.ts";
import { emptyLedger } from "./types.ts";
import type { WorldBook } from "../compat/types.ts";

export interface ProjectMeta { title: string; author?: string; createdAt: string; version: 1 }
export interface NovelProject {
  dir: string; meta: ProjectMeta; chapters: Chapter[];
  outline: OutlineNode[]; ledger: Ledger; summaries: Summaries;
  proposals: Proposal[]; bible: Record<string, string>; worldBook?: WorldBook;
}
const readJson = <T>(p: string, fallback: T): T => existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) as T : fallback;
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2) + "\n");

export function initProject(dir: string, title: string, author?: string): NovelProject {
  mkdirSync(join(dir, "chapters"), { recursive: true });
  mkdirSync(join(dir, "bible"), { recursive: true });
  const project: NovelProject = {
    dir, meta: { title, author, createdAt: new Date().toISOString(), version: 1 },
    chapters: [], outline: [], ledger: emptyLedger(),
    summaries: { global: "", chapters: [] }, proposals: [], bible: {},
  };
  saveProject(project);
  return project;
}
function chapterFileName(c: Chapter) {
  const slug = c.title.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40);
  return `${String(c.number).padStart(4, "0")}-${slug}.md`;
}
export function serializeChapter(c: Chapter): string {
  return `---\nnumber: ${c.number}\ntitle: ${c.title}\nstatus: ${c.status}\n---\n\n${c.body}\n`;
}
export function parseChapter(text: string): Chapter {
  const m = text.match(/^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/);
  if (!m) throw new Error("Chapter file is missing frontmatter");
  const fm: Record<string,string> = {};
  for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i>0) fm[line.slice(0,i).trim()] = line.slice(i+1).trim(); }
  return { number: Number(fm["number"]), title: fm["title"] ?? "", status: fm["status"] === "final" ? "final" : "draft", body: m[2].replace(/\n$/, "") };
}
/** Save all plain-text state. Canon (the ledger) should only be modified via an approved proposal before calling this. */
export function saveProject(p: NovelProject): void {
  mkdirSync(join(p.dir, "chapters"), { recursive: true });
  mkdirSync(join(p.dir, "bible"), { recursive: true });
  writeJson(join(p.dir, "project.json"), p.meta);
  writeJson(join(p.dir, "ledger.json"), p.ledger);
  writeJson(join(p.dir, "outline.json"), p.outline);
  writeJson(join(p.dir, "summaries.json"), p.summaries);
  writeJson(join(p.dir, "proposals.json"), p.proposals);
  if (p.worldBook) writeJson(join(p.dir, "bible", "worldbook.json"), p.worldBook);
  for (const c of p.chapters) writeFileSync(join(p.dir, "chapters", chapterFileName(c)), serializeChapter(c));
  for (const [name, text] of Object.entries(p.bible)) writeFileSync(join(p.dir, "bible", name), text);
}
export function loadProject(dir: string): NovelProject {
  const meta = readJson<ProjectMeta | null>(join(dir, "project.json"), null);
  if (!meta) throw new Error(`Not a novel project directory (missing project.json): ${dir}`);
  const chaptersDir = join(dir, "chapters");
  const chapters = existsSync(chaptersDir)
    ? readdirSync(chaptersDir).filter(f=>f.endsWith(".md")).sort()
        .map(f => parseChapter(readFileSync(join(chaptersDir, f), "utf8")))
        .sort((a,b)=>a.number-b.number)
    : [];
  const bible: Record<string,string> = {};
  const bibleDir = join(dir, "bible");
  if (existsSync(bibleDir)) for (const f of readdirSync(bibleDir).sort())
    if (f.endsWith(".md")) bible[f] = readFileSync(join(bibleDir, f), "utf8");
  return {
    dir, meta, chapters, bible,
    outline: readJson(join(dir, "outline.json"), []),
    ledger: readJson(join(dir, "ledger.json"), emptyLedger()),
    summaries: readJson(join(dir, "summaries.json"), { global: "", chapters: [] }),
    proposals: readJson(join(dir, "proposals.json"), []),
    worldBook: readJson<WorldBook | undefined>(join(dir, "bible", "worldbook.json"), undefined),
  };
}
export const getChapter = (p: NovelProject, n: number) => p.chapters.find(c => c.number === n);
export function upsertChapter(p: NovelProject, c: Chapter): void {
  const i = p.chapters.findIndex(x => x.number === c.number);
  if (i >= 0) p.chapters[i] = c; else p.chapters.push(c);
  p.chapters.sort((a,b)=>a.number-b.number);
}
