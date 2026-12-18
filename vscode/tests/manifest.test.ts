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
