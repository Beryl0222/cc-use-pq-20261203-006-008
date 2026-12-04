
import {
  locate, type Catalogue, type Language, type Passage, type PhysicalObject, type Span,
} from '../contract/model.js';
import {aliasTokens, foldedView, lexemes, tokenize, type Token} from './tokens.js';
import type {EvidenceFact} from './claims.js';

/**
 * 实物层指称：
 * - deictic：“展柜里的那枚”“la pièce dans la vitrine”这类依展位槽位
 *   指向眼前具体物件的说法；
 * - name：实物自己的称呼（如“代用件甲”“Copie A”）。
 * 槽位当前由哪件实物占据，完全取自本册的 display 安排；换版改安排即可，
 * 同一段文字在不同版次会解析到不同实物。
 */
export interface ObjectMention {
  span: Span;
  kind: 'deictic' | 'name';
  slot: string | null;
  plural: boolean;
  candidates: string[];
  id: string | null;
  status: 'linked' | 'ambiguous' | 'unlocated';
}

interface DeicticRule {
  slot: string;
  pattern: RegExp;
}

const pluralZh = /[两二几多]/u;
const pluralFr = /\b(?:les|des|deux|trois|plusieurs|quelques)\b/u;

function matchIsPlural(language: Language, matched: string): boolean {
  return language === 'zh' ? pluralZh.test(matched) : pluralFr.test(matched);
}

