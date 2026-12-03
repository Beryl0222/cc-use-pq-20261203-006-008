
import {
  locate, predicates, targets, type Catalogue, type Fact, type Language,
  type Passage, type Polarity, type Predicate, type Source, type Span,
} from '../contract/model.js';
import {clauses, fold, type Clause, type Token} from './tokens.js';
import type {Mention} from './link.js';

export interface EvidenceFact {
  id: string;
  polarity: Fact['polarity'];
  source: Source;
  quotation: string;
}

export interface Claim {
  work: string | null;
  predicate: Predicate;
  target: string | null;
  polarity: Polarity;
  state: 'supported' | 'contradicted' | 'conflicting' | 'unrecorded' | 'reported' | 'unresolved';
  passage: Span;
  signal: Span;
  workSpan: Span | null;
  valueSpan: Span | null;
  candidateWorks: string[];
  candidateValues: string[];
  evidence: EvidenceFact[];
}

type Recognizer = Record<Language, Record<Predicate, RegExp>>;
const recognizers: Recognizer = {
  zh: {
    author: /作者(?:为|是)?|创作(?:者)?(?:为|是)?|雕刻者|由(?=.{1,35}(?:所刻|制作|创作))/gu,
    material: /材质(?:为|是)?|用料(?:为|是)?|取材于|用.{1,12}制成/gu,
    form: /形制(?:为|是)?|类别(?:为|是)?|属于|登记为/gu,
  },
  fr: {
    author: /\b(?:auteur(?:\s*:\s*)?|sculpte[e]? par|grave[e]? par|realise[e]? par|oeuvre de)\b/gu,
    material: /\b(?:matiere|materiau|taille[e]? dans|fait[e]? de|compose[e]? de)\b/gu,
    form: /\b(?:forme|type|enregistre[e]? comme|classe[e]? comme)\b/gu,
  },
};

export class FactIndex {
  private readonly facts = new Map<string, EvidenceFact[]>();

  constructor(catalogue: Catalogue) {
    const sources = new Map(catalogue.sources.map(v => [v.id, v]));
    for (const fact of catalogue.facts) {
      const k = triple(fact.work, fact.predicate, fact.target);
      const values = this.facts.get(k) ?? [];
      values.push({
        id: fact.id,
        polarity: fact.polarity,
        source: sources.get(fact.source)!,
        quotation: fact.quotation,
      });
      this.facts.set(k, values);
    }
    for (const values of this.facts.values()) values.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  }

  for(work: string, predicate: Predicate, target: string): EvidenceFact[] {
    return Array.from(this.facts.get(triple(work, predicate, target)) ?? []);
  }
}

function triple(work: string, predicate: Predicate, target: string): string {
  return [work, predicate, target].join(':');
}

interface Marker {
  lexical: RegExpExecArray;
  predicate: Predicate;
}

interface FoldedView {
  text: string;
  starts: number[];
  ends: number[];
}

function foldedView(text: string, offset: number): FoldedView {
  let value = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (const part of text.matchAll(/(?:[^\p{M}]\p{M}*|\p{M}+)/gu)) {
    const normalized = fold(part[0]);
    value += normalized;
    for (let i = 0; i < normalized.length; i++) {
      starts.push(offset + part.index);
      ends.push(offset + part.index + part[0].length);
    }
  }
  return {text: value, starts, ends};
}

function markers(view: FoldedView, language: Language): Marker[] {
  return predicates.flatMap(predicate => {
    return Array.from(view.text.matchAll(recognizers[language][predicate]), lexical => ({lexical, predicate}));
  }).sort((a, b) => a.lexical.index - b.lexical.index || b.lexical[0].length - a.lexical[0].length);
}

function within(items: readonly Mention[], span: Span): Mention[] {
  return items.filter(v => v.span.start >= span.start && v.span.end <= span.end);
}

