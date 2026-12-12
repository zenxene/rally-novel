// CHARX 容器测试：zip fixture 由本文件独立构造（不经 exportCharx，避免自证），
// 覆盖 stored/deflate、assets 引用、往返无损、恶意路径/符号链接/加密整包拒绝。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseCharx, exportCharx, isCharx } from '../compat/index.ts';
import { readFixtureJson } from './helpers.ts';

// ---------- 独立 zip 构造器（测试专用，与 compat/charx.ts 实现互不共享） ----------

const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntrySpec {
  path: string;
  data: Uint8Array;
  method?: 0 | 8;
  flags?: number;
  externalAttrs?: number;
  crcOverride?: number;
}

function buildZip(specs: ZipEntrySpec[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const spec of specs) {
    const name = enc.encode(spec.path);
    const method = spec.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(spec.data) : spec.data;
    const crc = spec.crcOverride ?? crc32(spec.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, spec.flags ?? 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, spec.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    locals.push(local, compressed);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, spec.flags ?? 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, spec.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(38, spec.externalAttrs ?? (0o100644 << 16), true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length + compressed.length;
  }
  const centralSize = centrals.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, specs.length, true);
  ev.setUint16(10, specs.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, eocd];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

const enc = new TextEncoder();
// 假 PNG 字节（内容不重要，验证二进制无损）；含全部字节值防文本化损坏。
const FOG_PNG = new Uint8Array(256).map((_, i) => i);
const CALM_PNG = enc.encode('fake-emotion-png-bytes'.repeat(40)); // 可压缩，走 deflate

function sampleCharx(): Uint8Array {
  const card = readFixtureJson('v3-card.json'); // assets 引用 embeded://assets/background/images/fog-sea.png 与 emotion calm
  return buildZip([
    { path: 'card.json', data: enc.encode(JSON.stringify(card)), method: 8 },
    { path: 'assets/background/images/fog-sea.png', data: FOG_PNG, method: 0 },
    { path: 'assets/emotion/images/calm.png', data: CALM_PNG, method: 8 },
    { path: 'assets/', data: new Uint8Array(0), method: 0 },
    { path: 'risu.json', data: enc.encode('{"app":"fixture","keep":true}'), method: 8 },
  ]);
}

test('CHARX 导入：card.json + assets + 应用专有文件，引用齐全', () => {
  const bytes = sampleCharx();
  assert.equal(isCharx(bytes), true);
  const result = parseCharx(bytes);
  assert.equal(result.sourceFormat, 'charx-v3');
  assert.equal(result.card.data.name, '沈砚');
  assert.equal(result.card.data.nickname, '砚先生');
  assert.deepEqual(result.missingAssets, []);
  assert.equal(result.assets.length, 2);
  assert.deepEqual(result.assets.find((f) => f.path.endsWith('fog-sea.png'))?.data, FOG_PNG);
  assert.deepEqual(result.assets.find((f) => f.path.endsWith('calm.png'))?.data, CALM_PNG);
  assert.deepEqual(result.extraFiles.map((f) => f.path), ['risu.json']);
  assert.match(new TextDecoder().decode(result.extraFiles[0].data), /"keep":true/);
});

test('CHARX 往返：导入→导出→再导入，卡与全部文件深相等', () => {
  const first = parseCharx(sampleCharx());
  const exported = exportCharx(first.card, { files: first.files });
  const second = parseCharx(exported);
  assert.deepEqual(second.card, first.card);
  assert.deepEqual(
    second.files.map((f) => [f.path, [...f.data]]).sort(),
    first.files.map((f) => [f.path, [...f.data]]).sort(),
  );
  assert.deepEqual(second.missingAssets, []);
});

test('CHARX 导出：V2 卡升 V3 信封，data/extensions 原样', () => {
  const v2 = readFixtureJson('sample-card.json');
  const bytes = exportCharx(v2, { assets: [{ path: 'assets/icon/images/main.png', data: FOG_PNG }] });
  const result = parseCharx(bytes);
  assert.equal(result.card.spec, 'chara_card_v3');
  assert.equal(result.card.spec_version, '3.0');
  assert.deepEqual(result.card.data, v2.data);
  assert.deepEqual(result.assets[0].data, FOG_PNG);
});

test('CHARX assets 引用缺失：只报告不拒绝', () => {
  const card = readFixtureJson('v3-card.json');
  const bytes = buildZip([{ path: 'card.json', data: enc.encode(JSON.stringify(card)) }]);
  const result = parseCharx(bytes);
  assert.deepEqual(result.missingAssets.sort(), [
    'assets/background/images/fog-sea.png',
    'assets/emotion/images/calm.png',
  ]);
});

test('CHARX 恶意包整包拒绝：路径越界/绝对/盘符/反斜杠/重复/符号链接/加密', () => {
  const card = enc.encode(JSON.stringify(readFixtureJson('v3-card.json')));
  const cases: [string, ZipEntrySpec[], RegExp][] = [
    ['../ 越界', [{ path: 'card.json', data: card }, { path: '../evil.txt', data: enc.encode('x') }], /越界/],
    ['嵌套越界', [{ path: 'card.json', data: card }, { path: 'assets/../../evil.txt', data: enc.encode('x') }], /越界/],
    ['绝对路径', [{ path: 'card.json', data: card }, { path: '/etc/passwd', data: enc.encode('x') }], /绝对路径/],
    ['盘符', [{ path: 'card.json', data: card }, { path: 'C:/evil.txt', data: enc.encode('x') }], /盘符/],
    ['反斜杠', [{ path: 'card.json', data: card }, { path: 'assets\\evil.txt', data: enc.encode('x') }], /反斜杠/],
    ['重复路径', [{ path: 'card.json', data: card }, { path: 'card.json', data: card }], /重复/],
    ['符号链接', [
      { path: 'card.json', data: card },
      { path: 'assets/link.png', data: enc.encode('/etc/passwd'), externalAttrs: 0o120777 << 16 },
    ], /符号链接/],
    ['加密条目', [{ path: 'card.json', data: card, flags: 0x0801 }], /加密/],
  ];
  for (const [label, specs, pattern] of cases) {
    try {
      parseCharx(buildZip(specs));
      assert.fail(`${label}：应整包拒绝`);
    } catch (err) {
      assert.match(err instanceof Error ? err.message : String(err), pattern, label);
    }
  }
});

test('CHARX 损坏包拒绝：无 card.json/子目录 card.json/CRC 错/非 zip/超限', () => {
  const card = enc.encode(JSON.stringify(readFixtureJson('v3-card.json')));
  assert.throws(
    () => parseCharx(buildZip([{ path: 'assets/icon/images/main.png', data: FOG_PNG }])),
    /缺少 card\.json/,
  );
  assert.throws(
    () => parseCharx(buildZip([{ path: 'sub/card.json', data: card }])),
    /缺少 card\.json/,
  );
  assert.throws(
    () => parseCharx(buildZip([{ path: 'card.json', data: card, crcOverride: 0xdeadbeef }])),
    /CRC/,
  );
  assert.throws(() => parseCharx(enc.encode('not a zip at all, just text padding......')), /中央目录|太小/);
  // 解压总量上限（zip bomb 防线）：声明大小在中央目录阶段即拦截
  assert.throws(() => parseCharx(sampleCharx(), { maxTotalBytes: 100 }), /总量超过上限/);
  assert.throws(() => parseCharx(sampleCharx(), { maxEntries: 2 }), /条目数/);
});

test('CHARX 导出路径校验：越界/占用 card.json/重复均拒绝', () => {
  const card = readFixtureJson('v3-card.json');
  assert.throws(() => exportCharx(card, { assets: [{ path: '../evil.txt', data: FOG_PNG }] }), /越界/);
  assert.throws(() => exportCharx(card, { assets: [{ path: 'card.json', data: FOG_PNG }] }), /card\.json/);
  assert.throws(
    () => exportCharx(card, {
      assets: [
        { path: 'assets/icon/images/main.png', data: FOG_PNG },
        { path: 'assets/icon/images/main.png', data: FOG_PNG },
      ],
    }),
    /重复/,
  );
});
