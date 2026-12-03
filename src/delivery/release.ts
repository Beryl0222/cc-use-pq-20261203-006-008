
import {checksum, hash} from '../contract/canonical.js';
import {languages, type Language, type Passage} from '../contract/model.js';
import {entries, key, oneOf, requireValue, shape, unique} from '../contract/read.js';
import type {Edition} from '../review/edition.js';
import {head, readJournal, resolutions, type Journal} from '../review/journal.js';

export interface Request {
  mode: 'complete' | 'selected-ready';
  sections: string[];
}

export function releaseRequest(raw: unknown): Request {
  const d = shape(raw, ['mode', 'sections'], [], '交付请求');
  return {
    mode: oneOf(d.mode, ['complete', 'selected-ready'], '交付范围'),
    sections: unique(entries(d.sections, '所需展区', 0, 40, v => key(v, '展区')), v => v, '所需展区'),
  };
}

interface SectionStatus {
  id: string;
  label: string;
  selected: boolean;
  state: 'ready' | 'blocked' | 'empty';
  blockers: string[];
  notices: string[];
  coverage: Record<Language, {matched: number; unmatched: number; optionalGaps: number}>;
  pairCount: number;
}

type OutputPassage = Pick<Passage, 'id' | 'text' | 'voice' | 'required'>;

interface DeliverySection {
  id: string;
  label: string;
  connections: {
    id: string;
    zh: OutputPassage[];
    fr: OutputPassage[];
  }[];
}

interface ReleasePayload {
  schema: 1;
  book: string;
  revision: number;
  sourceHash: string;
  reportHash: string;
  journalHead: string | null;
  request: Request;
  sections: DeliverySection[];
  skipped: string[];
}

export interface Release extends ReleasePayload {
  digest: string;
}

export function readiness(edition: Edition, journal: Journal, request: Request): SectionStatus[] {
  const selected = new Set(request.sections);
  const sections = edition.catalogue.sections;
  requireValue([...selected].every(k => sections.some(s => s.id === k)), '交付范围包含未登记展区');
  const rows = resolutions(edition, journal);
  const result: SectionStatus[] = [];
  for (const s of sections) {
    const issues = rows.filter(row => row.issue.section === s.id);
    const pairs = edition.pairs.filter(pair => pair.section === s.id);
    const coverage = {
      zh: {matched: 0, unmatched: 0, optionalGaps: 0},
      fr: {matched: 0, unmatched: 0, optionalGaps: 0},
    };
    const blockers: string[] = [];
    const notices: string[] = [];
    for (const language of languages) {
      const passages = new Map(edition.catalogue.passages[language].filter(p => p.section === s.id).map(p => [p.id, p]));
      for (const pair of pairs) {
        const twoSides = pair.zh.length > 0 && pair.fr.length > 0;
        for (const id of pair[language]) {
          const passage = passages.get(id)!;
          if (twoSides) coverage[language].matched++;
          else if (passage.required) coverage[language].unmatched++;
          else coverage[language].optionalGaps++;
        }
      }
    }
    for (const row of issues) {
      if (row.state === 'accepted') continue;
      if (row.issue.severity === 'blocker' || row.state === 'held') blockers.push(row.id);
      else notices.push(row.id);
    }
    const pairCount = pairs.filter(pair => pair.zh.length && pair.fr.length).length;
    result.push({
      id: s.id,
      label: s.label,
      selected: selected.size === 0 || selected.has(s.id),
      state: blockers.length ? 'blocked' : pairCount ? 'ready' : 'empty',
      blockers,
      notices,
      coverage,
      pairCount,
    });
  }
  return result;
}

function render(edition: Edition, status: SectionStatus): DeliverySection {
  const entry = (lang: Language, ids: string[]): OutputPassage[] => {
    const index = new Map(edition.catalogue.passages[lang].map(p => [p.id, p]));
    return ids.map(id => {
      const item = index.get(id)!;
      return {id, text: item.text, voice: item.voice, required: item.required};
    });
  };
  return {
    id: status.id,
    label: status.label,
    connections: edition.pairs.filter(pair => pair.section === status.id && pair.zh.length && pair.fr.length)
      .map(pair => ({id: pair.id, zh: entry('zh', pair.zh), fr: entry('fr', pair.fr)})),
  };
}

export function buildRelease(edition: Edition, journal: Journal, raw: unknown): Release {
  const verified = readJournal(journal);
  const request = releaseRequest(raw);
  const selected = readiness(edition, verified, request).filter(s => s.selected);
  const skipped = selected.filter(s => s.state !== 'ready').map(s => s.id);
  if (request.mode === 'complete') requireValue(skipped.length === 0, '这些展区还不能出刊：' + skipped.join(', '));
  const result = selected.filter(s => s.state === 'ready');
  requireValue(result.length > 0, '没有具备出刊条件的展区');
  const body: ReleasePayload = {
    schema: 1,
    book: edition.catalogue.book,
    revision: edition.catalogue.revision,
    sourceHash: edition.sourceHash,
    reportHash: edition.reportHash,
    journalHead: head(verified),
    request,
    sections: result.map(s => render(edition, s)),
    skipped,
  };
  return {...body, digest: hash(body)};
}

export function replayRelease(edition: Edition, journal: Journal, received: unknown) {
  const row = shape(received,
    ['schema', 'book', 'revision', 'sourceHash', 'reportHash', 'journalHead', 'request', 'sections', 'skipped', 'digest'],
    [], '已交付读本');
  const {digest, ...body} = row;
  requireValue(checksum(digest) === hash(body), '读本内容与其指纹不一致');
  requireValue(row.sourceHash === edition.sourceHash && row.book === edition.catalogue.book &&
    row.revision === edition.catalogue.revision, '读本需要原版稿件及对照选项');
  const verified = readJournal(journal);
  requireValue(verified.book === edition.catalogue.book, '复核记录属于另一册');
  const position = row.journalHead === null ? -1 : verified.events.findIndex(event => event.digest === row.journalHead);
  requireValue(row.journalHead === null || position >= 0, '缺少当时的复核日志');
  const historical = {book: verified.book, events: verified.events.slice(0, position + 1)};
  const expected = buildRelease(edition, historical, row.request);
  const fields = Object.keys(expected).filter(field =>
    hash(expected[field as keyof Release]) !== hash(row[field]));
  return {equal: fields.length === 0, differences: fields, expected: expected.digest};
}
