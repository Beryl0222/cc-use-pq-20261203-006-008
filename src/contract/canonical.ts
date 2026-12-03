
import {createHash} from 'node:crypto';

type Scalar = string | boolean | number | null;
type Document = Scalar | Document[] | {[key: string]: Document};

function document(value: unknown): Document {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('无法记录非有限数');
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(document);
  }
  if (value && typeof value === 'object' &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const result = Object.create(null) as Record<string, Document>;
    for (const name of Object.keys(value).sort()) {
      result[name] = document((value as Record<string, unknown>)[name]);
    }
    return result;
  }
  throw new TypeError('不能记录非 JSON 值');
}

export function canonical(value: unknown): string {
  return JSON.stringify(document(value));
}

export function hash(value: unknown): string {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

export function checksum(input: unknown): string {
  if (typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input)) throw new Error('材料指纹格式错误');
  return input;
}

export function sortedUnion(first: readonly string[], second: readonly string[]): string[] {
  return [...new Set([...first, ...second])].sort();
}
