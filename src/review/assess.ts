
import {languages, predicates, usableSpan, type Language, type Polarity, type Span} from '../contract/model.js';
import {entries, integer, key, oneOf, requireValue, shape, text, unique} from '../contract/read.js';
import {claimCode} from '../linguistics/claims.js';
import {pairId} from '../matching/align.js';
import type {Edition} from './edition.js';

interface ExpectedMention {
  language: Language;
  passage: string;
  span: Span;
  entity: string | null;
}

interface ExpectedPair {
  section: string;
  zh: string[];
  fr: string[];
  confirmable: boolean;
}

interface ExpectedClaim {
  language: Language;
  passage: string;
  work: string;
  predicate: string;
  target: string;
  polarity: Polarity;
}

interface Metric {
  matched: number;
  wrong: number;
  unresolved: number;
  unlabelled: number;
}

function numbers(): Metric {
  return {matched: 0, wrong: 0, unresolved: 0, unlabelled: 0};
}

function ratio(n: number, d: number) {
  return d ? n / d : null;
}

function result(metric: Metric) {
  const {matched, wrong, unresolved} = metric;
  return {
    ...metric,
    accuracyOnLabelled: ratio(matched, matched + wrong + unresolved),
    coverageOfLabelled: ratio(matched + wrong, matched + wrong + unresolved),
  };
}

function readMention(input: unknown): ExpectedMention {
  const raw = shape(input, ['language', 'passage', 'start', 'end', 'quote', 'entity']);
  const start = integer(raw.start, 0, 5999, '原文起点');
  const end = integer(raw.end, start + 1, 6000, '原文终点');
  return {
    language: oneOf(raw.language, languages, '样本语言'),
    passage: key(raw.passage, '样本文段'),
    span: {start, end, quote: text(raw.quote, '样本引文', 6000)},
    entity: raw.entity === null ? null : key(raw.entity, '样本实体'),
  };
}

function readPair(input: unknown): ExpectedPair {
  const raw = shape(input, ['section', 'zh', 'fr', 'confirmable']);
  const ids = (lang: Language) => unique(entries(raw[lang], '分段编号', 0, 2, v => key(v, '分段编号')),
    v => v, '同侧分段');
  const zh = ids('zh');
  const fr = ids('fr');
  requireValue(zh.length + fr.length > 0 && zh.length + fr.length <= 3, '样本配对大小错误');
  requireValue(typeof raw.confirmable === 'boolean', '配对须给出是否可确定');
  return {section: key(raw.section, '展区'), zh, fr, confirmable: raw.confirmable};
}

function readClaim(input: unknown): ExpectedClaim {
  const raw = shape(input, ['language', 'passage', 'work', 'predicate', 'target', 'polarity']);
  return {
    language: oneOf(raw.language, languages, '样本语言'),
    passage: key(raw.passage, '样本文段'),
    work: key(raw.work, '事实作品'),
    predicate: oneOf(raw.predicate, predicates, '样本属性'),
    target: key(raw.target, '样本属性值'),
    polarity: oneOf(raw.polarity, ['asserted', 'denied', 'uncertain'], '样本极性'),
  };
}

function mentionId(item: ExpectedMention): string {
  return [item.language, item.passage, item.span.start, item.span.end].join(':');
}

function expectedClaim(item: ExpectedClaim): string {
  return [item.language, item.passage, item.work, item.predicate, item.target, item.polarity].join(':');
}

