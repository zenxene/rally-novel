import type { OutlineNode } from "./types.ts";
export function flattenOutline(nodes: OutlineNode[]): OutlineNode[] {
  const out: OutlineNode[] = [];
  const walk = (ns: OutlineNode[]) => { for (const n of ns) { out.push(n); walk(n.children); } };
  walk(nodes); return out;
}
export const outlineForChapter = (nodes: OutlineNode[], chapter: number) =>
  flattenOutline(nodes).filter(n => n.chapterNumber === chapter);
export function validateOutline(nodes: OutlineNode[]): string[] {
  const errs: string[] = []; const seen = new Set<string>();
  for (const n of flattenOutline(nodes)) {
    if (seen.has(n.id)) errs.push(`Duplicate outline node id: ${n.id}`); seen.add(n.id);
    if (n.level === "chapter" && n.chapterNumber === undefined) errs.push(`Chapter outline ${n.id} is missing chapterNumber`);
  }
  return errs;
}
