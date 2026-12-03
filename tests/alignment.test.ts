
import {strict as a} from 'node:assert';
import test from 'node:test';
import type {AlignmentRules} from '../src/contract/model.js';
import {readRules} from '../src/contract/read.js';
import {readBook, type Reading} from '../src/linguistics/analyse.js';
import {align} from '../src/matching/align.js';
import {rateMatch} from '../src/matching/cost.js';
import {grid} from '../src/matching/grid.js';
import {byId, fixture, matchPins, prepared} from './support.js';

test('缺译片段正常留空，固定配对不会改变两边的原始顺序', () => {
  const c = fixture();
  const result = prepared(c, matchPins);
  a.deepEqual(result.pairs.filter(x => x.pinned).map(x => [x.zh, x.fr]), [
    [['z1'], ['f1']],
    [['z2'], ['f2']],
    [['z4'], ['f4']],
    [['z5'], ['f5']],
  ]);
  const missing = result.pairs.find(x => x.zh.includes('z3'))!;
  a.equal(missing.state, 'gap');
  a.deepEqual(missing.fr, []);
  a.equal(missing.section, 'stone');
  a.equal(result.issues.find(x => x.pair === missing.id)?.severity, 'attention');
  a.deepEqual(result.pairs.flatMap(x => x.zh), c.passages.zh.map(p => p.id));
  a.deepEqual(result.pairs.flatMap(x => x.fr), c.passages.fr.map(p => p.id));
});

test('另一侧文本分成两段时允许一对二，但不能因术语相似越区', () => {
  const c = fixture();
  c.passages.fr.splice(2, 2,
    {...byId(c, 'fr', 'f4'), id:'f6', text:'Luo Cen grave le sceau.'},
    {...byId(c, 'fr', 'f4'), id:'f7', text:'Voire «Marée».'},
    {...byId(c, 'fr', 'f4'), id:'f8', section:'other', text:'«Marée».'},
  );
  c.passages.zh.splice(4);
  const paired = prepared(c, {pins:[{zh:['z4'],fr:['f6','f7']}]}).pairs;
  const seal = paired.find(x => x.zh.includes('z4'))!;
  a.deepEqual(seal.fr, ['f6','f7']);
  a.equal(seal.pinned, true);
  const escaped = paired.find(x => x.fr.includes('f8'))!;
  a.equal(escaped.section, 'other');
  a.deepEqual(escaped.zh, []);
  a.equal(escaped.state, 'gap');
});

test('交叉、重复和跨展区的固定配对会完整拒绝', () => {
  const c = fixture();
  const readings = readBook(c);
  const reject = (pins: AlignmentRules['pins'], reason: RegExp) => {
    a.throws(() => align(c, readings, readRules({pins})), reason);
  };
  reject([{zh:['z1'],fr:['f2']},{zh:['z2'],fr:['f1']}], /重叠或改变/);
  reject([{zh:['z1','z2'],fr:['f1']},{zh:['z2'],fr:['f2']}], /重叠或改变/);
  reject([{zh:['z2'],fr:['f4']}], /跨展区/);
  reject([{zh:['z1','z3'],fr:['f1']}], /须连续/);
  reject([{zh:['z1'],fr:['f-bad']}], /跨展区/);
});

test('固定配对按局部工作区限额验收，乱设超额不会得到不完整结果', () => {
  const c = fixture();
  const items = readBook(c);
  a.throws(() => align(c, items, readRules({maximumCells:4})), /工作区不足/);
  const split = align(c, items, readRules({...matchPins, maximumCells:4}));
  a.equal(split.length, 5);
  a.equal(split.filter(p => p.pinned).length, 4);
});

interface PathChoice {
  cost: number;
  edges: string[];
}

function allPaths(zh: Reading[], fr: Reading[], rules: AlignmentRules): PathChoice[] {
  function enumerate(i: number, j: number): PathChoice[] {
    if (i === zh.length && j === fr.length) return [{cost:0,edges:[]}];
    const out: PathChoice[] = [];
    for (const [a, b] of [[0,1],[1,0],[1,1],[1,2],[2,1]]) {
      if (i + a > zh.length || j + b > fr.length) continue;
      const h = zh.slice(i, i + a);
      const f = fr.slice(j, j + b);
      const id = h.map(r => r.passage.id).join(',') + '/' + f.map(r => r.passage.id).join(',');
      const local = rateMatch(h, f, rules).total;
      for (const rest of enumerate(i + a, j + b)) {
        out.push({cost:local + rest.cost, edges:[id, ...rest.edges]});
      }
    }
    return out;
  }
  return enumerate(0,0);
}

test('最短路径及每段替代差距与小网格穷举一致', () => {
  const {zh,fr} = readBook(fixture());
  for (const costs of [{}, {mergeCost:0,gapCost:5}, {mergeCost:3,gapCost:.8}]) {
    const rules = readRules(costs);
    const left = zh.slice(0,3);
    const right = fr.slice(0,2);
    const expected = allPaths(left, right, rules);
    const actual = grid(left, right, rules);
    const total = Math.min(...expected.map(x => x.cost));
    a.ok(Math.abs(total - actual.reduce((n, item) => n + item.cost.total, 0)) < 1e-6);
    for (const item of actual) {
      // Gaps can start beside several different positions. Use two-sided
      // comparisons so the enumerated id identifies a concrete edge.
      if (!item.zh.length || !item.fr.length) continue;
      const id = item.zh.map(x => x.passage.id).join(',') + '/' + item.fr.map(x => x.passage.id).join(',');
      const alternatives = expected.filter(path => !path.edges.includes(id));
      const closest = Math.min(...alternatives.map(path => path.cost));
      a.ok(item.margin !== null && Math.abs(item.margin - (closest - total)) < 1e-6, id);
      a.equal(item.alternative?.margin, item.margin);
    }
  }
});

test('同代价路径被标为未决，即使每条都能生成完整读本顺序', () => {
  const c = fixture();
  c.sections = [{id:'stone',label:'测试区'}];
  c.entities = c.entities.filter(x => !x.sections.length);
  c.facts = [];
  c.passages.zh = [{id:'z',section:'stone',text:'观察',voice:'catalogue',required:false}];
  c.passages.fr = ['a','b'].map(id => ({id,section:'stone',text:'Guide',voice:'catalogue',required:false}));
  const aligned = prepared(c,{mergeCost:5,gapCost:5}).pairs;
  const ambiguous = aligned.find(x => x.zh.includes('z'))!;
  a.equal(ambiguous.state, 'ambiguous');
  a.equal(ambiguous.margin, 0);
  a.equal(ambiguous.alternative?.zh[0], 'z');
  a.notEqual(ambiguous.fr[0], ambiguous.alternative?.fr[0]);
});
