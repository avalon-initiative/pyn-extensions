// Bundles the extension into one file: dist/ for the package, or .dev/ (--dev) for the development host.
import * as esbuild from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const dev = process.argv.includes('--dev');
const outdir = dev ? '.dev' : 'dist';

// The development manifest adds icon badges, which need the proposed codiconDecoration API, which a released extension cannot use.
if (dev) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  pkg.main = './extension.js';
  pkg.enabledApiProposals = ['codiconDecoration'];
  const badges = pkg.contributes.configuration.properties['pyn.explorer.badges'];
  badges.enum.unshift('icons');
  badges.enumDescriptions.unshift('Icons for shared, exclusive and locked files (development builds only).');
  badges.default = 'icons';
  mkdirSync(outdir, { recursive: true });
  writeFileSync(`${outdir}/package.json`, `${JSON.stringify(pkg, null, 2)}\n`);
}

const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  outfile: `${outdir}/extension.js`,
  sourcemap: dev,
  minify: !dev,
  logLevel: 'info',
};

if (process.argv.includes('--watch')) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
