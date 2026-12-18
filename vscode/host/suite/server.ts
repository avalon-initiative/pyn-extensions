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
  fs.rmSync(path.join(root(), other), { force: true });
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

test('rows from two repositories are staged, unstaged and discarded each in its own', async () => {
  const Ctor = repo.constructor as new (root: string, name: string, cli: Repository['cli']) => Repository;
  const bobDir = env('PYN_BOB_DIR');
  const second = new Ctor(bobDir, 'bob', repo.cli);
  await second.start();
  api.repositories().push(second);
  const dialogs = stubDialogs({ showWarningMessage: 'Discard' });
  const read = (dir: string, rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');
  const [README, PLAYER] = ['README.md', 'scripts/player.gd'];
  const before = { readme: read(bobDir, README), player: read(root(), PLAYER), mine: read(root(), README) };
  try {
    // The path selected in bob's repository is edited in alice's too, where nobody selected it.
    write(root(), README, 'alice, not selected\n');
    write(root(), PLAYER, 'alice, selected\n');
    write(bobDir, README, 'bob, selected\n');
    await Promise.all([repo.refresh(), second.refresh()]);
    const rowIn = (r: Repository, group: 'changes' | 'staged', rel: string) => {
      const hit = r.groups()[group].find((x) => r.relative(x.resourceUri) === rel);
      assert.ok(hit, `${rel} in ${group}`);
      return hit;
    };
    const ours = (list: string[]) => list.filter((p) => p === README || p === PLAYER);
    const stagedNow = () => [repo, second].map((r) => ours(paths(r, r.groups().staged)));
    const rows = (group: 'changes' | 'staged') => [rowIn(repo, group, PLAYER), rowIn(second, group, README)];
    await command('pyn.stage', ...rows('changes'));
    assert.deepEqual(stagedNow(), [[PLAYER], [README]]);
    await command('pyn.unstage', ...rows('staged'));
    assert.deepEqual(stagedNow(), [[], []]);
    await command('pyn.discard', ...rows('changes'));
    assert.equal(read(root(), README), 'alice, not selected\n', 'an edit nobody selected stays');
    assert.equal(read(root(), PLAYER), before.player);
    assert.equal(read(bobDir, README), before.readme);
    const asked = dialogs.calls.find((c) => c.method === 'showWarningMessage')!.text;
    assert.ok(asked.includes(PLAYER) && asked.includes(`bob/${README}`), asked);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
    api.repositories().pop();
    second.dispose();
    pyn('alice', 'restore', '--staged', '--', README, PLAYER);
    pynAt(bobDir, env('PYN_BOB_CONFIG_DIR'), 'restore', '--staged', '--', README);
    write(root(), README, before.mine);
    write(root(), PLAYER, before.player);
    write(bobDir, README, before.readme);
    await repo.refresh();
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

const head = () => pynJson<{ head: string }>('alice', 'status').head;

// A branch with one commit of its own, left by a terminal while the window still shows the branch before it.
function branchWithCommit(name: string): void {
  pyn('alice', 'switch', '-c', name);
  write(root(), `branches/${name}.txt`, `${name}\n`);
  pyn('alice', 'add', '--', `branches/${name}.txt`);
  pyn('alice', 'commit', `--message=Work on ${name}`);
}

// Lets the file watcher's refresh pass, so the window's picture of the branch is what the next command starts from.
async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 1200));
  await repo.refresh();
}

test('Publish Branch, Push, Sync, Commit, Amend and Undo ask when a terminal moved to another branch', async () => {
  const [one, two] = [`seen-${id}`, `moved-${id}`];
  branchWithCommit(one);
  await settle();
  assert.equal(repo.unpublished, one);
  pyn('alice', 'switch', '-c', two);
  const tip = head();
  const dialogs = stubDialogs();
  try {
    const commands = ['pyn.publishBranch', 'pyn.push', 'pyn.sync', ...(repo.amend ? ['pyn.commitAmend'] : []), 'pyn.undoCommit'];
    for (const name of commands) {
      dialogs.calls.length = 0;
      await settle();
      pyn('alice', 'switch', one);
      await repo.refresh();
      pyn('alice', 'switch', two);
      repo.scm.inputBox.value = 'new message';
      await command(name, repo);
      const asked = dialogs.calls.find((c) => c.method === 'showWarningMessage');
      assert.ok(asked?.text.includes(`"${one}"`) && asked.text.includes(`"${two}"`), `${name}: ${JSON.stringify(dialogs.calls)}`);
      assert.equal(head(), tip, `${name} changed nothing`);
      assert.ok(!branchDoc().branches.some((b) => (b.name === one || b.name === two) && b.ahead !== undefined), `${name} published nothing`);
    }
    dialogs.calls.length = 0;
    await settle();
    write(root(), `branches/${two}-more.txt`, 'more\n');
    pyn('alice', 'add', '--', `branches/${two}-more.txt`);
    await settle();
    pyn('alice', 'switch', one);
    await repo.refresh();
    pyn('alice', 'switch', two);
    repo.scm.inputBox.value = 'Commit on the other branch';
    await command('pyn.commit', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes(`"${one}"`) && c.text.includes(`"${two}"`)), JSON.stringify(dialogs.calls));
    assert.equal(head(), tip, 'the commit was not made');
  } finally {
    dialogs.restore();
  }
  const publish = stubDialogs({ showWarningMessage: 'Publish' });
  try {
    pyn('alice', 'switch', one);
    await repo.refresh();
    pyn('alice', 'switch', two);
    await command('pyn.publishBranch', repo);
    const doc = branchDoc();
    assert.ok(doc.branches.some((b) => b.name === two && b.ahead === 0), 'confirmed: the branch it is on now is published');
    assert.ok(!doc.branches.some((b) => b.name === one && b.ahead !== undefined), 'and not the one the button named');
  } finally {
    publish.restore();
  }
  pyn('alice', 'restore', '--staged', '--', '.');
  fs.rmSync(path.join(root(), `branches/${two}-more.txt`), { force: true });
  pyn('alice', 'switch', 'main');
  await repo.refresh();
});

