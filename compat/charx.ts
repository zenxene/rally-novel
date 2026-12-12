// CHARX container import/export (character-card-spec-v3): card.json (a V3 object) at the zip root
// plus asset files under assets/, referenced from the card as embeded://path (the spec spelling, one d short).
// App-specific data may live in root-level JSON. Zero runtime dependencies: the zip central directory is parsed by hand,
// and deflate uses node:zlib's inflateRawSync/deflateRawSync.
//
// Security (learning from the tools/bundle.ts path-escape lesson): on import, validate the whole central directory first --
// path escapes (../, absolute paths, drive letters, backslashes), duplicate paths, symlinks, encrypted entries,
// unsupported compression methods, and entry-count / total-uncompressed-size limits; any hit rejects the whole package and nothing is extracted.

import { deflateRawSync, inflateRawSync } from "node:zlib";
import { detectDynamicContent, parseCharacterCard } from "./card.ts";
import type { CharacterCard, CharxFile, ParseCharxResult } from "./types.ts";

export interface CharxLimits {
  /** Maximum number of zip entries (including directory entries). */
  maxEntries?: number;
  /** Maximum total uncompressed bytes across all files (zip-bomb guard). */
  maxTotalBytes?: number;
  /** Maximum uncompressed bytes for a single file. */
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

// ---------- path validation ----------

/**
 * Validate a path inside the zip: it must be a `/`-separated relative path. Rejects empty paths, NUL,
 * backslashes, absolute paths, drive letters, empty segments, and `.`/`..` segments. For a directory entry (trailing `/`), returns the path without the trailing slash.
 */
function validateEntryPath(raw: string): { path: string; isDirectory: boolean } {
  if (raw.length === 0) throw fail("zip entry path is empty");
  if (raw.includes("\0")) throw fail(`zip entry path contains NUL: ${JSON.stringify(raw)}`);
  if (raw.includes("\\")) throw fail(`zip entry path contains a backslash (反斜杠), import rejected: ${raw}`);
  if (raw.startsWith("/")) throw fail(`zip entry is an absolute path (绝对路径), import rejected: ${raw}`);
  if (/^[a-zA-Z]:/.test(raw)) throw fail(`zip entry is a drive-letter path (盘符), import rejected: ${raw}`);
  const isDirectory = raw.endsWith("/");
  const path = isDirectory ? raw.slice(0, -1) : raw;
  if (path.length === 0) throw fail("zip entry path is empty");
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw fail(`zip entry path escapes the archive root or is malformed (越界), import rejected: ${raw}`);
    }
  }
  return { path, isDirectory };
}

// ---------- zip reading ----------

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
  if (!Number.isSafeInteger(value)) throw fail("zip64 value exceeds the safe integer range");
  return value;
}

function signatureAt(bytes: Uint8Array, offset: number, sig: number): boolean {
  return offset + 4 <= bytes.length && u32(bytes, offset) === sig;
}

