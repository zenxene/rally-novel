import type { CharacterCard } from "../compat/types.ts";
import { type NovelProject } from "./project.ts";
export interface ProjectBundle {
    format: "rally-novel-bundle";
    version: 1;
    exportedAt: string;
    title: string;
    files: Record<string, string>;
}
/** Full export. cards are the project's associated character cards (passed in from outside the project model), included in the bundle as V2 JSON. */
export declare function exportProjectBundle(p: NovelProject, opts?: {
    cards?: CharacterCard[];
}): ProjectBundle;
/** Re-import: write to the target directory and load; world book/character cards come back through compat normalization. */
export declare function importProjectBundle(bundle: ProjectBundle, dir: string): {
    project: NovelProject;
    cards: CharacterCard[];
};
