
import {
  defaultRules, entityKinds, languages, predicates, targets,
  type AlignmentRules, type Catalogue, type Entity, type Fact, type Language,
  type Pairing, type Passage, type PhysicalObject, type ObjectFact, type Section,
  type Source,
} from './model.js';

export function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function shape(
  input: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
  label = '对象',
): Record<string, unknown> {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), label + '必须是对象');
  const item = input as Record<string, unknown>;
  for (const key of required) {
    requireValue(Object.hasOwn(item, key), label + '缺少 ' + key);
  }
  for (const key of Object.keys(item)) {
    requireValue(required.includes(key) || optional.includes(key), label + '包含未知字段 ' + key);
  }
  return item;
}

export function text(input: unknown, label: string, limit = 120): string {
  requireValue(typeof input === 'string' && input.trim().length > 0 && input.length <= limit,
    label + '长度无效');
  requireValue(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(input), label + '包含控制字符');
  for (const character of input) {
    const point = character.codePointAt(0)!;
    requireValue(point < 0xD800 || point > 0xDFFF, label + '包含未配对的 Unicode 代理项');
  }
  return input;
}

export function key(input: unknown, label: string): string {
  const id = text(input, label, 80);
  requireValue(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id), label + '编号格式无效');
  return id;
}

export function oneOf<const T extends string>(input: unknown, allowed: readonly T[], label: string): T {
  requireValue(typeof input === 'string' && (allowed as readonly string[]).includes(input), label + '取值无效');
  return input as T;
}

export function amount(input: unknown, low: number, high: number, label: string): number {
  requireValue(typeof input === 'number' && Number.isFinite(input) && input >= low && input <= high,
    label + '超出范围');
  return input;
}

export function integer(input: unknown, low: number, high: number, label: string): number {
  const n = amount(input, low, high, label);
  requireValue(Number.isSafeInteger(n), label + '须为整数');
  return n;
}

export function flag(input: unknown, label: string): boolean {
  requireValue(typeof input === 'boolean', label + '须为布尔值');
  return input;
}

export function entries<T>(
  input: unknown,
  label: string,
  low: number,
  high: number,
  read: (v: unknown, index: number) => T,
): T[] {
  requireValue(Array.isArray(input) && input.length >= low && input.length <= high, label + '数量无效');
  return input.map(read);
}

export function unique<T>(values: T[], identity: (item: T) => string, label: string): T[] {
  const seen = new Set<string>();
  for (const entry of values) {
    const id = identity(entry);
    requireValue(!seen.has(id), label + '重复：' + id);
    seen.add(id);
  }
  return values;
}

const idList = (values: unknown, label: string, high: number) =>
  unique(entries(values, label, 0, high, value => key(value, label)), value => value, label);

function readSource(input: unknown): Source {
  const d = shape(input, ['id', 'title', 'edition'], [], '来源');
  return {
    id: key(d.id, '来源'),
    title: text(d.title, '来源标题'),
    edition: integer(d.edition, 1, 1_000_000, '来源版次'),
  };
}

function readSection(input: unknown): Section {
  const d = shape(input, ['id', 'label'], [], '展区');
  return {
    id: key(d.id, '展区'),
    label: text(d.label, '展区名'),
  };
}

function readEntity(input: unknown, sections: Set<string>): Entity {
  const d = shape(input, ['id', 'kind', 'names', 'sections'], [], '名录条目');
  const names = shape(d.names, languages, [], '别名');
  const alias = (lang: Language) => unique(
    entries(names[lang], '别名', 1, 24, item => text(item, '原始别名', 90)),
    value => value.normalize('NFKC').toLowerCase(), '别名',
  );
  const scope = idList(d.sections, '名录适用展区', 40);
  requireValue(scope.every(id => sections.has(id)), '名录条目引用了未知展区');
  return {
    id: key(d.id, '名录条目'),
    kind: oneOf(d.kind, entityKinds, '名录类别'),
    names: {zh: alias('zh'), fr: alias('fr')},
    sections: scope,
  };
}

function readFact(input: unknown, entities: Map<string, Entity>, sources: Set<string>): Fact {
  const d = shape(input, ['id', 'work', 'predicate', 'target', 'polarity', 'source', 'quotation'], [], '事实');
  const work = key(d.work, '事实作品');
  const predicate = oneOf(d.predicate, predicates, '事实属性');
  const target = key(d.target, '事实值');
  const source = key(d.source, '事实来源');
  requireValue(entities.get(work)?.kind === 'work', '事实须关联作品');
  requireValue(entities.get(target)?.kind === targets[predicate], '属性值类别不符');
  requireValue(sources.has(source), '事实来源未登记');
  return {
    id: key(d.id, '事实'),
    work,
    predicate,
    target,
    source,
    polarity: oneOf(d.polarity, ['asserted', 'denied'], '事实极性'),
    quotation: text(d.quotation, '事实引文', 1500),
  };
}

function readObjectNames(input: unknown): Record<Language, string[]> {
  const names = shape(input, languages, [], '实物称呼');
  const alias = (lang: Language) => unique(
    entries(names[lang], '实物别名', 0, 24, item => text(item, '实物别名', 90)),
    value => value.normalize('NFKC').toLowerCase(), '实物别名',
  );
  return {zh: alias('zh'), fr: alias('fr')};
}

