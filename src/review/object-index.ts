
import type {Edition} from './edition.js';
import type {Journal} from './journal.js';
import {concordance} from './concordance.js';

/**
 * 作品实物索引：在作品索引结果上只保留三层分桶——
 * 原作/作品身份层、每件具体复制件、仍未确定的说法。
 * 请求格式与 concordance 相同：{"works":[...],"sections":[...]}。
 */
export function objectIndex(edition: Edition, journal: Journal, raw: unknown) {
  const rows = concordance(edition, journal, raw);
  return {
    sourceHash: edition.sourceHash,
    works: rows.map(row => ({
      work: row.work,
      names: row.names,
      layers: row.layers,
    })),
  };
}
