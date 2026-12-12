// CHARX 容器导入导出（character-card-spec-v3）：zip 根目录 card.json（V3 对象）
// + assets/ 下的资产文件，卡内以 embeded://path 引用（规范拼写，少一个 d）。
// 应用专有数据可放根目录 JSON。零运行时依赖：zip 中央目录手工解析，
// deflate 用 node:zlib 的 inflateRawSync/deflateRawSync。
//
// 安全（吸取 tools/bundle.ts 路径越界教训）：导入先全量校验中央目录——
// 路径越界（../、绝对路径、盘符、反斜杠）、重复路径、符号链接、加密条目、
// 不支持的压缩方法、条目数/解压总量超限，任一命中整包拒绝，不解压任何文件。

import { deflateRawSync, inflateRawSync } from "node:zlib";
import { detectDynamicContent, parseCharacterCard } from "./card.ts";
import type { CharacterCard, CharxFile, ParseCharxResult } from "./types.ts";

export interface CharxLimits {
  /** zip 条目数上限（含目录条目）。 */
  maxEntries?: number;
  /** 全部文件解压后总字节上限（防 zip bomb）。 */
  maxTotalBytes?: number;
  /** 单文件解压后字节上限。 */
  maxFileBytes?: number;
}

const DEFAULT_LIMITS = { maxEntries: 10_000, maxTotalBytes: 512 * 1024 * 1024, maxFileBytes: 256 * 1024 * 1024 };

function fail(reason: string): Error {
  return new Error(`parseCharx: ${reason}`);
}

// ---------- CRC32 ----------

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------- 路径校验 ----------

/**
 * 校验 zip 内路径：必须是 `/` 分隔的相对路径。拒绝空路径、NUL、反斜杠、
 * 绝对路径、盘符、空段、`.`/`..` 段。目录条目（尾随 `/`）返回去掉尾斜杠的路径。
 */
function validateEntryPath(raw: string): { path: string; isDirectory: boolean } {
  if (raw.length === 0) throw fail("zip 条目路径为空");
  if (raw.includes("\0")) throw fail(`zip 条目路径含 NUL：${JSON.stringify(raw)}`);
  if (raw.includes("\\")) throw fail(`zip 条目路径含反斜杠，拒绝导入：${raw}`);
  if (raw.startsWith("/")) throw fail(`zip 条目为绝对路径，拒绝导入：${raw}`);
  if (/^[a-zA-Z]:/.test(raw)) throw fail(`zip 条目为盘符路径，拒绝导入：${raw}`);
  const isDirectory = raw.endsWith("/");
  const path = isDirectory ? raw.slice(0, -1) : raw;
  if (path.length === 0) throw fail("zip 条目路径为空");
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw fail(`zip 条目路径越界或不规范，拒绝导入：${raw}`);
    }
  }
  return { path, isDirectory };
}

// ---------- zip 读取 ----------

