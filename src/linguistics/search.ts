
import {locate, languages, type Entity, type Language, type Span} from '../contract/model.js';
import {entries, integer, key, oneOf, requireValue, shape, text, unique} from '../contract/read.js';
import type {Edition} from '../review/edition.js';
import type {Reading} from './analyse.js';
import {AliasIndex} from './link.js';
import {clauses, tokenize, topicSignal} from './tokens.js';

export interface SearchRequest {
  language: Language;
  phrase: string;
  sections: string[];
  limit: number;
  includePartner: boolean;
}

interface Document {
  reading: Reading;
  terms: Map<string, Span[]>;
  topics: Set<string>;
  words: number;
}

interface PassageHit {
  id: string;
  language: Language;
  section: string;
  outcome: 'linked-name' | 'possible-name' | 'language-only';
  score: number;
  entities: string[];
  snippets: Span[];
  partners: {id: string; language: Language; state: 'aligned' | 'ambiguous'}[];
}

function readSearch(raw: unknown): SearchRequest {
  const d = shape(raw, ['language', 'phrase'], ['sections', 'limit', 'includePartner'], '检索');
  const includePartner = d.includePartner ?? false;
  requireValue(typeof includePartner === 'boolean', '是否显示对照段须为布尔值');
  return {
    language: oneOf(d.language, languages, '检索语言'),
    phrase: text(d.phrase, '检索词', 300),
    sections: unique(entries(d.sections ?? [], '检索展区', 0, 40, s => key(s, '展区')), k => k, '检索展区'),
    limit: integer(d.limit ?? 15, 1, 120, '检索行数'),
    includePartner,
  };
}

function terms(value: string): Map<string, Span[]> {
  const result = new Map<string, Span[]>();
  const sequence = tokenize(value);
  const emit = (term: string, evidence: Span) => {
    const hits = result.get(term) ?? [];
    hits.push(evidence);
    result.set(term, hits);
  };
  for (const [i, t] of sequence.entries()) {
    if (t.kind === 'word' || t.kind === 'number') {
      emit('w:' + t.value, t);
    }
    if (t.kind === 'han') {
      const following = sequence[i + 1];
      emit('h:' + t.value, t);
      if (following?.kind === 'han' && following.start === t.end) {
        emit('d:' + t.value + following.value, locate(value, t.start, following.end));
      }
    }
  }
  return result;
}

function makeDocument(reading: Reading): Document {
  const tokenMap = terms(reading.passage.text);
  return {
    reading,
    terms: tokenMap,
    topics: reading.signal.topics,
    words: [...tokenMap.values()].reduce((n, part) => n + part.length, 0),
  };
}

function queryEntities(index: AliasIndex, request: SearchRequest, section: string) {
  const passage = {id:'search',section,text:request.phrase,voice:'catalogue',required:false} as const;
  const confirmed = new Set<string>();
  const uncertain = new Set<string>();
  for (const match of index.match(passage, request.language)) {
    if (match.id) confirmed.add(match.id);
    else if (match.status === 'ambiguous') for (const id of match.candidates) uncertain.add(id);
  }
  return {confirmed, uncertain};
}

function frequency(docs: Document[], queryTerms: Iterable<string>): Map<string, number> {
  const weights = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const doc of docs) {
      if (doc.terms.has(term)) count++;
    }
    weights.set(term, Math.log(1 + (docs.length - count + .5) / (count + .5)));
  }
  return weights;
}

function snippets(reading: Reading, references: Span[]): Span[] {
  const seq = tokenize(reading.passage.text);
  const candidates = clauses(reading.passage.text, seq).map(clause => {
    const hitCount = references.filter(ref => ref.start >= clause.span.start && ref.end <= clause.span.end).length;
    return {span:clause.span,hitCount};
  }).filter(v => v.hitCount > 0);
  candidates.sort((a, b) => b.hitCount - a.hitCount || a.span.start - b.span.start);
  return candidates.slice(0, 3).map(v => v.span).sort((a, b) => a.start - b.start);
}

