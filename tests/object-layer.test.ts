
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {readCatalogue, readRules} from '../src/contract/read.js';
import {edition} from '../src/review/edition.js';
import {compareEditions} from '../src/review/edition.js';
import {concordance} from '../src/review/concordance.js';
import {buildRelease, replayRelease} from '../src/delivery/release.js';
import {emptyJournal, record} from '../src/review/journal.js';
import type {Catalogue} from '../src/contract/model.js';

const example = (name: string) =>
  readFileSync(new URL('../../examples/' + name, import.meta.url), 'utf8');

function loadScenario(bookFile: string, rulesFile: string) {
  const catalogue = readCatalogue(JSON.parse(example(bookFile)) as unknown);
  const rules = readRules(JSON.parse(example(rulesFile)) as unknown);
  return {catalogue, rules, version: edition(catalogue, rules)};
}

const loan = () => loadScenario('seal-loan.json', 'seal-loan-pairs.json');
const swap = () => loadScenario('seal-swap.json', 'seal-swap-pairs.json');

test('借展材料证实作品、原作物件与两枚复制件的三层关系', () => {
  const {catalogue, version} = loan();
  a.equal(catalogue.book, 'seal-loan-book');
  a.equal(catalogue.objects.length, 3);
  const roles = Object.fromEntries(catalogue.objects.map(o => [o.id, o.role]));
  a.deepEqual(roles, {
    'obj-tide-original': 'original',
    'obj-tide-copy-a': 'copy',
    'obj-tide-copy-b': 'copy',
  });
  for (const object of catalogue.objects) {
    a.equal(object.work, 'tide-work');
    a.ok(object.evidence?.source === 'loan-manifest', object.id + ' 的关系须有借展材料引文');
  }
  const zh3 = version.readings.zh.find(r => r.passage.id === 'l-z3')!;
  a.equal(zh3.objectMentions[0].id, 'obj-tide-copy-a');
  a.equal(zh3.objectMentions[0].slot, 'vitrine');
  a.equal(zh3.objectMentions[0].span.quote, '展柜里的那枚');
  const zh5 = version.readings.zh.find(r => r.passage.id === 'l-z5')!;
  a.equal(zh5.objectMentions[0].id, 'obj-tide-copy-b');
  a.equal(zh5.objectMentions[0].slot, 'vitrine-right');
  const fr3 = version.readings.fr.find(r => r.passage.id === 'l-f3')!;
  a.equal(fr3.objectMentions[0].id, 'obj-tide-copy-a');
  a.match(fr3.objectMentions[0].span.quote, /pi[eè]ce dans la vitrine/i);
  const fr5 = version.readings.fr.find(r => r.passage.id === 'l-f5')!;
  a.equal(fr5.objectMentions[0].id, 'obj-tide-copy-b');
  a.equal(fr5.objectMentions[0].slot, 'vitrine-right');
  // 材料、复刻者都有对应实物记录时，整册不应产生问题。
  a.deepEqual(version.issues.map(i => i.issue), []);
});

test('眼前物件的材料与复刻者依实物记录核对，法语题名回填经配对锚点归位到复制件', () => {
  const {version} = loan();
  const claim = (lang: 'zh' | 'fr', passage: string, index = 0) =>
    version.readings[lang].find(r => r.passage.id === passage)!.claims[index];

  const material = claim('zh', 'l-z3');
  a.equal(material.layer, 'object');
  a.equal(material.object, 'obj-tide-copy-a');
  a.equal(material.predicate, 'material');
  a.equal(material.target, 'sandstone');
  a.equal(material.state, 'supported');
  a.equal(material.evidence[0].source.id, 'copy-note');

  const maker = claim('zh', 'l-z4');
  a.equal(maker.layer, 'object');
  a.equal(maker.object, 'obj-tide-copy-a');
  a.equal(maker.predicate, 'maker');
  a.equal(maker.target, 'artisan-rong');
  a.equal(maker.state, 'supported');
  a.equal(maker.evidence[0].id, 'copy-a-maker');

  // 法语只有原作标题 + gravé par Rong Shan；配对的中文实物锚点把说法继承到复制件甲，
  // 并按实物 maker 记录（容山复刻）核对，而不是回填成原作作者罗岑。
  const backfill = claim('fr', 'l-f4');
  a.equal(backfill.layer, 'object');
  a.equal(backfill.object, 'obj-tide-copy-a');
  a.equal(backfill.layerSource, 'pair-anchor');
  a.equal(backfill.predicate, 'author');
  a.equal(backfill.target, 'artisan-rong');
  a.equal(backfill.state, 'supported');
  a.equal(backfill.evidence[0].id, 'copy-a-maker');
  a.ok(!version.issues.some(i => i.issue === 'opposed-fact' && i.refs.some(r => r.passage === 'l-f4')));

  const right = claim('fr', 'l-f5');
  a.equal(right.object, 'obj-tide-copy-b');
  a.equal(right.target, 'plaster');
  a.equal(right.state, 'supported');

  const originalAuthor = claim('zh', 'l-z1');
  a.equal(originalAuthor.layer, 'work');
  a.equal(originalAuthor.target, 'artisan-luo');
  a.equal(originalAuthor.evidence[0].source.edition, 2);
});

