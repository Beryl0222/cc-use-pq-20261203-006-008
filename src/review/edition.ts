
import {hash} from '../contract/canonical.js';
import {languages, type AlignmentRules, type Catalogue, type Language, type Passage} from '../contract/model.js';
import {requireValue} from '../contract/read.js';
import {readBook, type ReadBook} from '../linguistics/analyse.js';
import {align, type SegmentPair} from '../matching/align.js';
import {inspect, type Issue} from './issues.js';

export interface Edition {
  catalogue: Catalogue;
  rules: AlignmentRules;
  sourceHash: string;
  reportHash: string;
  readings: ReadBook;
  pairs: SegmentPair[];
  issues: Issue[];
}

export function edition(catalogue: Catalogue, rules: AlignmentRules): Edition {
  const sourceHash = hash({catalogue, rules});
  const readings = readBook(catalogue);
  const pairs = align(catalogue, readings, rules);
  const issues = inspect(readings, pairs);
  const reportHash = hash({sourceHash, pairs, issues});
  return {catalogue, rules, sourceHash, reportHash, readings, pairs, issues};
}

type State = 'unchanged' | 'modified' | 'added' | 'removed';

interface Changes {
  passages: {language: Language; id: string; state: State; oldSection: string | null; section: string | null}[];
  issues: {id: string; state: State; oldEvidence: string | null; evidence: string | null}[];
  sectionStates: {section: string; state: State; affectedPairs: string[]}[];
}

function itemState(old: unknown, current: unknown): State {
  if (old === undefined) return 'added';
  if (current === undefined) return 'removed';
  return hash(old) === hash(current) ? 'unchanged' : 'modified';
}

function keys<T>(old: Map<string, T>, current: Map<string, T>): string[] {
  return [...new Set([...old.keys(), ...current.keys()])].sort();
}

function index<T extends {id: string}>(items: readonly T[]): Map<string, T> {
  return new Map(items.map(item => [item.id, item]));
}

export function compareEditions(before: Edition, after: Edition): Changes {
  requireValue(before.catalogue.book === after.catalogue.book, '只能比较同一册的两个版本');
  requireValue(before.catalogue.revision < after.catalogue.revision, '新版版次必须递增');
  const passages: Changes['passages'] = [];
  for (const language of languages) {
    const old = index<Passage>(before.catalogue.passages[language]);
    const current = index<Passage>(after.catalogue.passages[language]);
    for (const id of keys(old, current)) {
      const a = old.get(id);
      const b = current.get(id);
      passages.push({language, id, state: itemState(a, b), oldSection: a?.section ?? null, section: b?.section ?? null});
    }
  }
  const oldIssues = index(before.issues);
  const newIssues = index(after.issues);
  const issues: Changes['issues'] = keys(oldIssues, newIssues).map(id => {
    const a = oldIssues.get(id);
    const b = newIssues.get(id);
    return {id, state: itemState(a, b), oldEvidence: a?.evidence ?? null, evidence: b?.evidence ?? null};
  });
  const aSections = index(before.catalogue.sections);
  const bSections = index(after.catalogue.sections);
  const oldPairs = index(before.pairs);
  const newPairs = index(after.pairs);
  const sectionStates: Changes['sectionStates'] = [];
  for (const section of keys(aSections, bSections)) {
    let state = itemState(aSections.get(section), bSections.get(section));
    const affectedPairs = keys(oldPairs, newPairs).filter(id => {
      const a = oldPairs.get(id);
      const b = newPairs.get(id);
      return (a?.section === section || b?.section === section) && itemState(a, b) !== 'unchanged';
    });
    if (state === 'unchanged' &&
        (affectedPairs.length ||
          passages.some(p => (p.section === section || p.oldSection === section) && p.state !== 'unchanged') ||
          issues.some(i => (oldIssues.get(i.id)?.section === section || newIssues.get(i.id)?.section === section) &&
            i.state !== 'unchanged'))) {
      state = 'modified';
    }
    sectionStates.push({section, state, affectedPairs});
  }
  return {passages, issues, sectionStates};
}
