import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { PynApi } from '../../src/extension';
import type { Repository } from '../../src/repository';
import { activate, canServerless, command, env, paths, stubDialogs, tempDir, test, until, write } from './harness';

let api: PynApi;
let repo: Repository;

test('a repository with no server opens with Source Control and no server commands', async () => {
  api = await activate();
  assert.equal(api.repositories().length, 1);
  repo = api.repositories()[0];
  assert.equal(repo.serverless, true);
  assert.equal(repo.me, '');
  assert.deepEqual(api.locks.getChildren(), [], 'the Locks view stays empty');
});

test('stage and commit work with no server, and server commands only explain', async () => {
  const dialogs = stubDialogs();
  try {
    write(env('PYN_SOLO_DIR'), 'a.txt', 'solo\n');
    await until(repo, 'the new file', () => paths(repo, repo.groups().changes).includes('a.txt'));
    await command('pyn.stageAll', repo);
    assert.ok(paths(repo, repo.groups().staged).includes('a.txt'));
    repo.scm.inputBox.value = 'First commit';
    await command('pyn.commit', repo);
    await repo.refresh();
    assert.deepEqual(paths(repo, repo.groups().staged), []);
    assert.deepEqual(paths(repo, repo.groups().outgoing), [], 'nothing is outgoing with no server');
    await command('pyn.push', repo);
    assert.ok(dialogs.calls.some((c) => c.method === 'showInformationMessage' && c.text.includes('no server')));
    assert.deepEqual(dialogs.calls.filter((c) => c.method === 'showErrorMessage'), []);
    assert.ok(vscode.extensions.getExtension('avalon-initiative.pyn')?.isActive);
  } finally {
    dialogs.restore();
  }
});

test('Initialize Repository works with a CLI that has serverless support', async () => {
  assert.ok(canServerless(env('PYN_BIN')));
  const dir = tempDir();
  const dialogs = stubDialogs();
  try {
    await command('pyn.init', vscode.Uri.file(dir));
    assert.ok(fs.existsSync(path.join(dir, '.pyn')));
    assert.deepEqual(dialogs.calls.filter((c) => c.method === 'showErrorMessage'), []);
  } finally {
    dialogs.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
