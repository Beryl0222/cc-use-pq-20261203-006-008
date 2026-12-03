
import {strict as a} from 'node:assert';
import test from 'node:test';
import {hash} from '../src/contract/canonical.js';
import {buildRelease, readiness, replayRelease} from '../src/delivery/release.js';
import {assess} from '../src/review/assess.js';
import {compareEditions} from '../src/review/edition.js';
import {emptyJournal, head, readJournal, record, resolutions} from '../src/review/journal.js';
import {byId, fixture, matchPins, prepared} from './support.js';

const stone = {mode:'complete' as const,sections:['stone']};
const seal = {mode:'complete',sections:['seal']};
const all = {mode:'selected-ready',sections:[]};

test('双边已核实段可出刊，单方可选说明不进入读本', () => {
  const version = prepared(fixture(), matchPins);
  const log = emptyJournal(version.catalogue.book);
  const statuses = readiness(version, log, stone);
  a.equal(statuses.find(s => s.id === 'stone')?.state, 'ready');
  a.equal(statuses.find(s => s.id === 'other')?.state, 'empty');
  const published = buildRelease(version, log, stone);
  a.equal(published.book,'label-book');
  a.equal(published.sections.length, 1);
  a.equal(published.sections[0].id, 'stone');
  a.equal(published.sections[0].connections.length, 2);
  a.ok(published.sections[0].connections.every(x => x.zh.length && x.fr.length));
  a.ok(!published.sections[0].connections.some(x => x.zh.some(p => p.id === 'z3')));
  a.deepEqual(replayRelease(version, log, published), {equal:true,differences:[],expected:published.digest});
});

test('误归属不能通过人工接受，仍可交付没有牵涉的展区', () => {
  const c = fixture();
  byId(c,'fr','f4').text = '«Marée» gravé par Rong Shan.';
  const e = prepared(c,matchPins);
  const log = emptyJournal(c.book);
  const opposed = e.issues.find(x => x.issue === 'opposed-fact')!;
  a.ok(opposed);
  a.equal(opposed.refs[0].passage,'f4');
  a.ok(opposed.evidenceKeys.includes('tide-authored-denial'));
  a.throws(() => buildRelease(e,log,seal), /不能出刊：seal/);
  a.throws(() => record(e, log, [{
    issue:opposed.id, evidence:opposed.evidence, action:'accept', reviewer:'reviewer-1', reason:'已读',
  }], null), /需修订原稿/);
  a.equal(log.events.length, 0);
  const partial = buildRelease(e,log,all);
  a.deepEqual(partial.sections.map(s => s.id), ['stone']);
  a.deepEqual(partial.skipped,['seal','other']);
});

test('证据更新只废止关联决定，同册旧读本保留按当时材料重放', () => {
  const c = fixture();
  c.facts = c.facts.filter(v => v.id !== 'tide-form');
  const e = prepared(c, matchPins);
  let log = emptyJournal(c.book);
  const issues = e.issues.filter(x => x.issue === 'missing-fact');
  a.equal(issues.length, 2);
  const changes = issues.map(issue => ({
    issue:issue.id, evidence:issue.evidence, reviewer:'reviewer-4',
    action:'accept', reason:'本版按随展登记稿保留待补的形制叙述',
  }));
  a.throws(() => buildRelease(e,log,seal), /不能出刊/);
  log = record(e, log, changes, null);
  a.equal(log.events.length, 2);
  a.equal(log.events[1].previous,log.events[0].digest);
  const saved = buildRelease(e,log,seal);
  const newer = structuredClone(c);
  newer.revision = 2;
  byId(newer,'zh','z5').text = '《潮纹》形制仍为成套印。';
  const updated = prepared(newer,matchPins);
  const changeset = compareEditions(e,updated);
  a.ok(changeset.sectionStates.some(s => s.section === 'seal' && s.state === 'modified'));
  const states = resolutions(updated, log).filter(x => x.issue.issue === 'missing-fact');
  a.equal(states.filter(v => v.state === 'stale').length, 1);
  a.equal(states.filter(v => v.state === 'accepted').length, 1);
  a.throws(() => buildRelease(updated,log,seal), /不能出刊/);
  a.throws(() => replayRelease(updated,log,saved), /原版稿件/);
  a.equal(replayRelease(e,log,saved).equal,true);
});

