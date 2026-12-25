import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCommits } from '@semantic-release/commit-analyzer';
import { generateNotes } from '@semantic-release/release-notes-generator';
import { analysisPlugins } from '../release.config.mjs';
import { generateNotes as generateInstallerNotes } from './release-plugin.mjs';

for (const [message, expected] of [
  ['fix: correct latency', 'patch'],
  ['feat: add a route set', 'minor'],
  ['feat!: change configuration format', 'major'],
  ['fix: change configuration\n\nBREAKING CHANGE: old files are unsupported', 'major'],
  ['docs: refresh screenshots', null],
]) {
  test(`release classification: ${message.split('\n')[0]}`, async () => {
    assert.equal(await analyzeCommits(analysisPlugins[0][1], {
      commits: [{ hash: 'test', message }], logger: { log() {} },
    }), expected);
  });
}

test('release preset renders notes with the installed changelog writer', async () => {
  const notes = await generateNotes(analysisPlugins[1][1], {
    cwd: process.cwd(),
    options: { repositoryUrl: 'https://github.com/d0kur0/Yoru.git' },
    commits: [{ hash: '1234567890abcdef', message: 'feat: support desktop installers' }],
    lastRelease: {}, nextRelease: { version: '1.0.0', gitTag: 'v1.0.0' },
    logger: { log() {} },
  });
  assert.match(notes, /support desktop installers/);
  assert.match(notes, /1\.0\.0/);
});

test('installer release notes include macOS quarantine bypass command and direct links', () => {
  const notes = generateInstallerNotes({}, { nextRelease: { version: '1.8.1', gitTag: 'v1.8.1' } });
  assert.match(notes, /xattr -dr com\.apple\.quarantine \/Applications\/Yoru\.app/);
  assert.match(notes, /Apple Silicon/);
  assert.match(notes, /https:\/\/github\.com\/d0kur0\/Yoru\/releases\/download\/v1\.8\.1\/Yoru-1\.8\.1-macos-arm64\.dmg/);
});
