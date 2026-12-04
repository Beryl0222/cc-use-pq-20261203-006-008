
import {languages} from '../contract/model.js';
import type {Edition} from '../review/edition.js';
import {reviewActivity, type Journal} from '../review/journal.js';
import {readiness} from './release.js';

export function report(edition: Edition, journal: Journal) {
  const activity = reviewActivity(edition, journal);
  return {
    book: edition.catalogue.book,
    revision: edition.catalogue.revision,
    sourceHash: edition.sourceHash,
    reportHash: edition.reportHash,
    review: activity,
    sections: readiness(edition, journal, {mode: 'selected-ready', sections: []}),
    pairs: edition.pairs,
    readings: languages.flatMap(language => edition.readings[language].map(v => ({
      language,
      section: v.passage.section,
      passage: v.passage.id,
      mentions: v.mentions,
      objectMentions: v.objectMentions,
      claims: v.claims,
      signals: {
        ids: [...v.signal.ids].sort(),
        works: [...v.signal.works].sort(),
        objects: [...v.signal.objects].sort(),
        topics: [...v.signal.topics].sort(),
        numbers: [...v.signal.numbers].sort(),
        length: v.signal.wordCount,
      },
    }))),
  };
}
