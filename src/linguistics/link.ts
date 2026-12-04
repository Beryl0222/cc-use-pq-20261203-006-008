
import {locate, type Entity, type EntityKind, type Language, type Passage, type Span} from '../contract/model.js';
import {aliasTokens, fold, lexemes, tokenize, type Token} from './tokens.js';

interface Node {
  children: Map<string, Node>;
  entities: Entity[];
}

export interface Mention {
  span: Span;
  candidates: string[];
  id: string | null;
  kind: EntityKind | null;
  status: 'linked' | 'ambiguous' | 'out-of-section';
}

interface Hit {
  start: number;
  end: number;
  entities: Entity[];
}

function node(): Node {
  return {children: new Map(), entities: []};
}

function titled(text: string, start: number, end: number): boolean {
  const opening = text.slice(Math.max(0, start - 3), start).trimEnd();
  const closing = text.slice(end, end + 3).trimStart();
  return /[《«“]$/u.test(opening) && /^[》»”]/u.test(closing);
}

function decision(text: string, section: string, hit: Hit): Mention {
  const active = hit.entities.filter(e => !e.sections.length || e.sections.includes(section));
  const works = active.filter(e => e.kind === 'work');
  const candidates = titled(text, hit.start, hit.end) && works.length ? works : active;
  const entity = candidates.length === 1 ? candidates[0] : null;
  const alternatives = (candidates.length ? candidates : hit.entities).map(e => e.id).sort();
  return {
    span: locate(text, hit.start, hit.end),
    candidates: alternatives,
    id: entity?.id ?? null,
    kind: entity?.kind ?? null,
    status: entity ? 'linked' : active.length ? 'ambiguous' : 'out-of-section',
  };
}

export class AliasIndex {
  readonly roots: Record<Language, Node> = {zh: node(), fr: node()};

  constructor(entities: readonly Entity[]) {
    for (const entity of entities) {
      for (const language of ['zh', 'fr'] as const) {
        for (const alias of entity.names[language]) {
          this.add(language, alias, entity);
        }
      }
    }
  }

  private add(language: Language, alias: string, entity: Entity): void {
    const parts = aliasTokens(alias, language);
    if (!parts.length || parts.includes('\u0000')) {
      throw new Error('别名跨越语义分隔或无可匹配词：' + alias);
    }
    let at = this.roots[language];
    for (const part of parts) {
      let following = at.children.get(part);
      if (!following) {
        following = node();
        at.children.set(part, following);
      }
      at = following;
    }
    if (!at.entities.some(e => e.id === entity.id)) at.entities.push(entity);
  }

  match(passage: Passage, language: Language, tokens = tokenize(passage.text)): Mention[] {
    const sequence = lexemes(tokens, language);
    const result: Mention[] = [];
    for (let left = 0; left < sequence.length;) {
      let at = this.roots[language];
      let hit: Hit | undefined;
      let right = left;
      for (let end = left; end < sequence.length; end++) {
        const {token} = sequence[end];
        if (token.kind === 'break' || token.kind === 'mark') break;
        const next = at.children.get(token.value);
        if (!next) break;
        at = next;
        if (at.entities.length) {
          right = end;
          hit = {start: sequence[left].token.start, end: token.end, entities: at.entities};
        }
      }
      if (hit) {
        result.push(decision(passage.text, passage.section, hit));
        left = right + 1;
      } else {
        left++;
      }
    }
    return result;
  }
}

export interface Signal {
  ids: Set<string>;
  works: Set<string>;
  topics: Set<string>;
  numbers: Set<string>;
  wordCount: number;
  objects: Set<string>;
}

export function resolvedMentions(items: readonly Mention[], kind?: EntityKind): Set<string> {
  const out = new Set<string>();
  for (const item of items) {
    if (item.id && (!kind || item.kind === kind)) out.add(item.id);
  }
  return out;
}

export function compatibleLength(tokens: readonly Token[], language: Language): number {
  let count = 0;
  for (const t of tokens) {
    if (t.kind === 'han') count += .66;
    if (t.kind === 'word' && language === 'fr') count += Math.max(.45, Math.min(1.8, fold(t.value).length / 5));
    if (t.kind === 'word' && language === 'zh') count += 1;
    if (t.kind === 'number') count += 1;
  }
  return Math.max(1, count);
}
