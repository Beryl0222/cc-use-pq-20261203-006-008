
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonical, checksum} from './contract/canonical.js';
import {readCatalogue, readRules, requireValue, shape} from './contract/read.js';
import {optionalFile, inputFile, outputFile, singleWriter} from './delivery/files.js';
import {report} from './delivery/report.js';
import {buildRelease, replayRelease} from './delivery/release.js';
import {assess} from './review/assess.js';
import {concordance} from './review/concordance.js';
import {objectIndex} from './review/object-index.js';
import {search} from './linguistics/search.js';
import {compareEditions, edition, type Edition} from './review/edition.js';
import {emptyJournal, head, readJournal, record} from './review/journal.js';

async function loadEdition(file: string, ruleFile?: string) {
  const [bundle, configuration] = await Promise.all([inputFile(file), ruleFile ? inputFile(ruleFile) : {}]);
  return edition(readCatalogue(bundle), readRules(configuration));
}

async function loadJournal(file: string, e: Edition) {
  const draft = await optionalFile(file);
  return draft === undefined ? emptyJournal(e.catalogue.book) : readJournal(draft);
}

function count(args: string[], required: number, optional = 0) {
  requireValue(args.length >= required && args.length <= required + optional, '参数数量无效，使用 help 查看入口');
}

function differentPath(output: string, ...inputs: Array<string | undefined>) {
  requireValue(!inputs.some(input => input !== undefined && resolve(input) === resolve(output)),
    '输出路径不能覆盖本次输入文件');
}

const commands = {
  async inspect(args: string[]) {
    count(args, 2, 2);
    const [file, destination, journalFile, ruleFile] = args;
    differentPath(destination, file, journalFile, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const journal = journalFile ? await loadJournal(journalFile, e) : emptyJournal(e.catalogue.book);
    const data = report(e, journal);
    await outputFile(destination, data);
    return {reportHash: data.reportHash, reviewHead: data.review.head, counts: data.review.counts};
  },

  async decide(args: string[]) {
    count(args, 3, 1);
    const [file, journalFile, updateFile, ruleFile] = args;
    differentPath(journalFile, file, updateFile, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const update = shape(await inputFile(updateFile), ['expectedHead', 'actions'], [], '复核请求');
    const match = update.expectedHead === null ? null : checksum(update.expectedHead);
    return singleWriter(journalFile, async () => {
      const current = await loadJournal(journalFile, e);
      const next = record(e, current, update.actions, match);
      if (head(current) !== head(next)) await outputFile(journalFile, next);
      return {head: head(next), added: next.events.length - current.events.length};
    });
  },

  async release(args: string[]) {
    count(args, 4, 1);
    const [file, journalFile, requestFile, destination, ruleFile] = args;
    differentPath(destination, file, journalFile, requestFile, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const journal = await loadJournal(journalFile, e);
    const prepared = buildRelease(e, journal, await inputFile(requestFile));
    await outputFile(destination, prepared);
    return {digest: prepared.digest, sections: prepared.sections.map(x => x.id), skipped: prepared.skipped};
  },

  async replay(args: string[]) {
    count(args, 3, 1);
    const [file, journalFile, snapshot, ruleFile] = args;
    const e = await loadEdition(file, ruleFile);
    return replayRelease(e, await loadJournal(journalFile, e), await inputFile(snapshot));
  },

  async compare(args: string[]) {
    count(args, 3, 1);
    const [oldFile, newFile, destination, ruleFile] = args;
    differentPath(destination, oldFile, newFile, ruleFile);
    const [before, after] = await Promise.all([loadEdition(oldFile, ruleFile), loadEdition(newFile, ruleFile)]);
    const diff = compareEditions(before, after);
    await outputFile(destination, diff);
    return {changedSections: diff.sectionStates.filter(s => s.state !== 'unchanged').map(s => s.section)};
  },

  async search(args: string[]) {
    count(args, 3, 1);
    const [file, request, destination, ruleFile] = args;
    differentPath(destination, file, request, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const hits = search(e, await inputFile(request));
    await outputFile(destination, {sourceHash: e.sourceHash, hits});
    return {hitCount: hits.length};
  },

  async concordance(args: string[]) {
    count(args, 4, 1);
    const [file, journalFile, request, destination, ruleFile] = args;
    differentPath(destination, file, journalFile, request, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const works = concordance(e, await loadJournal(journalFile, e), await inputFile(request));
    await outputFile(destination, {sourceHash: e.sourceHash, works});
    return {works: works.map(w => w.work)};
  },

  async 'object-index'(args: string[]) {
    count(args, 4, 1);
    const [file, journalFile, request, destination, ruleFile] = args;
    differentPath(destination, file, journalFile, request, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const data = objectIndex(e, await loadJournal(journalFile, e), await inputFile(request));
    await outputFile(destination, data);
    return {works: data.works.map(w => w.work), layers: data.works.map(w => ({
      work: w.work,
      original: w.layers.original.length,
      copies: w.layers.copies.map(c => ({object: c.object, statements: c.statements.length})),
      undetermined: w.layers.undetermined.length,
    }))};
  },

  async assess(args: string[]) {
    count(args, 3, 1);
    const [file, expectedFile, destination, ruleFile] = args;
    differentPath(destination, file, expectedFile, ruleFile);
    const e = await loadEdition(file, ruleFile);
    const result = assess(e, await inputFile(expectedFile));
    await outputFile(destination, result);
    return {sourceHash: result.sourceHash, misses: result.misses.length};
  },
};

const usage = {
  inspect: 'inspect BOOK REPORT [JOURNAL] [RULES]',
  decide: 'decide BOOK JOURNAL ACTIONS [RULES]',
  release: 'release BOOK JOURNAL REQUEST OUTPUT [RULES]',
  replay: 'replay BOOK JOURNAL OUTPUT [RULES]',
  compare: 'compare OLD NEW REPORT [RULES]',
  assess: 'assess BOOK EXAMPLES REPORT [RULES]',
  search: 'search BOOK QUERY REPORT [RULES]',
  concordance: 'concordance BOOK JOURNAL WORKS REPORT [RULES]',
  'object-index': 'object-index BOOK JOURNAL WORKS REPORT [RULES]',
};

export async function main(args: string[]) {
  try {
    const [command, ...parameters] = args;
    if (command === undefined || command === 'help' || command === '--help') {
      console.log(canonical({usage: 'npm start -- COMMAND ARGS', commands: Object.values(usage)}));
      return 0;
    }
    requireValue(Object.hasOwn(commands, command), '未知入口 ' + command);
    const result = await commands[command as keyof typeof commands](parameters);
    console.log(canonical(result));
    if ('equal' in result && !result.equal) return 2;
    return 0;
  } catch (err) {
    console.error(canonical({error: err instanceof Error ? err.message : String(err)}));
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main(process.argv.slice(2));
}
