
import {
  type Catalogue, type Language, type ObjectDisplay, type RelationEvidence, type Span,
} from '../contract/model.js';
import {corroborate, attributeGroup, type Claim} from '../linguistics/claims.js';
import type {ReadBook, Reading} from '../linguistics/analyse.js';
import type {ObjectMention} from '../linguistics/objects.js';
import type {SegmentPair} from '../matching/align.js';

export interface LayerConcern {
  issue: string;
  disposition: string;
  id: string;
}

export interface LayerStatement {
  language: Language;
  passage: string;
  section: string;
  span: Span;
  quote: string;
  pair: string;
  paired: string[];
  pairState: SegmentPair['state'];
  claim: Claim;
  concerns: LayerConcern[];
}

export interface ObjectRefView {
  language: Language;
  passage: string;
  span: Span;
  kind: ObjectMention['kind'];
  slot: string | null;
  plural: boolean;
  object: string | null;
  candidates: string[];
  status: ObjectMention['status'];
}

export interface CopyLayerBucket {
  object: string;
  role: 'copy';
  work: string;
  names: Record<Language, string[]>;
  display: ObjectDisplay | null;
  relationEvidence: RelationEvidence | null;
  statements: LayerStatement[];
  refs: ObjectRefView[];
}

export interface WorkLayerIndex {
  work: string;
  originalObjects: string[];
  original: LayerStatement[];
  copies: CopyLayerBucket[];
  undetermined: LayerStatement[];
  references: ObjectRefView[];
}

export interface PairAnchor {
  language: Language;
  passage: string;
  mention: ObjectMention;
}

export interface PairLayerRow {
  pairId: string;
  section: string;
  relation: 'same-object' | 'different-object' | 'anchor-unresolved' | 'work-only';
  anchors: PairAnchor[];
  mismatch: {objects: string[]; works: string[]} | null;
  propagated: {passage: string; claim: Claim; object: string}[];
}

function readingIndex(readings: ReadBook): Map<string, Reading> {
  const index = new Map<string, Reading>();
  for (const language of ['zh', 'fr'] as const) {
    for (const reading of readings[language]) index.set(language + ':' + reading.passage.id, reading);
  }
  return index;
}

/**
 * 配对层面的实物层 reconcile：
 * 1. 收集两侧依槽位/名称定位到的具体实物锚点；
 * 2. 两侧锚点是不同实物时给出 different-object（即使题名完全相同）；
 * 3. 只有一侧有实物锚点时，把同配对中、同作品且属性与目标一致的题名说法
 *    继承到该实物上（法语馆方把原作标题用作所有展陈物标题时的关键路径），
 *    并改用实物记录重新核对证据。重复执行幂等。
 */
export function reconcilePairLayers(readings: ReadBook, pairs: readonly SegmentPair[]): PairLayerRow[] {
  const index = readingIndex(readings);
  const rows: PairLayerRow[] = [];
  for (const pair of pairs) {
    const members: Reading[] = [
      ...pair.zh.map(id => index.get('zh:' + id)!),
      ...pair.fr.map(id => index.get('fr:' + id)!),
    ].filter(Boolean);
    const anchors: PairAnchor[] = [];
    for (const reading of members) {
      for (const mention of reading.objectMentions) {
        if (mention.status === 'linked' && mention.id) {
          anchors.push({language: reading.language, passage: reading.passage.id, mention});
        }
      }
    }
    const linkedObjects = [...new Set(anchors.map(a => a.mention.id!))].sort();
    const unresolved = members.some(r => r.objectMentions.some(m => m.status !== 'linked'));
    const row: PairLayerRow = {
      pairId: pair.id,
      section: pair.section,
      relation: linkedObjects.length > 1
        ? 'different-object'
        : linkedObjects.length === 1
          ? 'same-object'
          : unresolved ? 'anchor-unresolved' : 'work-only',
      anchors,
      mismatch: null,
      propagated: [],
    };
    if (row.relation === 'different-object') {
      const works = [...new Set(linkedObjects.map(id => readings.objects.get(id)?.work ?? ''))].filter(Boolean).sort();
      row.mismatch = {objects: linkedObjects, works};
    }
    if (linkedObjects.length === 1) {
      const objectId = linkedObjects[0];
      const objectWork = readings.objects.get(objectId)?.work ?? null;
      const anchorClaims = members.flatMap(r =>
        r.claims.filter(c => c.layer === 'object' && c.object === objectId));
      for (const reading of members) {
        for (const claim of reading.claims) {
          if (claim.layer !== 'work' || claim.work !== objectWork || claim.target === null) continue;
          const matched = anchorClaims.find(a =>
            a.target === claim.target &&
            a.polarity === claim.polarity &&
            attributeGroup(a.predicate) === attributeGroup(claim.predicate));
          if (!matched) continue;
          claim.layer = 'object';
          claim.object = objectId;
          claim.objectCandidates = [objectId];
          claim.objectStatus = 'linked';
          claim.layerSource = 'pair-anchor';
          claim.objectEvidence = readings.objects.facts.forObject(objectId, claim.predicate, claim.target);
          claim.evidence = claim.objectEvidence;
          claim.state = corroborate(reading.passage, claim.polarity, claim.evidence);
          row.propagated.push({passage: reading.passage.id, claim, object: objectId});
        }
      }
    }
    rows.push(row);
  }
  return rows;
}

