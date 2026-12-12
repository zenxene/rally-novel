import type { OutlineNode } from "./types.ts";
export declare function flattenOutline(nodes: OutlineNode[]): OutlineNode[];
export declare const outlineForChapter: (nodes: OutlineNode[], chapter: number) => OutlineNode[];
export declare function validateOutline(nodes: OutlineNode[]): string[];