function disposition(text: string, language: Language): Polarity {
  const value = fold(text);
  if (language === 'zh') {
    if (/或许|疑为|可能|据推测|尚待/u.test(value)) return 'uncertain';
    if (/并非|不是|不属|未用|未由|未采用|否认|无关/u.test(value)) return 'denied';
  } else {
    if (/\b(?:peut-etre|probablement|suppose[e]?|possiblement)\b/u.test(value)) return 'uncertain';
    if (/\b(?:pas|jamais|sans|aucun[e]?)\b/u.test(value)) return 'denied';
  }
  return 'asserted';
}

function choices(items: Mention[], allowed: Set<string>): string[] {
  const candidates = new Set<string>();
  for (const item of items) {
    if (item.status === 'out-of-section') continue;
    for (const id of item.candidates) if (allowed.has(id)) candidates.add(id);
  }
  return [...candidates].sort();
}

function corroboration(passage: Passage, polarity: Polarity, facts: EvidenceFact[]): Claim['state'] {
  if (passage.voice === 'quotation' || polarity === 'uncertain') return 'reported';
  const same = facts.some(v => v.polarity === polarity);
  const opposite = facts.some(v => v.polarity !== polarity);
  if (same && opposite) return 'conflicting';
  if (same) return 'supported';
  if (opposite) return 'contradicted';
  return 'unrecorded';
}

export class PredicateReader {
  private readonly idsByType = new Map<string, Set<string>>();
  readonly facts: FactIndex;

  constructor(catalogue: Catalogue) {
    for (const e of catalogue.entities) {
      const group = this.idsByType.get(e.kind) ?? new Set<string>();
      group.add(e.id);
      this.idsByType.set(e.kind, group);
    }
    this.facts = new FactIndex(catalogue);
  }

  private readClause(
    passage: Passage,
    language: Language,
    clause: Clause,
    mentions: readonly Mention[],
  ): Claim[] {
    const view = foldedView(clause.span.quote, clause.span.start);
    const found = markers(view, language);
    const local = within(mentions, clause.span);
    const workIds = this.idsByType.get('work') ?? new Set<string>();
    const result: Claim[] = [];
    for (const [i, marker] of found.entries()) {
      const position = view.starts[marker.lexical.index];
      const markerEnd = view.ends[marker.lexical.index + marker.lexical[0].length - 1];
      // A work whose title contains a trigger contributes no predicate.
      if (local.some(m => m.span.start <= position && m.span.end >= markerEnd)) continue;
      const previous = found[i - 1];
      const next = found[i + 1];
      const end = next ? view.starts[next.lexical.index] : clause.span.end;
      const start = previous ? view.ends[previous.lexical.index + previous.lexical[0].length - 1] : clause.span.start;
      const inScope = local.filter(m => m.span.end <= end && m.span.start >= position);
      const owners = choices(local.filter(m => m.span.end <= position || m.span.start >= markerEnd), workIds);
      const values = choices(inScope, this.idsByType.get(targets[marker.predicate]) ?? new Set<string>());
      const work = owners.length === 1 ? owners[0] : null;
      const target = values.length === 1 ? values[0] : null;
      const polarity = disposition(passage.text.slice(start, end), language);
      const evidence = work && target ? this.facts.for(work, marker.predicate, target) : [];
      result.push({
        work,
        predicate: marker.predicate,
        target,
        polarity,
        state: work && target ? corroboration(passage, polarity, evidence) : 'unresolved',
        passage: clause.span,
        signal: locate(passage.text, position, markerEnd),
        workSpan: work ? local.find(m => m.candidates.includes(work))?.span ?? null : null,
        valueSpan: target ? inScope.find(m => m.candidates.includes(target))?.span ?? null : null,
        candidateWorks: owners,
        candidateValues: values,
        evidence,
      });
    }
    return result;
  }

  read(passage: Passage, language: Language, tokens: readonly Token[], mentions: readonly Mention[]): Claim[] {
    return clauses(passage.text, tokens).flatMap(clause => this.readClause(passage, language, clause, mentions));
  }
}

export function claimCode(claim: Claim): string {
  return [claim.work ?? '?', claim.predicate, claim.target ?? '?', claim.polarity].join(':');
}
