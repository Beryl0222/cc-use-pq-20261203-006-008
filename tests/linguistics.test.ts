
import {strict as a} from 'node:assert';
import test from 'node:test';
import {usableSpan} from '../src/contract/model.js';
import {readCatalogue, readRules} from '../src/contract/read.js';
import {readBook} from '../src/linguistics/analyse.js';
import {AliasIndex, resolvedMentions} from '../src/linguistics/link.js';
import {aliasTokens, clauses, numericSignal, tokenize, topicSignal} from '../src/linguistics/tokens.js';
import {byId, fixture, prepared} from './support.js';

test('折叠重音和全角字符保留原文的 UTF-16 偏移', () => {
  const value = '🪨 A\u0301gé ２，暮云';
  const tokens = tokenize(value);
  a.equal(tokens[0].quote, '🪨');
  a.equal(tokens[0].end, 2);
  a.equal(tokens[1].value, 'age');
  a.equal(tokens[1].quote, 'A\u0301gé');
  a.equal(tokens[2].value, '2');
  a.deepEqual([...numericSignal(tokens)], ['2']);
  a.ok(tokens.every(x => usableSpan(value, x)));
  a.equal(clauses(value, tokens).length, 2);
  a.equal(clauses(value, tokens)[1].span.quote, '暮云');
});

test('跨语言只抽取明确约定的词形信号', () => {
  a.deepEqual([...topicSignal('使用刻刀抛光石材并保留石色', 'zh')],
    ['tool', 'craft', 'stone', 'colour']);
  a.deepEqual([...topicSignal('burin, polissage de la pierre et veines', 'fr')],
    ['tool', 'craft', 'stone', 'colour']);
  a.deepEqual(aliasTokens("Roche-d’Or", 'fr'), ['roche', 'd', 'or']);
  a.deepEqual(aliasTokens('青玉，砂岩', 'zh'), ['青', '玉', '\u0000', '砂', '岩']);
  a.deepEqual([...numericSignal(tokenize('1,50 1.5 ０２'))], ['1.5', '2']);
});

test('同名作品在展区内选择，跨区未登记时保留原始候选', () => {
  const c = fixture();
  const index = new AliasIndex(c.entities);
  const p = byId(c, 'zh', 'z4');
  const stone = index.match({...p, section:'stone'}, 'zh');
  const seal = index.match(p, 'zh');
  const other = index.match({...p, section:'other'}, 'zh');
  a.equal(seal[0].id, 'tide-work');
  a.equal(other[0].id, 'tide-work-2');
  a.equal(stone[0].status, 'out-of-section');
  a.deepEqual(stone[0].candidates, ['tide-work', 'tide-work-2']);
  a.equal(stone[0].id, null);
  a.deepEqual([...resolvedMentions(stone, 'work')], []);
});

test('词典最长匹配完整题名，带重音的分解字符仍能回查', () => {
  const c = fixture();
  const index = new AliasIndex(c.entities);
  const p = byId(c, 'zh', 'z4');
  const input = {...p, text:'《潮纹印》用青玉。'};
  const matches = index.match(input, 'zh');
  a.deepEqual(matches.map(m => m.span.quote), ['潮纹印', '青玉']);
  a.equal(matches[0].id, 'tide-work');
  a.deepEqual([...resolvedMentions(matches)], ['tide-work', 'jade']);
  const fr = {...p, text:'🪨 Mare\u0301e'};
  const match = index.match(fr, 'fr')[0];
  a.equal(match.id, 'tide-work');
  a.equal(match.span.start, 3);
  a.equal(fr.text.slice(match.span.start, match.span.end), 'Mare\u0301e');
});

