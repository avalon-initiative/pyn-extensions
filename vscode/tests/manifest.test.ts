import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

interface MenuItem {
  command?: string;
  when?: string;
}

// `npm test` runs in the extension's folder.
const menus: Record<string, MenuItem[]> = JSON.parse(readFileSync('package.json', 'utf8')).contributes.menus;

test('conditions on a resource group are only in Source Control menus', () => {
  const misplaced = Object.entries(menus)
    .filter(([menu]) => !menu.startsWith('scm/resource'))
    .flatMap(([menu, items]) => items.filter((i) => i.when?.includes('scmResourceGroup')).map((i) => `${menu}: ${i.command}`));
  assert.deepEqual(misplaced, []);
});

test('the outgoing group offers Push and Publish Branch', () => {
  const commands = menus['scm/resourceGroup/context']
    .filter((i) => i.when?.includes('scmResourceGroup == outgoing'))
    .map((i) => i.command);
  assert.deepEqual(commands.sort(), ['pyn.publishBranch', 'pyn.push']);
});

const NEEDS_SERVER = /^pyn\.(lock|unlock|renew|renewAll|queue|unqueue|showLockHolder|keepMine|takeTheirs|resolve|push|update|pull|abortMerge|sync|publishBranch|openFileInWeb|openRepositoryInWeb)$/;

test('every menu entry that needs a server is hidden without one', () => {
  const open = Object.entries(menus)
    .filter(([menu]) => !menu.startsWith('pyn.') && menu !== 'timeline/item/context')
    .flatMap(([menu, items]) =>
      items
        .filter((i) => i.command && NEEDS_SERVER.test(i.command) && !i.when?.includes('pyn.server'))
        // Hidden entries, conflict-only entries and the Locks view only exist with a server already.
        .filter((i) => !/^false$|needs_resolve|view == pyn\.locks/.test(i.when ?? ''))
        .map((i) => `${menu}: ${i.command}`),
    );
  assert.deepEqual(open, []);
});

test('the Locks view and the Source Control welcome follow the server and the folder', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')).contributes;
  const locks = manifest.views.scm.find((v: { id: string }) => v.id === 'pyn.locks');
  assert.match(locks.when, /pyn\.server/);
  const welcome = manifest.viewsWelcome.find((w: { view: string }) => w.view === 'scm');
  assert.match(welcome.contents, /command:pyn\.init/);
  assert.match(welcome.when, /gitOpenRepositoryCount/);
});

test('Pull and Abort Merge are hidden where the CLI lacks them', () => {
  const entries = Object.values(menus).flat().filter((i) => i.command === 'pyn.pull' || i.command === 'pyn.abortMerge');
  assert.ok(entries.length >= 4);
  for (const i of entries) assert.match(i.when ?? '', i.command === 'pyn.pull' ? /pyn\.pull/ : /pyn\.merging/, `${i.command}: ${i.when}`);
});
