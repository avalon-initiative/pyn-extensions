import { strict as assert } from 'node:assert';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, TestContext } from 'node:test';
import { Cli, PynError } from '../src/cli';

const executableOnly = { skip: process.platform === 'win32' };

async function fixture(t: TestContext, stdout: string, stderr: string, exit: number, args: string[]) {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'fixture');
  await writeFile(bin, [
    '#!/usr/bin/env node',
    "const assert = require('node:assert/strict');",
    `assert.deepEqual(process.argv.slice(2), ${JSON.stringify(args)});`,
    "assert.equal(process.env.NO_COLOR, '1');",
    `process.stdout.write(${JSON.stringify(stdout)});`,
    `process.stderr.write(${JSON.stringify(stderr)});`,
    `process.exitCode = ${exit};`,
  ].join('\n'), { mode: 0o700 });
  return { cwd, cli: new Cli(() => bin, () => {}) };
}

function isPynError(code: string, message: string, exit: number) {
  return (error: unknown) => {
    assert.ok(error instanceof PynError);
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    assert.equal(error.exit, exit);
    return true;
  };
}

test('json returns the final success document', executableOnly, async (t) => {
  const doc = { version: 1, files: ['sample.txt'] };
  const { cwd, cli } = await fixture(t, `progress\n${JSON.stringify(doc)}\n`, '', 0, ['--json', 'status']);
  assert.deepEqual(await cli.json(cwd, ['status']), doc);
});

test('json preserves the code, detail and exit of a structured error', executableOnly, async (t) => {
  const detail = { code: 'lock_held', message: 'File is locked', status: 409 };
  const { cwd, cli } = await fixture(t, JSON.stringify({ version: 1, error: detail }), '', 7, ['--json', 'lock']);
  await assert.rejects(cli.json(cwd, ['lock']), (error: unknown) => {
    isPynError('lock_held', 'File is locked', 7)(error);
    assert.ok(error instanceof PynError);
    assert.deepEqual(error.detail, detail);
    return true;
  });
});

test('json uses the first stderr line when stdout is invalid JSON', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, 'not JSON', 'First diagnostic\nMore context\n', 4, ['--json', 'status']);
  await assert.rejects(cli.json(cwd, ['status']), isPynError('error', 'First diagnostic', 4));
});

test('json falls back to a command error for a nonzero exit without a document', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, '', '', 12, ['--json', 'status']);
  await assert.rejects(cli.json(cwd, ['status']), isPynError('error', 'pyn status failed', 12));
});

test('json maps a missing binary to not_found', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'missing-pyn');
  const cli = new Cli(() => bin, () => {});
  await assert.rejects(cli.json(cwd, ['status']), (error: unknown) => {
    assert.ok(error instanceof PynError);
    assert.equal(error.code, 'not_found');
    assert.ok(error.message.includes(bin));
    return true;
  });
});

test('exec keeps the last three stderr lines on failure', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, 'stdout fallback', 'omitted\nline two\nline three\nline four\n', 8, ['push']);
  await assert.rejects(cli.exec(cwd, ['push']), isPynError('error', 'line two\nline three\nline four', 8));
});

test('report writes a failure to the log', () => {
  const lines: string[] = [];
  new Cli(() => 'pyn', (l) => lines.push(l)).report(new PynError('server unreachable', 'network'));
  assert.deepEqual(lines, ['error: server unreachable']);
});