test('a branch switched while the files were being read stops Commit, Amend, Push and Undo', async () => {
  const [one, two] = [`read-${id}`, `during-${id}`];
  branchWithCommit(one);
  pyn('alice', 'switch', '-c', two);
  pyn('alice', 'switch', one);
  const tips = () => branchDoc().branches.filter((b) => b.name === one || b.name === two);
  const refresh = repo.refresh;
  const dialogs = stubDialogs({ showWarningMessage: 'Yes' });
  try {
    write(root(), `branches/${two}.txt`, 'x\n');
    pyn('alice', 'add', '--', `branches/${two}.txt`);
    await repo.refresh();
    const before = tips();
    for (const name of ['pyn.commit', 'pyn.push', 'pyn.publishBranch', ...(repo.amend ? ['pyn.commitAmend'] : []), 'pyn.undoCommit']) {
      pyn('alice', 'switch', one);
      await refresh.call(repo);
      dialogs.calls.length = 0;
      repo.scm.inputBox.value = 'message';
      // As if `status` read the branch first and then took long over the files.
      repo.refresh = async () => {
        await refresh.call(repo);
        pyn('alice', 'switch', two);
      };
      await command(name, repo);
      repo.refresh = refresh;
      assert.deepEqual(tips(), before, `${name} changed or published nothing`);
      assert.ok(dialogs.calls.some((c) => c.text.includes('while pyn was reading')), `${name}: ${JSON.stringify(dialogs.calls)}`);
    }
  } finally {
    repo.refresh = refresh;
    repo.scm.inputBox.value = '';
    dialogs.restore();
    pyn('alice', 'restore', '--staged', '--', `branches/${two}.txt`);
    fs.rmSync(path.join(root(), `branches/${two}.txt`), { force: true });
    pyn('alice', 'switch', 'main');
    await repo.refresh();
  }
});

