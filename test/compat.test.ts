// compat 兼容层测试：角色卡 PNG/JSON 往返无损、V1 升级、动态内容标注、世界书往返。
// API 假设见 test/helpers.ts 头部。验收红线（AGENTS.md）：extensions 未知键不得销毁，
// 动态脚本（regex 等）只登记不执行。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCharacterCard,
  exportCharacterCardJson,
  exportCharacterCardPng,
  normalizeWorldBook,
  exportWorldBook,
} from '../compat/index.ts';
import { asJson, coreEntries, readFixtureJson, readFixtureText } from './helpers.ts';

// 1x1 透明 PNG（标准最小样本），用作 exportCharacterCardPng 的 basePng。
const BASE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function assertCardCoreIntact(card: any, label: string): void {
  assert.equal(card.spec, 'chara_card_v2', `${label}: spec 应为 chara_card_v2`);
  assert.equal(card.data.name, '沈砚', `${label}: name`);
  assert.match(card.data.description, /灯匠之子/, `${label}: description`);
  assert.deepEqual(card.data.tags, ['修仙', '中文小说', '雾海', '慢热'], `${label}: tags`);
  assert.equal(card.data.alternate_greetings.length, 2, `${label}: alternate_greetings`);
  // extensions 未知键无损透传（嵌套结构与标量都要在）
  assert.deepEqual(
    card.data.extensions.rally_novel_unknown_extension,
    { nested: { keep: 'me', depth: [1, 2, { three: true }] }, note: '未知键必须无损透传（AGENTS.md 红线）' },
    `${label}: extensions 未知键（嵌套）`,
  );
  assert.equal(card.data.extensions.another_unknown_key, 'do-not-drop', `${label}: extensions 未知键（标量）`);
  // regex_scripts 登记保留、不执行、不销毁
  assert.equal(card.data.extensions.regex_scripts.length, 1, `${label}: regex_scripts 保留`);
  assert.equal(card.data.extensions.regex_scripts[0].scriptName, '雾海称谓规范', `${label}: regex scriptName`);
  assert.equal(card.data.extensions.regex_scripts[0].findRegex, '/砚哥/g', `${label}: regex findRegex`);
  // 内嵌 character_book 两条都在，含条目级 extensions 标记
  const bookEntries = card.data.character_book.entries;
  assert.equal(bookEntries.length, 2, `${label}: character_book 条目数`);
  assert.equal(bookEntries[0].constant, true, `${label}: character_book 常开条目`);
  assert.deepEqual(bookEntries[1].keys, ['青冥宗'], `${label}: character_book keyed 条目 keys`);
  assert.equal(
    bookEntries[1].extensions.rally_novel_fixture_marker,
    'character-book-entry-keep-me',
    `${label}: character_book 条目 extensions 透传`,
  );
}

test('V2 JSON 对象导入：canonical 信封 + 核心字段完整', () => {
  const fixture = readFixtureJson('sample-card.json');
  const { card, sourceFormat } = parseCharacterCard(fixture);
  assert.match(String(sourceFormat).toLowerCase(), /v2/, 'sourceFormat 应标识 v2');
  assertCardCoreIntact(card, '对象导入');
});

test('V2 JSON 字符串导入：与对象导入等价', () => {
  const { card, sourceFormat } = parseCharacterCard(readFixtureText('sample-card.json'));
  assert.match(String(sourceFormat).toLowerCase(), /v2/);
  assertCardCoreIntact(card, '字符串导入');
});

test('动态内容标注：regex_scripts 被登记进 dynamicContent 且不执行', () => {
  const { card, dynamicContent } = parseCharacterCard(readFixtureJson('sample-card.json'));
  assert.ok(Array.isArray(dynamicContent), 'dynamicContent 应为数组');
  assert.ok(dynamicContent.length >= 1, '至少登记一条 regex 脚本');
  const dump = JSON.stringify(dynamicContent);
  assert.match(dump, /regex/i, 'dynamicContent 应标注 regex 类型');
  assert.match(dump, /雾海称谓规范|砚哥/, 'dynamicContent 应能定位到具体脚本');
  // 只登记不执行：原文中的「砚哥」不应被脚本替换掉
  assert.match(card.data.mes_example + card.data.description + JSON.stringify(card.data.extensions), /砚哥/);
  assert.equal(card.data.extensions.regex_scripts[0].replaceString, '沈砚', '脚本原文保留待导出');
});

