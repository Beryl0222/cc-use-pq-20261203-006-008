
import {strict as a} from 'node:assert';
import test from 'node:test';
import {usableSpan} from '../src/contract/model.js';
import {readCatalogue} from '../src/contract/read.js';
import {search} from '../src/linguistics/search.js';
import {concordance} from '../src/review/concordance.js';
import {emptyJournal} from '../src/review/journal.js';
import {byId, fixture, matchPins, prepared} from './support.js';

test('检索同义展品后的法文结果附中文对应段和法文原句', () => {
  const v = prepared(fixture(),matchPins);
  const hits = search(v,{language:'fr',phrase:'Maree',sections:['seal'],includePartner:true});
  a.equal(hits.length,2);
  for (const hit of hits) {
    a.equal(hit.outcome,'linked-name');
    a.deepEqual(hit.entities,['tide-work']);
    a.equal(hit.section,'seal');
    a.equal(hit.partners[0].language,'zh');
    a.equal(hit.partners[0].state,'aligned');
    a.ok(hit.snippets.length > 0);
    const original = byId(v.catalogue,'fr',hit.id).text;
    a.ok(hit.snippets.every(span => usableSpan(original,span)));
  }
  a.throws(() => search(v,{language:'fr',phrase:'---'}), /文字或数字/);
  a.throws(() => search(v,{language:'fr',phrase:'marée',sections:['invalid']}),/未登记/);
  a.equal(search(v,{language:'fr',phrase:'Marée',limit:1})[0].partners.length,0);
});

test('跨展区同名不会混在同一个索引，继续显示曾引用的版次', () => {
  const c = fixture();
  c.passages.zh.push({id:'z6',section:'other',text:'《潮纹》在此陈列。',voice:'quotation',required:false});
  const v = prepared(c,matchPins);
  const log = emptyJournal(c.book);
  const found = concordance(v,log,{works:['tide-work','tide-work-2']});
  a.equal(found.length,2);
  const [aWork,bWork] = found;
  a.equal(aWork.sections.length,1);
  a.equal(aWork.sections[0].section,'seal');
  a.equal(aWork.sections[0].locations.zh,2);
  a.equal(aWork.sections[0].locations.fr,2);
  a.equal(aWork.sections[0].absentTranslation,false);
  a.equal(aWork.accounts.length,4);
  a.ok(aWork.accounts.every(x => x.claim.evidence[0].source.edition === 3));
  a.equal(bWork.mentions.length,1);
  a.equal(bWork.sections[0].section,'other');
  a.equal(bWork.sections[0].locations.fr,0);
  a.equal(bWork.sections[0].absentTranslation,true);
  a.deepEqual(concordance(v,log,{works:['tide-work'],sections:['other']})[0].mentions,[]);
});

test('换展区后只有无法确定的提及时不伪造已定位身份', () => {
  const c = fixture();
  c.entities.find(x => x.id === 'tide-work-2')!.sections.push('seal');
  const v = prepared(c,matchPins);
  const log = emptyJournal(c.book);
  const [entry] = concordance(v,log,{works:['tide-work']});
  a.deepEqual(entry.mentions,[]);
  a.ok(entry.uncertain.length > 1);
  a.equal(entry.sections[0].locations.zh,0);
  a.ok(entry.sections[0].open > 0);
  a.ok(search(v,{language:'zh',phrase:'潮纹',sections:['seal']})
    .every(hit => hit.outcome === 'possible-name'));
});

test('无法可靠还原为 UTF-8 的代码单元被拒绝，完整代理对仍可追溯', () => {
  const c = fixture();
  byId(c,'zh','z1').text = '\uD83E';
  a.throws(() => readCatalogue(c),/Unicode/);
  byId(c,'zh','z1').text = '🪨《暮云》材质为青玉';
  const valid = prepared(c,matchPins);
  const work = valid.readings.zh[0].mentions[0];
  a.equal(work.span.start,3);
  a.equal(work.span.quote,'暮云');
});