test('Sync on a new branch with no commit says there is nothing to publish', async () => {
  const name = `empty-${id}`;
  pyn('alice', 'switch', '-c', name);
  await repo.refresh();
  const dialogs = stubDialogs();
  try {
    await command('pyn.sync', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showInformationMessage' && c.text.includes('nothing to publish')), JSON.stringify(dialogs.calls));
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  pyn('alice', 'switch', 'main');
  await repo.refresh();
});

test('a file named like a pattern is staged and unstaged alone', async () => {
  const [odd, plain] = [`pattern/tex[1]-${id}.txt`, `pattern/tex1-${id}.txt`];
  write(root(), odd, 'odd\n');
  write(root(), plain, 'plain\n');
  await until(repo, 'both files', () => paths(repo, repo.groups().changes).includes(odd) && paths(repo, repo.groups().changes).includes(plain));
  const oddOnly = `pattern/tex[[]1]-${id}.txt`;
  await command('pyn.stage', resource(repo.groups().changes, odd));
  assert.deepEqual(paths(repo, repo.groups().staged), [odd]);
  await command('pyn.stage', resource(repo.groups().changes, plain));
  await command('pyn.unstage', resource(repo.groups().staged, odd));
  assert.deepEqual(paths(repo, repo.groups().staged), [plain], oddOnly);
  await command('pyn.unstage', resource(repo.groups().staged, plain));
  for (const rel of [odd, plain]) fs.rmSync(path.join(root(), rel), { force: true });
  await repo.refresh();
});

test('Stage, Unstage, Discard and the lock commands act on every selected row', async () => {
  const rels = [`rows/${id}-a.txt`, `rows/${id}-b.txt`, `rows/${id}-c.txt`];
  for (const rel of rels) write(root(), rel, `${rel}\n`);
  await until(repo, 'the new files', () => rels.every((r) => paths(repo, repo.groups().changes).includes(r)));
  const rows = () => rels.map((r) => resource(repo.groups().changes, r));
  await command('pyn.stage', ...rows().slice(0, 2));
  assert.deepEqual(paths(repo, repo.groups().staged), rels.slice(0, 2), 'separate arguments, as the inline action passes them');
  await command('pyn.unstage', ...rels.slice(0, 2).map((r) => resource(repo.groups().staged, r)));
  assert.deepEqual(paths(repo, repo.groups().staged), []);
  await command('pyn.stage', rows()[0], rows());
  assert.deepEqual(paths(repo, repo.groups().staged), rels, 'the clicked row and the list, as the context menu passes them');
  await command('pyn.unstage', resource(repo.groups().staged, rels[0]), repo.groups().staged);
  assert.deepEqual(paths(repo, repo.groups().staged), [], 'a list of every selected row unstages them all');

  const dialogs = stubDialogs({ showWarningMessage: 'Discard' });
  try {
    for (const rel of rels) write(root(), rel, 'x\n');
    await command('pyn.stage', ...rows());
    repo.scm.inputBox.value = `Add rows ${id}`;
    await command('pyn.commit', repo);
    for (const rel of rels) write(root(), rel, 'edited\n');
    await until(repo, 'the edits', () => rels.every((r) => paths(repo, repo.groups().changes).includes(r)));
    await command('pyn.discard', ...rows().slice(0, 2));
    const left = paths(repo, repo.groups().changes).filter((p) => p.startsWith('rows/'));
    assert.deepEqual(left, [rels[2]], `two of three were discarded, left: ${left.join(', ')}; shown: ${JSON.stringify(dialogs.calls)}`);
    assert.equal(fs.readFileSync(path.join(root(), rels[0]), 'utf8'), 'x\n');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  fs.writeFileSync(path.join(root(), rels[2]), 'x\n');
  await command('pyn.push', repo);

  const both = [HERO, ARENA];
  await command('pyn.lock', repo.uriOf(HERO), repo.uriOf(ARENA));
  assert.deepEqual(held().filter((l) => l.owner === 'alice' && both.includes(l.path)).map((l) => l.path).sort(), [...both].sort());
  await command('pyn.unlock', repo.uriOf(HERO), [repo.uriOf(HERO), repo.uriOf(ARENA)]);
  assert.deepEqual(held().filter((l) => both.includes(l.path)), [], 'the clicked row and the list unlock both');
});

// Alice and bob change the same lines of each file, and alice's pull stops with the files in Merge Changes.
async function conflict(rels: string[]): Promise<void> {
  const bob = path.join(tempDir(), 'bob');
  const bobConfig = env('PYN_BOB_CONFIG_DIR');
  pynAt(path.dirname(bob), bobConfig, 'clone', 'alice/sample', bob);
  const as = (...args: string[]) => pynAt(bob, bobConfig, ...args);
  for (const rel of rels) write(bob, rel, 'one\ntwo\nthree\n');
  as('add', '.');
  as('commit', '--message=Base of a conflict');
  as('push');
  pyn('alice', 'update');
  for (const rel of rels) write(root(), rel, 'one\nALICE\nthree\n');
  pyn('alice', 'add', '.');
  pyn('alice', 'commit', '--message=Alice side');
  for (const rel of rels) write(bob, rel, 'one\nBOB\nthree\n');
  as('add', '.');
  as('commit', '--message=Bob side');
  as('push');
  fs.rmSync(path.dirname(bob), { recursive: true, force: true });
  try {
    pyn('alice', 'pull');
  } catch {
    // a conflict ends the pull with a failure
  }
  await until(repo, 'the merge group', () => rels.every((r) => paths(repo, repo.groups().merge).includes(r)));
}

test('Accept Current and Incoming ask before they replace a merge done by hand, and name the files', async () => {
  const rels = [`merge/${id}-a.txt`, `merge/${id}-b.txt`];
  await conflict(rels);
  const read = (rel: string) => fs.readFileSync(path.join(root(), rel), 'utf8');
  const untouched = read(rels[0]);
  assert.match(untouched, /^<<<<<<< /m);
  const dialogs = stubDialogs();
  try {
    await command('pyn.acceptCurrent', resource(repo.groups().merge, rels[0]));
    assert.equal(dialogs.calls.filter((c) => c.method === 'showWarningMessage').length, 0, 'an untouched conflict is replaced without a question');
    assert.equal(read(rels[0]), 'one\nALICE\nthree\n');
    await repo.refresh();

    write(root(), rels[1], 'one\nBY HAND\nthree\n');
    await command('pyn.acceptIncoming', resource(repo.groups().merge, rels[1]));
    const asked = dialogs.calls.find((c) => c.method === 'showWarningMessage');
    assert.ok(asked?.text.includes(rels[1]), JSON.stringify(dialogs.calls));
    assert.equal(read(rels[1]), 'one\nBY HAND\nthree\n', 'dismissed: the hand merge stays');

    dialogs.calls.length = 0;
    await command('pyn.acceptAllIncoming', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage'), 'the All forms always ask');
    assert.equal(read(rels[1]), 'one\nBY HAND\nthree\n');

    const replace = stubDialogs({ showWarningMessage: 'Replace' });
    try {
      await command('pyn.acceptAllIncoming', repo);
      assert.equal(read(rels[1]), 'one\nBOB\nthree\n', 'confirmed');
    } finally {
      replace.restore();
    }
  } finally {
    dialogs.restore();
  }
  pyn('alice', 'add', '.');
  pyn('alice', 'commit', '--message=Resolve');
  pyn('alice', 'push');
  await repo.refresh();
});

test('an editor or a notebook with unsaved changes counts as an edit before a checkout', async () => {
  const rel = `notebook-${id}.ipynb`;
  fs.writeFileSync(path.join(root(), rel), JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }));
  pyn('alice', 'add', '--', rel);
  pyn('alice', 'commit', `--message=Add ${rel}`);
  await repo.refresh();
  assert.deepEqual([paths(repo, repo.groups().changes), paths(repo, repo.groups().staged), paths(repo, repo.groups().merge)], [[], [], []], 'the only edit is the one in the editor');
  const dialogs = stubDialogs();
  try {
    const nb = await vscode.workspace.openNotebookDocument(repo.uriOf(rel));
    const edit = new vscode.WorkspaceEdit();
    edit.set(nb.uri, [vscode.NotebookEdit.insertCells(0, [new vscode.NotebookCellData(vscode.NotebookCellKind.Code, '1 + 1', 'python')])]);
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.equal(nb.isDirty, true);
    const entry = (await repo.log())[0];
    await command('pyn.checkoutCommit', { kind: 'commit', repo, entry });
    assert.ok(dialogs.calls.some((c) => c.method === 'showWarningMessage' && c.text.includes('local changes')), JSON.stringify(dialogs.calls));
    assert.notEqual(repo.status.branch, null, 'nothing was checked out');
    await command('workbench.action.files.revert');
  } finally {
    dialogs.restore();
    fs.rmSync(path.join(root(), rel), { force: true });
  }
});

const bobPushes = (rel: string, text: string, message: string) => {
  pyn('bob', 'update');
  write(env('PYN_BOB_DIR'), rel, text);
  pyn('bob', 'add', '.');
  pyn('bob', 'commit', `--message=${message}`);
  pyn('bob', 'push');
};
const bothAhead = (rel: string) =>
  until(repo, 'both sides ahead', () => repo.status.unpublished_commits === 1 && paths(repo, repo.groups().incoming).includes(rel)).catch((e) => {
    const seen = { unpublished: repo.status.unpublished_commits, counts: repo.status.counts, incoming: paths(repo, repo.groups().incoming) };
    throw new Error(`${e.message}: ${JSON.stringify(seen)}`);
  });
const read = (rel: string) => fs.readFileSync(path.join(root(), rel), 'utf8');
const texts = (calls: { method: string; text: string }[], method: string) => calls.filter((c) => c.method === method).map((c) => c.text);

test('Pull brings in what bob pushed and leaves nothing behind', async () => {
  const rel = `pull/${id}-clean.txt`;
  pyn('alice', 'push');
  await repo.refresh();
  bobPushes(rel, 'from bob\n', 'Bob adds a file to pull');
  await until(repo, 'the incoming file', () => paths(repo, repo.groups().incoming).includes(rel));
  const dialogs = stubDialogs();
  try {
    await command('pyn.pull', repo);
    assert.equal(read(rel), 'from bob\n');
    assert.deepEqual(paths(repo, repo.groups().incoming), []);
    assert.equal(repo.status.counts.behind ?? 0, 0);
    assert.deepEqual(dialogs.calls, []);
  } finally {
    dialogs.restore();
  }
});

test('Pull stops before it starts when a local edit is in its way, and the edit stays', async () => {
  const rel = `pull/${id}-edit.txt`;
  bobPushes(rel, 'one\n', 'Base of an edit');
  await command('pyn.pull', repo);
  write(root(), rel, 'mine\n');
  await until(repo, 'the edit in Changes', () => paths(repo, repo.groups().changes).includes(rel));
  bobPushes(rel, 'two\n', 'Bob changes it too');
  await until(repo, 'the incoming change', () => paths(repo, repo.groups().incoming).includes(rel));
  const dialogs = stubDialogs();
  try {
    await command('pyn.pull', repo);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => t.includes(`overwrite your changes to ${rel}`)), JSON.stringify(dialogs.calls));
    assert.equal(read(rel), 'mine\n');
    assert.ok(paths(repo, repo.groups().incoming).includes(rel), 'still behind');

    dialogs.calls.length = 0;
    write(root(), rel, 'one\n');
    await until(repo, 'the edit gone', () => !paths(repo, repo.groups().changes).includes(rel));
    const doc = await vscode.workspace.openTextDocument(repo.uriOf(rel));
    await vscode.window.showTextDocument(doc);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(0, 0), 'typed ');
    await vscode.workspace.applyEdit(edit);
    assert.equal(doc.isDirty, true);
    await command('pyn.pull', repo);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => t.includes('unsaved changes')), JSON.stringify(dialogs.calls));
    assert.equal(read(rel), 'one\n');
    assert.equal(doc.getText(), 'typed one\n', 'the unsaved text stays');
    await command('workbench.action.files.revert');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    dialogs.calls.length = 0;
    const other = `pull/${id}-other.txt`;
    write(root(), other, 'untouched\n');
    await until(repo, 'a new file', () => paths(repo, repo.groups().changes).includes(other));
    await command('pyn.pull', repo);
    assert.equal(read(rel), 'two\n');
    assert.equal(read(other), 'untouched\n', 'an edit the pull does not touch stays');
    noErrors(dialogs.calls);
    fs.rmSync(path.join(root(), other));
  } finally {
    dialogs.restore();
  }
});

