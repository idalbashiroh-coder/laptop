import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const entryFile = path.resolve(rootDir, 'src/server/vercelHandler.ts');
const outFile = path.resolve(rootDir, 'api/index.mjs');

await build({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  outfile: outFile,
  banner: {
    js: '// Pre-bundled pure-ESM serverless API entrypoint for Vercel\n',
  },
});

const output = fs.readFileSync(outFile, 'utf8');
if (output.includes('Dynamic require of ')) {
  throw new Error('api/index.mjs contains unexpected CommonJS dynamic require shim.');
}

console.log(`Built ${path.relative(rootDir, outFile)} (${(Buffer.byteLength(output) / 1024).toFixed(1)} KB)`);
