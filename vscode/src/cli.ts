import { ChildProcess, spawn } from 'node:child_process';
import { CliError, parseDoc } from './model';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class PynError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: CliError,
    readonly exit?: number,
  ) {
    super(message);
  }
}

export type Log = (line: string) => void;

export class Cli {
  constructor(
    private readonly bin: () => string,
    private readonly log: Log,
  ) {}

  run(cwd: string, args: string[], input?: string): Promise<RunResult> {
    this.log(`> pyn ${args.join(' ')}`);
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin(), args, { cwd, env: { ...process.env, NO_COLOR: '1' } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('error', (e: NodeJS.ErrnoException) =>
        reject(
          e.code === 'ENOENT'
            ? new PynError(`pyn CLI not found at "${this.bin()}". Set pyn.path in settings.`, 'not_found')
            : e,
        ),
      );
      child.on('close', (code) => {
        if (stderr.trim()) this.log(stderr.trimEnd());
        resolve({ code: code ?? 1, stdout, stderr });
      });
      child.stdin.end(input ?? '');
    });
  }

  // A failure nobody awaits (a background refresh) still reaches the output channel.
  report(e: unknown): void {
    this.log(`error: ${e instanceof Error ? e.message : String(e)}`);
  }

  async json<T>(cwd: string, args: string[]): Promise<T> {
    const r = await this.run(cwd, ['--json', ...args]);
    let parsed: { doc?: T; error?: CliError };
    try {
      parsed = parseDoc<T>(r.stdout);
    } catch {
      throw new PynError(firstLine(r.stderr) || `pyn ${args[0]} returned no JSON`, 'error', undefined, r.code);
    }
    if (parsed.error) throw new PynError(parsed.error.message, parsed.error.code, parsed.error, r.code);
    if (r.code !== 0 || !parsed.doc) {
      throw new PynError(firstLine(r.stderr) || `pyn ${args[0]} failed`, 'error', undefined, r.code);
    }
    return parsed.doc;
  }

  async exec(cwd: string, args: string[], input?: string): Promise<string> {
    const r = await this.run(cwd, args, input);
    if (r.code !== 0) {
      throw new PynError(lastLines(r.stderr) || lastLines(r.stdout) || `pyn ${args[0]} failed`, 'error', undefined, r.code);
    }
    return r.stdout;
  }

  spawnLines(cwd: string, args: string[], onLine: (line: string) => void): ChildProcess {
    this.log(`> pyn ${args.join(' ')}`);
    const child = spawn(this.bin(), args, { cwd, env: { ...process.env, NO_COLOR: '1' } });
    let buf = '';
    child.stdout?.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
    child.stderr?.on('data', (d: Buffer) => this.log(d.toString().trimEnd()));
    child.on('error', () => undefined);
    return child;
  }
}

function firstLine(s: string): string {
  return s.trim().split('\n')[0] ?? '';
}

function lastLines(s: string): string {
  return s.trim().split('\n').slice(-3).join('\n');
}