test('Sync with commits on both sides pulls, merges and pushes', async () => {
  const mine = `pull/${id}-mine.txt`;
  const theirs = `pull/${id}-theirs.txt`;
  write(root(), mine, 'mine\n');
  await stageAndCommit(`Alice adds ${mine}`);
  bobPushes(theirs, 'theirs\n', 'Bob adds a file meanwhile');
  await bothAhead(theirs);
  const dialogs = stubDialogs();
  try {
    await command('pyn.sync', repo);
    assert.equal(read(theirs), 'theirs\n');
    assert.equal(repo.status.unpublished_commits, 0, `published: ${JSON.stringify(dialogs.calls)}`);
    assert.equal(repo.status.counts.behind ?? 0, 0);
    pyn('bob', 'update');
    assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), mine), 'utf8'), 'mine\n');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
});

test('Sync stops at a conflict, the merge is resolved in the editor, and Sync again pushes', async () => {
  const rel = `pull/${id}-conflict.txt`;
  bobPushes(rel, 'one\ntwo\nthree\n', 'Base of a conflict');
  await command('pyn.pull', repo);
  write(root(), rel, 'one\nALICE\nthree\n');
  await stageAndCommit('Alice side');
  bobPushes(rel, 'one\nBOB\nthree\n', 'Bob side');
  await bothAhead(rel);
  const dialogs = stubDialogs();
  try {
    await command('pyn.sync', repo);
    assert.deepEqual(paths(repo, repo.groups().merge), [rel]);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => /Resolve it in Merge Changes, stage it, commit, then Sync again/.test(t)), JSON.stringify(dialogs.calls));
    assert.equal(repo.status.unpublished_commits, 1, 'nothing was pushed');
    pyn('bob', 'update');
    assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), rel), 'utf8'), 'one\nBOB\nthree\n', 'the server still has bob\'s side');

    dialogs.calls.length = 0;
    await command('pyn.sync', repo);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => t.includes('merge is in progress')), 'Sync mid-merge says so');
    assert.equal(repo.status.unpublished_commits, 1);

    const doc = await vscode.workspace.openTextDocument(repo.uriOf(rel));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), 'one\nALICE AND BOB\nthree\n');
    await vscode.workspace.applyEdit(edit);
    await doc.save();
    await command('pyn.stage', resource(repo.groups().merge, rel));
    assert.equal(repo.merging, true);
    dialogs.calls.length = 0;
    const empty = stubDialogs({ showInputBox: '' });
    try {
      repo.scm.inputBox.value = '';
      await command('pyn.commit', repo);
      assert.ok(empty.calls.some((c) => c.method === 'showInputBox'), 'the empty message is asked about');
      assert.equal(empty.calls.filter((c) => c.method === 'showErrorMessage').length, 0, JSON.stringify(empty.calls));
    } finally {
      empty.restore();
    }
    await until(repo, 'the merge commit', () => !repo.merging && repo.status.unpublished_commits === 2);
    assert.match(await repo.lastMessage(), /^Merge/);
    await command('pyn.sync', repo);
    assert.equal(repo.status.unpublished_commits, 0);
    pyn('bob', 'update');
    assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), rel), 'utf8'), 'one\nALICE AND BOB\nthree\n');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  } finally {
    dialogs.restore();
  }
});

