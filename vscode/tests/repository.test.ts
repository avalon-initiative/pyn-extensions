import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import Module from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, TestContext } from 'node:test';
import type { Repository as RepositoryType } from '../src/repository';

// The smallest stand-in for the `vscode` module that Repository needs; real VS Code tests are pyn-extensions#78.
class Emitter<T> {
  private readonly fns: ((e: T) => void)[] = [];
  readonly event = (fn: (e: T) => void) => {
    this.fns.push(fn);
    return { dispose: () => undefined };
  };
  fire(e: T) {
    this.fns.forEach((f) => f(e));
  }
  dispose() {}
}
const group = () => ({ resourceStates: [] as unknown[], hideWhenEmpty: false, dispose() {} });
const vscodeStub = {
  EventEmitter: Emitter,
  RelativePattern: class {},
  Uri: {
    file: (fsPath: string) => ({ scheme: 'file', fsPath }),
    from: (parts: object) => ({ ...parts }),
  },
  scm: {
    createSourceControl: () => ({
      inputBox: {},
      count: 0,
      statusBarCommands: [] as { command: string }[],
      createResourceGroup: group,
      dispose() {},
    }),
  },
  workspace: {
    createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }),
    getConfiguration: () => ({ get: (_: string, d: unknown) => d }),
  },
};
const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = loader._load;
loader._load = (request, ...rest) => (request === 'vscode' ? vscodeStub : load(request, ...rest));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Repository } = require('../src/repository') as typeof import('../src/repository');
const { Cli } = require('../src/cli') as typeof import('../src/cli');

const executableOnly = { skip: process.platform === 'win32' };

const NO_SERVER = {
  error: { code: 'no_server', message: '`pyn whoami` needs a pyn server, and this repository is not connected to one' },
  version: 1,
};
const BEFORE_FIRST_COMMIT = {
  status: { branch: 'main', counts: { untracked: 1 }, files: [{ lock: null, mode: 'exclusive', path: '.pyn/pyn.toml', revision: null, staged: '-', states: ['untracked'] }], head: null, unpublished_commits: 0, version: 1 },
  files: { files: [], version: 1 },
  branch: { branches: [], current: 'main', detached: false, head: null, version: 1 },
  log: { entries: [], version: 1 },
};