function neighbours(edition: Edition, reading: Reading): PassageHit['partners'] {
  const lang = reading.language;
  const other = lang === 'zh' ? 'fr' : 'zh';
  const p = edition.pairs.find(row => row[lang].includes(reading.passage.id));
  if (!p || p.state === 'gap') return [];
  return p[other].map(id => ({
    id,
    language: other,
    state: p.state === 'ambiguous' ? 'ambiguous' : 'aligned',
  }));
}

function strength(entity: Entity | undefined): number {
  switch (entity?.kind) {
    case 'work': return 3.6;
    case 'person': return 2.8;
    case 'material': return 1.7;
    case 'form': return 1.2;
    default: return 0;
  }
}

export function search(edition: Edition, raw: unknown): PassageHit[] {
  const req = readSearch(raw);
  const included = new Set(req.sections);
  requireValue(req.sections.every(id => edition.catalogue.sections.some(s => s.id === id)), '检索展区未登记');
  const corpus = edition.readings[req.language].filter(r => !included.size || included.has(r.passage.section)).map(makeDocument);
  const index = new AliasIndex(edition.catalogue.entities);
  const names = new Map(edition.catalogue.entities.map(e => [e.id,e]));
  const wish = terms(req.phrase);
  const queryTopics = topicSignal(req.phrase, req.language);
  requireValue(wish.size > 0, '检索至少需要一个文字或数字词项');
  const weights = frequency(corpus,wish.keys());
  const length = corpus.reduce((n,d) => n + d.words,0) / Math.max(1,corpus.length);
  const scope = new Map<string,ReturnType<typeof queryEntities>>();
  const found: PassageHit[] = [];
  for (const doc of corpus) {
    const reading = doc.reading;
    const section = reading.passage.section;
    let matched = scope.get(section);
    if (!matched) {
      matched = queryEntities(index,req,section);
      scope.set(section,matched);
    }
    let score = 0;
    const refs: Span[] = [];
    const confirmed = new Set<string>();
    const uncertain = new Set<string>();
    for (const m of reading.mentions) {
      if (m.status === 'out-of-section') continue;
      if (m.id && matched.confirmed.has(m.id)) {
        if (!confirmed.has(m.id)) score += strength(names.get(m.id));
        confirmed.add(m.id);
        refs.push(m.span);
        continue;
      }
      for (const id of m.candidates) {
        if (matched.uncertain.has(id) || matched.confirmed.has(id)) {
          if (!uncertain.has(id)) score += .2 * strength(names.get(id));
          uncertain.add(id);
          refs.push(m.span);
        }
      }
    }
    let lexical = 0;
    const denominator = 1 + .67 * doc.words / Math.max(length,1);
    for (const [term,weight] of weights) {
      const matched = doc.terms.get(term);
      if (!matched) continue;
      const freq = matched.length;
      lexical += weight * freq / (freq + denominator) * (term.startsWith('h:') ? .4 : 1);
      refs.push(...matched);
    }
    if (lexical === 0 && !confirmed.size && !uncertain.size) continue;
    score += lexical;
    for (const topic of queryTopics) if (doc.topics.has(topic)) score += .18;
    const entities = [...new Set([...confirmed,...uncertain])].sort();
    const outcome = confirmed.size ? 'linked-name' : uncertain.size ? 'possible-name' : 'language-only';
    found.push({
      id: reading.passage.id,
      language: reading.language,
      section,
      score: Math.round(score * 1e6) / 1e6,
      entities,
      outcome,
      snippets: snippets(reading,refs),
      partners: req.includePartner ? neighbours(edition,reading) : [],
    });
  }
  return found.sort((a, b) => b.score - a.score || a.section.localeCompare(b.section,'en') ||
    a.id.localeCompare(b.id,'en')).slice(0,req.limit);
}
