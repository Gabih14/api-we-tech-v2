'use strict';
// Local-only source snapshot. Never reads ignored files, credentials or .env.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const inputs = ['.dockerignore', 'Dockerfile', 'package.json', 'pnpm-lock.yaml',
  'nest-cli.json', 'tsconfig.json', 'tsconfig.build.json'];
const forbidden = /(^|\/)(?:\.[^/]+|__tests__|__mocks__|fixtures|private|backups|tmp|temp|evidence|evidencias)(?:\/|$)|(?:\.spec|\.test)\.ts$|credentials|(?:^|\/)(?:id_rsa|id_ed25519)/i;
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
function sourceFiles(directory, relative = 'src') {
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('SYMLINK_REJECTED');
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const rel = relative + '/' + entry.name;
    if (entry.isSymbolicLink()) throw new Error('SYMLINK_REJECTED');
    if (forbidden.test(rel)) continue;
    if (entry.isDirectory()) result.push(...sourceFiles(path.join(directory, entry.name), rel));
    else if (entry.isFile() && rel.endsWith('.ts')) result.push(rel);
  }
  return result;
}
function inspect(relative, bytes) {
  const text = bytes.toString('utf8');
  // High confidence checks; do not print the match or full file contents.
  const secretPatterns = [
    /-----BEGIN (?:[A-Z ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/,
    /\b(?:sk_live_|sk_test_|AKIA|ASIA)[A-Za-z0-9_+/=-]{20,}/,
    /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/,
    /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/,
    /\b(?:password|passwd|client_secret|service_token|api_key)\s*[:=]\s*['"][^'"\r\n]{8,}['"]/i,
  ];
  if (secretPatterns.some(re => re.test(text))) throw new Error('POSSIBLE_SECRET: ' + relative);
}
function prepare() {
  const temporary = path.join(root, '.tmp');
  fs.mkdirSync(temporary, { recursive: true });
  if (fs.lstatSync(temporary).isSymbolicLink()) throw new Error('TMP_SYMLINK_REJECTED');
  const destination = fs.mkdtempSync(path.join(temporary, 'wg-off-candidate-'));
  const context = path.join(destination, 'context');
  fs.mkdirSync(context);
  const files = [...inputs, ...sourceFiles(path.join(root, 'src'))].sort();
  const manifest = [];
  for (const relative of files) {
    const from = path.join(root, relative);
    if (!fs.lstatSync(from).isFile() || fs.lstatSync(from).isSymbolicLink()) throw new Error('INPUT_NOT_REGULAR');
    const data = fs.readFileSync(from);
    inspect(relative, data);
    const to = path.join(context, relative);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data, { flag: 'wx' });
    manifest.push({ file: relative, bytes: data.length, sha256: sha(data) });
  }
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const treeSha256 = sha(JSON.stringify(manifest));
  fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify({ head, treeSha256,
    revision: 'HEAD plus explicitly snapshotted working tree; not a commit', files: manifest }, null, 2) + '\n');
  // Hash depends on file bytes/names, not timestamps or the random directory.
  console.log(JSON.stringify({ context, manifest: path.join(destination, 'manifest.json'),
    treeSha256, files: files.length, secretPatternsDetected: 0, productionConnections: 0 }));
}
if (require.main === module) {
  try { prepare(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { forbidden, inspect, sourceFiles };