test('a refused push offers Pull and Push, and nothing is pushed until it is chosen', async () => {
  const mine = `pull/${id}-refused.txt`;
  const theirs = `pull/${id}-after.txt`;
  write(root(), mine, 'mine\n');
  await stageAndCommit(`Alice adds ${mine}`);
  bobPushes(theirs, 'theirs\n', 'Bob pushes first');
  await bothAhead(theirs);
  const dialogs = stubDialogs();
  try {
    await command('pyn.push', repo);
    const offered = texts(dialogs.calls, 'showWarningMessage').find((t) => t.includes('do not have'));
    assert.ok(offered, JSON.stringify(dialogs.calls));
    assert.equal(repo.status.unpublished_commits, 1, 'dismissed: nothing was pushed');
    assert.ok(!fs.existsSync(path.join(root(), theirs)), 'dismissed: nothing was pulled');
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  const choose = stubDialogs({ showWarningMessage: 'Pull and Push' });
  try {
    await command('pyn.push', repo);
    assert.equal(read(theirs), 'theirs\n');
    assert.equal(repo.status.unpublished_commits, 0);
    pyn('bob', 'update');
    assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), mine), 'utf8'), 'mine\n');
    noErrors(choose.calls);
  } finally {
    choose.restore();
  }
});

test('an edit to a file bob changed stops Sync and Update, and after a commit Sync merges both', async () => {
  const rel = `pull/${id}-both.txt`;
  bobPushes(rel, '1\n2\n3\n4\n5\n6\n', 'Base of both');
  await command('pyn.pull', repo);
  bobPushes(rel, '1\n2\n3\n4\n5\n6 bob\n', 'Bob changes the end');
  write(root(), rel, '1 alice\n2\n3\n4\n5\n6\n');
  await until(repo, 'both changes', () => paths(repo, repo.groups().incoming).includes(rel) && paths(repo, repo.groups().changes).includes(rel));
  const dialogs = stubDialogs();
  try {
    for (const name of ['pyn.sync', 'pyn.update']) {
      dialogs.calls.length = 0;
      await command(name, repo);
      assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => t.includes(rel)), `${name}: ${JSON.stringify(dialogs.calls)}`);
      assert.ok(paths(repo, repo.groups().incoming).includes(rel), `${name} did not move past bob's version`);
    }
    await stageAndCommit('Alice changes the start');
    await command('pyn.sync', repo);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
  }
  pyn('bob', 'update');
  assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), rel), 'utf8'), '1 alice\n2\n3\n4\n5\n6 bob\n', 'both changes are on the server');
});

