
import {strict as a} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Release} from '../src/delivery/release.js';
import type {report} from '../src/delivery/report.js';
import {byId, fixture, matchPins} from './support.js';

interface CliResult {
  stdout: string;
  stderr: string;
  status: number | null;
}

const executable = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const invoke = (...args: string[]): CliResult => spawnSync(process.execPath,[executable,...args],{encoding:'utf8',timeout:7000});
function run(...args: string[]): string {
  const result = invoke(...args);
  a.equal(result.status,0,result.stderr || result.stdout);
  return result.stdout;
}

export async function acceptance() {
  const directory = await mkdtemp(join(tmpdir(),'label-accept-'));
  try {
    const path = (name: string) => join(directory,name + '.json');
    const put = (name: string,x: unknown) => writeFile(path(name),JSON.stringify(x));
    const get = async <T>(name: string): Promise<T> => JSON.parse(await readFile(path(name),'utf8'));
    const c = fixture();
    c.facts = c.facts.filter(f => f.id !== 'tide-form');
    for (const [name,input] of [
      ['book',c],['rules',matchPins],
      ['request',{mode:'selected-ready',sections:['stone','seal']}],
    ] as const) {
      await put(name,input);
    }

    const inspect = (bookName: string, output: string) =>
      run('inspect',path(bookName),path(output),path('journal'),path('rules'));

    const publish = (bookName: string, output: string) =>
      run('release',path(bookName),path('journal'),path('request'),path(output),path('rules'));

    inspect('book','first');
    const before = await get<ReturnType<typeof report>>('first');
    const pending = before.review.states.filter(i => i.issue.issue === 'missing-fact');
    a.equal(pending.length,2);
    a.ok(pending.every(r => r.issue.section === 'seal' && r.state === 'open'));
    a.deepEqual(pending.map(x => x.issue.refs[0].language).sort(), ['fr','zh']);
    const f4 = before.readings.find(r => r.passage === 'f4')!;
    a.equal(f4.claims[0].evidence[0].source.title,'名录原卡');
    a.equal(f4.claims[0].signal.quote,'gravé par');

    publish('book','partial');
    const partial = await get<Release>('partial');
    a.deepEqual(partial.sections.map(s => s.id),['stone']);
    a.deepEqual(partial.skipped,['seal']);

    await put('actions',{
      expectedHead:null,
      actions:pending.map(i => ({
        issue:i.id,
        evidence:i.issue.evidence,
        action:'accept',
        reviewer:'lead-editor',
        reason:'核对了两种读本的随展说明，暂按译稿保留原形制措辞',
      })),
    });
    const changes = JSON.parse(run('decide',path('book'),path('journal'),path('actions'),path('rules')));
    a.equal(changes.added,2);
    a.match(changes.head,/^[a-f0-9]{64}$/);
    const staleWrite = invoke('decide',path('book'),path('journal'),path('actions'),path('rules'));
    a.equal(staleWrite.status,1);
    a.match(staleWrite.stderr,/刷新/);

    publish('book','issued');
    const issued = await get<Release>('issued');
    a.deepEqual(issued.sections.map(s => s.id),['stone','seal']);
    a.deepEqual(issued.skipped,[]);
    a.equal(issued.journalHead,changes.head);
    a.equal(issued.sections[1].connections[1].fr[0].id,'f5');

    const changed = structuredClone(c);
    changed.revision++;
    byId(changed,'fr','f5').text = '«Marée» reste classé comme suite de sceaux.';
    await put('book-v2',changed);
    const compared = JSON.parse(run('compare',path('book'),path('book-v2'),path('difference'),path('rules')));
    a.deepEqual(compared.changedSections,['seal']);
    inspect('book-v2','second');
    const second = await get<ReturnType<typeof report>>('second');
    a.equal(second.review.counts.stale,1);
    a.equal(second.review.counts.accepted,1);
    publish('book-v2','new-partial');
    const updated = await get<Release>('new-partial');
    a.deepEqual(updated.sections.map(r => r.id),['stone']);
    a.deepEqual(updated.skipped,['seal']);
    const replay = JSON.parse(run('replay',path('book'),path('journal'),path('issued'),path('rules')));
    a.equal(replay.equal,true);
    a.equal(replay.expected,issued.digest);

    await put('altered',{...issued,revision:89});
    const altered = invoke('replay',path('book'),path('journal'),path('altered'),path('rules'));
    a.equal(altered.status,1);
    a.match(altered.stderr,/读本内容与其指纹不一致/);
    return {reviewed:changes.added,issued:issued.sections.map(s => s.id),reopened:updated.skipped,replayed:replay.equal};
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await acceptance()));
}
