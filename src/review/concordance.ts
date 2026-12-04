
import {languages, type Language, type Passage, type Span} from '../contract/model.js';
import {entries, key, requireValue, shape, unique} from '../contract/read.js';
import type {Claim} from '../linguistics/claims.js';
import type {ObjectMention} from '../linguistics/objects.js';
import type {Issue} from './issues.js';
import type {Edition} from './edition.js';
import {groupWorkLayers, reconcilePairLayers, type ObjectRefView} from './layers.js';
import {resolutions, type Journal} from './journal.js';

interface Location {
  language: Language;
  passage: string;
  section: string;
  evidence: Span;
  pair: string;
  paired: string[];
  pairState: 'aligned' | 'ambiguous' | 'gap';
}

interface Account extends Location {
  claim: Claim;
  voice: Passage['voice'];
  concerns: {issue: Issue['issue']; disposition: string; id: string}[];
}

interface RoomSummary {
  section: string;
  locations: Record<Language, number>;
  uncertainLocations: Record<Language, number>;
  open: number;
  absentTranslation: boolean;
}

function parseRequest(raw: unknown): {works: string[]; sections: string[]} {
  const d = shape(raw, ['works'], ['sections'], '作品索引');
  const ids = (raw: unknown, label: string, low: number, limit: number) =>
    unique(entries(raw, label, low, limit, v => key(v, label)), x => x, label);
  return {works:ids(d.works,'作品',1,120),sections:ids(d.sections ?? [],'展区',0,40)};
}

function mentionBelongsToWork(mention: ObjectMention, work: string,
    objects: Edition['catalogue']['objects']): boolean {
  if (mention.id) return objects.find(o => o.id === mention.id)?.work === work;
  return mention.candidates.some(id => objects.find(o => o.id === id)?.work === work);
}

function claimBelongsToWork(claim: Claim, work: string,
    objects: Edition['catalogue']['objects']): boolean {
  if (claim.work === work || claim.candidateWorks.includes(work)) return true;
  return claim.objectCandidates.some(id => objects.find(o => o.id === id)?.work === work);
}

export function concordance(edition: Edition, journal: Journal, raw: unknown) {
  const query = parseRequest(raw);
  const registered = new Map(edition.catalogue.entities.map(v => [v.id,v]));
  const knownSections = new Set(edition.catalogue.sections.map(s => s.id));
  requireValue(query.works.every(id => registered.get(id)?.kind === 'work'), '只支持已登记的作品');
  requireValue(query.sections.every(id => knownSections.has(id)), '存在未登记的展区');
  // 幂等：确保配对锚点继承已应用到题名说法。
  reconcilePairLayers(edition.readings, edition.pairs);
  const chosen = new Set(query.sections);
  const rows = resolutions(edition,journal);
  const live = new Map<string,typeof rows>();
  for (const row of rows) {
    for (const ref of row.issue.refs) {
      const k = ref.language + ':' + ref.passage;
      const items = live.get(k) ?? [];
      if (!items.includes(row)) items.push(row);
      live.set(k,items);
    }
  }
  const pairs = new Map<string,Edition['pairs'][number]>();
  for (const pair of edition.pairs) {
    for (const language of languages) {
      for (const id of pair[language]) pairs.set(language + ':' + id,pair);
    }
  }
  const objects = edition.catalogue.objects;

  return query.works.map(work => {
    const mentions: Location[] = [];
    const uncertain: Location[] = [];
    const accounts: Account[] = [];
    const references: ObjectRefView[] = [];
    const summaries = new Map<string,RoomSummary>();
    const open = new Map<string,Set<string>>();
    for (const language of languages) {
      for (const reading of edition.readings[language]) {
        const {id,section,voice} = reading.passage;
        if (chosen.size && !chosen.has(section)) continue;
        const exact = reading.mentions.filter(m => m.id === work);
        const alternatives = reading.mentions.filter(m => m.id === null &&
          m.status === 'ambiguous' && m.candidates.includes(work));
        const objectHits = reading.objectMentions.filter(m => mentionBelongsToWork(m, work, objects));
        const claimHitsWork = reading.claims.some(c => claimBelongsToWork(c, work, objects));
        if (!exact.length && !alternatives.length && !objectHits.length && !claimHitsWork) continue;
        const pair = pairs.get(language + ':' + id)!;
        const other = language === 'zh' ? 'fr' : 'zh';
        const location = (evidence: Span): Location => ({
          language,
          passage:id,
          section,
          evidence,
          pair:pair.id,
          paired:pair[other],
          pairState:pair.state,
        });
        for (const mention of exact) mentions.push(location(mention.span));
        for (const mention of alternatives) uncertain.push(location(mention.span));
        for (const mention of objectHits) {
          references.push({
            language, passage:id, span:mention.span, kind:mention.kind, slot:mention.slot,
            plural:mention.plural, object:mention.id, candidates:mention.candidates, status:mention.status,
          });
        }
        const room = summaries.get(section) ?? {
          section,
          locations:{zh:0,fr:0},
          uncertainLocations:{zh:0,fr:0},
          open:0,
          absentTranslation:false,
        };
        room.locations[language] += exact.length;
        room.uncertainLocations[language] += alternatives.length;
        if (exact.length && !pair[other].length) room.absentTranslation = true;
        summaries.set(section,room);

        const unresolved = open.get(section) ?? new Set<string>();
        const related = live.get(language + ':' + id) ?? [];
        for (const claim of reading.claims) {
          if (!claimBelongsToWork(claim, work, objects)) continue;
          const linked = related.filter(row => row.issue.refs.some(r =>
            r.language === language && r.passage === id && r.start <= claim.passage.start && r.end >= claim.passage.end));
          for (const row of linked) if (row.state !== 'accepted') unresolved.add(row.id);
          accounts.push({
            ...location(claim.passage),
            claim,
            voice,
            concerns:linked.map(row => ({issue:row.issue.issue,disposition:row.state,id:row.id})),
          });
        }
        for (const row of related) {
          if (row.state === 'accepted') continue;
          const touchesMention = row.issue.refs.some(r => r.language === language && r.passage === id &&
            [...exact,...alternatives].some(m => r.start <= m.span.start && r.end >= m.span.end));
          if (touchesMention) unresolved.add(row.id);
        }
        open.set(section,unresolved);
      }
    }
    for (const [section,room] of summaries) room.open = open.get(section)?.size ?? 0;
    const layers = groupWorkLayers(edition.catalogue, work, accounts, references);
    return {
      work,
      names: registered.get(work)!.names,
      mentions,
      uncertain,
      accounts,
      layers,
      sections:[...summaries.values()],
    };
  });
}
