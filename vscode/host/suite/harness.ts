import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { PynApi } from '../../src/extension';
import type { Repository } from '../../src/repository';

interface Case {
  name: string;
  fn: () => Promise<void>;
}

const cases: Case[] = [];

export function test(name: string, fn: () => Promise<void>): void {
  cases.push({ name, fn });
}

// Tests share one workspace and run in order: each flow starts where the one before ended.
export async function runAll(): Promise<void> {
  const failed: string[] = [];
  for (const c of cases) {
    const started = Date.now();
    try {
      await c.fn();
      console.log(`  ok    ${c.name} (${Date.now() - started} ms)`);
    } catch (e) {
      failed.push(c.name);
      console.log(`  FAIL  ${c.name}\n${e instanceof Error ? e.stack : String(e)}`);
    }
  }
  if (failed.length) throw new Error(`${failed.length} of ${cases.length} failed: ${failed.join('; ')}`);
}

export const env = (name: string): string => process.env[name] ?? '';

export async function activate(): Promise<PynApi> {
  const ext = vscode.extensions.getExtension<PynApi>('avalon-initiative.pyn');
  if (!ext) throw new Error('the pyn extension is not installed in the test host');
  return ext.activate();
}

export function pyn(user: 'alice' | 'bob', ...args: string[]): string {
  const dir = user === 'alice' ? env('PYN_ALICE_DIR') : env('PYN_BOB_DIR');
  return pynAt(dir, user === 'alice' ? env('PYN_CONFIG_DIR') : env('PYN_BOB_CONFIG_DIR'), ...args);
}

export function pynAt(cwd: string, config: string, ...args: string[]): string {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PYN_')));
  return execFileSync(env('PYN_BIN'), args, {
    cwd,
    env: { ...clean, PYN_CONFIG_DIR: config, HOME: config, NO_COLOR: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function pynJson<T>(user: 'alice' | 'bob', ...args: string[]): T {
  const out = pyn(user, '--json', ...args).trim().split('\n').pop() ?? '{}';
  return JSON.parse(out) as T;
}

export function write(dir: string, rel: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
}

export function paths(repo: Repository, list: readonly vscode.SourceControlResourceState[]): string[] {
  return list.map((r) => repo.relative(r.resourceUri) ?? r.resourceUri.fsPath).sort();
}

// Refreshes until the check passes; the file watcher and lock events race with explicit refreshes.
export async function until(repo: Repository, what: string, check: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    await repo.refresh();
    if (check()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

export interface Dialog {
  method: string;
  text: string;
}

// Stubs the vscode.window dialogs: each call is recorded and answered from `answers` (by method), else dismissed.
export function stubDialogs(answers: Record<string, string | undefined> = {}): { calls: Dialog[]; restore: () => void } {
  const calls: Dialog[] = [];
  const win = vscode.window as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {};
  for (const method of ['showInformationMessage', 'showWarningMessage', 'showErrorMessage', 'showInputBox']) {
    saved[method] = win[method];
    win[method] = (text?: unknown) => {
      calls.push({ method, text: typeof text === 'string' ? text : '' });
      return Promise.resolve(answers[method]);
    };
  }
  return { calls, restore: () => Object.assign(win, saved) };
}

export async function command(id: string, ...args: unknown[]): Promise<void> {
  await vscode.commands.executeCommand(id, ...args);
}
