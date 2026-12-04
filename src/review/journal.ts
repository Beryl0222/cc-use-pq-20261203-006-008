
import {checksum, hash} from '../contract/canonical.js';
import {entries, integer, key, oneOf, requireValue, shape, text, unique} from '../contract/read.js';
import type {Edition} from './edition.js';
import type {Issue} from './issues.js';

export type Disposition = 'accept' | 'hold' | 'withdraw';
export interface Decision {
  issue: string;
  evidence: string;
  action: Disposition;
  reviewer: string;
  reason: string;
}

export interface ReviewEvent extends Decision {
  sequence: number;
  sourceHash: string;
  previous: string | null;
  digest: string;
}

export interface Journal {
  book: string;
  events: ReviewEvent[];
}

type EventPayload = Omit<ReviewEvent, 'digest'>;

const actions = ['accept', 'hold', 'withdraw'] as const;

function fields(d: Record<string, unknown>): Decision {
  return {
    issue: key(d.issue, '复核项'),
    evidence: checksum(d.evidence),
    action: oneOf(d.action, actions, '复核动作'),
    reviewer: key(d.reviewer, '复核员'),
    reason: text(d.reason, '理由', 1000),
  };
}

export function readDecisions(value: unknown): Decision[] {
  return unique(entries(value, '复核动作', 1, 500, v =>
    fields(shape(v, ['issue', 'evidence', 'action', 'reviewer', 'reason'], [], '复核动作'))),
  v => v.issue, '同一批复核项');
}

function readEvent(input: unknown): ReviewEvent {
  const d = shape(input, ['issue', 'evidence', 'action', 'reviewer', 'reason', 'sequence', 'sourceHash', 'previous', 'digest']);
  return {
    ...fields(d),
    sequence: integer(d.sequence, 1, Number.MAX_SAFE_INTEGER, '日志序号'),
    sourceHash: checksum(d.sourceHash),
    previous: d.previous === null ? null : checksum(d.previous),
    digest: checksum(d.digest),
  };
}

function payload(event: ReviewEvent): EventPayload {
  const {digest: _digest, ...body} = event;
  return body;
}

export function readJournal(input: unknown): Journal {
  const d = shape(input, ['book', 'events'], [], '复核记录');
  const book = key(d.book, '记录所属的册');
  const events = entries(d.events, '复核日志', 0, 100_000, readEvent);
  let previous: string | null = null;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    requireValue(event.sequence === i + 1 && event.previous === previous &&
      hash({book, event: payload(event)}) === event.digest, '复核链摘要或顺序错误');
    previous = event.digest;
  }
  return {book, events};
}

export function head(journal: Journal): string | null {
  return journal.events.at(-1)?.digest ?? null;
}

export function emptyJournal(book: string): Journal {
  return {book, events: []};
}

interface Resolution {
  id: string;
  issue: Issue;
  state: 'open' | 'accepted' | 'held' | 'stale';
  decision: ReviewEvent | null;
}

export function resolutions(edition: Edition, journal: Journal): Resolution[] {
  requireValue(journal.book === edition.catalogue.book, '复核记录属于另一册');
  const latest = new Map(journal.events.map(event => [event.issue, event]));
  return edition.issues.map(issue => {
    const decision = latest.get(issue.id) ?? null;
    let state: Resolution['state'] = 'open';
    if (decision) {
      if (decision.evidence !== issue.evidence) state = 'stale';
      else if (decision.action === 'accept') state = 'accepted';
      else if (decision.action === 'hold') state = 'held';
    }
    return {id: issue.id, issue, decision, state};
  });
}

function usable(row: Resolution, edit: Decision): void {
  requireValue(edit.evidence === row.issue.evidence, '复核材料已经变化：' + edit.issue);
  if (edit.action === 'withdraw') {
    requireValue(row.state === 'accepted' || row.state === 'held', '目前没有可撤回的复核项：' + edit.issue);
  }
  if (edit.action === 'accept') {
    requireValue(!(['missing', 'different-work', 'opposed-fact', 'polarity-change',
      'object-mismatch', 'object-opposed-fact'] as const)
      .some(kind => kind === row.issue.issue), '需修订原稿后重新分析：' + row.issue.issue);
  }
}

export function record(edition: Edition, journal: Journal, raw: unknown, expectedHead: string | null): Journal {
  const verified = readJournal(journal);
  requireValue(expectedHead === head(verified), '复核记录已更新，请刷新后重试');
  const decisions = readDecisions(raw);
  const issues = new Map(resolutions(edition, verified).map(r => [r.id, r]));
  const next = [...verified.events];
  let previous = head(verified);
  for (const decision of decisions) {
    const row = issues.get(decision.issue);
    requireValue(row, '当前版本没有该复核项：' + decision.issue);
    usable(row, decision);
    if (row.decision?.evidence === decision.evidence && row.decision.action === decision.action &&
        row.decision.reviewer === decision.reviewer && row.decision.reason === decision.reason) continue;
    const body: EventPayload = {
      ...decision,
      sequence: next.length + 1,
      sourceHash: edition.sourceHash,
      previous,
    };
    const digest = hash({book: verified.book, event: body});
    next.push({...body, digest});
    previous = digest;
  }
  return {book: verified.book, events: next};
}

export function reviewActivity(edition: Edition, journal: Journal) {
  const states = resolutions(edition, journal);
  const current = new Set(states.map(row => row.id));
  const counts: Record<Resolution['state'], number> = {open: 0, accepted: 0, held: 0, stale: 0};
  for (const state of states) counts[state.state]++;
  return {
    head: head(journal),
    states,
    counts,
    pastOnly: journal.events.filter(event => !current.has(event.issue)),
  };
}
