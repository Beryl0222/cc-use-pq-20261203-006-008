
export type Language = 'zh' | 'fr';
export type EntityKind = 'work' | 'person' | 'material' | 'form';
export type Predicate = 'author' | 'maker' | 'material' | 'form';
export type Voice = 'catalogue' | 'quotation';
export type Polarity = 'asserted' | 'denied' | 'uncertain';
export type ObjectRole = 'original' | 'copy';
export type ClaimLayer = 'work' | 'object' | 'undetermined';

export const languages: readonly Language[] = ['zh', 'fr'];
export const entityKinds: readonly EntityKind[] = ['work', 'person', 'material', 'form'];
export const predicates: readonly Predicate[] = ['author', 'maker', 'material', 'form'];

export const targets: Readonly<Record<Predicate, EntityKind>> = {
  author: 'person',
  maker: 'person',
  material: 'material',
  form: 'form',
};

export interface Source {
  id: string;
  title: string;
  edition: number;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  names: Record<Language, string[]>;
  sections: string[];
}

export interface Fact {
  id: string;
  work: string;
  predicate: Predicate;
  target: string;
  polarity: 'asserted' | 'denied';
  source: string;
  quotation: string;
}

export interface ObjectDisplay {
  section: string;
  slot: string;
}

export interface RelationEvidence {
  source: string;
  quotation: string;
}

/**
 * 本次借展中实际出现的实物：role='original' 是作品原作物件，
 * role='copy' 是为观察/展陈制作的复制件或代用件。
 * work 指向抽象作品；display 是当前临展的展位槽位，换样只改这里。
 */
export interface PhysicalObject {
  id: string;
  role: ObjectRole;
  work: string;
  names: Record<Language, string[]>;
  display: ObjectDisplay | null;
  evidence: RelationEvidence | null;
}

/** 实物层属性：材料、复刻/制作者、形制等，只对具体物件负责。 */
export interface ObjectFact {
  id: string;
  object: string;
  predicate: Predicate;
  target: string;
  polarity: 'asserted' | 'denied';
  source: string;
  quotation: string;
}

export interface Section {
  id: string;
  label: string;
}

export interface Passage {
  id: string;
  section: string;
  text: string;
  voice: Voice;
  required: boolean;
}

export interface Catalogue {
  book: string;
  revision: number;
  sources: Source[];
  entities: Entity[];
  facts: Fact[];
  objects: PhysicalObject[];
  objectFacts: ObjectFact[];
  sections: Section[];
  passages: Record<Language, Passage[]>;
}

export interface Pairing {
  zh: string[];
  fr: string[];
}

export interface AlignmentRules {
  gapCost: number;
  mergeCost: number;
  ambiguity: number;
  maximumCells: number;
  pins: Pairing[];
}

export const defaultRules: Readonly<AlignmentRules> = {
  gapCost: 2.2,
  mergeCost: 1.5,
  ambiguity: 0.65,
  maximumCells: 40_000,
  pins: [],
};

export interface Span {
  start: number;
  end: number;
  quote: string;
}

export function locate(text: string, start: number, end: number): Span {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
      end > text.length || start >= end) {
    throw new RangeError('无效原文区间');
  }
  return {start, end, quote: text.slice(start, end)};
}

export function usableSpan(text: string, span: Span): boolean {
  const {start, end, quote} = span;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= 0 && end > start && end <= text.length && text.slice(start, end) === quote;
}