/** Locate the End of Central Directory; supports zip64 (EOCD64 locator + record). */
function findCentralDirectory(bytes: Uint8Array): { count: number; offset: number; size: number } {
  const minEocd = 22;
  if (bytes.length < minEocd) throw fail("file is too small (太小), not a zip/CHARX");
  const scanStart = Math.max(0, bytes.length - minEocd - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - minEocd; i >= scanStart; i--) {
    if (signatureAt(bytes, i, 0x06054b50) && i + minEocd + u16(bytes, i + 20) === bytes.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail("zip central directory end (EOCD) not found (中央目录), not a valid zip/CHARX");
  const disk = u16(bytes, eocd + 4);
  const cdDisk = u16(bytes, eocd + 6);
  if (disk !== 0 || cdDisk !== 0) throw fail("multi-disk zip is not supported");
  let count = u16(bytes, eocd + 10);
  let size = u32(bytes, eocd + 12);
  let offset = u32(bytes, eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    // zip64: the 20 bytes before the EOCD are the locator, pointing at the EOCD64 record
    const locator = eocd - 20;
    if (!signatureAt(bytes, locator, 0x07064b50)) throw fail("zip64 locator is missing");
    const recordOffset = u64(bytes, locator + 8);
    if (!signatureAt(bytes, recordOffset, 0x06064b50)) throw fail("zip64 EOCD record is missing");
    count = u64(bytes, recordOffset + 32);
    size = u64(bytes, recordOffset + 40);
    offset = u64(bytes, recordOffset + 48);
  }
  if (offset + size > bytes.length) throw fail("zip central directory is out of bounds (中央目录, 越界)");
  return { count, offset, size };
}

/** Parse the zip64 extra field (0x0001): fill in sentinel values in uncompressed/compressed/offset/disk order. */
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

/** Phase one: read only the central directory and validate it in full; extract nothing. */
function readCentralDirectory(bytes: Uint8Array, limits: Required<CharxLimits>): CentralEntry[] {
  const cd = findCentralDirectory(bytes);
  if (cd.count > limits.maxEntries) throw fail(`zip entry count (条目数) ${cd.count} exceeds the limit ${limits.maxEntries}, import rejected`);
  const entries: CentralEntry[] = [];
  const seen = new Set<string>();
  let pos = cd.offset;
  let totalUncompressed = 0;
  for (let i = 0; i < cd.count; i++) {
    if (!signatureAt(bytes, pos, 0x02014b50)) throw fail("invalid zip central directory entry signature (中央目录)");
    if (pos + 46 > bytes.length) throw fail("zip central directory is truncated (中央目录)");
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
    if (nameStart + nameLen + extraLen + commentLen > bytes.length) throw fail("zip central directory entry is truncated (中央目录)");
    let rawName: string;
    try {
      rawName = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(nameStart, nameStart + nameLen));
    } catch {
      throw fail("zip entry file name is not valid UTF-8 (the spec recommends ASCII paths)");
    }
    const { path, isDirectory } = validateEntryPath(rawName);
    if (seen.has(path)) throw fail(`duplicate path in zip (重复), import rejected: ${path}`);
    seen.add(path);
    if (flags & 0x0001) throw fail(`zip entry is encrypted (加密), decryption is not supported: ${path}`);
    // The Unix file type is in the high 16 bits of external attrs; symlinks must not be followed or written to disk.
    const unixMode = externalAttrs >>> 16;
    if ((unixMode & 0o170000) === 0o120000) throw fail(`zip entry is a symlink (符号链接), import rejected: ${path}`);
    if (!isDirectory && method !== 0 && method !== 8) {
      throw fail(`unsupported zip entry compression method (method=${method}): ${path}`);
    }
    const entry: CentralEntry = {
      path, isDirectory, method, flags, crc, compressedSize, uncompressedSize, localOffset,
    };
    applyZip64Extra(bytes.subarray(nameStart + nameLen, nameStart + nameLen + extraLen), entry);
    if (!isDirectory) {
      if (entry.uncompressedSize > limits.maxFileBytes) {
        throw fail(`zip entry uncompressed size ${entry.uncompressedSize} bytes exceeds the per-file limit ${limits.maxFileBytes}: ${path}`);
      }
      totalUncompressed += entry.uncompressedSize;
      if (totalUncompressed > limits.maxTotalBytes) {
        throw fail(`zip total uncompressed size exceeds the limit (总量超过上限) ${limits.maxTotalBytes} bytes, import rejected (possible zip bomb)`);
      }
    }
    entries.push(entry);
    pos = nameStart + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Phase two: extract each entry and verify its CRC and size. */
function extractEntry(bytes: Uint8Array, entry: CentralEntry, limits: Required<CharxLimits>): Uint8Array {
  const pos = entry.localOffset;
  if (!signatureAt(bytes, pos, 0x04034b50)) throw fail(`invalid zip local file header signature: ${entry.path}`);
  if (pos + 30 > bytes.length) throw fail(`zip local file header is truncated: ${entry.path}`);
  const nameLen = u16(bytes, pos + 26);
  const extraLen = u16(bytes, pos + 28);
  const dataStart = pos + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) throw fail(`zip entry data is out of bounds (越界): ${entry.path}`);
  let localName: string;
  try {
    localName = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
  } catch {
    throw fail(`zip local file name is not valid UTF-8: ${entry.path}`);
  }
  if (validateEntryPath(localName).path !== entry.path) {
    throw fail(`zip local file name does not match the central directory (中央目录): ${localName} vs ${entry.path}`);
  }
  const compressed = bytes.subarray(dataStart, dataEnd);
  let data: Uint8Array;
  if (entry.method === 0) {
    data = new Uint8Array(compressed);
  } else {
    try {
      // maxOutputLength cuts off a zip bomb mid-inflation instead of waiting for it to fully expand.
      data = inflateRawSync(compressed, { maxOutputLength: limits.maxFileBytes });
    } catch (err) {
      throw fail(`zip entry decompression failed: ${entry.path} (${err instanceof Error ? err.message : String(err)})`);
    }
    data = new Uint8Array(data);
  }
  if (data.length !== entry.uncompressedSize) {
    throw fail(`zip entry size mismatch: ${entry.path} (declared ${entry.uncompressedSize}, actual ${data.length})`);
  }
  if (crc32(data) !== entry.crc) throw fail(`zip entry CRC check failed: ${entry.path}`);
  return data;
}

/** In-package paths referenced by the card's assets (embeded:// is the spec spelling; embedded:// and __asset: are accepted for compatibility). */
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
 * Parse a CHARX: card.json at the root is the character card (V3 canonical; V2/V1 are also tolerated on read),
 * and the remaining files are kept as-is. Any path/encryption/symlink/limit hit rejects the whole package.
 * Missing referenced assets are only reported (missingAssets), not rejected -- the spec allows apps to ignore unreachable assets.
 */
export function parseCharx(input: Uint8Array, limits: CharxLimits = {}): ParseCharxResult {
  const merged = { ...DEFAULT_LIMITS, ...limits };
  const entries = readCentralDirectory(input, merged);
  const cardEntry = entries.find((e) => !e.isDirectory && e.path === "card.json");
  if (!cardEntry) throw fail("CHARX root is missing card.json (缺少 card.json; a card.json in a subdirectory does not count)");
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
        throw fail("card.json is not valid UTF-8");
      }
      const parsed = parseCharacterCard(text);
      card = parsed.card;
      sourceFormat = `charx-${parsed.sourceFormat.replace(/^json-/, "")}`;
    } else {
      files.push({ path: entry.path, data });
    }
  }
  if (!card) throw fail("CHARX root is missing card.json (缺少 card.json)");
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

