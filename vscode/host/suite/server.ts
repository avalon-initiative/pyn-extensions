import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Repository } from '../../src/repository';
import type { PynApi } from '../../src/extension';
import { activate, command, env, paths, pyn, pynJson, stubDialogs, test, until, write } from './harness';

const id = Date.now().toString(36);
const HERO = 'art/hero.png';
const ENEMY = 'art/enemy.png';

let api: PynApi;
let repo: Repository;

const root = () => env('PYN_ALICE_DIR');
const resource = (list: readonly vscode.SourceControlResourceState[], rel: string) => {
  const hit = list.find((r) => repo.relative(r.resourceUri) === rel);
  assert.ok(hit, `${rel} is not in the group; it holds ${paths(repo, list).join(', ') || 'nothing'}`);
  return hit;
};
const held = () => pynJson<{ locks: { path: string; owner: string }[] }>('alice', 'locks').locks;
const branchDoc = () => pynJson<{ current: string; branches: { name: string; ahead?: number }[] }>('alice', 'branch');
const noErrors = (calls: { method: string; text: string }[]) =>
  assert.deepEqual(calls.filter((c) => c.method === 'showErrorMessage'), []);

async function stageAndCommit(message: string): Promise<void> {
  await command('pyn.stageAll', repo);
  repo.scm.inputBox.value = message;
  await command('pyn.commit', repo);
}

test('activation shows the repository, its groups and who holds what', async () => {
  api = await activate();
  assert.equal(api.repositories().length, 1);
  repo = api.repositories()[0];
  assert.equal(repo.me, 'alice');
  assert.equal(repo.serverless, false);
  assert.equal(repo.status.branch, 'main');
  for (const [name, list] of Object.entries(repo.groups())) assert.equal(list.length, 0, `${name} starts empty`);
  assert.equal(repo.stateOf(ENEMY)?.lock, 'other');
  assert.equal(repo.stateOf(ENEMY)?.owner, 'bob');
  assert.equal(repo.stateOf(HERO)?.lock, 'free');
  assert.equal(repo.stateOf('README.md')?.lock, 'shared');
  assert.deepEqual(api.locks.getChildren().map((n) => api.locks.getTreeItem(n).label), ['Locked by Others', 'Up for Grabs']);
});

