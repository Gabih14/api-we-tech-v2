'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { forbidden, inspect, sourceFiles } = require('./context.cjs');
test('excludes private source, fixtures, tests and credential filenames', () => {
  for (const name of ['src/.env', 'src/private/key.ts', 'src/fixtures/data.ts',
    'src/a.spec.ts', 'src/a.test.ts', 'src/credentials.ts']) assert(forbidden.test(name));
  assert(!forbidden.test('src/main.ts'));
});
test('blocks high confidence secrets without returning their values', () => {
  for (const text of ['-----BEGIN PRIVATE KEY-----', 'sk_live_' + 'a'.repeat(32),
    'ghp_' + 'b'.repeat(32), 'password: "' + 'synthetic'.repeat(3) + '"']) {
    assert.throws(() => inspect('src/example.ts', Buffer.from(text)), /^Error: POSSIBLE_SECRET: src\/example.ts$/);
  }
  assert.doesNotThrow(() => inspect('src/main.ts', Buffer.from("config.get('DB_PASSWORD')")));
});
test('source allowlist never reads environment, fixtures or non-TypeScript files', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-off-context-test-'));
  fs.mkdirSync(path.join(temp, 'private'));
  for (const name of ['main.ts', 'key.pem', '.env', 'bad.spec.ts', 'private/secret.ts'])
    fs.writeFileSync(path.join(temp, name), 'synthetic fixture');
  assert.deepEqual(sourceFiles(temp), ['src/main.ts']);
  // Keep these harmless temporary test files; no recursive deletion is needed.
});
