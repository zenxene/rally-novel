// engine 组装引擎测试：中文键触发、副键逻辑、正则键、scan depth、预算溢出 dropped 报告、
// 递归与防环、优先级。API 假设见 test/helpers.ts 头部。
// 红线（AGENTS.md / architecture.md §2.2）：溢出显式报告禁止静默丢弃；中文 key 子串匹配；
// 每条命中要有 reason；组装只贡献设定槽位，不改写用户消息。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWorldBook } from '../compat/index.ts';
import { assemble, estimateTokens, formatPreview } from '../engine/index.ts';
import {
  droppedIds,
  entryByContent,
  hitIds,
  msg,
  readFixtureJson,
  slotsText,
  stBook,
  stEntry,
} from './helpers.ts';

/** 宽松预算 + 宽松 scan depth，避免无关因素干扰触发类断言。 */
const ROOMY = { budgetTokens: 100000, tokenBudget: 100000, scanDepth: 50, scan_depth: 50 };

test('constant 常开：无关键词也命中，slots 含内容且带来源', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const result = assemble(book, [msg('今天天气不错，我们聊聊别的。')], ROOMY);
  const constant = entryByContent(book, '灵气如潮汐');
  assert.ok(hitIds(result).has(String(constant.id)), 'constant 条目应命中');
  assert.match(slotsText(result), /灵气如潮汐/, 'slots 应含 constant 内容');
  for (const slot of result.slots) {
    assert.ok(slot.position !== undefined && slot.position !== null, 'slot 带 position');
    assert.ok(slot.source, 'slot 带 source（来源可检视）');
  }
  for (const hit of result.report.hits) {
    assert.ok(hit.reason, '每条命中带 reason');
    assert.ok(typeof hit.tokens === 'number' && hit.tokens > 0, '每条命中带 token 占用');
  }
  assert.ok(result.report.totalTokens > 0);
  assert.equal(result.report.budgetTokens, ROOMY.budgetTokens);
  assert.ok(result.report.totalTokens <= result.report.budgetTokens);
});

test('中文键子串触发：无空格中文句子中命中，未提及则不命中', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const sect = entryByContent(book, '弟子分内门');
  const hit = assemble(book, [msg('他站在青冥宗山门前，望着雾海发呆。')], ROOMY);
  assert.ok(hitIds(hit).has(String(sect.id)), '「青冥宗」应子串命中');
  assert.match(slotsText(hit), /弟子分内门/);

  const miss = assemble(book, [msg('他站在无名山门前，望着雾海发呆。')], ROOMY);
  assert.ok(!hitIds(miss).has(String(sect.id)), '未提及不应命中');
  assert.doesNotMatch(slotsText(miss), /弟子分内门/);
});

test('中文多键任一命中：别名「砚哥」也能触发沈砚条目', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const shen = entryByContent(book, '灯匠之子');
  const result = assemble(book, [msg('砚哥，雾又浓了。')], ROOMY);
  assert.ok(hitIds(result).has(String(shen.id)));
});

test('副键 NOT 逻辑：主副键同现不触发，只有主键才触发', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const forbidden = entryByContent(book, '封印尚存');
  const onlyMain = assemble(book, [msg('他望着后山禁地的方向，久久没有说话。')], ROOMY);
  assert.ok(hitIds(onlyMain).has(String(forbidden.id)), '只有「禁地」应触发');

  const withSecondary = assemble(book, [msg('后山禁地已解封的消息传遍了山门。')], ROOMY);
  assert.ok(!hitIds(withSecondary).has(String(forbidden.id)), '「禁地」+「已解封」同现不应触发（NOT）');
  assert.doesNotMatch(slotsText(withSecondary), /封印尚存/);
});

test('副键 AND 逻辑：主副键同现才触发', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({
        uid: 1,
        key: ['灯台'],
        keysecondary: ['添脂'],
        selective: true,
        selectiveLogic: 0, // AND_ANY
        comment: '灯台维护',
        content: '灯台添脂须在雾起之前完成，脂量以三指为度。',
      }),
    ]),
  );
  const entry = entryByContent(book, '添脂须在雾起之前');
  const both = assemble(book, [msg('今晚轮到他给灯台添脂。')], ROOMY);
  assert.ok(hitIds(both).has(String(entry.id)), '主副键同现应触发');
  const onlyMain = assemble(book, [msg('灯台立在雾里，看不清轮廓。')], ROOMY);
  assert.ok(!hitIds(onlyMain).has(String(entry.id)), '只有主键不应触发（AND）');
});