test('无动态内容的卡：dynamicContent 为空数组', () => {
  const plain = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: '无名氏',
      description: '一介散修。',
      personality: '',
      scenario: '',
      first_mes: '……',
      mes_example: '',
      alternate_greetings: [],
      tags: [],
      creator: 'test',
      character_version: '1',
      extensions: {},
    },
  };
  const { dynamicContent } = parseCharacterCard(plain);
  assert.deepEqual(dynamicContent, []);
});

test('JSON 导出往返无损：导出 -> 再导入，核心字段与未知键不变', () => {
  const { card } = parseCharacterCard(readFixtureJson('sample-card.json'));
  const exported = asJson(exportCharacterCardJson(card));
  assertCardCoreIntact(exported, 'JSON 导出');
  const reparsed = parseCharacterCard(exported);
  assertCardCoreIntact(reparsed.card, 'JSON 再导入');
  assert.deepEqual(reparsed.card.data.extensions, card.data.extensions, 'extensions 整体深相等');
});

test('PNG 导出往返无损（无 basePng，生成最小 PNG）', () => {
  const { card } = parseCharacterCard(readFixtureJson('sample-card.json'));
  const png = exportCharacterCardPng(card);
  const bytes = png instanceof Uint8Array ? png : new Uint8Array(png);
  assert.deepEqual(
    [...bytes.slice(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    '应为合法 PNG 签名',
  );
  const latin1 = Buffer.from(bytes).toString('latin1');
  assert.ok(latin1.includes('chara'), 'PNG 应含 chara tEXt chunk 关键字');
  const reparsed = parseCharacterCard(bytes);
  assert.match(String(reparsed.sourceFormat).toLowerCase(), /v2/, 'PNG 内嵌应标识 v2');
  assertCardCoreIntact(reparsed.card, 'PNG 再导入');
  assert.deepEqual(reparsed.card.data.extensions, card.data.extensions, 'PNG 往返 extensions 深相等');
});

test('PNG 导出往返无损（带 basePng 头像）', () => {
  const { card } = parseCharacterCard(readFixtureJson('sample-card.json'));
  const basePng = Buffer.from(BASE_PNG_BASE64, 'base64');
  const png = exportCharacterCardPng(card, basePng);
  const bytes = png instanceof Uint8Array ? png : new Uint8Array(png);
  assert.deepEqual([...bytes.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const reparsed = parseCharacterCard(bytes);
  assertCardCoreIntact(reparsed.card, 'basePng 往返');
});

test('V1 卡升级为 canonical V2：字段保留、缺失字段给默认值', () => {
  const v1 = {
    name: '旧卡人物',
    description: 'V1 时代的散修，设定只有寥寥数语。',
    personality: '寡言',
    scenario: '雾海边陲小镇',
    first_mes: '他抬眼看了看你，没有说话。',
    mes_example: '<START>\n{{user}}: 你好\n{{char}}: ……',
    avatar: 'none',
    chat: '旧卡人物 - 2024-01-01',
    talkativeness: '0.5',
    fav: false,
    tags: ['旧卡'],
    create_date: '2024-01-01',
  };
  const { card, sourceFormat } = parseCharacterCard(v1);
  assert.match(String(sourceFormat).toLowerCase(), /v1/, 'sourceFormat 应标识 v1');
  assert.equal(card.spec, 'chara_card_v2', '升级后 spec 为 V2');
  assert.equal(card.data.name, '旧卡人物');
  assert.equal(card.data.description, v1.description);
  assert.equal(card.data.first_mes, v1.first_mes);
  assert.deepEqual(card.data.tags, ['旧卡']);
  assert.ok(Array.isArray(card.data.alternate_greetings), 'alternate_greetings 默认空数组');
  assert.ok(card.data.extensions && typeof card.data.extensions === 'object', 'extensions 默认对象');
  // 升级后的卡可正常导出再导入
  const reparsed = parseCharacterCard(asJson(exportCharacterCardJson(card)));
  assert.equal(reparsed.card.data.name, '旧卡人物');
});

test('世界书规范化：ST 字典形态 -> 规范条目字段', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  assert.equal(book.entries.length, 7, 'fixture 共 7 条');
  const constant = book.entries.find((e: any) => e.constant);
  assert.ok(constant, '应有一条 constant');
  assert.match(constant.content, /灵气如潮汐/);
  const sect = book.entries.find((e: any) => e.keys.includes('青冥宗'));
  assert.ok(sect, '青冥宗条目');
  assert.equal(sect.enabled, true);
  assert.equal(sect.insertionOrder, 90);
  assert.ok(sect.position !== undefined && sect.position !== null, 'position 保留');
  const forbidden = book.entries.find((e: any) => e.keys.includes('禁地'));
  assert.ok(forbidden, '禁地条目');
  assert.deepEqual(forbidden.secondaryKeys, ['已解封'], '副键映射 keysecondary -> secondaryKeys');
  const ids = book.entries.map((e: any) => String(e.id));
  assert.equal(new Set(ids).size, 7, 'id 唯一');
});

test('世界书规范化：数组形态与字典形态等价', () => {
  const dictForm = readFixtureJson('sample-world.json');
  const arrayForm = { entries: Object.values(dictForm.entries) };
  const fromDict = normalizeWorldBook(dictForm);
  const fromArray = normalizeWorldBook(arrayForm);
  assert.deepEqual(coreEntries(fromArray), coreEntries(fromDict));
});

test('世界书规范化：disable -> enabled 取反', () => {
  const book = normalizeWorldBook({
    entries: {
      '0': { uid: 0, key: ['停用键'], keysecondary: [], content: '已停用的设定。', constant: false, order: 10, position: 1, disable: true, extensions: {} },
      '1': { uid: 1, key: ['启用键'], keysecondary: [], content: '启用中的设定。', constant: false, order: 10, position: 1, disable: false, extensions: {} },
    },
  });
  const disabled = book.entries.find((e: any) => e.keys.includes('停用键'));
  const enabled = book.entries.find((e: any) => e.keys.includes('启用键'));
  assert.ok(disabled && enabled, '停用/启用条目');
  assert.equal(disabled.enabled, false);
  assert.equal(enabled.enabled, true);
});

test('世界书往返无损：normalize -> export -> normalize 核心字段不变', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const exported = asJson(exportWorldBook(book));
  // 条目级 extensions 未知键透传（uid1 的标记）
  assert.match(JSON.stringify(exported), /world-entry-keep-me/, '条目 extensions 未知键应透传到导出');
  const reparsed = normalizeWorldBook(exported);
  assert.deepEqual(coreEntries(reparsed), coreEntries(book), '往返核心字段深相等');
  // 副键逻辑在往返后仍在（导出形态里 selective/selectiveLogic 或等价字段）
  const forbidden = reparsed.entries.find((e: any) => e.keys.includes('禁地'));
  assert.ok(forbidden, '往返后禁地条目');
  assert.deepEqual(forbidden.secondaryKeys, ['已解封']);
});

test('角色卡 character_book 可作为世界书规范化', () => {
  const { card } = parseCharacterCard(readFixtureJson('sample-card.json'));
  const book = normalizeWorldBook(card.data.character_book);
  assert.equal(book.entries.length, 2);
  const constant = book.entries.find((e: any) => e.constant);
  assert.ok(constant, 'character_book 常开条目');
  const sect = book.entries.find((e: any) => e.keys.includes('青冥宗'));
  assert.ok(sect, 'character_book keyed 条目');
  assert.equal(sect.insertionOrder, 90, 'insertion_order -> insertionOrder');
  assert.equal(sect.enabled, true);
});
