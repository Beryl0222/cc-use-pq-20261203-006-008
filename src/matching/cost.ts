
import type {AlignmentRules} from '../contract/model.js';
import {joinSignals, type Reading} from '../linguistics/analyse.js';

export interface MatchCost {
  total: number;
  common: string[];
  sharedNumbers: string[];
  sharedTopics: string[];
  sharedObjects: string[];
  mismatch: boolean;
  lengthCost: number;
}

export function intersection(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  return [...left].filter(value => right.has(value)).sort();
}

export function rateMatch(left: readonly Reading[], right: readonly Reading[], rules: AlignmentRules): MatchCost {
  if (!left.length || !right.length) {
    const [reading] = left.length ? left : right;
    return {
      total: rules.gapCost + (reading.passage.required ? 1.1 : 0),
      common: [],
      sharedNumbers: [],
      sharedTopics: [],
      sharedObjects: [],
      lengthCost: 0,
      mismatch: false,
    };
  }
  const a = joinSignals(left);
  const b = joinSignals(right);
  const common = intersection(a.ids, b.ids);
  const sharedNumbers = intersection(a.numbers, b.numbers);
  const sharedTopics = intersection(a.topics, b.topics);
  const sharedObjects = intersection(a.objects ?? [], b.objects ?? []);
  const mismatch = a.works.size > 0 && b.works.size > 0 && intersection(a.works, b.works).length === 0;
  const numberMismatch = a.numbers.size > 0 && b.numbers.size > 0 && !sharedNumbers.length;
  const lengthCost = Math.min(2.4, Math.abs(Math.log((a.wordCount + 2) / (b.wordCount + 2))));
  const commonWorks = intersection(a.works, b.works).length;
  const unrelated = common.length + sharedTopics.length + sharedNumbers.length + sharedObjects.length === 0;
  const total = 2.7 + lengthCost + (mismatch ? 5 : 0) + (numberMismatch ? 1.1 : 0) +
    (unrelated ? 1.8 : 0) + (left.length + right.length === 3 ? rules.mergeCost : 0) -
    .85 * Math.min(3, common.length) - .7 * Math.min(2, commonWorks) -
    .28 * Math.min(3, sharedTopics.length) - .35 * Math.min(2, sharedNumbers.length) -
    .6 * Math.min(2, sharedObjects.length);
  return {
    total: Math.max(.03, Math.round(total * 1e6) / 1e6),
    common,
    sharedNumbers,
    sharedTopics,
    sharedObjects,
    lengthCost,
    mismatch,
  };
}