/** Whether this is a zip container (local file header signature); lets callers route CHARX vs PNG/JSON. */
export function isCharx(input: Uint8Array): boolean {
  return input.length >= 4 && u32(input, 0) === 0x04034b50;
}

// ---------- zip writing ----------

export interface ExportCharxOptions {
  /** Assets and accompanying files (other than card.json); merged with files/extraFiles, paths must not repeat. */
  assets?: CharxFile[];
  files?: CharxFile[];
  extraFiles?: CharxFile[];
  /** Zip entry timestamp; fixed at 1980-01-01 by default so export is deterministic. */
  date?: Date;
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { time, day };
}

/**
 * Export a CHARX: card.json is written with the V3 envelope (V2/V1 input is upgraded to that envelope, with data and unknown fields kept as-is),
 * and assets/extraFiles are written back as-is. Paths go through the same validation as on import, and card.json must not be taken.
 */
export function exportCharx(card: CharacterCard, options: ExportCharxOptions = {}): Uint8Array {
  const parsed = parseCharacterCard(card).card;
  const v3: CharacterCard = { ...parsed, spec: "chara_card_v3", spec_version: "3.0" };
  const encoder = new TextEncoder();
  const entries: CharxFile[] = [{ path: "card.json", data: encoder.encode(JSON.stringify(v3)) }];
  const seen = new Set(["card.json"]);
  for (const file of [...(options.files ?? []), ...(options.assets ?? []), ...(options.extraFiles ?? [])]) {
    const { path, isDirectory } = validateEntryPath(file.path);
    if (isDirectory) throw fail(`export path must not be a directory: ${file.path}`);
    if (seen.has(path)) throw fail(`export path is a duplicate (重复) or takes card.json: ${path}`);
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
    lv.setUint16(6, 0x0800, true); // UTF-8 file name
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
    cv.setUint32(38, 0o100644 << 16, true); // external attrs: regular file 0644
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
