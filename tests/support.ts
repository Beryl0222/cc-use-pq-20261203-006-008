
import {readFileSync} from 'node:fs';
import type {Catalogue, Passage} from '../src/contract/model.js';
import {readCatalogue, readRules} from '../src/contract/read.js';
import {edition} from '../src/review/edition.js';

export function fixture(): Catalogue {
  return readCatalogue(JSON.parse(readFileSync(new URL('../../examples/catalogue.json', import.meta.url), 'utf8')));
}

export function byId(catalogue: Catalogue, language: 'zh' | 'fr', id: string): Passage {
  const match = catalogue.passages[language].find(row => row.id === id);
  if (!match) throw new Error('示例中缺少 ' + id);
  return match;
}

export function prepared(catalogue = fixture(), options: unknown = {}) {
  return edition(catalogue, readRules(options));
}

export const matchPins = {
  pins: [
    {zh:['z1'], fr:['f1']},
    {zh:['z2'], fr:['f2']},
    {zh:['z4'], fr:['f4']},
    {zh:['z5'], fr:['f5']},
  ],
};