interface CentralEntry {
  path: string;
  isDirectory: boolean;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function u16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function u64(bytes: Uint8Array, offset: number): number {
  const lo = u32(bytes, offset);
  const hi = u32(bytes, offset + 4);
  const value = hi * 0x1_0000_0000 + lo;
  if (!Number.isSafeInteger(value)) throw fail("zip64 数值超出安全整数范围");
  return value;
}

function signatureAt(bytes: Uint8Array, offset: number, sig: number): boolean {
  return offset + 4 <= bytes.length && u32(bytes, offset) === sig;
}

/** 定位 End of Central Directory；支持 zip64（EOCD64 locator + record）。 */
function findCentralDirectory(bytes: Uint8Array): { count: number; offset: number; size: number } {
  const minEocd = 22;
  if (bytes.length < minEocd) throw fail("文件太小，不是 zip/CHARX");
  const scanStart = Math.max(0, bytes.length - minEocd - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - minEocd; i >= scanStart; i--) {
    if (signatureAt(bytes, i, 0x06054b50) && i + minEocd + u16(bytes, i + 20) === bytes.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail("未找到 zip 中央目录结尾（EOCD），不是有效的 zip/CHARX");
  const disk = u16(bytes, eocd + 4);
  const cdDisk = u16(bytes, eocd + 6);
  if (disk !== 0 || cdDisk !== 0) throw fail("不支持多磁盘 zip");
  let count = u16(bytes, eocd + 10);
  let size = u32(bytes, eocd + 12);
  let offset = u32(bytes, eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    // zip64：EOCD 前 20 字节是 locator，指向 EOCD64 record
    const locator = eocd - 20;
    if (!signatureAt(bytes, locator, 0x07064b50)) throw fail("zip64 locator 缺失");
    const recordOffset = u64(bytes, locator + 8);
    if (!signatureAt(bytes, recordOffset, 0x06064b50)) throw fail("zip64 EOCD record 缺失");
    count = u64(bytes, recordOffset + 32);
    size = u64(bytes, recordOffset + 40);
    offset = u64(bytes, recordOffset + 48);
  }
  if (offset + size > bytes.length) throw fail("zip 中央目录越界");
  return { count, offset, size };
}

/** 解析 zip64 extra field（0x0001）：按 uncompressed/compressed/offset/disk 顺序补哨兵值。 */
function applyZip64Extra(
  extra: Uint8Array,
  entry: { uncompressedSize: number; compressedSize: number; localOffset: number },
): void {
  let pos = 0;
  while (pos + 4 <= extra.length) {
    const id = u16(extra, pos);
    const len = u16(extra, pos + 2);
    const body = extra.subarray(pos + 4, pos + 4 + len);
    if (id === 0x0001) {
      let p = 0;
      if (entry.uncompressedSize === 0xffffffff) { entry.uncompressedSize = u64(body, p); p += 8; }
      if (entry.compressedSize === 0xffffffff) { entry.compressedSize = u64(body, p); p += 8; }
      if (entry.localOffset === 0xffffffff) { entry.localOffset = u64(body, p); p += 8; }
    }
    pos += 4 + len;
  }
}

/** 第一阶段：只读中央目录并全量校验，不解压任何文件。 */
function readCentralDirectory(bytes: Uint8Array, limits: Required<CharxLimits>): CentralEntry[] {
  const cd = findCentralDirectory(bytes);
  if (cd.count > limits.maxEntries) throw fail(`zip 条目数 ${cd.count} 超过上限 ${limits.maxEntries}，拒绝导入`);
  const entries: CentralEntry[] = [];
  const seen = new Set<string>();
  let pos = cd.offset;
  let totalUncompressed = 0;
  for (let i = 0; i < cd.count; i++) {
    if (!signatureAt(bytes, pos, 0x02014b50)) throw fail("zip 中央目录条目签名非法");
    if (pos + 46 > bytes.length) throw fail("zip 中央目录截断");
    const flags = u16(bytes, pos + 8);
    const method = u16(bytes, pos + 10);
    const crc = u32(bytes, pos + 16);
    const compressedSize = u32(bytes, pos + 20);
    const uncompressedSize = u32(bytes, pos + 24);
    const nameLen = u16(bytes, pos + 28);
    const extraLen = u16(bytes, pos + 30);
    const commentLen = u16(bytes, pos + 32);
    const externalAttrs = u32(bytes, pos + 38);
    const localOffset = u32(bytes, pos + 42);
    const nameStart = pos + 46;
    if (nameStart + nameLen + extraLen + commentLen > bytes.length) throw fail("zip 中央目录条目截断");
    let rawName: string;
    try {
      rawName = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(nameStart, nameStart + nameLen));
    } catch {
      throw fail("zip 条目文件名不是合法 UTF-8（规范建议 ASCII 路径）");
    }
    const { path, isDirectory } = validateEntryPath(rawName);
    if (seen.has(path)) throw fail(`zip 内路径重复，拒绝导入：${path}`);
    seen.add(path);
    if (flags & 0x0001) throw fail(`zip 条目已加密，不支持解密：${path}`);
    // Unix 文件类型在 external attrs 高 16 位；符号链接不得跟随/落盘。
    const unixMode = externalAttrs >>> 16;
    if ((unixMode & 0o170000) === 0o120000) throw fail(`zip 条目为符号链接，拒绝导入：${path}`);
    if (!isDirectory && method !== 0 && method !== 8) {
      throw fail(`zip 条目压缩方法不支持（method=${method}）：${path}`);
    }
    const entry: CentralEntry = {
      path, isDirectory, method, flags, crc, compressedSize, uncompressedSize, localOffset,
    };
    applyZip64Extra(bytes.subarray(nameStart + nameLen, nameStart + nameLen + extraLen), entry);
    if (!isDirectory) {
      if (entry.uncompressedSize > limits.maxFileBytes) {
        throw fail(`zip 条目解压后 ${entry.uncompressedSize} 字节超过单文件上限 ${limits.maxFileBytes}：${path}`);
      }
      totalUncompressed += entry.uncompressedSize;
      if (totalUncompressed > limits.maxTotalBytes) {
        throw fail(`zip 解压总量超过上限 ${limits.maxTotalBytes} 字节，拒绝导入（疑似 zip bomb）`);
      }
    }
    entries.push(entry);
    pos = nameStart + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 第二阶段：逐条解压并校验 CRC 与大小。 */
function extractEntry(bytes: Uint8Array, entry: CentralEntry, limits: Required<CharxLimits>): Uint8Array {
  const pos = entry.localOffset;
  if (!signatureAt(bytes, pos, 0x04034b50)) throw fail(`zip 本地文件头签名非法：${entry.path}`);
  if (pos + 30 > bytes.length) throw fail(`zip 本地文件头截断：${entry.path}`);
  const nameLen = u16(bytes, pos + 26);
  const extraLen = u16(bytes, pos + 28);
  const dataStart = pos + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) throw fail(`zip 条目数据越界：${entry.path}`);
  let localName: string;
  try {
    localName = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
  } catch {
    throw fail(`zip 本地文件名不是合法 UTF-8：${entry.path}`);
  }
  if (validateEntryPath(localName).path !== entry.path) {
    throw fail(`zip 本地文件名与中央目录不一致：${localName} vs ${entry.path}`);
  }
  const compressed = bytes.subarray(dataStart, dataEnd);
  let data: Uint8Array;
  if (entry.method === 0) {
    data = new Uint8Array(compressed);
  } else {
    try {
      // maxOutputLength 在解压中途截断 zip bomb，不等全部展开。
      data = inflateRawSync(compressed, { maxOutputLength: limits.maxFileBytes });
    } catch (err) {
      throw fail(`zip 条目解压失败：${entry.path}（${err instanceof Error ? err.message : String(err)}）`);
    }
    data = new Uint8Array(data);
  }
  if (data.length !== entry.uncompressedSize) {
    throw fail(`zip 条目大小不一致：${entry.path}（声明 ${entry.uncompressedSize}，实际 ${data.length}）`);
  }
  if (crc32(data) !== entry.crc) throw fail(`zip 条目 CRC 校验失败：${entry.path}`);
  return data;
}

/** 卡内 assets 引用到的包内路径（embeded:// 为规范拼写，兼容 embedded:// 与 __asset:）。 */
function referencedAssetPaths(card: CharacterCard): string[] {
  const assets = Array.isArray(card.data.assets) ? card.data.assets : [];
  const paths: string[] = [];
  for (const asset of assets) {
    const uri = typeof asset?.uri === "string" ? asset.uri : "";
    for (const prefix of ["embeded://", "embedded://", "__asset:"]) {
      if (uri.startsWith(prefix)) {
        paths.push(uri.slice(prefix.length));
        break;
      }
    }
  }
  return paths;
}

/**
 * 解析 CHARX：根目录 card.json 为角色卡（V3 canonical，V2/V1 亦容忍读入），
 * 其余文件原样保留。路径/加密/符号链接/超限任一命中整包拒绝。
 * assets 引用缺失只报告（missingAssets），不拒绝——规范允许应用忽略不可达资产。
 */
export function parseCharx(input: Uint8Array, limits: CharxLimits = {}): ParseCharxResult {
  const merged = { ...DEFAULT_LIMITS, ...limits };
  const entries = readCentralDirectory(input, merged);
  const cardEntry = entries.find((e) => !e.isDirectory && e.path === "card.json");
  if (!cardEntry) throw fail("CHARX 根目录缺少 card.json（子目录里的 card.json 不算）");
  const files: CharxFile[] = [];
  let card: CharacterCard | null = null;
  let sourceFormat = "charx";
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const data = extractEntry(input, entry, merged);
    if (entry.path === "card.json") {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      } catch {
        throw fail("card.json 不是合法 UTF-8");
      }
      const parsed = parseCharacterCard(text);
      card = parsed.card;
      sourceFormat = `charx-${parsed.sourceFormat.replace(/^json-/, "")}`;
    } else {
      files.push({ path: entry.path, data });
    }
  }
  if (!card) throw fail("CHARX 根目录缺少 card.json");
  const present = new Set(files.map((f) => f.path));
  const missingAssets = referencedAssetPaths(card).filter((p) => !present.has(p));
  return {
    card,
    sourceFormat,
    dynamicContent: detectDynamicContent(card),
    files,
    assets: files.filter((f) => f.path.startsWith("assets/")),
    extraFiles: files.filter((f) => !f.path.startsWith("assets/")),
    missingAssets,
  };
}

/** 是否为 zip 容器（本地文件头签名）；供调用方分流 CHARX 与 PNG/JSON。 */
export function isCharx(input: Uint8Array): boolean {
  return input.length >= 4 && u32(input, 0) === 0x04034b50;
}

// ---------- zip 写出 ----------

export interface ExportCharxOptions {
  /** 资产与附带文件（card.json 以外）；与 files/extraFiles 合并，路径不得重复。 */
  assets?: CharxFile[];
  files?: CharxFile[];
  extraFiles?: CharxFile[];
  /** zip 条目时间戳，默认固定 1980-01-01 保证导出确定性。 */
  date?: Date;
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { time, day };
}

/**
 * 导出 CHARX：card.json 写 V3 信封（V2/V1 输入升信封，data 与未知字段原样保留），
 * assets/extraFiles 原样写回。路径经与导入相同的校验，card.json 不得被占用。
 */
export function exportCharx(card: CharacterCard, options: ExportCharxOptions = {}): Uint8Array {
  const parsed = parseCharacterCard(card).card;
  const v3: CharacterCard = { ...parsed, spec: "chara_card_v3", spec_version: "3.0" };
  const encoder = new TextEncoder();
  const entries: CharxFile[] = [{ path: "card.json", data: encoder.encode(JSON.stringify(v3)) }];
  const seen = new Set(["card.json"]);
  for (const file of [...(options.files ?? []), ...(options.assets ?? []), ...(options.extraFiles ?? [])]) {
    const { path, isDirectory } = validateEntryPath(file.path);
    if (isDirectory) throw fail(`导出路径不得为目录：${file.path}`);
    if (seen.has(path)) throw fail(`导出路径重复或占用 card.json：${path}`);
    seen.add(path);
    entries.push({ path, data: file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data) });
  }

  const { time, day } = dosDateTime(options.date ?? new Date(1980, 0, 1));
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    let method = 8;
    let compressed: Uint8Array = deflateRawSync(entry.data, { level: 9 });
    if (compressed.length >= entry.data.length) {
      method = 0;
      compressed = entry.data;
    }
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 文件名
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local, compressed);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(38, 0o100644 << 16, true); // external attrs：普通文件 0644
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }
  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const parts = [...localParts, ...centralParts, eocd];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}