// A stand-in `pyn`: answers from `mode` (a file, so a test can connect a server later) and appends each call to `calls`.
async function fixture(t: TestContext, status = BEFORE_FIRST_COMMIT.status) {
  const dir = await mkdtemp(join(tmpdir(), 'pyn-vscode-repo-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const mode = join(dir, 'mode');
  const calls = join(dir, 'calls');
  await writeFile(mode, 'solo');
  await writeFile(calls, '');
  const bin = join(dir, 'pyn');
  await writeFile(
    bin,
    [
      '#!/usr/bin/env node',
      "const fs = require('node:fs');",
      'const args = process.argv.slice(2);',
      `fs.appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');`,
      `const mode = fs.readFileSync(${JSON.stringify(mode)}, 'utf8');`,
      "const solo = mode === 'solo';",
      `const docs = ${JSON.stringify({ ...BEFORE_FIRST_COMMIT, status })};`,
      'const out = (d) => process.stdout.write(JSON.stringify(d) + "\\n");',
      "if (args.includes('--help')) process.exit(0);",
      "if (args[0] === 'commit') { process.stderr.write('error: `pyn commit` takes no path'); process.exit(129); }",
      "if (args[0] !== '--json') process.exit(0);",
      "const cmd = args[1];",
      "if (cmd === 'locks') { setTimeout(() => {}, 60000); return; }",
      `if (cmd === 'whoami') { if (solo) { out(${JSON.stringify(NO_SERVER)}); process.exit(128); } if (mode === 'down') { out({ error: { code: 'error', message: 'cannot connect to the pyn server at http://127.0.0.1:1' }, version: 1 }); process.exit(128); } if (mode === 'signed-out') { out({ error: { code: 'error', message: 'not signed in' }, version: 1 }); process.exit(128); } out({ user: 'alice', repo: 'o/r', version: 1 }); }`,
      "else if (cmd === 'files' && !solo) out({ files: [{ path: 'a.png', mode: 'exclusive', revision: 3, lock: null }], version: 1 });",
      "else out(docs[cmd]);",
    ].join('\n'),
    { mode: 0o700 },
  );
  const repo: RepositoryType = new Repository(dir, 'solo', new Cli(() => bin, () => {}));
  t.after(() => repo.dispose());
  return {
    repo,
    connect: () => writeFile(mode, 'server'),
    connectSignedOut: () => writeFile(mode, 'signed-out'),
    disconnect: () => writeFile(mode, 'down'),
    calls: async () => (await readFile(calls, 'utf8')).split('\n').filter(Boolean),
  };
}

test('a repository with no server opens without asking for one', executableOnly, async (t) => {
  const { repo, calls } = await fixture(t);
  await repo.start();
  assert.equal(repo.serverless, true);
  assert.equal(repo.me, '');
  const asked = await calls();
  assert.deepEqual(asked.filter((c) => /^(--json )?locks?( |$)/.test(c) && !c.includes('--help')), []);
  assert.ok(asked.includes('--json status') && asked.includes('--json files'));
  assert.deepEqual(
    (repo.scm.statusBarCommands ?? []).map((c) => c.command),
    ['pyn.checkout'],
  );
  assert.equal(repo.stateOf('.pyn/pyn.toml')?.lock, 'offline');
  assert.equal(repo.unpublished, undefined);
});

test('a repository before its first commit has no base and no history, and raises nothing', executableOnly, async (t) => {
  const { repo } = await fixture(t);
  await repo.start();
  assert.equal(repo.status.head, null);
  assert.deepEqual(await repo.log(), []);
  assert.deepEqual(await repo.log('a.txt'), []);
  assert.equal(repo.uriOf('a.txt').fsPath.endsWith('a.txt'), true);
});

test('after a commit a change is compared with the last commit', executableOnly, async (t) => {
  const head = 'ab'.repeat(32);
  const { repo } = await fixture(t, {
    ...BEFORE_FIRST_COMMIT.status,
    head,
    counts: { modified: 1 },
    files: [{ lock: null, mode: 'shared', path: 'a.txt', revision: null, staged: '-', states: ['modified'] }],
  } as never);
  await repo.start();
  const change = repo.changes.working[0];
  const base = repo.baseOf(change) as unknown as { query: string } | undefined;
  assert.deepEqual(base && JSON.parse(base.query), { root: repo.root, rel: 'a.txt', commit: head });
});

test('a server connected later is picked up on the next refresh', executableOnly, async (t) => {
  const { repo, connect, calls } = await fixture(t);
  await repo.start();
  assert.equal(repo.serverless, true);
  await connect();
  await repo.refresh();
  assert.equal(repo.serverless, true, 'a probe inside the interval is skipped');
  (repo as unknown as { checkedAt: number }).checkedAt = 0;
  await repo.refresh();
  assert.equal(repo.serverless, false);
  assert.equal(repo.me, 'alice');
  assert.equal(repo.stateOf('a.png')?.lock, 'free');
  assert.ok((await calls()).includes('locks --watch --json'));
});

test('signing in after connecting a server is picked up too', executableOnly, async (t) => {
  const { repo, connect, connectSignedOut, calls } = await fixture(t);
  const next = () => ((repo as unknown as { checkedAt: number }).checkedAt = 0);
  await repo.start();
  await connectSignedOut();
  next();
  await repo.refresh();
  assert.equal(repo.serverless, true, 'nothing is known until the sign-in');
  await connect();
  next();
  await repo.refresh();
  assert.equal(repo.me, 'alice');
  assert.equal((await calls()).filter((c) => c === 'locks --watch --json').length, 1);
});

test('a refresh asked for during another one reads the state again before it resolves', executableOnly, async (t) => {
  const { repo, calls } = await fixture(t);
  await repo.start();
  const reads = async () => (await calls()).filter((c) => c === '--json status').length;
  const before = await reads();
  const first = repo.refresh();
  await Promise.all([repo.refresh(), repo.refresh()]);
  assert.equal(await reads(), before + 2);
  await first;
});

test('a repository whose server cannot be reached stays, says so once, and starts by itself when the server is back', executableOnly, async (t) => {
  const { repo, connect, disconnect } = await fixture(t);
  await disconnect();
  const failures: unknown[] = [];
  let starts = 0;
  repo.onDidFail((e) => failures.push(e));
  repo.onDidStart(() => starts++);
  const why = await repo.start();
  assert.match(String(why), /cannot connect/);
  repo.fail(why);
  assert.equal(repo.started, false);
  assert.deepEqual((repo.scm.statusBarCommands ?? []).map((c) => c.command), ['pyn.refresh'], 'Source Control offers a retry');
  for (let i = 0; i < 3; i++) {
    await repo.refresh().catch((e) => repo.fail(e));
  }
  assert.equal(failures.length, 1, 'the message is not repeated');
  await connect();
  (repo as unknown as { checkedAt: number }).checkedAt = 0;
  await repo.refresh();
  assert.equal(repo.started, true);
  assert.equal(starts, 1);
  assert.equal(repo.stateOf('a.png')?.lock, 'free');
});

test('a repository that is signed out is not dropped either', executableOnly, async (t) => {
  const { repo, connect, connectSignedOut } = await fixture(t);
  await connectSignedOut();
  assert.ok(await repo.start(), 'start reports why');
  assert.equal(repo.started, false);
  await connect();
  await repo.refresh();
  assert.equal(repo.started, true);
  assert.equal(repo.me, 'alice');
});