function readObject(input: unknown, entities: Map<string, Entity>, sections: Set<string>,
  sources: Set<string>): PhysicalObject {
  const d = shape(input, ['id', 'role', 'work', 'names', 'display', 'evidence'], [], '实物条目');
  const work = key(d.work, '实物所属作品');
  requireValue(entities.get(work)?.kind === 'work', '实物须关联已登记作品');
  const role = oneOf(d.role, ['original', 'copy'], '实物角色');
  let display: PhysicalObject['display'] = null;
  if (d.display !== null) {
    const placement = shape(d.display, ['section', 'slot'], [], '展陈位置');
    const section = key(placement.section, '展位展区');
    requireValue(sections.has(section), '实物展位引用了未知展区');
    display = {section, slot: key(placement.slot, '展位槽位')};
  }
  let evidence: PhysicalObject['evidence'] = null;
  if (d.evidence !== null) {
    const proof = shape(d.evidence, ['source', 'quotation'], [], '关系证据');
    const source = key(proof.source, '借展来源');
    requireValue(sources.has(source), '实物关系来源未登记');
    evidence = {source, quotation: text(proof.quotation, '关系引文', 1500)};
  }
  return {
    id: key(d.id, '实物条目'),
    role,
    work,
    names: readObjectNames(d.names),
    display,
    evidence,
  };
}

function readObjectFact(input: unknown, objects: Map<string, PhysicalObject>,
  entities: Map<string, Entity>, sources: Set<string>): ObjectFact {
  const d = shape(input, ['id', 'object', 'predicate', 'target', 'polarity', 'source', 'quotation'], [], '实物事实');
  const object = key(d.object, '实物事实对象');
  requireValue(objects.has(object), '实物事实须关联已登记实物');
  const predicate = oneOf(d.predicate, predicates, '实物属性');
  const target = key(d.target, '实物属性值');
  const source = key(d.source, '实物事实来源');
  requireValue(entities.get(target)?.kind === targets[predicate], '实物属性值类别不符');
  requireValue(sources.has(source), '实物事实来源未登记');
  return {
    id: key(d.id, '实物事实'),
    object,
    predicate,
    target,
    polarity: oneOf(d.polarity, ['asserted', 'denied'], '实物事实极性'),
    source,
    quotation: text(d.quotation, '实物事实引文', 1500),
  };
}

function readPassages(input: unknown, sections: Set<string>): Passage[] {
  let previous: string | undefined;
  const closed = new Set<string>();
  return unique(entries(input, '讲述分段', 1, 1400, item => {
    const d = shape(item, ['id', 'section', 'text', 'voice', 'required'], [], '讲述段');
    const section = key(d.section, '讲述展区');
    requireValue(sections.has(section), '讲述使用未知展区');
    if (previous !== section) {
      if (previous) closed.add(previous);
      requireValue(!closed.has(section), '同一展区的讲述分段须连续');
      previous = section;
    }
    return {
      id: key(d.id, '讲述段'),
      section,
      text: text(d.text, '讲述内容', 6000),
      voice: oneOf(d.voice, ['catalogue', 'quotation'], '讲述口径'),
      required: flag(d.required, '必收状态'),
    };
  }), p => p.id, '讲述段');
}

export function readCatalogue(input: unknown): Catalogue {
  const d = shape(input,
    ['book', 'revision', 'sources', 'entities', 'facts', 'sections', 'passages'],
    ['objects', 'objectFacts'], '册');
  const sources = unique(entries(d.sources, '来源', 1, 450, readSource), s => s.id, '来源');
  const sections = unique(entries(d.sections, '展区', 1, 40, readSection), s => s.id, '展区');
  const scope = new Set(sections.map(s => s.id));
  const entities = unique(entries(d.entities, '名录条目', 1, 900, item => readEntity(item, scope)),
    item => item.id, '名录条目');
  const entityMap = new Map(entities.map(v => [v.id, v]));
  const sourceSet = new Set(sources.map(s => s.id));
  const facts = unique(entries(d.facts, '事实', 0, 4500, item => readFact(item, entityMap, sourceSet)),
    item => item.id, '事实');
  const objects = unique(entries(d.objects ?? [], '实物条目', 0, 900,
    item => readObject(item, entityMap, scope, sourceSet)), item => item.id, '实物条目');
  const objectMap = new Map(objects.map(v => [v.id, v]));
  const objectFacts = unique(entries(d.objectFacts ?? [], '实物事实', 0, 4500,
    item => readObjectFact(item, objectMap, entityMap, sourceSet)), item => item.id, '实物事实');
  const passages = shape(d.passages, languages, [], '讲述语言');
  return {
    book: key(d.book, '册编号'),
    revision: integer(d.revision, 1, Number.MAX_SAFE_INTEGER, '册版次'),
    sources,
    entities,
    facts,
    objects,
    objectFacts,
    sections,
    passages: {zh: readPassages(passages.zh, scope), fr: readPassages(passages.fr, scope)},
  };
}

function readPairing(input: unknown): Pairing {
  const d = shape(input, languages, [], '固定配对');
  const zh = idList(d.zh, '中文固定段', 2);
  const fr = idList(d.fr, '法文固定段', 2);
  requireValue(zh.length > 0 && fr.length > 0 && zh.length + fr.length <= 3, '固定配对只能一对一或一对二');
  return {zh, fr};
}

export function readRules(raw: unknown = {}): AlignmentRules {
  const d = shape(raw, [], Object.keys(defaultRules), '对照选项');
  return {
    gapCost: amount(d.gapCost ?? defaultRules.gapCost, .1, 100, '缺段代价'),
    mergeCost: amount(d.mergeCost ?? defaultRules.mergeCost, 0, 100, '合段代价'),
    ambiguity: amount(d.ambiguity ?? defaultRules.ambiguity, 0, 100, '候选差距'),
    maximumCells: integer(d.maximumCells ?? defaultRules.maximumCells, 4, 400_000, '对照工作区上限'),
    pins: entries(d.pins ?? [], '固定配对', 0, 1000, readPairing),
  };
}