test('同一作品有多个代用件时，题名吻合的配对仍区分同一物件与不同物件，跨物件配对报 blocker 且不可接受', () => {
  const {catalogue, rules} = loan();
  const clean = edition(catalogue, rules);
  a.ok(!clean.issues.some(i => i.issue === 'object-mismatch'));

  const changed: Catalogue = structuredClone(catalogue);
  changed.passages.fr.push({
    id: 'l-fm', section: 'case', required: true, voice: 'catalogue',
    text: 'La copie de droite dans la vitrine est faite de plâtre.',
  });
  const mismatched = edition(changed, readRules({pins: [{zh: ['l-z3'], fr: ['l-fm']}]}));
  const mismatch = mismatched.issues.filter(i => i.issue === 'object-mismatch');
  a.equal(mismatch.length, 1);
  const issue = mismatch[0];
  a.equal(issue.severity, 'blocker');
  a.deepEqual(issue.evidenceKeys, ['obj-tide-copy-a', 'obj-tide-copy-b']);
  a.deepEqual(issue.refs.map(r => r.passage).sort(), ['l-fm', 'l-z3']);
  a.equal(issue.refs[0]?.quote.includes('展柜') || issue.refs[1]?.quote.includes('展柜'), true);

  const log = emptyJournal(changed.book);
  a.throws(
    () => record(mismatched, log, [{
      issue: issue.id, evidence: issue.evidence, action: 'accept', reviewer: 'editor-1', reason: '试图人工接受',
    }], null),
    /需修订原稿后重新分析：object-mismatch/,
  );
});

test('换入两件同源作品的代用件、只有一条原作来源时，双语索引分三层且复制件说法全部无根据', () => {
  const {catalogue, version} = swap();
  a.equal(catalogue.sources.length, 1);
  a.equal(catalogue.sources[0].id, 'orig-card');
  a.ok(catalogue.facts.every(f => f.source === 'orig-card'));
  a.deepEqual(catalogue.objectFacts, []);
  a.deepEqual(catalogue.objects.map(o => o.id).sort(),
    ['copy-back-new', 'copy-tide-new', 'obj-back-original', 'obj-tide-original'].sort());

  const counts = new Map<string, number>();
  for (const issue of version.issues) counts.set(issue.issue, (counts.get(issue.issue) ?? 0) + 1);
  a.equal(counts.get('object-missing-fact'), 6);
  a.equal(counts.get('unclear-object'), 2);
  a.equal(version.issues.length, 8);
  a.ok(!version.issues.some(i => i.issue === 'object-mismatch' || i.issue === 'different-work'));

  const index = concordance(version, emptyJournal(catalogue.book), {works: ['tide-work', 'back-work']});
  const byWork = new Map(index.map(row => [row.work, row.layers]));
  const tide = byWork.get('tide-work')!;
  const back = byWork.get('back-work')!;

  a.deepEqual(tide.originalObjects, ['obj-tide-original']);
  a.equal(tide.original.length, 4);
  a.ok(tide.original.every(s =>
    s.claim.state === 'supported' && s.claim.layer === 'work' &&
    s.claim.evidence[0].source.id === 'orig-card' && s.claim.evidence[0].source.edition === 1));
  a.deepEqual(tide.original.map(s => s.passage).sort(), ['o-f1', 'o-f2', 'o-z1', 'o-z2']);
  a.deepEqual([...new Set(tide.original.map(s => s.language))].sort(), ['fr', 'zh']);

  const tideCopy = tide.copies.find(c => c.object === 'copy-tide-new')!;
  a.equal(tideCopy.display?.slot, 'vitrine');
  a.equal(tideCopy.relationEvidence, null);
  a.deepEqual(tideCopy.statements.map(s => s.passage).sort(), ['c-f1', 'c-z1']);
  a.ok(tideCopy.statements.every(s => s.claim.state === 'unrecorded' && s.claim.layer === 'object'));
  a.deepEqual(tideCopy.statements.map(s => s.claim.layerSource).sort(), ['deictic', 'pair-anchor']);

  const backCopy = back.copies.find(c => c.object === 'copy-back-new')!;
  a.equal(backCopy.display?.slot, 'vitrine-right');
  a.deepEqual(backCopy.statements.map(s => s.passage).sort(), ['c-f2', 'c-f3', 'c-z2', 'c-z3']);
  a.ok(backCopy.statements.every(s => s.claim.state === 'unrecorded'));
  const makerStatements = backCopy.statements.filter(s => s.claim.predicate === 'maker');
  a.deepEqual(makerStatements.map(s => s.language).sort(), ['fr', 'zh']);

  // 复数指称无法在两件换入代用件之间定位，两种语言都进未确定桶。
  for (const layers of [tide, back]) {
    a.deepEqual(layers.undetermined.map(s => s.passage).sort(), ['c-f4', 'c-z4']);
    a.ok(layers.undetermined.every(s => s.claim.layer === 'undetermined'));
  }
  const pluralRef = tide.references.find(r => r.passage === 'c-z4')!;
  a.equal(pluralRef.status, 'ambiguous');
  a.deepEqual(pluralRef.candidates.sort(), ['copy-back-new', 'copy-tide-new']);
});