export function assess(edition: Edition, input: unknown) {
  const raw = shape(input, ['mentions', 'pairs', 'claims'], [], '对照参考');
  const pairs = unique(entries(raw.pairs, '配对样本', 0, 2000, readPair),
    v => pairId(v.section, v.zh, v.fr), '配对');
  const mentions = unique(entries(raw.mentions, '提及样本', 0, 5000, readMention), mentionId, '提及样本');
  const claims = unique(entries(raw.claims, '说法样本', 0, 5000, readClaim), expectedClaim, '说法样本');
  const readings = {
    zh: new Map(edition.readings.zh.map(r => [r.passage.id, r])),
    fr: new Map(edition.readings.fr.map(r => [r.passage.id, r])),
  };
  const entities = new Set(edition.catalogue.entities.map(e => e.id));
  const sections = new Map(edition.catalogue.sections.map(s => [s.id, {mentions: numbers(), pairs: numbers(), claims: numbers()}]));
  const misses: {kind: 'mention' | 'pair' | 'claim'; id: string; result: 'wrong' | 'unresolved'}[] = [];
  const decision = (metric: Metric, kind: typeof misses[number]['kind'], id: string, value: 'matched' | 'wrong' | 'unresolved') => {
    metric[value]++;
    if (value !== 'matched') misses.push({kind, id, result: value});
  };

  const usedMentions = new Set(mentions.map(mentionId));
  for (const item of mentions) {
    const reading = readings[item.language].get(item.passage);
    requireValue(reading && usableSpan(reading.passage.text, item.span) &&
      (item.entity === null || entities.has(item.entity)), '样本提及的引文或对象无效');
    const actual = reading.mentions.find(m => m.span.start === item.span.start && m.span.end === item.span.end);
    const metric = sections.get(reading.passage.section)!.mentions;
    const state = actual?.id === item.entity ? 'matched' : !actual?.id ? 'unresolved' : 'wrong';
    decision(metric, 'mention', mentionId(item), state);
  }

  const actualPairs = new Map(edition.pairs.map(pair => [pair.id, pair]));
  const usedPairs = new Set<string>();
  for (const item of pairs) {
    const group = sections.get(item.section);
    requireValue(group && languages.every(lang => item[lang].every(id =>
      readings[lang].get(id)?.passage.section === item.section)), '参考配对不属于同一展区');
    const id = pairId(item.section, item.zh, item.fr);
    usedPairs.add(id);
    const aligned = actualPairs.get(id);
    const samePassages = aligned ?? edition.pairs.find(p => languages.some(lang => p[lang].some(k => item[lang].includes(k))));
    const state = aligned ? (aligned.state !== 'ambiguous') === item.confirmable ? 'matched' :
      aligned.state === 'ambiguous' ? 'unresolved' : 'wrong' :
      samePassages?.state === 'ambiguous' || !samePassages ? 'unresolved' : 'wrong';
    decision(group.pairs, 'pair', id, state);
  }

  const usedClaims = new Set(claims.map(expectedClaim));
  for (const item of claims) {
    const reading = readings[item.language].get(item.passage);
    requireValue(reading && entities.has(item.work) && entities.has(item.target), '参考说法使用了未知作品或属性值');
    const related = reading.claims.filter(c => c.work === item.work && c.predicate === item.predicate && c.target === item.target);
    const match = related.some(c => c.polarity === item.polarity);
    decision(sections.get(reading.passage.section)!.claims, 'claim', expectedClaim(item),
      match ? 'matched' : related.length ? 'wrong' : 'unresolved');
  }

  for (const pair of edition.pairs) if (!usedPairs.has(pair.id)) sections.get(pair.section)!.pairs.unlabelled++;
  for (const language of languages) {
    for (const reading of readings[language].values()) {
      const group = sections.get(reading.passage.section)!;
      for (const m of reading.mentions) {
        if (!usedMentions.has(mentionId({language, passage: reading.passage.id, span: m.span, entity: m.id}))) {
          group.mentions.unlabelled++;
        }
      }
      for (const c of reading.claims) {
        const id = language + ':' + reading.passage.id + ':' + claimCode(c);
        if (!usedClaims.has(id)) group.claims.unlabelled++;
      }
    }
  }
  return {
    sourceHash: edition.sourceHash,
    sections: [...sections].map(([section, values]) => ({
      section,
      mentions: result(values.mentions),
      pairs: result(values.pairs),
      claims: result(values.claims),
    })),
    misses,
  };
}