// 折叠后的文本上匹配：重音、大小写与组合记号已归一。
// 位置规则排在通用槽位规则之前；同区间最长匹配在 match() 中去重时保留最具体者。
const deicticRules: Record<Language, DeicticRule[]> = {
  zh: [
    {slot: 'vitrine-left', pattern: /(?:展柜|橱窗|陈列柜|展示柜)(?:左侧|左边|左位|左)(?:的)?那(?:一)?[枚方件]/gu},
    {slot: 'vitrine-right', pattern: /(?:展柜|橱窗|陈列柜|展示柜)(?:右侧|右边|右位|右)(?:的)?那(?:一)?[枚方件]/gu},
    {slot: 'vitrine', pattern: /(?:展柜|橱窗|陈列柜|展示柜)(?:里|中|内|深处)?(?:的)?那(?:两|二|几|多)?[枚方件](?:复制件|复制品|代用件|印章|印)?/gu},
    {slot: 'vitrine', pattern: /(?:展柜|橱窗|陈列柜|展示柜)(?:里|中|内|深处)(?:的)?那(?:一)?[枚方件]/gu},
    {slot: 'vitrine', pattern: /(?:展柜|橱窗|陈列柜|展示柜)(?:里|中|内)/gu},
  ],
  fr: [
    {slot: 'vitrine-left', pattern: /\b(?:la|le|l'|cette|ce|les|des)?\s*(?:piece|sceau|copie|replique)s?[^\n。.!?]{0,30}?(?:a|à|de)\s+(?:la\s+)?gauche[^\n。.!?]{0,20}?(?:dans|de)\s+la\s+vitrine\b/gu},
    {slot: 'vitrine-right', pattern: /\b(?:la|le|l'|cette|ce|les|des)?\s*(?:piece|sceau|copie|replique)s?[^\n。.!?]{0,30}?(?:a|à|de)\s+(?:la\s+)?droite[^\n。.!?]{0,20}?(?:dans|de)\s+la\s+vitrine\b/gu},
    {slot: 'vitrine', pattern: /\b(?:(?:les|des|plusieurs|quelques)\s+)?(?:deux|trois|plusieurs|quelques)?\s*(?:pieces|sceaux|copies|replicas)\b[^\n。.!?]{0,60}?\b(?:dans|de)\s+la\s+vitrine\b/gu},
    {slot: 'vitrine', pattern: /\b(?:la|le|l'|cette|ce|celui|celle|ceux|celles)?\s*(?:piece|sceau|copie|replique|celui|celle)(?:s)?(?:\s+[a-z']+){0,3}\s+(?:dans|de)\s+la\s+vitrine\b/gu},
    {slot: 'vitrine', pattern: /\bdans\s+la\s+vitrine\b/gu},
  ],
};

interface AliasNode {
  children: Map<string, AliasNode>;
  objects: PhysicalObject[];
}

function aliasNode(): AliasNode {
  return {children: new Map(), objects: []};
}

export class ObjectFactIndex {
  private readonly facts = new Map<string, EvidenceFact[]>();

  constructor(catalogue: Catalogue) {
    const sources = new Map(catalogue.sources.map(v => [v.id, v]));
    for (const fact of catalogue.objectFacts) {
      const key = [fact.object, fact.predicate, fact.target].join(':');
      const values = this.facts.get(key) ?? [];
      values.push({
        id: fact.id,
        polarity: fact.polarity,
        source: sources.get(fact.source)!,
        quotation: fact.quotation,
      });
      this.facts.set(key, values);
    }
    for (const values of this.facts.values()) {
      values.sort((a, b) => a.id.localeCompare(b.id, 'en'));
    }
  }

  /** 人物类属性在实物层统一按“制作者/复刻者”核对，兼容作者措辞。 */
  forObject(objectId: string, predicate: string, target: string | null): EvidenceFact[] {
    if (!target) return [];
    const direct = this.facts.get([objectId, predicate, target].join(':')) ?? [];
    if (direct.length) return Array.from(direct);
    if (predicate === 'author' || predicate === 'maker') {
      const other = predicate === 'author' ? 'maker' : 'author';
      return Array.from(this.facts.get([objectId, other, target].join(':')) ?? []);
    }
    return [];
  }
}

export class ObjectIndex {
  readonly byId = new Map<string, PhysicalObject>();
  readonly facts: ObjectFactIndex;
  private readonly roots: Record<Language, AliasNode> = {zh: aliasNode(), fr: aliasNode()};

  constructor(readonly catalogue: Catalogue) {
    this.facts = new ObjectFactIndex(catalogue);
    for (const object of catalogue.objects) {
      this.byId.set(object.id, object);
      for (const language of ['zh', 'fr'] as const) {
        for (const alias of object.names[language]) this.addAlias(language, alias, object);
      }
    }
  }

  get(id: string | null): PhysicalObject | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  private addAlias(language: Language, alias: string, object: PhysicalObject): void {
    const parts = aliasTokens(alias, language);
    if (!parts.length || parts.includes('\u0000')) return;
    let at = this.roots[language];
    for (const part of parts) {
      let next = at.children.get(part);
      if (!next) {
        next = aliasNode();
        at.children.set(part, next);
      }
      at = next;
    }
    if (!at.objects.some(v => v.id === object.id)) at.objects.push(object);
  }

  private resolveSlot(section: string, slot: string, plural: boolean):
      Pick<ObjectMention, 'id' | 'candidates' | 'status'> {
    const occupants = this.catalogue.objects.filter(o =>
      o.display !== null && o.display.section === section && o.display.slot === slot);
    if (plural) {
      // “那两枚复制件”这类复数指称只在同展区的复制件/代用件中找候选，
      // 不把同展的原作物件混入。
      const displayed = this.catalogue.objects.filter(o =>
        o.display !== null && o.display.section === section && o.role === 'copy');
      const candidates = displayed.map(o => o.id).sort();
      if (candidates.length === 1) return {id: candidates[0], candidates, status: 'linked'};
      return {id: null, candidates, status: candidates.length ? 'ambiguous' : 'unlocated'};
    }
    const candidates = occupants.map(o => o.id).sort();
    if (candidates.length === 1) return {id: candidates[0], candidates, status: 'linked'};
    if (candidates.length > 1) return {id: null, candidates, status: 'ambiguous'};
    return {id: null, candidates: [], status: 'unlocated'};
  }

  private matchDeictics(passage: Passage, language: Language): ObjectMention[] {
    const view = foldedView(passage.text);
    const out: ObjectMention[] = [];
    for (const rule of deicticRules[language]) {
      for (const match of view.text.matchAll(rule.pattern)) {
        const index = match.index ?? 0;
        const length = match[0].length;
        const start = view.starts[index] ?? 0;
        const end = view.ends[Math.min(index + length - 1, view.ends.length - 1)] ?? passage.text.length;
        const plural = matchIsPlural(language, match[0]);
        const resolution = this.resolveSlot(passage.section, rule.slot, plural);
        out.push({
          span: locate(passage.text, start, end),
          kind: 'deictic',
          slot: rule.slot,
          plural,
          ...resolution,
        });
      }
    }
    return out;
  }

  private matchNames(passage: Passage, language: Language,
      tokens: readonly Token[]): ObjectMention[] {
    const sequence = lexemes(tokens, language);
    const out: ObjectMention[] = [];
    for (let left = 0; left < sequence.length;) {
      let at = this.roots[language];
      let hit: {start: number; end: number; objects: PhysicalObject[]} | undefined;
      let right = left;
      for (let end = left; end < sequence.length; end++) {
        const {token} = sequence[end];
        if (token.kind === 'break' || token.kind === 'mark') break;
        const next = at.children.get(token.value);
        if (!next) break;
        at = next;
        if (at.objects.length) {
          right = end;
          hit = {start: sequence[left].token.start, end: token.end, objects: at.objects};
        }
      }
      if (hit) {
        const candidates = hit.objects.map(o => o.id).sort();
        const unique = hit.objects.length === 1 ? hit.objects[0].id : null;
        out.push({
          span: locate(passage.text, hit.start, hit.end),
          kind: 'name',
          slot: null,
          plural: false,
          id: unique,
          candidates,
          status: unique ? 'linked' : 'ambiguous',
        });
        left = right + 1;
      } else {
        left++;
      }
    }
    return out;
  }

  match(passage: Passage, language: Language,
      tokens: readonly Token[] = tokenize(passage.text)): ObjectMention[] {
    const merged = [...this.matchDeictics(passage, language), ...this.matchNames(passage, language, tokens)];
    // 同一区间被多条规则命中时保留跨度最长（通常也最具体）的一条。
    merged.sort((a, b) =>
      (b.span.end - b.span.start) - (a.span.end - a.span.start) ||
      a.span.start - b.span.start);
    const kept: ObjectMention[] = [];
    for (const mention of merged) {
      const overlap = kept.some(k => mention.span.start < k.span.end && k.span.start < mention.span.end);
      if (!overlap) kept.push(mention);
    }
    return kept.sort((a, b) => a.span.start - b.span.start);
  }
}

export function withinObjectSpans(items: readonly ObjectMention[], span: Span): ObjectMention[] {
  return items.filter(v => v.span.start >= span.start && v.span.end <= span.end);
}
