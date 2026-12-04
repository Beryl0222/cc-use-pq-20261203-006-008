
import {strict as a} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * 印章借展三层语义的双语复核脚本：
 * 用 rev1（原作 + 两枚复制件、材料与复刻者均有借展/复制说明）与
 * rev2（换入两件同源作品的代用件，只有一条仅载原作事实的来源）
 * 分别跑 inspect / object-index / release / replay / compare，
 * 核对中文与法文的索引分桶和读本交付。
 *
 * 运行：npm run verify:seal
 */
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const examples = fileURLToPath(new URL('../../examples/', import.meta.url));

function invoke(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8', timeout: 20_000});
  return result;
}
function run(...args: string[]): string {
  const result = invoke(...args);
  a.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

interface ReportIssue {
  issue: {id: string; issue: string; severity: string; section: string; evidence: string};
  state: string;
}
interface ObjectIndexOutput {
  works: {work: string; layers: {
    original: unknown[];
    originalObjects: string[];
    copies: {object: string; statements: unknown[]}[];
    undetermined: {passage: string}[];
  }}[];
}
interface ReaderOutput {
  digest: string;
  sections: {id: string; connections: {zh: {id: string}[]; fr: {id: string}[]}[]}[];
  skipped: string[];
}

export async function verifySealLoans(): Promise<Record<string, unknown>> {
  const directory = await mkdtemp(join(tmpdir(), 'seal-verify-'));
  try {
    const path = (name: string) => join(directory, name + '.json');
    const put = (name: string, value: unknown) => writeFile(path(name), JSON.stringify(value));
    const get = async <T>(name: string): Promise<T> => JSON.parse(await readFile(path(name), 'utf8'));

    const loanBook = join(examples, 'seal-loan.json');
    const loanRules = join(examples, 'seal-loan-pairs.json');
    const swapBook = join(examples, 'seal-swap.json');
    const swapRules = join(examples, 'seal-swap-pairs.json');
    await put('works-loan', {works: ['tide-work']});
    await put('works-swap', {works: ['tide-work', 'back-work']});
    await put('originals-request', {mode: 'complete', sections: ['originals']});
    await put('ready-request', {mode: 'selected-ready', sections: ['originals', 'case']});
    await put('all-request', {mode: 'complete', sections: ['originals', 'case']});

    // ---- rev1：完整借展（原作 + 甲/乙两枚复制件，实物证据齐全） ----
    run('inspect', loanBook, path('loan-report'), path('loan-journal'), loanRules);
    const loanReport = await get<{review: {states: ReportIssue[]}}>('loan-report');
    a.equal(loanReport.review.states.length, 0, 'rev1 证据齐全时不应有问题');

    run('object-index', loanBook, path('loan-journal'), path('works-loan'), path('loan-oi'), loanRules);
    const loanOI = await get<ObjectIndexOutput>('loan-oi');
    const loanTide = loanOI.works.find(w => w.work === 'tide-work')!.layers;
    a.equal(loanTide.original.length, 4, 'rev1 原作/作品层应有中英各两条');
    a.deepEqual(loanTide.copies.map(c => [c.object, c.statements.length]).sort(),
      [['obj-tide-copy-a', 4], ['obj-tide-copy-b', 2]]);
    a.equal(loanTide.undetermined.length, 0);

    run('release', loanBook, path('loan-journal'), path('all-request'), path('loan-reader'), loanRules);
    const loanReader = await get<ReaderOutput>('loan-reader');
    a.deepEqual(loanReader.sections.map(s => s.id), ['originals', 'case']);
    a.equal(loanReader.sections.reduce((n, s) => n + s.connections.length, 0), 5);
    const loanReplay = JSON.parse(run('replay', loanBook, path('loan-journal'), path('loan-reader'), loanRules));
    a.equal(loanReplay.equal, true);

    // ---- rev2：换入两件同源作品代用件 + 一条仅确认原作事实的来源 ----
    run('inspect', swapBook, path('swap-report'), path('swap-journal'), swapRules);
    const swapReport = await get<{review: {states: ReportIssue[]; counts: Record<string, number>}}>('swap-report');
    const kinds = new Map<string, number>();
    for (const row of swapReport.review.states) kinds.set(row.issue.issue, (kinds.get(row.issue.issue) ?? 0) + 1);
    a.equal(kinds.get('object-missing-fact'), 6, '六种语言/物件的实物属性说法无据');
    a.equal(kinds.get('unclear-object'), 2, '复数指称无法定位到具体代用件');
    a.equal(kinds.get('object-mismatch'), undefined);

    run('object-index', swapBook, path('swap-journal'), path('works-swap'), path('swap-oi'), swapRules);
    const swapOI = await get<ObjectIndexOutput>('swap-oi');
    const tide = swapOI.works.find(w => w.work === 'tide-work')!.layers;
    const back = swapOI.works.find(w => w.work === 'back-work')!.layers;
    a.deepEqual(tide.originalObjects, ['obj-tide-original']);
    a.equal(tide.original.length, 4);
    a.equal(tide.copies.find(c => c.object === 'copy-tide-new')!.statements.length, 2);
    a.equal(back.copies.find(c => c.object === 'copy-back-new')!.statements.length, 4);
    a.deepEqual(tide.undetermined.map(s => s.passage).sort(), ['c-f4', 'c-z4']);
    a.deepEqual(back.undetermined.map(s => s.passage).sort(), ['c-f4', 'c-z4']);

    // 原作独立介绍可以出刊（两种语言各三条配对），重放一致。
    run('release', swapBook, path('swap-journal'), path('originals-request'), path('orig-reader'), swapRules);
    const origReader = await get<ReaderOutput>('orig-reader');
    a.deepEqual(origReader.sections.map(s => s.id), ['originals']);
    a.equal(origReader.sections[0].connections.length, 3);
    a.deepEqual(origReader.sections[0].connections.map(c => c.zh[0].id), ['o-z1', 'o-z2', 'o-z3']);
    a.deepEqual(origReader.sections[0].connections.map(c => c.fr[0].id), ['o-f1', 'o-f2', 'o-f3']);
    const origReplay = JSON.parse(run('replay', swapBook, path('swap-journal'), path('orig-reader'), swapRules));
    a.equal(origReplay.equal, true);

    // selected-ready：展柜区因实物材料无据被跳过，原作读本保留。
    run('release', swapBook, path('swap-journal'), path('ready-request'), path('ready-reader'), swapRules);
    const readyReader = await get<ReaderOutput>('ready-reader');
    a.deepEqual(readyReader.sections.map(s => s.id), ['originals']);
    a.deepEqual(readyReader.skipped, ['case']);

    // 新问题种类同样进入复核日志：hold 一条实物缺证项后状态可查。
    const target = swapReport.review.states.find(row => row.issue.issue === 'object-missing-fact')!;
    await put('actions', {
      expectedHead: null,
      actions: [{
        issue: target.issue.id, evidence: target.issue.evidence, action: 'hold',
        reviewer: 'curator-1', reason: '换入代用件的借展登记与材料记录待补',
      }],
    });
    const decided = JSON.parse(run('decide', swapBook, path('swap-journal'), path('actions'), swapRules));
    a.equal(decided.added, 1);
    run('inspect', swapBook, path('swap-report-held'), path('swap-journal'), swapRules);
    const heldReport = await get<{review: {counts: Record<string, number>}}>('swap-report-held');
    a.equal(heldReport.review.counts.held, 1);

    // 两版同册对比（不带固定配对，走自动对照）：换样改变 case 区。
    const compareOut = JSON.parse(run('compare', loanBook, swapBook, path('compare'))) as
      {changedSections: string[]};
    a.ok(compareOut.changedSections.includes('case'),
      '换版应标记展柜区变化：' + compareOut.changedSections.join(','));

    return {
      rev1: {issues: 0, index: {tideOriginal: loanTide.original.length, copies: loanTide.copies}, readerConnections: 5, replay: loanReplay.equal},
      rev2: {
        issueCounts: Object.fromEntries(kinds),
        index: {
          tideOriginal: tide.original.length,
          tideCopies: tide.copies.map(c => [c.object, c.statements.length]),
          backOriginal: back.original.length,
          backCopies: back.copies.map(c => [c.object, c.statements.length]),
          undetermined: [tide.undetermined.length, back.undetermined.length],
        },
        originalReader: {sections: origReader.sections.map(s => s.id), connections: 3, replay: origReplay.equal},
        selectedReady: {sections: readyReader.sections.map(s => s.id), skipped: readyReader.skipped},
        reviewHold: heldReport.review.counts.held,
        compareChangedSections: compareOut.changedSections,
      },
    };
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  verifySealLoans().then(result => {
    console.log(JSON.stringify(result, null, 2));
  }).catch(err => {
    console.error(JSON.stringify({error: err instanceof Error ? err.message : String(err)}));
    process.exitCode = 1;
  });
}
