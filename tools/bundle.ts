// Full project export bundle: chapters + bible + ledger + outline + summaries + character cards/world book, taken away as one bundle and re-imported round-trip.
// Export completeness is the differentiator: the setting library is never left incomplete. The bundle is a plain-text file map (path -> content),
// which can be written to a directory or packaged for transfer, without binding to a compression format (zero dependencies).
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

/** Full export. cards are the project's associated character cards (passed in from outside the project model), included in the bundle as V2 JSON. */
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
  // The world book is exported in ST form (usable back in SillyTavern), not the internal normalized form.
  if (p.worldBook) files["bible/worldbook.json"] = json(exportWorldBook(p.worldBook));
  for (const card of opts.cards ?? [])
    files[`cards/${slug(String(card.data.name ?? "card"))}.json`] = json(exportCharacterCardJson(card));
  return { format: "rally-novel-bundle", version: 1, exportedAt: new Date().toISOString(), title: p.meta.title, files };
}

/** Re-import: write to the target directory and load; world book/character cards come back through compat normalization. */
export function importProjectBundle(bundle: ProjectBundle, dir: string): { project: NovelProject; cards: CharacterCard[] } {
  if (bundle.format !== "rally-novel-bundle" || bundle.version !== 1)
    throw new Error(`Unsupported export bundle format: ${bundle.format} v${bundle.version}`);
  // Validate all paths before writing anything: the bundle may come from someone else, and `../` paths must not write outside the target directory,
  // and a validation failure must not leave a half-written project behind.
  const root = resolve(dir);
  for (const path of Object.keys(bundle.files)) {
    const target = resolve(root, path);
    if (target !== root && !target.startsWith(root + sep))
      throw new Error(`Export bundle path escapes the target directory （越界）, refusing import: ${path}`);
  }
  const cards: CharacterCard[] = [];
  for (const [path, content] of Object.entries(bundle.files)) {
    if (path.startsWith("cards/")) { cards.push(parseCharacterCard(content).card); continue; }
    if (path === "bible/worldbook.json") continue; // normalized below, then written via saveProject
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const project = loadProject(dir);
  const wb = bundle.files["bible/worldbook.json"];
  if (wb) { project.worldBook = normalizeWorldBook(JSON.parse(wb)); saveProject(project); }
  return { project, cards };
}