test('Sync offers a pull when bob only deleted a file', async () => {
  const gone = `pull/${id}-gone.txt`;
  bobPushes(gone, 'x\n', 'A file to delete');
  await command('pyn.pull', repo);
  pyn('bob', 'rm', '--', gone);
  pyn('bob', 'commit', '--message=Delete it');
  pyn('bob', 'push');
  const mine = `pull/${id}-kept.txt`;
  write(root(), mine, 'mine\n');
  await stageAndCommit(`Alice adds ${mine}`);
  const dialogs = stubDialogs({ showWarningMessage: 'Pull and Push' });
  try {
    await command('pyn.sync', repo);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').length, 'a pull was offered');
    noErrors(dialogs.calls);
    assert.equal(repo.status.unpublished_commits, 0);
    assert.ok(!fs.existsSync(path.join(root(), gone)), 'the deletion came in');
  } finally {
    dialogs.restore();
  }
  pyn('bob', 'update');
  assert.ok(fs.existsSync(path.join(env('PYN_BOB_DIR'), mine)));
});

test('Abort Merge puts the files back after a pull that conflicted', async () => {
  const rel = `pull/${id}-abort.txt`;
  bobPushes(rel, 'one\ntwo\nthree\n', 'Base of an abort');
  await command('pyn.pull', repo);
  write(root(), rel, 'one\nALICE\nthree\n');
  await stageAndCommit('Alice side of an abort');
  bobPushes(rel, 'one\nBOB\nthree\n', 'Bob side of an abort');
  await bothAhead(rel);
  const dialogs = stubDialogs();
  try {
    await command('pyn.pull', repo);
    assert.deepEqual(paths(repo, repo.groups().merge), [rel]);
    assert.equal(repo.merging, true);
    await command('pyn.abortMerge', repo);
    assert.equal(repo.merging, true, 'dismissed: the merge stays');
    const yes = stubDialogs({ showWarningMessage: 'Abort Merge' });
    try {
      await command('pyn.abortMerge', repo);
    } finally {
      yes.restore();
    }
    assert.deepEqual(paths(repo, repo.groups().merge), []);
    assert.equal(repo.merging, false);
    assert.equal(read(rel), 'one\nALICE\nthree\n');
    assert.equal(repo.status.unpublished_commits, 1, 'the commit stays');
  } finally {
    dialogs.restore();
  }
  await command('pyn.pull', repo);
  write(root(), rel, 'one\nBOTH\nthree\n');
  pyn('alice', 'add', '.');
  pyn('alice', 'commit', '--message=Resolve an abort');
  pyn('alice', 'push');
  await repo.refresh();
});

const stagedPaths = () =>
  (JSON.parse(pyn('alice', '--json', 'status').trim().split('\n').pop()!) as { files: { path: string; staged: string }[] }).files
    .filter((f) => f.staged !== '-')
    .map((f) => f.path);

// Gives the merge up, then pulls again and publishes a resolution, so the next test starts level with the server.
async function settleConflict(rel: string): Promise<void> {
  pyn('alice', 'pull', '--abort');
  try {
    pyn('alice', 'pull');
  } catch {
    // a conflict ends the pull with a failure
  }
  write(root(), rel, 'one\nBOTH\nthree\n');
  pyn('alice', 'add', '.');
  pyn('alice', 'commit', '--message=Settle a conflict');
  pyn('alice', 'push');
  await repo.refresh();
}

test('Stage All asks before it stages a file that still has conflict markers', async () => {
  const rel = `pull/${id}-markers.txt`;
  await conflict([rel]);
  const dialogs = stubDialogs();
  try {
    await command('pyn.stageAll', repo);
    assert.ok(texts(dialogs.calls, 'showWarningMessage').some((t) => t.includes(`${rel} still contains conflict markers`)), JSON.stringify(dialogs.calls));
    assert.deepEqual(stagedPaths(), [], 'dismissed: nothing is staged');
    const yes = stubDialogs({ showWarningMessage: 'Stage' });
    try {
      await command('pyn.stageAll', repo);
    } finally {
      yes.restore();
    }
    assert.deepEqual(stagedPaths(), [rel], 'confirmed: staged');
  } finally {
    dialogs.restore();
    await settleConflict(rel);
  }
});

test('Commit stops while files are in Merge Changes and names them', async () => {
  const rel = `pull/${id}-commit.txt`;
  await conflict([rel]);
  const dialogs = stubDialogs();
  try {
    repo.scm.inputBox.value = 'Too early';
    await command('pyn.commit', repo);
    const warned = texts(dialogs.calls, 'showWarningMessage');
    assert.ok(warned.some((t) => t.includes(rel) && /stage it/.test(t)), JSON.stringify(dialogs.calls));
    assert.ok(!dialogs.calls.some((c) => /no changes to commit|Stage all/i.test(c.text)), JSON.stringify(dialogs.calls));
    assert.equal(repo.merging, true);
  } finally {
    dialogs.restore();
    repo.scm.inputBox.value = '';
    await settleConflict(rel);
  }
});