export interface AccountLike {
  language: Language;
  passage: string;
  section: string;
  evidence: Span;
  quote?: string;
  pair: string;
  paired: string[];
  pairState: SegmentPair['state'];
  claim: Claim;
  concerns: LayerConcern[];
}

export function toLayerStatement(account: AccountLike): LayerStatement {
  return {
    language: account.language,
    passage: account.passage,
    section: account.section,
    span: account.evidence,
    quote: account.quote ?? account.evidence.quote,
    pair: account.pair,
    paired: account.paired,
    pairState: account.pairState,
    claim: account.claim,
    concerns: account.concerns,
  };
}

/** 把某作品名下的说法按 原作层 / 具体复制件 / 未确定 分桶。 */
export function groupWorkLayers(
  catalogue: Catalogue,
  workId: string,
  accounts: readonly AccountLike[],
  references: readonly ObjectRefView[] = [],
): WorkLayerIndex {
  const objects = catalogue.objects.filter(o => o.work === workId);
  const originalObjects = objects.filter(o => o.role === 'original').map(o => o.id).sort();
  const copyBuckets = new Map<string, CopyLayerBucket>();
  const original: LayerStatement[] = [];
  const undetermined: LayerStatement[] = [];

  const bucketFor = (objectId: string): CopyLayerBucket => {
    let bucket = copyBuckets.get(objectId);
    if (!bucket) {
      const object = catalogue.objects.find(o => o.id === objectId)!;
      bucket = {
        object: object.id,
        role: 'copy',
        work: object.work,
        names: object.names,
        display: object.display,
        relationEvidence: object.evidence,
        statements: [],
        refs: references.filter(r => r.object === objectId),
      };
      copyBuckets.set(objectId, bucket);
    }
    return bucket;
  };

  for (const account of accounts) {
    const statement = toLayerStatement(account);
    const claim = account.claim;
    if (claim.layer === 'object' && claim.object) {
      const object = catalogue.objects.find(o => o.id === claim.object);
      if (object?.role === 'original') {
        original.push(statement);
        if (!originalObjects.includes(object.id)) originalObjects.push(object.id);
      } else if (object) {
        bucketFor(object.id).statements.push(statement);
      } else {
        undetermined.push(statement);
      }
    } else if (claim.layer === 'undetermined') {
      undetermined.push(statement);
    } else {
      // 题名/作者等作品层说法，以及未能挂到具体实物的默认作品说法，归入原作（作品身份）层。
      original.push(statement);
    }
  }

  const refsForWork = references.filter(ref => {
    if (ref.object) return catalogue.objects.find(o => o.id === ref.object)?.work === workId;
    return ref.candidates.some(id => catalogue.objects.find(o => o.id === id)?.work === workId);
  });

  return {
    work: workId,
    originalObjects: [...new Set(originalObjects)].sort(),
    original: original.sort(compareStatements),
    copies: [...copyBuckets.values()].map(bucket => ({
      ...bucket,
      statements: bucket.statements.sort(compareStatements),
      refs: [...bucket.refs, ...refsForWork.filter(r =>
        r.status !== 'linked' || r.object !== bucket.object)].filter((r, i, arr) =>
        arr.findIndex(x => x.language === r.language && x.passage === r.passage &&
          x.span.start === r.span.start && x.span.end === r.span.end) === i),
    })).sort((a, b) => a.object.localeCompare(b.object, 'en')),
    undetermined: undetermined.sort(compareStatements),
    references: refsForWork.sort((a, b) =>
      a.language.localeCompare(b.language) || a.passage.localeCompare(b.passage) || a.span.start - b.span.start),
  };
}

function compareStatements(a: LayerStatement, b: LayerStatement): number {
  return a.language.localeCompare(b.language) || a.passage.localeCompare(b.passage) ||
    a.span.start - b.span.start;
}
