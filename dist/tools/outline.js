export function flattenOutline(nodes) {
    const out = [];
    const walk = (ns) => { for (const n of ns) {
        out.push(n);
        walk(n.children);
    } };
    walk(nodes);
    return out;
}
export const outlineForChapter = (nodes, chapter) => flattenOutline(nodes).filter(n => n.chapterNumber === chapter);
export function validateOutline(nodes) {
    const errs = [];
    const seen = new Set();
    for (const n of flattenOutline(nodes)) {
        if (seen.has(n.id))
            errs.push(`Duplicate outline node id: ${n.id}`);
        seen.add(n.id);
        if (n.level === "chapter" && n.chapterNumber === undefined)
            errs.push(`Chapter outline ${n.id} is missing chapterNumber`);
    }
    return errs;
}
