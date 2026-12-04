
import {hash} from '../contract/canonical.js';
import {languages, type Language, type Passage, type Span} from '../contract/model.js';
import type {ReadBook, Reading} from '../linguistics/analyse.js';
import {attributeGroup, claimCode, type Claim} from '../linguistics/claims.js';
import type {SegmentPair} from '../matching/align.js';
import {reconcilePairLayers} from './layers.js';

export type IssueKind =
  'missing' | 'weak-pair' | 'different-work' | 'ambiguous-name' | 'unknown-scope' |
  'missing-fact' | 'opposed-fact' | 'unclear-fact' | 'conflicting-proofs' | 'translation-omission' |
  'polarity-change' | 'voice-change' |
  'object-missing-fact' | 'object-opposed-fact' | 'unclear-object' | 'object-mismatch';
export type Severity = 'blocker' | 'attention';

export interface Reference extends Span {
  language: Language;
  passage: string;
}

export interface Issue {
  id: string;
  evidence: string;
  issue: IssueKind;
  severity: Severity;
  section: string;
  pair: string;
  subject: string;
  refs: Reference[];
  detail: string;
  evidenceKeys: string[];
}

type DraftIssue = Omit<Issue, 'id' | 'evidence'>;

function reference(language: Language, passage: Passage, span?: Span): Reference {
  return {
    language,
    passage: passage.id,
    start: span?.start ?? 0,
    end: span?.end ?? passage.text.length,
    quote: span?.quote ?? passage.text,
  };
}

const detail: Record<IssueKind, string> = {
  missing: '该段没有对应语言的讲述。',
  'weak-pair': '存在得分接近、会改变此段对应内容的另一条路径。',
  'different-work': '两边已明确指向不同作品。',
  'ambiguous-name': '同一个名称能指向多个名录条目。',
  'unknown-scope': '名录中的这个名称不属于当前展区。',
  'missing-fact': '名录资料未就该具体说法给出证据。',
  'opposed-fact': '已登记资料与当前说法的极性相反。',
  'unclear-fact': '句中含属性提示，但尚不能唯一确定作品或属性值。',
  'conflicting-proofs': '同一说法同时有支持和否定的登记资料。',
  'translation-omission': '配对另一侧没有同一作品属性的可确认说法。',
  'polarity-change': '同一说法在两边一侧肯定、另一侧否定。',
  'voice-change': '一侧使用名录事实口径，另一侧把内容列作引语。',
  'object-missing-fact': '借展实物记录未就该具体物件的材料或复刻者给出证据。',
  'object-opposed-fact': '实物记录与当前句对眼前物件的材料或复刻者说法相反。',
  'unclear-object': '句中指称了展陈物件，但无法唯一确定是哪一件实物。',
  'object-mismatch': '配对两边的题名虽吻合，指向的却不是同一件实物。',
};

function fingerprint(draft: DraftIssue, context: unknown): Issue {
  const id = hash([draft.issue, draft.pair, draft.subject]).slice(0, 24);
  return {
    ...draft,
    id,
    evidence: hash([draft, context]),
  };
}

const forClaim: Partial<Record<Claim['state'], IssueKind>> = {
  unrecorded: 'missing-fact',
  contradicted: 'opposed-fact',
  unresolved: 'unclear-fact',
  conflicting: 'conflicting-proofs',
};

/** 实物层说法使用实物专属问题；归属未定时按实物指称不清处理。 */
function claimIssueKind(claim: Claim): IssueKind | undefined {
  if (claim.layer === 'object') {
    if (claim.state === 'unrecorded') return 'object-missing-fact';
    if (claim.state === 'contradicted') return 'object-opposed-fact';
    if (claim.state === 'unresolved') return 'unclear-object';
  }
  if (claim.layer === 'undetermined' && claim.state === 'unresolved') return 'unclear-object';
  return forClaim[claim.state];
}

interface UtteranceClaim {
  claim: Claim;
  reading: Reading;
  reference: Reference;
}

function assertions(readings: Reading[]): UtteranceClaim[] {
  const claims: UtteranceClaim[] = [];
  for (const reading of readings) {
    if (reading.passage.voice === 'quotation') continue;
    for (const claim of reading.claims) {
      if (claim.work && claim.target && claim.polarity !== 'uncertain') {
        claims.push({claim, reading, reference: reference(reading.language, reading.passage, claim.passage)});
      }
    }
  }
  return claims;
}

function equivalentClaim(a: Claim, b: Claim): boolean {
  // 作者/复刻者在实物层同属“制作者”属性组；且两边必须落在同一实物层对象上。
  return a.work === b.work && a.target === b.target &&
    attributeGroup(a.predicate) === attributeGroup(b.predicate) &&
    (a.object ?? null) === (b.object ?? null);
}

