// Runs the extension in a real VS Code against the server of `make dev`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';

const extension = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(extension, '..');

function devEnv(): Record<string, string> {
  const out = execFileSync('python3', ['-I', path.join(repoRoot, 'scripts', 'devserver.py'), 'env'], { encoding: 'utf8' });
  return Object.fromEntries(out.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

function cliEnv(config: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PYN_')));
  return { ...env, PYN_CONFIG_DIR: config, HOME: config, USERPROFILE: config };
}

async function launch(suite: string, workspace: string, scratch: string, extra: Record<string, string>): Promise<void> {
  const version = process.env.VSCODE_VERSION || 'stable';
  const executable = await downloadAndUnzipVSCode({ version, cachePath: path.join(extension, '.vscode-test') });
  // Short folders: VS Code's IPC socket path has a length limit.
  const data = path.join(scratch, 'data');
  const settings = path.join(data, 'User');
  mkdirSync(settings, { recursive: true });
  writeFileSync(
    path.join(settings, 'settings.json'),
    JSON.stringify({
      'pyn.path': extra.PYN_BIN,
      'pyn.refreshInterval': 0,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'workbench.startupEditor': 'none',
      'window.restoreWindows': 'none',
    }),
  );
  await runTests({
    vscodeExecutablePath: executable,
    extensionDevelopmentPath: extension,
    extensionTestsPath: path.join(__dirname, 'suite', 'index'),
    launchArgs: [
      workspace,
      '--user-data-dir', data,
      '--extensions-dir', path.join(scratch, 'ext'),
      '--disable-extensions',
      '--disable-workspace-trust',
      '--no-sandbox',
      '--disable-gpu',
      '--ozone-platform=x11',
    ],
    extensionTestsEnv: { PYN_SUITE: suite, ...extra },
  });
}

async function main(): Promise<void> {
  const dev = devEnv();
  const scratch = mkdtempSync(path.join(tmpdir(), 'pyn-vsc-'));
  try {
    const exec = (bin: string, config: string, cwd: string, ...args: string[]) =>
      execFileSync(bin, args, { cwd, env: cliEnv(config), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

    // Fresh clones every run, so earlier runs leave nothing behind but commits on the server.
    for (const [name, config] of [['alice', dev.PYN_CONFIG_DIR], ['bob', dev.PYN_BOB_CONFIG_DIR]]) {
      exec(dev.PYN_BIN, config, scratch, 'clone', 'alice/sample', path.join(scratch, name));
    }
    await launch('server', path.join(scratch, 'alice'), scratch, {
      PYN_BIN: dev.PYN_BIN,
      PYN_CONFIG_DIR: dev.PYN_CONFIG_DIR,
      PYN_ALICE_DIR: path.join(scratch, 'alice'),
      PYN_BOB_DIR: path.join(scratch, 'bob'),
      PYN_BOB_CONFIG_DIR: dev.PYN_BOB_CONFIG_DIR,
    });

    // A repository with no server needs a CLI that answers `status` without one (0.4.8).
    const bin = process.env.PYN_SERVERLESS_BIN || dev.PYN_BIN;
    const solo = path.join(scratch, 'solo');
    mkdirSync(solo);
    const empty = path.join(scratch, 'solo-config');
    mkdirSync(empty);
    exec(bin, empty, solo, 'init');
    let supported = true;
    try {
      exec(bin, empty, solo, '--json', 'files');
    } catch {
      supported = false;
    }
    if (supported) {
      await launch('serverless', solo, scratch, { PYN_BIN: bin, PYN_CONFIG_DIR: empty, PYN_SOLO_DIR: solo });
    } else {
      console.log('SKIPPED serverless suite: this pyn CLI needs 0.4.8 or later to work with no server (set PYN_SERVERLESS_BIN).');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
