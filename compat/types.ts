// compat 层共享类型。纯类型文件，无运行时代码。
// 角色卡以 V2 为 canonical，V3 超集兼容读；未知字段一律透传，不销毁。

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

/** 动态内容（MVU / EJS / regex 脚本等）的登记项：只标注，不执行。 */
export interface DynamicFinding {
  /** 命中位置，如 "data.extensions.regex_scripts"、"data.description"。 */
  path: string;
  /** 命中类别，如 "regex_scripts" / "mvu" / "ejs" / "ejs_template" / "variable_macro"。 */
  kind: string;
  detail: string;
}

export interface ParseCardResult {
  card: CharacterCard;
  /** 来源形态，如 "png-v3" / "png-v2" / "json-v3" / "json-v2" / "json-v1"。 */
  sourceFormat: string;
  dynamicContent: DynamicFinding[];
}

/** CHARX zip 内的一个文件（card.json 除外）。path 为 zip 内相对路径，`/` 分隔、大小写敏感。 */
export interface CharxFile {
  path: string;
  data: Uint8Array;
}

export interface ParseCharxResult extends ParseCardResult {
  /** card.json 以外的全部文件，原样保留（含未被 assets 引用的文件，导出时无损写回）。 */
  files: CharxFile[];
  /** files 中位于 assets/ 下的子集（规范建议的资产存放位置）。 */
  assets: CharxFile[];
  /** files 中 assets/ 以外的子集，如根目录的应用专有 JSON。 */
  extraFiles: CharxFile[];
  /** card.data.assets 以 embeded://（含 embedded://、__asset: 兼容写法）引用但包内缺失的路径。只报告不拒绝。 */
  missingAssets: string[];
}

/** 世界书条目的规范化形态（对齐 World Info 语义，字段名统一 camelCase）。 */
export interface WorldEntry {
  id: string;
  name?: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  /** 副键逻辑：0=AND_ANY，1=NOT_ALL，2=NOT_ANY，3=AND_ALL（ST 数值），也容忍字符串形态透传。 */
  selectiveLogic: number | string;
  content: string;
  constant: boolean;
  enabled: boolean;
  insertionOrder: number;
  /** 插入位置：ST 数值（0=before_char，1=after_char，…）或 character_book 字符串形态，原样保留。 */
  position: string | number;
  caseSensitive: boolean;
  scanDepth?: number;
  priority?: number;
  extensions: Record<string, any>;
  /** 原始条目深拷贝；未知字段靠它在导出时无损合并回。 */
  raw: Record<string, any>;
}

export interface WorldBook {
  name?: string;
  scanDepth?: number;
  tokenBudget?: number;
  recursiveScanning?: boolean;
  entries: WorldEntry[];
  extensions: Record<string, any>;
  /** 原始世界书深拷贝；未知字段靠它在导出时无损合并回。 */
  raw: Record<string, any>;
}