test('文字相同的样件句在换版后解析到新实物，不沿用旧版实物判断', () => {
  const first = loan();
  const second = swap();
  const sharedText = '展柜里的那枚材质为砂岩。';
  const oldReading = first.version.readings.zh.find(r => r.passage.text === sharedText)!;
  const newReading = second.version.readings.zh.find(r => r.passage.text === sharedText)!;
  a.equal(oldReading.passage.id, 'l-z3');
  a.equal(newReading.passage.id, 'c-z1');
  a.notEqual(oldReading.objectMentions[0].id, newReading.objectMentions[0].id);
  a.equal(oldReading.objectMentions[0].id, 'obj-tide-copy-a');
  a.equal(newReading.objectMentions[0].id, 'copy-tide-new');
  a.equal(oldReading.claims[0].state, 'supported');
  a.equal(newReading.claims[0].state, 'unrecorded');
  const diff = compareEditions(first.version, second.version);
  a.ok(diff.sectionStates.some(s => s.section === 'case' && s.state !== 'unchanged'));
});

test('原作层可独立出刊：原作介绍读本可发布并重放，材料无据的展柜区在 selected-ready 中跳过', () => {
  const {catalogue, version} = swap();
  const log = emptyJournal(catalogue.book);
  const reader = buildRelease(version, log, {mode: 'complete', sections: ['originals']});
  a.equal(reader.sections.length, 1);
  a.equal(reader.sections[0].id, 'originals');
  a.equal(reader.sections[0].connections.length, 3);
  a.deepEqual(reader.sections[0].connections.map(c => c.zh[0].id), ['o-z1', 'o-z2', 'o-z3']);
  a.deepEqual(reader.sections[0].connections.map(c => c.fr[0].id), ['o-f1', 'o-f2', 'o-f3']);
  a.deepEqual(reader.skipped, []);
  a.deepEqual(replayRelease(version, log, reader), {equal: true, differences: [], expected: reader.digest});

  const ready = buildRelease(version, log, {mode: 'selected-ready', sections: ['originals', 'case']});
  a.deepEqual(ready.sections.map(s => s.id), ['originals']);
  a.deepEqual(ready.skipped, ['case']);
  a.throws(() => buildRelease(version, log, {mode: 'complete', sections: ['case']}), /不能出刊：case/);

  // 证据齐全的 rev1 可以整册出刊。
  const full = buildRelease(loan().version, emptyJournal('seal-loan-book'),
    {mode: 'complete', sections: ['originals', 'case']});
  a.equal(full.sections.length, 2);
  a.equal(full.sections.reduce((n, s) => n + s.connections.length, 0), 5);
});

test('实物层输入拒绝未知作品、未知来源、未知展位和类别不符的属性值', () => {
  const base = JSON.parse(example('seal-swap.json')) as unknown;
  const withUnknownWork = structuredClone(base) as Catalogue;
  withUnknownWork.objects[0]!.work = 'ghost-work';
  a.throws(() => readCatalogue(withUnknownWork), /实物须关联已登记作品/);

  const withUnknownSource = structuredClone(base) as Catalogue;
  withUnknownSource.objects[2]!.evidence = {source: 'missing-src', quotation: 'x'};
  a.throws(() => readCatalogue(withUnknownSource), /实物关系来源未登记/);

  const withUnknownSlotSection = structuredClone(base) as Catalogue;
  withUnknownSlotSection.objects[2]!.display = {section: 'nowhere', slot: 'vitrine'};
  a.throws(() => readCatalogue(withUnknownSlotSection), /实物展位引用了未知展区/);

  const badFact = structuredClone(base) as Catalogue;
  badFact.objectFacts.push({
    id: 'bad-fact', object: 'copy-tide-new', predicate: 'maker', target: 'jade',
    polarity: 'asserted', source: 'orig-card', quotation: 'q',
  });
  a.throws(() => readCatalogue(badFact), /实物属性值类别不符/);

  // 旧版没有 objects/objectFacts 的目录仍按空实物层工作。
  const old = readCatalogue(JSON.parse(readFileSync(new URL('../../examples/catalogue.json', import.meta.url), 'utf8')));
  a.deepEqual(old.objects, []);
  a.deepEqual(old.objectFacts, []);
  const oldVersion = edition(old, readRules(JSON.parse(example('fixed-pairs.json'))));
  const oldIndex = concordance(oldVersion, emptyJournal(old.book), {works: ['tide-work']});
  a.equal(oldIndex[0]!.layers.copies.length, 0);
  a.equal(oldIndex[0]!.layers.undetermined.length, 0);
});
