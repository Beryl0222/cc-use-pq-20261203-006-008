
import type {AlignmentRules} from '../contract/model.js';
import {requireValue} from '../contract/read.js';
import type {Reading} from '../linguistics/analyse.js';
import {rateMatch, type MatchCost} from './cost.js';

export interface Move {
  i: number;
  j: number;
  ni: number;
  nj: number;
  cost: MatchCost;
  serial: number;
}

export interface Step {
  zh: Reading[];
  fr: Reading[];
  cost: MatchCost;
  margin: number | null;
  alternative: {zh: string[]; fr: string[]; margin: number} | null;
  pinned: boolean;
}

interface Candidate {
  four: Move;
  pathCost: number;
}

const shapes: readonly [number, number][] = [[1, 1], [1, 2], [2, 1], [1, 0], [0, 1]];
const epsilon = 1e-9;

function addOption(options: Candidate[], item: Candidate): void {
  const index = options.findIndex(v => item.pathCost < v.pathCost - epsilon);
  if (index < 0 && options.length < 2) {
    options.push(item);
  } else if (index >= 0) {
    options.splice(index, 0, item);
    options.length = Math.min(options.length, 2);
  }
}

export function grid(left: Reading[], right: Reading[], rules: AlignmentRules): Step[] {
  const n = left.length;
  const m = right.length;
  const width = m + 1;
  const size = (n + 1) * width;
  requireValue(size <= rules.maximumCells, '对照工作区不足，请提供固定配对以分割大展区');
  const at = (i: number, j: number) => i * width + j;
  const forward = new Float64Array(size).fill(Infinity);
  const back = new Float64Array(size).fill(Infinity);
  const parent: (Move | undefined)[] = new Array(size);
  const moves: Move[][] = Array.from({length: size}, () => []);
  let serial = 0;
  forward[0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const here = at(i, j);
      for (const [di, dj] of shapes) {
        const ni = i + di;
        const nj = j + dj;
        if (ni > n || nj > m) continue;
        const cost = rateMatch(left.slice(i, ni), right.slice(j, nj), rules);
        const edge = {i, j, ni, nj, cost, serial: serial++};
        moves[here].push(edge);
        const length = forward[here] + cost.total;
        const there = at(ni, nj);
        if (length < forward[there] - epsilon) {
          parent[there] = edge;
          forward[there] = length;
        }
      }
    }
  }
  back[size - 1] = 0;
  const optionsZh: Candidate[][] = left.map(() => []);
  const optionsFr: Candidate[][] = right.map(() => []);
  for (let here = size - 1; here >= 0; here--) {
    for (const four of moves[here]) {
      const rest = four.cost.total + back[at(four.ni, four.nj)];
      back[here] = Math.min(back[here], rest);
      const item = {four, pathCost: forward[here] + rest};
      for (let i = four.i; i < four.ni; i++) addOption(optionsZh[i], item);
      for (let j = four.j; j < four.nj; j++) addOption(optionsFr[j], item);
    }
  }
  const optimal = forward[size - 1];
  const path: Step[] = [];
  for (let here = size - 1; here > 0;) {
    const v = parent[here];
    if (!v) throw new Error('无法重建语言路径');
    const alternatives = v.ni > v.i ? optionsZh[v.i] : optionsFr[v.j];
    const alternate = alternatives.find(item => item.four.serial !== v.serial);
    const margin = alternate ? Math.max(0, Math.round((alternate.pathCost - optimal) * 1e6) / 1e6) : null;
    const ids = (items: Reading[]) => items.map(x => x.passage.id);
    path.push({
      zh: left.slice(v.i, v.ni),
      fr: right.slice(v.j, v.nj),
      cost: v.cost,
      margin,
      alternative: alternate && margin !== null ? {
        zh: ids(left.slice(alternate.four.i, alternate.four.ni)),
        fr: ids(right.slice(alternate.four.j, alternate.four.nj)),
        margin,
      } : null,
      pinned: false,
    });
    here = at(v.i, v.j);
  }
  return path.reverse();
}