export function inspect(readings: ReadBook, pairs: readonly SegmentPair[]): Issue[] {
  const indexed = {
    zh: new Map(readings.zh.map(v => [v.passage.id, v])),
    fr: new Map(readings.fr.map(v => [v.passage.id, v])),
  };
  // 先做配对实物锚点 reconcile：会把题名说法按配对锚点继承到具体实物，
  // 并产出跨语言实物不一致行；同一输入重复调用幂等。
  const layerRows = reconcilePairLayers(readings, pairs);
  const layerByPair = new Map(layerRows.map(row => [row.pairId, row]));
  const issued = new Map<string, Issue>();
  for (const pair of pairs) {
    const members = {
      zh: pair.zh.map(id => indexed.zh.get(id)!),
      fr: pair.fr.map(id => indexed.fr.get(id)!),
    };
    const every = [...members.zh, ...members.fr];
    const source = every.map(r => reference(r.language, r.passage));
    const raise = (
      type: IssueKind, subject: string, refs: Reference[], context: unknown,
      severity: Severity = 'blocker', evidenceKeys: string[] = [],
    ) => {
      const found = fingerprint({
        issue: type, section: pair.section, pair: pair.id, subject, refs, detail: detail[type], severity, evidenceKeys,
      }, context);
      issued.set(found.id, found);
    };
    if (pair.state === 'gap') {
      raise('missing', pair.id, source, every.map(r => r.passage.required),
        every.some(r => r.passage.required) ? 'blocker' : 'attention');
    }
    if (pair.state === 'ambiguous') {
      const alternate = pair.alternative!;
      const otherRefs = languages.flatMap(lang => alternate[lang].map(id => {
        const r = indexed[lang].get(id)!;
        return reference(lang, r.passage);
      }));
      raise('weak-pair', pair.id, [...source, ...otherRefs], alternate);
    }
    if (pair.score.mismatch) raise('different-work', pair.id, source,
      every.map(r => [...r.signal.works].sort()));
    const layerRow = layerByPair.get(pair.id);
    if (layerRow?.relation === 'different-object' && layerRow.mismatch) {
      const objectRefs = layerRow.anchors.map(anchor => {
        const reading = indexed[anchor.language].get(anchor.passage);
        const passage = reading?.passage ?? every.find(r => r.language === anchor.language)!.passage;
        return reference(anchor.language, passage, anchor.mention.span);
      });
      raise('object-mismatch', pair.id, objectRefs.length ? objectRefs : source, layerRow,
        'blocker', layerRow.mismatch.objects);
    }
    if (members.zh.length && members.fr.length) {
      const zhVoices = new Set(members.zh.map(r => r.passage.voice));
      const frVoices = new Set(members.fr.map(r => r.passage.voice));
      if (zhVoices.size !== frVoices.size || [...zhVoices].some(v => !frVoices.has(v))) {
        raise('voice-change', pair.id, source, [[...zhVoices], [...frVoices]]);
      }
    }
    for (const reading of every) {
      const {passage, language} = reading;
      for (const mention of reading.mentions) {
        if (mention.status === 'linked') continue;
        const id = [language, passage.id, mention.span.start].join(':');
        raise(mention.status === 'ambiguous' ? 'ambiguous-name' : 'unknown-scope', id,
          [reference(language, passage, mention.span)], mention, passage.required ? 'blocker' : 'attention',
          mention.candidates);
      }
      for (const [ordinal, claim] of reading.claims.entries()) {
        const kind = claimIssueKind(claim);
        if (!kind) continue;
        const id = [language, passage.id, ordinal, claimCode(claim)].join(':');
        const severity = claim.state === 'unresolved' && passage.voice === 'quotation' ? 'attention' : 'blocker';
        raise(kind, id, [reference(language, passage, claim.passage)], claim, severity,
          claim.evidence.map(e => e.id));
      }
    }
    if (!members.zh.length || !members.fr.length) continue;
    const zh = assertions(members.zh);
    const fr = assertions(members.fr);
    for (const [ours, theirs] of [[zh, fr], [fr, zh]]) {
      for (const a of ours) {
        const possible = theirs.filter(b => equivalentClaim(a.claim, b.claim));
        const id = [a.reading.language, a.reference.passage, a.claim.signal.start, claimCode(a.claim)].join(':');
        if (!possible.length) {
          raise('translation-omission', id, [a.reference, ...source.filter(s => s.language !== a.reference.language)],
            [a.claim, pair.id]);
        } else if (a.reading.language === 'zh') {
          for (const b of possible) {
            if (a.claim.polarity !== b.claim.polarity) {
              raise('polarity-change', id + ':' + b.reference.passage + ':' + b.claim.signal.start,
                [a.reference, b.reference], [a.claim, b.claim]);
            }
          }
        }
      }
    }
  }
  return [...issued.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}
