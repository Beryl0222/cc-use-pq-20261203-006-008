
import type {Catalogue, Language, Passage} from '../contract/model.js';
import {AliasIndex, compatibleLength, resolvedMentions, type Mention, type Signal} from './link.js';
import {PredicateReader, type Claim} from './claims.js';
import {numericSignal, tokenize, topicSignal} from './tokens.js';

export interface Reading {
  language: Language;
  passage: Passage;
  signal: Signal;
  mentions: Mention[];
  claims: Claim[];
}

export interface ReadBook {
  zh: Reading[];
  fr: Reading[];
}

export function readBook(catalogue: Catalogue): ReadBook {
  const aliases = new AliasIndex(catalogue.entities);
  const predicate = new PredicateReader(catalogue);
  const read = (language: Language, passage: Passage): Reading => {
    const tokens = tokenize(passage.text);
    const mentions = aliases.match(passage, language, tokens);
    return {
      language,
      passage,
      mentions,
      signal: {
        ids: resolvedMentions(mentions),
        works: resolvedMentions(mentions, 'work'),
        topics: topicSignal(passage.text, language),
        numbers: numericSignal(tokens),
        wordCount: compatibleLength(tokens, language),
      },
      claims: predicate.read(passage, language, tokens, mentions),
    };
  };
  return {
    zh: catalogue.passages.zh.map(passage => read('zh', passage)),
    fr: catalogue.passages.fr.map(passage => read('fr', passage)),
  };
}

export function joinSignals(parts: ReadonlyArray<Reading>): Signal {
  const ids = new Set<string>();
  const works = new Set<string>();
  const topics = new Set<string>();
  const numbers = new Set<string>();
  let wordCount = 0;
  for (const {signal} of parts) {
    for (const value of signal.ids) ids.add(value);
    for (const value of signal.works) works.add(value);
    for (const value of signal.topics) topics.add(value);
    for (const value of signal.numbers) numbers.add(value);
    wordCount += signal.wordCount;
  }
  return {ids, works, topics, numbers, wordCount};
}
