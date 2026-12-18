import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Repository } from '../../src/repository';
import type { PynApi } from '../../src/extension';
import { activate, canServerless, command, env, failRefresh, paths, pyn, pynAt, pynJson, stubDialogs, tempDir, test, until, write } from './harness';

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
    assert.equal(repo.noUpstream, branch);
    assert.equal(repo.unpublished, undefined, 'a branch with no commit of its own has nothing to publish');
    let titles = (repo.scm.statusBarCommands ?? []).map((c) => c.title);
    assert.ok(!titles.some((t) => t.includes('Publish Branch')), titles.join(' | '));
    await command('pyn.publishBranch', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showInformationMessage' && c.text.includes('nothing to publish')));
    assert.equal(branchDoc().branches.find((b) => b.name === branch)?.ahead, undefined, 'nothing was published');

    await command('pyn.lock', repo.uriOf(HERO));
    write(root(), HERO, Buffer.from(`edited ${id}`));
    await until(repo, 'the edited art in Changes', () => paths(repo, repo.groups().changes).includes(HERO));
    await stageAndCommit('Change the hero');
    assert.equal(repo.unpublished, branch);
    titles = (repo.scm.statusBarCommands ?? []).map((c) => c.title);
    assert.ok(titles.some((t) => t.includes('Publish Branch')), titles.join(' | '));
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
  assert.equal(repo.noUpstream, branch);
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

const ARENA = 'levels/arena.tscn';

async function arenaRevision(): Promise<vscode.TimelineItem & { rev: { ref?: unknown } }> {
  const timeline = await api.timeline.provideTimeline(repo.uriOf(ARENA));
  const item = timeline.items.find((i) => (i as { rev?: { ref?: unknown } }).rev?.ref);
  assert.ok(item, 'the arena has a published revision');
  return item as vscode.TimelineItem & { rev: { ref?: unknown } };
}

test('Check Out This Version reads the file again and asks before it overwrites an edit', async () => {
  const dialogs = stubDialogs();
  try {
    await command('pyn.lock', repo.uriOf(ARENA));
    const item = await arenaRevision();
    await repo.refresh();
    write(root(), ARENA, 'edited in a terminal\n');
    await command('pyn.checkoutVersion', item);
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes('has local changes')), JSON.stringify(dialogs.calls));
    assert.equal(fs.readFileSync(path.join(root(), ARENA), 'utf8'), 'edited in a terminal\n');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('Check Out This Version counts an editor with unsaved changes as an edit', async () => {
  pyn('alice', 'checkout', '--yes', '--', ARENA);
  await repo.refresh();
  const dialogs = stubDialogs();
  try {
    const item = await arenaRevision();
    const uri = repo.uriOf(ARENA);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 0), '; unsaved\n');
    await vscode.workspace.applyEdit(edit);
    assert.equal(doc.isDirty, true);
    const before = fs.readFileSync(path.join(root(), ARENA), 'utf8');
    await command('pyn.checkoutVersion', item);
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes('has local changes')), JSON.stringify(dialogs.calls));
    assert.equal(fs.readFileSync(path.join(root(), ARENA), 'utf8'), before);
    await command('workbench.action.files.revert');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('a command that cannot refresh stops with the message and changes nothing', async () => {
  const item = await arenaRevision();
  write(root(), ARENA, 'precious\n');
  const dialogs = stubDialogs({ showWarningMessage: 'Discard and Check Out' });
  const undo = failRefresh(repo, 'server did not answer');
  try {
    await command('pyn.checkoutVersion', item);
    assert.equal(fs.readFileSync(path.join(root(), ARENA), 'utf8'), 'precious\n');
    assert.ok(dialogs.calls.some((c) => c.method === 'showErrorMessage' && c.text.includes('server did not answer')), JSON.stringify(dialogs.calls));
    assert.ok(!dialogs.calls.some((c) => c.method === 'showWarningMessage'));
  } finally {
    undo();
    dialogs.restore();
  }
  pyn('alice', 'checkout', '--yes', '--', ARENA);
  await command('pyn.unlock', repo.uriOf(ARENA));
  await repo.refresh();
});

test('Commit reads what is staged again, so files staged in a terminal are the only ones committed', async () => {
  const [staged, other] = [`term/${id}-a.txt`, `term/${id}-b.txt`];
  write(root(), staged, 'a\n');
  write(root(), other, 'b\n');
  await until(repo, 'both new files', () => paths(repo, repo.groups().changes).length >= 2);
  pyn('alice', 'add', '--', staged);
  const dialogs = stubDialogs({ showWarningMessage: 'Yes' });
  try {
    repo.scm.inputBox.value = 'Only the staged file';
    await command('pyn.commit', repo);
    assert.ok(!dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes('no staged changes')), JSON.stringify(dialogs.calls));
    assert.deepEqual(pyn('alice', 'log', '-1', '--format=%B').trim(), 'Only the staged file');
    assert.deepEqual(paths(repo, repo.groups().changes), [other], 'the unstaged file stays out of the commit');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  await command('pyn.push', repo);
});

test('Commit stops when it cannot read the staged files', async () => {
  const rel = `term/${id}-c.txt`;
  write(root(), rel, 'c\n');
  await until(repo, 'the new file', () => paths(repo, repo.groups().changes).includes(rel));
  await command('pyn.stageAll', repo);
  const dialogs = stubDialogs({ showWarningMessage: 'Yes' });
  const undo = failRefresh(repo, 'server did not answer');
  const before = pyn('alice', 'log', '-1', '--format=%B');
  try {
    repo.scm.inputBox.value = 'Must not happen';
    await command('pyn.commit', repo);
    assert.equal(pyn('alice', 'log', '-1', '--format=%B'), before, 'no commit was made');
    assert.ok(dialogs.calls.some((c) => c.method === 'showErrorMessage' && c.text.includes('server did not answer')));
  } finally {
    undo();
    dialogs.restore();
  }
  repo.scm.inputBox.value = '';
  pyn('alice', 'restore', '--staged', '--', '.');
  fs.rmSync(path.join(root(), rel), { force: true });
  await repo.refresh();
});

test('Stage All on an empty group acts on the repository the group belongs to', async () => {
  const Ctor = repo.constructor as new (root: string, name: string, cli: Repository['cli']) => Repository;
  const second = new Ctor(env('PYN_BOB_DIR'), 'bob', repo.cli);
  await second.start();
  api.repositories().push(second);
  const [mine, theirs] = [`group/${id}-alice.txt`, `group/${id}-bob.txt`];
  const dialogs = stubDialogs();
  try {
    write(root(), mine, 'alice\n');
    write(env('PYN_BOB_DIR'), theirs, 'bob\n');
    const empty = (second as unknown as { workingGroup: unknown }).workingGroup;
    assert.deepEqual((empty as { resourceStates: unknown[] }).resourceStates, []);
    await command('pyn.stageAll', empty);
    const staged = (dir: string, config: string) =>
      (JSON.parse(pynAt(dir, config, '--json', 'status').trim().split('\n').pop()!) as { files: { path: string; staged: string }[] }).files
        .filter((f) => f.staged !== '-')
        .map((f) => f.path);
    const [inBob, inAlice] = [staged(env('PYN_BOB_DIR'), env('PYN_CONFIG_DIR')), staged(root(), env('PYN_CONFIG_DIR'))];
    assert.deepEqual(inBob, [theirs], `bob has ${inBob}`);
    assert.deepEqual(inAlice, [], `alice has ${inAlice}: the other repository is untouched`);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
    api.repositories().pop();
    second.dispose();
    fs.rmSync(path.join(root(), mine), { force: true });
  }
});

test('Initialize Repository needs a CLI that works with no server, and creates nothing otherwise', async () => {
  const dir = tempDir();
  const dialogs = stubDialogs();
  try {
    await command('pyn.init', vscode.Uri.file(dir));
    if (canServerless(env('PYN_BIN'))) {
      assert.ok(fs.existsSync(path.join(dir, '.pyn')));
    } else {
      assert.deepEqual(fs.readdirSync(dir), [], 'nothing was created');
      assert.ok(dialogs.calls.some((c) => c.method === 'showErrorMessage' && c.text.includes('0.4.8')), JSON.stringify(dialogs.calls));
    }
  } finally {
    dialogs.restore();
    fs.rmSync(dir, { recursive: true, force: true });
    repo = api.repositories()[0];
  }
});

test('a repository with no server that the CLI cannot start says 0.4.8 is needed', async () => {
  if (canServerless(env('PYN_BIN'))) return;
  const dir = tempDir();
  const config = tempDir();
  try {
    pynAt(dir, config, 'init');
    const Ctor = repo.constructor as new (root: string, name: string, cli: Repository['cli']) => Repository;
    const solo = new Ctor(dir, 'solo', repo.cli);
    try {
      await assert.rejects(solo.start(), (e: unknown) => (e as { code?: string }).code === 'cli_too_old' && String((e as Error).message).includes('0.4.8'));
    } finally {
      solo.dispose();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(config, { recursive: true, force: true });
  }
});
