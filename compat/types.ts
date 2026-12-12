// Shared types for the compat layer. Types only, no runtime code.
// Character cards use V2 as canonical; the V3 superset is read compatibly; unknown fields are always passed through, never destroyed.

export interface CharacterCard {
  spec: string;
  spec_version: string;
  data: Record<string, any> & {
    name: string;
    extensions: Record<string, any>;
    character_book?: any;
  };
  [key: string]: any;
}

/** A registered item of dynamic content (MVU / EJS / regex scripts, etc.): annotated only, never executed. */
export interface DynamicFinding {
  /** Where it was found, e.g. "data.extensions.regex_scripts", "data.description". */
  path: string;
  /** Category of the hit, e.g. "regex_scripts" / "mvu" / "ejs" / "ejs_template" / "variable_macro". */
  kind: string;
  detail: string;
}

export interface ParseCardResult {
  card: CharacterCard;
  /** Source form, e.g. "png-v3" / "png-v2" / "json-v3" / "json-v2" / "json-v1". */
  sourceFormat: string;
  dynamicContent: DynamicFinding[];
}

/** A file inside a CHARX zip (other than card.json). path is the zip-relative path, `/`-separated and case-sensitive. */
export interface CharxFile {
  path: string;
  data: Uint8Array;
}

export interface ParseCharxResult extends ParseCardResult {
  /** All files other than card.json, kept as-is (including files not referenced by assets; written back losslessly on export). */
  files: CharxFile[];
  /** The subset of files under assets/ (the asset location recommended by the spec). */
  assets: CharxFile[];
  /** The subset of files outside assets/, e.g. app-specific JSON at the root. */
  extraFiles: CharxFile[];
  /** Paths referenced by card.data.assets via embeded:// (including the embedded:// and __asset: compatibility spellings) but missing from the package. Reported only, not rejected. */
  missingAssets: string[];
}

/** Normalized form of a world book entry (aligned with World Info semantics, field names unified to camelCase). */
export interface WorldEntry {
  id: string;
  name?: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  /** Secondary-key logic: 0=AND_ANY, 1=NOT_ALL, 2=NOT_ANY, 3=AND_ALL (ST numeric values); string forms are also tolerated and passed through. */
  selectiveLogic: number | string;
  content: string;
  constant: boolean;
  enabled: boolean;
  insertionOrder: number;
  /** Insertion position: an ST numeric value (0=before_char, 1=after_char, ...) or the character_book string form, kept as-is. */
  position: string | number;
  caseSensitive: boolean;
  scanDepth?: number;
  priority?: number;
  extensions: Record<string, any>;
  /** Deep copy of the raw entry; unknown fields are merged back losslessly from it on export. */
  raw: Record<string, any>;
}

export interface WorldBook {
  name?: string;
  scanDepth?: number;
  tokenBudget?: number;
  recursiveScanning?: boolean;
  entries: WorldEntry[];
  extensions: Record<string, any>;
  /** Deep copy of the raw world book; unknown fields are merged back losslessly from it on export. */
  raw: Record<string, any>;
}
