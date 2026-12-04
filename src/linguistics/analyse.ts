
import type {Catalogue, Language, Passage} from '../contract/model.js';
import {AliasIndex, compatibleLength, resolvedMentions, type Mention, type Signal} from './link.js';
import {PredicateReader, type Claim} from './claims.js';
import {ObjectIndex, type ObjectMention} from './objects.js';
import {numericSignal, tokenize, topicSignal} from './tokens.js';

export interface Reading {
  language: Language;
  passage: Passage;
  signal: Signal;
  mentions: Mention[];
  objectMentions: ObjectMention[];
  claims: Claim[];
}

export interface ReadBook {
  zh: Reading[];
  fr: Reading[];
  objects: ObjectIndex;
}

export function readBook(catalogue: Catalogue): ReadBook {
  const aliases = new AliasIndex(catalogue.entities);
  const objects = new ObjectIndex(catalogue);
  const predicate = new PredicateReader(catalogue);
  const read = (language: Language, passage: Passage): Reading => {
    const tokens = tokenize(passage.text);
    const mentions = aliases.match(passage, language, tokens);
    const objectMentions = objects.match(passage, language, tokens);
    const objectIds = new Set<string>();
    const objectWorks = new Set<string>();
    for (const mention of objectMentions) {
      if (!mention.id) continue;
      objectIds.add(mention.id);
      const object = objects.get(mention.id);
      if (object) objectWorks.add(object.work);
    }
    return {
      language,
      passage,
      mentions,
      objectMentions,
      signal: {
        ids: resolvedMentions(mentions),
        works: new Set([...resolvedMentions(mentions, 'work'), ...objectWorks]),
        topics: topicSignal(passage.text, language),
        numbers: numericSignal(tokens),
        wordCount: compatibleLength(tokens, language),
        objects: objectIds,
      },
      claims: predicate.read(passage, language, tokens, mentions, objectMentions),
    };
  };
  return {
    zh: catalogue.passages.zh.map(passage => read('zh', passage)),
    fr: catalogue.passages.fr.map(passage => read('fr', passage)),
    objects,
  };
}

export function joinSignals(parts: ReadonlyArray<Reading>): Signal {
  const ids = new Set<string>();
  const works = new Set<string>();
  const topics = new Set<string>();
  const numbers = new Set<string>();
  const objects = new Set<string>();
  let wordCount = 0;
  for (const {signal} of parts) {
    for (const value of signal.ids) ids.add(value);
    for (const value of signal.works) works.add(value);
    for (const value of signal.topics) topics.add(value);
    for (const value of signal.numbers) numbers.add(value);
    for (const value of signal.objects ?? []) objects.add(value);
    wordCount += signal.wordCount;
  }
  return {ids, works, topics, numbers, wordCount, objects};
}