test('a file that is untracked here and on the server stops Pull, Update and Sync, and is asked about before staging', async () => {
  const rel = `clash/${id}.txt`;
  bobPushes(rel, 'bob\n', 'Bob adds a file alice already has');
  write(root(), rel, 'alice\n');
  await until(repo, 'the clash', () => repo.clashing.includes(rel));
  const fresh = `clash/${id}-fresh.txt`;
  const dialogs = stubDialogs();
  const warned = () => texts(dialogs.calls, 'showWarningMessage');
  try {
    for (const name of ['pyn.pull', 'pyn.update', 'pyn.sync']) {
      dialogs.calls.length = 0;
      await command(name, repo);
      assert.ok(warned().some((t) => t.includes(rel) && t.includes('Rename, move or delete the local file')), `${name}: ${JSON.stringify(dialogs.calls)}`);
      assert.equal(read(rel), 'alice\n');
    }
    pyn('bob', 'update');
    assert.equal(fs.readFileSync(path.join(env('PYN_BOB_DIR'), rel), 'utf8'), 'bob\n', 'the teammate\'s file is untouched');

    dialogs.calls.length = 0;
    await command('pyn.stageAll', repo);
    assert.ok(warned().some((t) => t.includes(rel) && t.includes('exists on the server')), JSON.stringify(dialogs.calls));
    assert.ok(!stagedPaths().includes(rel), 'dismissed: Stage All left it');
    dialogs.calls.length = 0;
    await command('pyn.stage', resource(repo.groups().changes, rel));
    assert.ok(warned().some((t) => t.includes(rel)), JSON.stringify(dialogs.calls));
    assert.ok(!stagedPaths().includes(rel), 'dismissed: Stage left it');

    write(root(), rel, 'bob\n');
    write(root(), fresh, 'new here\n');
    await until(repo, 'both files', () => paths(repo, repo.groups().changes).includes(fresh) && paths(repo, repo.groups().changes).includes(rel));
    dialogs.calls.length = 0;
    await command('pyn.pull', repo);
    await command('pyn.stageAll', repo);
    assert.deepEqual(warned().filter((t) => /Rename|exists on the server/.test(t)), [], `the same content and a new file are no clash: ${JSON.stringify(dialogs.calls)}`);
    noErrors(dialogs.calls);
  } finally {
    dialogs.restore();
    fs.rmSync(path.join(root(), rel), { force: true });
    fs.rmSync(path.join(root(), fresh), { force: true });
    pyn('alice', 'restore', '--staged', '--', '.');
    await repo.refresh();
  }
});

test('Abort Merge refuses while a file the merge brought in cleanly has been edited, and says which', async () => {
  const hit = `pull/${id}-hit.txt`;
  const clean = `pull/${id}-clean2.txt`;
  const added = `pull/${id}-added.txt`;
  const lines = (first: string, last: string) => `${first}\nb\nc\nd\ne\nf\ng\n${last}\n`;
  bobPushes(hit, 'one\ntwo\nthree\n', 'Base of the conflict');
  bobPushes(clean, lines('a', 'h'), 'Base of a clean merge');
  await command('pyn.pull', repo);
  write(root(), hit, 'one\nALICE\nthree\n');
  write(root(), clean, lines('A', 'h'));
  await stageAndCommit('Alice side of an abort with edits');
  bobPushes(hit, 'one\nBOB\nthree\n', 'Bob side');
  bobPushes(clean, lines('a', 'H'), 'Bob changes the other end');
  bobPushes(added, 'from the pull\n', 'Bob adds a file');
  await bothAhead(hit);
  const dialogs = stubDialogs({ showWarningMessage: 'Abort Merge' });
  const refused = () => texts(dialogs.calls, 'showWarningMessage').filter((t) => t.includes('brought in by the merge'));
  try {
    await command('pyn.pull', repo);
    assert.deepEqual(paths(repo, repo.groups().merge), [hit]);
    const merged = read(clean);
    write(root(), clean, `${merged}typed after the merge\n`);
    await until(repo, 'the edit', () => paths(repo, repo.groups().changes).includes(clean));
    await command('pyn.abortMerge', repo);
    assert.equal(refused().length, 1, JSON.stringify(dialogs.calls));
    assert.ok(refused()[0].includes(clean));
    assert.equal(repo.merging, true, 'the merge stays');
    assert.ok(read(clean).endsWith('typed after the merge\n'), 'the edit stays');

    write(root(), clean, merged);
    write(root(), added, 'from the pull\nand mine\n');
    pyn('alice', 'add', '--', added);
    await until(repo, 'the staged edit', () => paths(repo, repo.groups().staged).includes(added));
    dialogs.calls.length = 0;
    await command('pyn.abortMerge', repo);
    assert.ok(refused()[0]?.includes(added), `a file the pull added and staged again: ${JSON.stringify(dialogs.calls)}`);
    assert.equal(read(added), 'from the pull\nand mine\n');
    pyn('alice', 'restore', '--staged', '--', added);
    write(root(), added, 'from the pull\n');

    await until(repo, 'no edits', () => !paths(repo, repo.groups().changes).includes(added) && !paths(repo, repo.groups().staged).includes(added));
    const doc = await vscode.workspace.openTextDocument(repo.uriOf(clean));
    await vscode.window.showTextDocument(doc);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(0, 0), 'unsaved ');
    await vscode.workspace.applyEdit(edit);
    dialogs.calls.length = 0;
    await command('pyn.abortMerge', repo);
    assert.ok(refused()[0]?.includes(clean), `an unsaved editor counts: ${JSON.stringify(dialogs.calls)}`);
    assert.equal(repo.merging, true);
    await command('workbench.action.files.revert');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    dialogs.calls.length = 0;
    await command('pyn.abortMerge', repo);
    assert.equal(refused().length, 0);
    assert.equal(repo.merging, false, 'nothing edited: the merge is given up');
  } finally {
    dialogs.restore();
  }
  await command('pyn.pull', repo);
  write(root(), hit, 'one\nBOTH\nthree\n');
  pyn('alice', 'add', '.');
  pyn('alice', 'commit', '--message=Resolve an abort with edits');
  pyn('alice', 'push');
  await repo.refresh();
});

