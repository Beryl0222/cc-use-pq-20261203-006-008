
import {locate, type Language, type Span} from '../contract/model.js';

export interface Token extends Span {
  value: string;
  kind: 'han' | 'word' | 'number' | 'break' | 'mark';
}

const patterns = /\p{Script=Han}|\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{M}]+|\S|\r?\n/gu;
const sentenceEnds = /^[。！？!?;；.\n\r]$/u;

export function fold(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
}

export interface FoldedView {
  text: string;
  starts: number[];
  ends: number[];
}

/**
 * 把原文按“基础字符 + 组合记号”的字素簇折叠为匹配用文本，
 * 同时记录每个折叠字符对应的原文半开区间，保证偏移回查仍是 UTF-16。
 */
export function foldedView(text: string, offset = 0): FoldedView {
  let value = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (const part of text.matchAll(/(?:[^\p{M}]\p{M}*|\p{M}+)/gu)) {
    const normalized = fold(part[0]);
    value += normalized;
    for (let i = 0; i < normalized.length; i++) {
      starts.push(offset + part.index);
      ends.push(offset + part.index + part[0].length);
    }
  }
  return {text: value, starts, ends};
}

function tokenKind(value: string): Token['kind'] {
  if (sentenceEnds.test(value) || value === '\r\n') return 'break';
  if (/^\p{Script=Han}$/u.test(value)) return 'han';
  if (/^\p{N}/u.test(value)) return 'number';
  if (/^\p{L}/u.test(value)) return 'word';
  return /^[，,、:：]$/u.test(value) ? 'break' : 'mark';
}

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const match of text.matchAll(patterns)) {
    const quote = match[0];
    if (quote.trim() === '' && !quote.includes('\n')) continue;
    const where = locate(text, match.index, match.index + quote.length);
    out.push({...where, kind: tokenKind(quote), value: fold(quote)});
  }
  return out;
}

const isFrenchJoin = (quote: string) => /^[’'\-‑]$/u.test(quote);

export function aliasTokens(text: string, language: Language): string[] {
  const result: string[] = [];
  for (const item of tokenize(text)) {
    if (language === 'fr' && isFrenchJoin(item.quote)) continue;
    if (item.kind === 'break') result.push('\u0000');
    else if (item.kind === 'mark') {
      result.push('\u0000');
    } else result.push(item.value);
  }
  return result;
}

export interface Lexeme {
  token: Token;
  index: number;
}

export function lexemes(tokens: readonly Token[], language: Language): Lexeme[] {
  const out: Lexeme[] = [];
  for (const [index, token] of tokens.entries()) {
    if (language === 'fr' && isFrenchJoin(token.quote)) continue;
    out.push({token, index});
  }
  return out;
}

export interface Clause {
  span: Span;
  first: number;
  last: number;
}

export function clauses(text: string, tokens: readonly Token[]): Clause[] {
  const out: Clause[] = [];
  let start = -1;
  for (let i = 0; i <= tokens.length; i++) {
    const token = tokens[i];
    if (token ? token.kind === 'break' : true) {
      if (start !== -1 && i > start) {
        out.push({
          span: locate(text, tokens[start].start, tokens[i - 1].end),
          first: start,
          last: i,
        });
      }
      start = -1;
    } else if (start === -1) {
      start = i;
    }
  }
  return out;
}

export function numericSignal(tokens: readonly Token[]): Set<string> {
  const result = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'number') continue;
    const n = token.value.replace(',', '.');
    if (/^[0-9]+(?:\.[0-9]+)?$/u.test(n)) result.add(String(Number(n)));
  }
  return result;
}

const terminology: readonly [string, RegExp, RegExp][] = [
  ['tool', /刀|凿|刻/u, /\b(burin|ciseau|grave)[a-z]*\b/u],
  ['craft', /打磨|雕|抛光/u, /\b(sculpt|poli|taille)[a-z]*\b/u],
  ['stone', /石|矿|晶/u, /\b(pierre|mineral|cristal)[a-z]*\b/u],
  ['seal', /印|篆/u, /\b(sceau|cachet)[a-z]*\b/u],
  ['colour', /色|纹/u, /\b(couleur|teinte|veine)[a-z]*\b/u],
  ['origin', /出自|产地/u, /\b(provenance|origine)[a-z]*\b/u],
];

export function topicSignal(value: string, language: Language): Set<string> {
  const result = new Set<string>();
  const normalized = fold(value);
  for (const [id, zh, fr] of terminology) {
    if ((language === 'zh' ? zh : fr).test(normalized)) result.add(id);
  }
  return result;
}