test('撤回、原样重送、并发头冲突和证据过期各有独立结果', () => {
  const v = prepared(fixture(), matchPins);
  const start = emptyJournal(v.catalogue.book);
  const notice = v.issues.find(i => i.issue === 'missing')!;
  const change = {issue:notice.id,evidence:notice.evidence,action:'hold',reviewer:'u1',reason:'先核对翻译安排'};
  const held = record(v, start, [change], null);
  a.equal(resolutions(v,held).find(r => r.id === notice.id)?.state,'held');
  a.equal(held.events.length,1);
  a.equal(record(v,held,[change],head(held)).events.length,1);
  a.throws(() => record(v,held,[change],null), /刷新/);
  a.throws(() => record(v,held,[{...change,evidence:'1'.repeat(64)}],head(held)),/材料已经变化/);
  a.throws(() => buildRelease(v,held,stone), /不能出刊/);
  const unheld = record(v,held,[{...change,action:'withdraw',reason:'可选说明暂不刊载'}],head(held));
  a.equal(resolutions(v,unheld).find(r => r.id === notice.id)?.state,'open');
  a.equal(unheld.events.length,2);
  a.equal(buildRelease(v,unheld,stone).sections.length,1);
  const changed = structuredClone(unheld);
  changed.events[0].reason = '换成另一条理由';
  a.throws(() => readJournal(changed),/摘要或顺序/);
  const release = buildRelease(v,unheld,stone);
  a.throws(() => replayRelease(v,held,release), /缺少当时/);
});

test('可重新计算的字节摘要不等于发布一致，重放识别内容变更', () => {
  const v = prepared(fixture(), matchPins);
  const log = emptyJournal(v.catalogue.book);
  const saved = buildRelease(v,log,stone);
  const altered = structuredClone(saved);
  altered.sections[0].connections[0].zh[0].text += '另作说明';
  a.throws(() => replayRelease(v,log,altered), /指纹不一致/);
  const {digest: _old,...rest} = altered;
  const regenerated = {...rest,digest:hash(rest)};
  const checked = replayRelease(v,log,regenerated);
  a.equal(checked.equal,false);
  a.deepEqual(checked.differences.sort(),['digest','sections']);
});

test('人工样本统计把未核样本、错误和可确定正确分开', () => {
  const v = prepared(fixture(),matchPins);
  const rows = v.readings.zh[0];
  const firstMention = rows.mentions[0];
  const span = firstMention.span;
  const gold = {
    mentions:[
      {language:'zh',passage:'z1',start:span.start,end:span.end,quote:span.quote,entity:'collect'},
      {language:'zh',passage:'z1',start:0,end:1,quote:rows.passage.text.slice(0,1),entity:'collect'},
    ],
    pairs:[{section:'stone',zh:['z1'],fr:['f1'],confirmable:true}],
    claims:[{language:'zh',passage:'z1',work:'collect',predicate:'material',target:'jade',polarity:'denied'}],
  };
  const results = assess(v,gold);
  const section = results.sections.find(item => item.section === 'stone')!;
  a.equal(section.mentions.matched,1);
  a.equal(section.mentions.unresolved,1);
  a.ok(section.mentions.unlabelled > 0);
  a.equal(section.mentions.accuracyOnLabelled,.5);
  a.equal(section.pairs.matched,1);
  a.equal(section.claims.wrong,1);
  a.equal(results.misses.length,2);
  const fabricated = structuredClone(gold);
  fabricated.mentions[0].quote = '不在原文';
  a.throws(() => assess(v,fabricated), /引文或对象/);
});
