
import {randomUUID} from 'node:crypto';
import {lstat, open, readFile, rename, unlink} from 'node:fs/promises';
import {basename, dirname, resolve} from 'node:path';
import {canonical} from '../contract/canonical.js';

const maximumBytes = 12 * 1024 * 1024;

function errorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err && 'code' in err) return String(err.code);
  return undefined;
}

export async function inputFile(file: string): Promise<unknown> {
  const info = await lstat(file);
  if (!info.isFile() || info.size > maximumBytes) throw new Error('输入须为最多 12 MiB 的普通 JSON 文件');
  const bytes = await readFile(file);
  if (bytes.length > maximumBytes) throw new Error('JSON 输入超过大小限制');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (err) {
    throw new Error('无法读取 JSON 文件 ' + basename(file), {cause: err});
  }
}

export async function optionalFile(file: string): Promise<unknown | undefined> {
  try {
    return await inputFile(file);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return undefined;
    throw err;
  }
}

export async function outputFile(file: string, data: unknown): Promise<void> {
  const target = resolve(file);
  const previous = await lstat(target).catch(err => {
    if (errorCode(err) !== 'ENOENT') throw err;
    return null;
  });
  if (previous && !previous.isFile()) throw new Error('输出目标须为普通文件');
  const temp = resolve(dirname(target), '.' + basename(target) + '.' + randomUUID() + '.tmp');
  const bytes = Buffer.from(canonical(data) + '\n');
  if (bytes.length > maximumBytes) throw new Error('JSON 输出超过大小限制');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } catch (err) {
    await unlink(temp).catch(cleanup => {
      if (errorCode(cleanup) !== 'ENOENT') throw cleanup;
    });
    throw err;
  }
}

export async function singleWriter<T>(file: string, task: () => Promise<T>): Promise<T> {
  const lock = resolve(file) + '.lock';
  const handle = await open(lock, 'wx', 0o600).catch(err => {
    if (errorCode(err) === 'EEXIST') throw new Error('另一个复核进程正写同一册，请稍后重试');
    throw err;
  });
  try {
    await handle.writeFile(JSON.stringify({pid: process.pid, startedAt: new Date().toISOString()}));
    return await task();
  } finally {
    try {
      await handle.close();
    } finally {
      await unlink(lock);
    }
  }
}
