
import type {AlignmentRules, Catalogue, Language, Pairing} from '../contract/model.js';
import {requireValue} from '../contract/read.js';
import type {ReadBook, Reading} from '../linguistics/analyse.js';
import {rateMatch} from './cost.js';
import {grid, type Step} from './grid.js';

interface Hole {
  start: number;
  end: number;
}

interface Pin {
  section: string;
  zh: Hole;
  fr: Hole;
}

export interface SegmentPair extends Pairing {
  id: string;
  section: string;
  state: 'aligned' | 'ambiguous' | 'gap';
  margin: number | null;
  pinned: boolean;
  alternative: Step['alternative'];
  score: Step['cost'];
}

interface LocalSection {
  id: string;
  zh: Reading[];
  fr: Reading[];
}

function spans(entries: string[], readings: Reading[], lang: Language): Hole {
  const start = readings.findIndex(r => r.passage.id === entries[0]);
  requireValue(start >= 0, '固定配对找不到' + lang + '段 ' + entries[0]);
  for (const [i, id] of entries.entries()) {
    requireValue(readings[start + i]?.passage.id === id, '固定配对段号须连续且顺序一致');
  }
  const end = start + entries.length;
  return {start, end};
}

function readPins(sections: Map<string, LocalSection>, rules: AlignmentRules): Map<string, Pin[]> {
  const zhSections = new Map<string, string>();
  const frSections = new Map<string, string>();
  const bySection = new Map<string, Pin[]>();
  for (const [key, section] of sections) {
    for (const item of section.zh) zhSections.set(item.passage.id, key);
    for (const item of section.fr) frSections.set(item.passage.id, key);
  }
  for (const pairing of rules.pins) {
    const key = zhSections.get(pairing.zh[0]);
    requireValue(key && key === frSections.get(pairing.fr[0]), '固定配对不可跨展区');
    const section = sections.get(key)!;
    const pin = {
      section: key,
      zh: spans(pairing.zh, section.zh, 'zh'),
      fr: spans(pairing.fr, section.fr, 'fr'),
    };
    const items = bySection.get(key) ?? [];
    items.push(pin);
    bySection.set(key, items);
  }
  for (const pins of bySection.values()) {
    pins.sort((a, b) => a.zh.start - b.zh.start);
    let last: Pin | undefined;
    for (const pin of pins) {
      requireValue(!last || (pin.zh.start >= last.zh.end && pin.fr.start >= last.fr.end),
        '固定配对互相重叠或改变讲述顺序');
      last = pin;
    }
  }
  return bySection;
}

function bySection(catalogue: Catalogue, read: ReadBook): Map<string, LocalSection> {
  const out = new Map<string, LocalSection>();
  for (const {id} of catalogue.sections) out.set(id, {id, zh: [], fr: []});
  for (const lang of ['zh', 'fr'] as const) {
    for (const r of read[lang]) out.get(r.passage.section)![lang].push(r);
  }
  return out;
}

export function pairId(section: string, zh: readonly string[], fr: readonly string[]): string {
  return section + ':' + zh.join(',') + ':' + fr.join(',');
}

function describe(step: Step, section: string, rules: AlignmentRules): SegmentPair {
  const zh = step.zh.map(r => r.passage.id);
  const fr = step.fr.map(r => r.passage.id);
  let state: SegmentPair['state'] = 'aligned';
  if (!zh.length || !fr.length) state = 'gap';
  else if (!step.pinned && step.margin !== null && step.margin <= rules.ambiguity) state = 'ambiguous';
  return {
    id: pairId(section, zh, fr),
    section,
    state,
    zh,
    fr,
    margin: step.margin,
    pinned: step.pinned,
    alternative: step.alternative,
    score: step.cost,
  };
}

function local(section: LocalSection, pins: Pin[], rules: AlignmentRules): SegmentPair[] {
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  for (const pin of pins) {
    const zh = section.zh.slice(pin.zh.start, pin.zh.end);
    const fr = section.fr.slice(pin.fr.start, pin.fr.end);
    steps.push(...grid(section.zh.slice(i, pin.zh.start), section.fr.slice(j, pin.fr.start), rules));
    steps.push({
      zh,
      fr,
      pinned: true,
      cost: rateMatch(zh, fr, rules),
      alternative: null,
      margin: null,
    });
    i = pin.zh.end;
    j = pin.fr.end;
  }
  steps.push(...grid(section.zh.slice(i), section.fr.slice(j), rules));
  return steps.map(step => describe(step, section.id, rules));
}

export function align(catalogue: Catalogue, readings: ReadBook, rules: AlignmentRules): SegmentPair[] {
  const sections = bySection(catalogue, readings);
  const pins = readPins(sections, rules);
  return [...sections.values()].flatMap(section => local(section, pins.get(section.id) ?? [], rules));
}