test('a server that stops answering is reported, and a repository that cannot start is kept and comes back', async () => {
  const dir = tempDir();
  const flag = path.join(dir, 'flag');
  const wrapper = (name: string) => {
    const file = path.join(dir, name);
    fs.writeFileSync(
      file,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "const { spawn } = require('node:child_process');",
        'const args = process.argv.slice(2);',
        `const flag = fs.existsSync(${JSON.stringify(flag)}) ? fs.readFileSync(${JSON.stringify(flag)}, 'utf8') : '';`,
        "const local = args[0] === '--version' || args[0] === 'config' || args.includes('--help') || args.includes('locks');",
        "const hang = () => setInterval(() => {}, 1000);",
        "const run = () => spawn(process.env.REAL, args, { stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 1));",
        "if (flag === 'silent' && !local) hang();",
        "else if (flag === 'slow' && args.includes('whoami')) hang();",
        "else if (flag === 'slow' && args[0] === 'update') setTimeout(run, 7000);",
        'else run();',
      ].join('\n'),
      { mode: 0o755 },
    );
    return file;
  };
  const original = vscode.workspace.getConfiguration('pyn').get<string>('path');
  const limits = api.cli.limits;
  process.env.REAL = env('PYN_BIN');
  const reopened = async (old: Repository) => {
    for (let i = 0; i < 200 && (!api.repositories()[0] || api.repositories()[0] === old); i++) await new Promise((r) => setTimeout(r, 100));
    repo = api.repositories()[0];
  };
  const setPath = async (file: string) => {
    const old = repo;
    await vscode.workspace.getConfiguration('pyn').update('path', file, vscode.ConfigurationTarget.Global);
    await reopened(old);
  };
  const dialogs = stubDialogs();
  try {
    api.cli.limits = { afterMs: 1000, probeMs: 3000, everyMs: 3000 };
    fs.writeFileSync(flag, '');
    await setPath(wrapper('pyn-a'));
    await until(repo, 'the repository to start', () => repo.started);

    fs.writeFileSync(flag, 'silent');
    const started = Date.now();
    await command('pyn.lock', repo.uriOf(HERO));
    assert.ok(Date.now() - started < 20000, 'the lock did not wait for ever');
    assert.ok(dialogs.calls.some((c) => c.method === 'showErrorMessage' && c.text.includes('is not answering')), JSON.stringify(dialogs.calls));
    assert.ok(!held().some((l) => l.path === HERO), 'nothing was locked');

    dialogs.calls.length = 0;
    await setPath(wrapper('pyn-b'));
    assert.equal(repo.started, false, 'a repository that cannot reach its server is not dropped');
    assert.equal(api.repositories().length, 1);
    for (let i = 0; i < 100 && !dialogs.calls.some((c) => c.method === 'showErrorMessage'); i++) await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 3; i++) await repo.refresh().catch(() => undefined);
    const told = dialogs.calls.filter((c) => c.method === 'showErrorMessage' && c.text.includes('is not answering'));
    assert.equal(told.length, 1, `told once: ${JSON.stringify(dialogs.calls)}`);
    fs.writeFileSync(flag, '');
    await command('pyn.refresh');
    assert.equal(repo.started, true, 'it comes back without a reload');
    assert.equal(repo.me, 'alice');

    dialogs.calls.length = 0;
    fs.writeFileSync(flag, 'slow');
    await command('pyn.update', repo);
    const waiting = dialogs.calls.filter((c) => c.method === 'showWarningMessage' && c.text.includes('still waiting'));
    assert.equal(waiting.length, 1, JSON.stringify(dialogs.calls));
    noErrors(dialogs.calls);
  } finally {
    api.cli.limits = limits;
    dialogs.restore();
    delete process.env.REAL;
    const old = repo;
    await vscode.workspace.getConfiguration('pyn').update('path', original ?? env('PYN_BIN'), vscode.ConfigurationTarget.Global);
    await reopened(old);
    await until(repo, 'the repository to start again', () => repo.started, 20000).catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