test('every contributed command is registered and every menu entry names one', async () => {
  const ext = vscode.extensions.getExtension('avalon-initiative.pyn')!;
  const manifest = ext.packageJSON.contributes;
  const contributed: string[] = manifest.commands.map((c: { command: string }) => c.command);
  const registered = new Set(await vscode.commands.getCommands(true));
  assert.deepEqual(contributed.filter((c) => !registered.has(c)), []);
  const submenus = new Set<string>(manifest.submenus.map((s: { id: string }) => s.id));
  const missing: string[] = [];
  for (const [menu, items] of Object.entries<{ command?: string; submenu?: string }[]>(manifest.menus)) {
    for (const item of items) {
      if (item.command && !contributed.includes(item.command)) missing.push(`${menu}: ${item.command}`);
      if (item.submenu && !submenus.has(item.submenu)) missing.push(`${menu}: ${item.submenu}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('lock and unlock a file nobody holds', async () => {
  const dialogs = stubDialogs();
  try {
    await command('pyn.lock', repo.uriOf(HERO));
    assert.equal(repo.stateOf(HERO)?.lock, 'mine');
    assert.ok(held().some((l) => l.path === HERO && l.owner === 'alice'), 'the CLI lists the lock');
    const mine = api.locks.getChildren().find((n) => (n as { group?: string }).group === 'mine');
    assert.ok(mine, 'the Locks view has a "Locked by You" group');
    await command('pyn.unlock', repo.uriOf(HERO));
    assert.equal(repo.stateOf(HERO)?.lock, 'free');
    assert.ok(!held().some((l) => l.path === HERO));
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('locking a file bob holds is refused and says who holds it', async () => {
  const dialogs = stubDialogs();
  try {
    await command('pyn.lock', repo.uriOf(ENEMY));
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text === `${ENEMY} is locked by bob.`), JSON.stringify(dialogs.calls));
    assert.equal(repo.stateOf(ENEMY)?.lock, 'other');
    assert.deepEqual(held().filter((l) => l.owner === 'alice'), []);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('stage, commit and push a shared file', async () => {
  const rel = `notes/${id}.txt`;
  const dialogs = stubDialogs();
  try {
    write(root(), rel, 'first\n');
    await until(repo, 'the new file in Changes', () => paths(repo, repo.groups().changes).includes(rel));
    await command('pyn.stage', resource(repo.groups().changes, rel));
    assert.deepEqual(paths(repo, repo.groups().staged), [rel]);
    assert.deepEqual(paths(repo, repo.groups().changes), []);
    repo.scm.inputBox.value = `Add ${rel}`;
    await command('pyn.commit', repo);
    assert.deepEqual(paths(repo, repo.groups().staged), []);
    assert.equal(repo.scm.inputBox.value, '');
    assert.deepEqual(paths(repo, repo.groups().outgoing), [rel]);
    assert.equal(repo.status.unpublished_commits, 1);
    await command('pyn.push', repo);
    assert.deepEqual(paths(repo, repo.groups().outgoing), []);
    assert.equal(repo.status.unpublished_commits, 0);
    pyn('bob', 'update');
    assert.ok(fs.existsSync(path.join(env('PYN_BOB_DIR'), rel)), 'bob receives the pushed file');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('what bob pushes shows as incoming and update brings it in', async () => {
  const rel = `from-bob/${id}.txt`;
  write(env('PYN_BOB_DIR'), rel, 'from bob\n');
  pyn('bob', 'add', '.');
  pyn('bob', 'commit', '-m', `Bob adds ${rel}`);
  pyn('bob', 'push');
  await until(repo, 'the incoming file', () => paths(repo, repo.groups().incoming).includes(rel));
  await command('pyn.update', repo);
  assert.deepEqual(paths(repo, repo.groups().incoming), []);
  assert.equal(fs.readFileSync(path.join(root(), rel), 'utf8'), 'from bob\n');
});

test('undo and amend an unpublished commit', async () => {
  const rel = `undo/${id}.txt`;
  const dialogs = stubDialogs();
  try {
    write(root(), rel, 'one\n');
    await until(repo, 'the new file', () => paths(repo, repo.groups().changes).includes(rel));
    await stageAndCommit('Work in progress');
    assert.equal(repo.status.unpublished_commits, 1);
    await command('pyn.undoCommit', repo);
    assert.equal(repo.status.unpublished_commits, 0);
    assert.deepEqual(paths(repo, repo.groups().staged), [rel], 'the undone commit is staged again');
    assert.equal(repo.scm.inputBox.value, 'Work in progress');

    repo.scm.inputBox.value = 'Finished work';
    await command('pyn.commit', repo);
    if (repo.amend) {
      write(root(), rel, 'two\n');
      await command('pyn.stageAll', repo);
      repo.scm.inputBox.value = 'Finished work, amended';
      await command('pyn.commitAmend', repo);
      assert.equal(repo.status.unpublished_commits, 1, 'amend replaces the commit');
      assert.equal(pyn('alice', 'log', '-1', '--format=%B').trim(), 'Finished work, amended');
    } else {
      console.log('  note  amend skipped: this pyn CLI refuses `commit --amend` in a server workspace');
    }
    await command('pyn.push', repo);
    assert.equal(repo.status.unpublished_commits, 0);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('a new branch publishes with its committed lock and Outgoing group', async () => {
  const branch = `feature-${id}`;
  const dialogs = stubDialogs({ showInputBox: branch });
  try {
    await command('pyn.createBranch', repo);
    assert.equal(repo.status.branch, branch);
    assert.equal(repo.unpublished, branch);
    const titles = (repo.scm.statusBarCommands ?? []).map((c) => c.title);
    assert.ok(titles.some((t) => t.includes('Publish Branch')), titles.join(' | '));

    await command('pyn.lock', repo.uriOf(HERO));
    write(root(), HERO, Buffer.from(`edited ${id}`));
    await until(repo, 'the edited art in Changes', () => paths(repo, repo.groups().changes).includes(HERO));
    await stageAndCommit('Change the hero');
    assert.deepEqual(paths(repo, repo.groups().outgoing), [HERO]);
    assert.equal(repo.stateOf(HERO)?.lock, 'mine');
    assert.equal(repo.stateOf(HERO)?.unpushed, true);
    const files = api.locks.getChildren().flatMap((n) => api.locks.getChildren(n)).filter((n) => (n as { state?: { path: string } }).state?.path === HERO);
    assert.equal(files.length, 1, 'the Locks view lists the hero');
    const item = api.locks.getTreeItem(files[0]);
    assert.equal(item.contextValue, 'lock-mine-unpushed');
    assert.match(String(item.description), /committed, not pushed/);

    await command('pyn.publishBranch', repo);
    assert.equal(repo.unpublished, undefined);
    assert.deepEqual(paths(repo, repo.groups().outgoing), []);
    assert.equal(repo.stateOf(HERO)?.unpushed, false);
    assert.ok(branchDoc().branches.some((b) => b.name === branch && b.ahead === 0), 'the server has the branch');
    assert.ok(!held().some((l) => l.path === HERO), 'the push released the lock');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('Sync publishes a branch the server does not have yet', async () => {
  const branch = `sync-${id}`;
  const rel = `sync/${id}.txt`;
  const created = stubDialogs({ showInputBox: branch });
  try {
    await command('pyn.createBranch', repo);
  } finally {
    created.restore();
  }
  assert.equal(repo.unpublished, branch);
  write(root(), rel, 'synced\n');
  await until(repo, 'the new file', () => paths(repo, repo.groups().changes).includes(rel));
  await stageAndCommit('Add a file to sync');
  assert.deepEqual(paths(repo, repo.groups().outgoing), [rel]);
  const dialogs = stubDialogs({ showWarningMessage: 'Publish Branch' });
  try {
    await command('pyn.sync', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes('not on the server yet')));
    assert.equal(repo.unpublished, undefined);
    assert.deepEqual(paths(repo, repo.groups().outgoing), []);
    assert.equal(repo.status.unpublished_commits, 0);
    assert.ok(branchDoc().branches.some((b) => b.name === branch && b.ahead === 0));
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  pyn('alice', 'switch', 'main');
  await repo.refresh();
  assert.equal(repo.status.branch, 'main');
});