test('正则键触发：/青冥\\d+号/ 命中带数字的写法', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({
        uid: 1,
        key: ['/青冥\\d+号/'],
        comment: '灯台编号',
        content: '青冥号灯台按山势编号，号数越大离雾海越近。',
      }),
    ]),
  );
  const entry = entryByContent(book, '按山势编号');
  const hit = assemble(book, [msg('巡到青冥7号时，雾已经漫过脚踝。')], ROOMY);
  assert.ok(hitIds(hit).has(String(entry.id)), '正则键应命中「青冥7号」');
  const miss = assemble(book, [msg('巡到青冥号时，雾已经漫过脚踝。')], ROOMY);
  assert.ok(!hitIds(miss).has(String(entry.id)), '无数字不应命中');
});

test('scan depth：只扫描最近 N 条消息', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({ uid: 1, key: ['旧钥匙'], comment: '旧钥匙', content: '旧钥匙能开祖祠侧门，齿纹已经磨平大半。' }),
    ]),
  );
  const entry = entryByContent(book, '祖祠侧门');
  const messages = [
    msg('他把旧钥匙收进袖中。'),
    msg('雾渐渐浓了。', 'assistant'),
    msg('我们继续往前走吧。'),
    msg('好，跟紧我。', 'assistant'),
  ];
  const shallow = assemble(book, messages, { ...ROOMY, scanDepth: 2, scan_depth: 2 });
  assert.ok(!hitIds(shallow).has(String(entry.id)), '关键词在 scan depth 之外不应命中');
  const deep = assemble(book, messages, { ...ROOMY, scanDepth: 10, scan_depth: 10 });
  assert.ok(hitIds(deep).has(String(entry.id)), 'scan depth 覆盖到应命中');
});

test('disabled 条目永不触发', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({ uid: 1, key: ['废弃设定'], content: '这条设定已经废弃，不应进入上下文。', disable: true }),
      stEntry({ uid: 2, key: [], content: '常开的世界观条目。', constant: true }),
    ]),
  );
  const disabled = entryByContent(book, '已经废弃');
  const result = assemble(book, [msg('聊聊废弃设定吧。')], ROOMY);
  assert.ok(!hitIds(result).has(String(disabled.id)));
  assert.doesNotMatch(slotsText(result), /已经废弃/);
});

test('预算溢出：超预算大条目进 dropped 报告且带原因，禁止静默丢弃', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const bloodMoon = entryByContent(book, '血月升起之夜');
  const budget = 300;
  const result = assemble(book, [msg('血月升起来了，今晚谁都不要出门。')], {
    budgetTokens: budget,
    tokenBudget: budget,
    scanDepth: 50,
  });
  assert.ok(droppedIds(result).has(String(bloodMoon.id)), '血月大条目应在 dropped 报告中');
  const dropped = result.report.dropped.find((d: any) => String(d.entryId) === String(bloodMoon.id));
  assert.ok(dropped.reason, 'dropped 带原因');
  assert.match(String(dropped.reason), /budget|token|预算|溢出|超/i, '原因应指向预算');
  assert.ok(!hitIds(result).has(String(bloodMoon.id)), '被丢弃条目不在 hits 中');
  assert.doesNotMatch(slotsText(result), /血月升起之夜/, '被丢弃内容不进 slots');
  assert.ok(result.report.totalTokens <= budget, '总 token 不超预算');
  assert.equal(result.report.budgetTokens, budget);
});

test('优先级：预算只够一条时 insertionOrder 高者保留', () => {
  const sameLength = (tag: string) => `${tag}：` + '雾海潮汐涨落有常，巡灯人按时添脂校芯。'.repeat(4);
  const book = normalizeWorldBook(
    stBook([
      stEntry({ uid: 1, key: ['潮汐'], content: sameLength('低优先级条目'), order: 10 }),
      stEntry({ uid: 2, key: ['潮汐'], content: sameLength('高优先级条目'), order: 90 }),
    ]),
  );
  const low = entryByContent(book, '低优先级条目');
  const high = entryByContent(book, '高优先级条目');
  const oneEntryTokens = estimateTokens(high.content);
  const budget = oneEntryTokens + Math.floor(oneEntryTokens / 2);
  const result = assemble(book, [msg('今晚潮汐如何？')], {
    budgetTokens: budget,
    tokenBudget: budget,
    scanDepth: 50,
  });
  assert.ok(hitIds(result).has(String(high.id)), '高 insertionOrder 应保留');
  assert.ok(!hitIds(result).has(String(low.id)), '低 insertionOrder 应被挤掉');
  assert.ok(droppedIds(result).has(String(low.id)), '被挤掉的必须进 dropped 报告');
});