test('同一展区真有两个同名时不给默认命中，书名号可消除作品和材料的歧义', () => {
  const c = fixture();
  const input = {...byId(c, 'zh', 'z4'), text:'潮纹'};
  c.entities.find(x => x.id === 'tide-work-2')!.sections.push('seal');
  let matches = new AliasIndex(c.entities).match(input, 'zh');
  a.equal(matches[0].status, 'ambiguous');
  a.deepEqual(matches[0].candidates, ['tide-work','tide-work-2']);
  c.entities.find(x => x.id === 'tide-work-2')!.sections = ['other'];
  c.entities.find(x => x.id === 'jade')!.names.zh.push('潮纹');
  matches = new AliasIndex(c.entities).match(input, 'zh');
  a.equal(matches[0].id, null);
  const titled = new AliasIndex(c.entities).match({...input, text:'《潮纹》'}, 'zh')[0];
  a.equal(titled.id, 'tide-work');
  a.equal(titled.kind, 'work');
});

test('同一属性的肯定、相反、推测与引用分开', () => {
  const c = fixture();
  const p = byId(c, 'zh', 'z1');
  p.text = '《暮云》材质不是砂岩。';
  let found = readBook(c).zh[0].claims[0];
  a.equal(found.polarity, 'denied');
  a.equal(found.state, 'supported');
  a.equal(found.evidence[0].id, 'stone-material-denial');
  a.equal(found.valueSpan?.quote, '砂岩');
  p.text = '《暮云》材质为砂岩。';
  found = readBook(c).zh[0].claims[0];
  a.equal(found.state, 'contradicted');
  p.text = '《暮云》材质可能为砂岩。';
  found = readBook(c).zh[0].claims[0];
  a.equal(found.polarity, 'uncertain');
  a.equal(found.state, 'reported');
  p.voice = 'quotation';
  p.text = '《暮云》材质为砂岩。';
  a.equal(readBook(c).zh[0].claims[0].state, 'reported');
});

test('双语属性保留原来的重音、类别和版次', () => {
  const c = fixture();
  const set = readBook(c);
  const source = set.fr.find(x => x.passage.id === 'f4')!;
  const printed = source.claims[0];
  a.equal(printed.state, 'supported');
  a.equal(printed.work, 'tide-work');
  a.equal(printed.target, 'artisan');
  a.equal(printed.signal.quote, 'gravé par');
  a.equal(printed.evidence[0].source.edition, 3);
  a.ok(usableSpan(source.passage.text, printed.signal));
  a.ok(usableSpan(source.passage.text, printed.passage));
  a.equal(set.fr.find(x => x.passage.id === 'f5')!.claims[0].predicate, 'form');
  a.equal(set.zh.find(x => x.passage.id === 'z5')!.claims[0].state, 'supported');
});

test('来源有明确反证时保留两个来源，异类候选和跨句值不可补成证据', () => {
  const c = fixture();
  const p = byId(c, 'zh', 'z1');
  c.facts.push({
    id:'denial', work:'collect', predicate:'material', target:'jade',
    polarity:'denied', source:'record', quotation:'说法不同',
  });
  let found = readBook(c).zh[0].claims[0];
  a.equal(found.state, 'conflicting');
  a.deepEqual(found.evidence.map(v => v.source.id).sort(), ['inventory', 'record']);
  p.text = '《暮云》材质为何舟。另一记录说青玉。';
  found = readBook(c).zh[0].claims[0];
  a.equal(found.work, 'collect');
  a.equal(found.target, null);
  a.equal(found.state, 'unresolved');
  a.deepEqual(found.evidence, []);
  a.ok(prepared(c).issues.some(v => v.issue === 'unclear-fact'));
});

test('输入拒绝缺源、不相容的事实值、倒序重复展区和未知选项', () => {
  const c = fixture();
  const absent = structuredClone(c);
  absent.facts[0].source = 'unknown';
  a.throws(() => readCatalogue(absent), /来源未登记/);
  const wrong = structuredClone(c);
  wrong.facts[0].target = 'jade';
  a.throws(() => readCatalogue(wrong), /属性值类别/);
  const interleaved = structuredClone(c);
  interleaved.passages.zh.push({...interleaved.passages.zh[0], id:'late'});
  a.throws(() => readCatalogue(interleaved), /分段须连续/);
  a.throws(() => readRules({maximumCells:2}), /工作区/);
  a.throws(() => readRules({guessing:true}), /未知字段/);
  a.throws(() => readRules({pins:[{zh:['z1','z2'],fr:['f1','f2']}]}), /一对二/);
});
