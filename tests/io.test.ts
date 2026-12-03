
import {strict as a} from 'node:assert';
import {mkdtemp, readdir, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {inputFile, optionalFile, outputFile, singleWriter} from '../src/delivery/files.js';
import {acceptance} from './acceptance.js';

test('命令读回人工决定，二版重开后仍能重放初版出刊结果', async () => {
  const result = await acceptance();
  a.equal(result.reviewed,2);
  a.deepEqual(result.issued,['stone','seal']);
  a.deepEqual(result.reopened,['seal']);
  a.equal(result.replayed,true);
});

test('文件写入保持既有值，排他打开冲突后可继续写', async () => {
  const folder = await mkdtemp(join(tmpdir(),'label-io-'));
  const file = join(folder,'journal.json');
  try {
    a.equal(await optionalFile(file),undefined);
    await outputFile(file,{book:'original'});
    await singleWriter(file,async () => {
      await a.rejects(singleWriter(file,async () => 1),/另一个/);
      a.deepEqual(await inputFile(file),{book:'original'});
    });
    await a.rejects(singleWriter(file,async () => {
      throw new Error('复核拒绝');
    }), /复核拒绝/);
    await singleWriter(file,async () => outputFile(file,{book:'updated',count:3}));
    a.deepEqual(await inputFile(file),{book:'updated',count:3});
    a.deepEqual(await readdir(folder),['journal.json']);
    a.equal(await readFile(file,'utf8'),'{"book":"updated","count":3}\n');
  } finally {
    await rm(folder,{recursive:true,force:true});
  }
});

test('拒绝覆盖符号链接，损坏的输入也不会当成空记录', async () => {
  const folder = await mkdtemp(join(tmpdir(),'label-io-'));
  const file = join(folder,'journal.json');
  const fake = join(folder,'alias.json');
  try {
    await writeFile(file,'{');
    await a.rejects(optionalFile(file),/无法读取 JSON/);
    await symlink(file,fake);
    await a.rejects(inputFile(fake),/普通 JSON 文件/);
    await a.rejects(outputFile(fake,{replaced:true}),/普通文件/);
    a.equal(await readFile(file,'utf8'),'{');
  } finally {
    await rm(folder,{recursive:true,force:true});
  }
});