test('递归触发：条目 content 触发其它条目', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const fogLamp = entryByContent(book, '以鲸脂为芯');
  const everLamp = entryByContent(book, '供于宗门祖祠');
  // 消息只提雾灯；长明灯只出现在雾灯条目的 content 里，靠递归命中。
  const result = assemble(book, [msg('他把雾灯提在手里，往山下走。')], ROOMY);
  assert.ok(hitIds(result).has(String(fogLamp.id)), '雾灯直接命中');
  assert.ok(hitIds(result).has(String(everLamp.id)), '长明灯经递归命中');
  const recursiveHit = result.report.hits.find((h: any) => String(h.entryId) === String(everLamp.id));
  assert.match(String(recursiveHit.reason), /recurs|递归|连锁/i, '递归命中 reason 应标注来源');
});

test('递归防环：互含对方键的条目各命中一次且组装终止', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({ uid: 1, key: ['甲灯'], content: '甲灯的火种取自乙灯，灯罩是青铜的。' }),
      stEntry({ uid: 2, key: ['乙灯'], content: '乙灯的火种取自甲灯，灯罩是陶土的。' }),
    ]),
  );
  const a = entryByContent(book, '灯罩是青铜');
  const b = entryByContent(book, '灯罩是陶土');
  const result = assemble(book, [msg('他点亮了甲灯。')], ROOMY);
  const ids = result.report.hits.map((h: any) => String(h.entryId));
  assert.equal(ids.filter((id: string) => id === String(a.id)).length, 1, '甲灯只命中一次');
  assert.equal(ids.filter((id: string) => id === String(b.id)).length, 1, '乙灯只命中一次（防环）');
});

test('递归深度上限：长链不会无限展开', () => {
  const book = normalizeWorldBook(
    stBook([
      stEntry({ uid: 1, key: ['一环'], content: '一环扣着二环。' }),
      stEntry({ uid: 2, key: ['二环'], content: '二环扣着三环。' }),
      stEntry({ uid: 3, key: ['三环'], content: '三环扣着四环。' }),
      stEntry({ uid: 4, key: ['四环'], content: '四环是最后一环。' }),
    ]),
  );
  const limited = assemble(book, [msg('他握住了一环。')], {
    ...ROOMY,
    maxRecursionDepth: 1,
    recursionDepth: 1,
    maxDepth: 1,
  });
  assert.ok(limited.report.hits.length >= 2, '至少直接命中 + 一层递归');
  assert.ok(limited.report.hits.length < 4, '深度上限应截断长链');
  const unlimited = assemble(book, [msg('他握住了一环。')], ROOMY);
  assert.equal(unlimited.report.hits.length, 4, '无上限时整链命中');
});

test('estimateTokens：空文本为零、长文本大于短文本、中文可估', () => {
  assert.equal(estimateTokens(''), 0);
  const short = estimateTokens('雾海');
  const long = estimateTokens('雾海大陆灵气如潮汐涨落，修士以灯为引，灯光所及之处雾气退避。'.repeat(10));
  assert.ok(short > 0, '中文短文本 token > 0');
  assert.ok(long > short, '长文本 token 更多');
  assert.ok(Number.isFinite(long));
});

test('formatPreview：含命中内容/来源、token 预算与 dropped 清单', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const result = assemble(book, [msg('青冥宗山门前，血月正升起来。')], {
    budgetTokens: 300,
    tokenBudget: 300,
    scanDepth: 50,
  });
  const preview = formatPreview(result);
  assert.equal(typeof preview, 'string');
  assert.match(preview, /弟子分内门|青冥宗/, '预览含命中内容或条目标识');
  assert.match(preview, /300/, '预览含预算数字');
  assert.match(preview, /drop|丢弃|溢出|超预算/i, '预览含 dropped 区块');
  const bloodMoon = entryByContent(book, '血月升起之夜');
  assert.ok(
    preview.includes(String(bloodMoon.id)) || preview.includes('血月'),
    '预览应能定位被丢弃条目（entryId 或名称）',
  );
});

test('组装不改写用户消息：messages 输入对象不变', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const messages = [msg('沈砚站在青冥宗山门前。')];
  const snapshot = JSON.stringify(messages);
  assemble(book, messages, ROOMY);
  assert.equal(JSON.stringify(messages), snapshot);
});
