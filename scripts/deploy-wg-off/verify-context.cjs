'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { inspect, forbidden } = require('./context.cjs');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const manifestPath = path.resolve(process.argv[2] || 'MISSING_MANIFEST');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const context = path.join(path.dirname(manifestPath), 'context');
const allowed = new Set(['Dockerfile', '.dockerignore', 'package.json', 'pnpm-lock.yaml',
  'nest-cli.json', 'tsconfig.json', 'tsconfig.build.json']);
assert.equal(sha(JSON.stringify(manifest.files)), manifest.treeSha256, 'MANIFEST_HASH');
assert(!fs.lstatSync(context).isSymbolicLink(), 'CONTEXT_SYMLINK');
const actual = [];
function walk(directory, prefix = '') {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const rel = prefix + entry.name;
    assert(!entry.isSymbolicLink(), 'CONTEXT_SYMLINK');
    if (entry.isDirectory()) walk(path.join(directory, entry.name), rel + '/');
    else { assert(entry.isFile(), 'NOT_REGULAR'); actual.push(rel); }
  }
}
walk(context);
assert.deepEqual(actual.sort(), manifest.files.map(f => f.file).sort(), 'CONTEXT_FILE_LIST');
for (const f of manifest.files) {
  assert(allowed.has(f.file) || (f.file.startsWith('src/') && f.file.endsWith('.ts') && !forbidden.test(f.file)), 'CONTEXT_ALLOWLIST');
  const bytes = fs.readFileSync(path.join(context, f.file));
  assert.equal(bytes.length, f.bytes, 'CONTEXT_SIZE');
  assert.equal(sha(bytes), f.sha256, 'CONTEXT_HASH');
  inspect(f.file, bytes);
}
console.log(JSON.stringify({ contextVerified: true, files: actual.length, treeSha256: manifest.treeSha256 }));
