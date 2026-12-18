import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

async function script(t: TestContext, body: string): Promise<{ cwd: string; bin: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'fixture');
  await writeFile(bin, `#!/usr/bin/env node\n${body}`, { mode: 0o700 });
  return { cwd, bin };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('text split between two chunks is decoded whole', executableOnly, async (t) => {
  const { cwd, bin } = await script(
    t,
    [
      "const b = Buffer.from('{\"x\":\"héllo wörld ☃\"}\\n');",
      'const cut = b.indexOf(0xc3) + 1;',
      'process.stdout.write(b.subarray(0, cut));',
      'setTimeout(() => process.stdout.write(b.subarray(cut)), 100);',
    ].join('\n'),
  );
  const r = await new Cli(() => bin, () => {}).run(cwd, ['x']);
  assert.equal(r.stdout.trim(), '{"x":"héllo wörld ☃"}');
});

test('the lock watcher decodes lines split between chunks', executableOnly, async (t) => {
  const { cwd, bin } = await script(
    t,
    [
      "const b = Buffer.from('{\"path\":\"é☃.png\"}\\n');",
      'process.stdout.write(b.subarray(0, 10));',
      'setTimeout(() => process.stdout.write(b.subarray(10)), 100);',
    ].join('\n'),
  );
  const line = await new Promise<string>((resolve) => new Cli(() => bin, () => {}).spawnLines(cwd, ['locks'], resolve));
  assert.equal(line, '{"path":"é☃.png"}');
});

test('a query that gets no answer is killed and the next one works', executableOnly, async (t) => {
  const { cwd, bin } = await script(
    t,
    [
      "const fs = require('node:fs');",
      "const marker = process.argv[3];",
      "if (!fs.existsSync(marker)) { fs.writeFileSync(marker, String(process.pid)); setInterval(() => {}, 1000); }",
      "else process.stdout.write('{\"version\":1,\"ok\":true}\\n');",
    ].join('\n'),
  );
  const marker = join(cwd, 'pid');
  const cli = new Cli(() => bin, () => {}, 1500);
  await assert.rejects(cli.query(cwd, [marker]), (e: unknown) => {
    assert.ok(e instanceof PynError);
    assert.equal(e.code, 'timeout');
    return true;
  });
  const pid = Number(await readFile(marker, 'utf8'));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(alive(pid), false, 'the stuck process is gone');
  assert.deepEqual(await cli.query(cwd, [marker]), { version: 1, ok: true });
});

test('a long command has no time limit', executableOnly, async (t) => {
  const { cwd, bin } = await script(t, "setTimeout(() => process.stdout.write('done'), 600);");
  const r = await new Cli(() => bin, () => {}, 100).run(cwd, ['push']);
  assert.equal(r.stdout, 'done');
});

test('serverless support is what files answers in a fresh repository', executableOnly, async (t) => {
  const answer = (fail: boolean) =>
    [
      "const args = process.argv.slice(2).join(' ');",
      "if (args === 'init') process.exit(0);",
      fail
        ? "process.stdout.write('{\"error\":{\"code\":\"error\",\"message\":\"needs a server\"},\"version\":1}\\n'); process.exit(128);"
        : "process.stdout.write('{\"files\":[],\"version\":1}\\n');",
    ].join('\n');
  const old = await script(t, answer(true));
  const current = await script(t, answer(false));
  assert.equal(await new Cli(() => old.bin, () => {}).serverlessCapable(), false);
  assert.equal(await new Cli(() => current.bin, () => {}).serverlessCapable(), true);
  await assert.rejects(new Cli(() => join(old.cwd, 'missing'), () => {}).serverlessCapable(), (e: unknown) => e instanceof PynError && e.code === 'not_found');
});
