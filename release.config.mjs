import { versionFiles } from './scripts/version.mjs';

export const analysisPlugins = [
  ['@semantic-release/commit-analyzer', { preset: 'conventionalcommits' }],
  ['@semantic-release/release-notes-generator', { preset: 'conventionalcommits' }],
];

export default {
  branches: ['main'],
  repositoryUrl: 'https://github.com/d0kur0/Yoru.git',
  tagFormat: 'v${version}',
  plugins: [
    ...analysisPlugins,
    './scripts/release-plugin.mjs',
    ['@semantic-release/changelog', { changelogFile: 'CHANGELOG.md' }],
    ['@semantic-release/git', {
      assets: ['CHANGELOG.md', ...versionFiles],
      message: 'chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}',
    }],
    ['@semantic-release/github', {
      assets: [
        {
          path: 'release/Yoru-*-macos-arm64.dmg',
          label: 'macOS — Apple Silicon (M1 / M2 / M3 / M4, с 2020 года) (.dmg)',
        },
        {
          path: 'release/Yoru-*-macos-x64.dmg',
          label: 'macOS — Intel (старые Mac до 2020 года) (.dmg)',
        },
        {
          path: 'release/Yoru-*-windows-x64-setup.exe',
          label: 'Windows 10 / 11 (64-bit, установщик .exe)',
        },
        {
          path: 'release/Yoru-*-linux-x64.deb',
          label: 'Linux — Ubuntu / Debian / Mint (.deb)',
        },
        {
          path: 'release/Yoru-*-linux-x64.pkg.tar.zst',
          label: 'Linux — Arch / Manjaro / EndeavourOS (.pkg.tar.zst)',
        },
        {
          path: 'release/Yoru-*-linux-x64.rpm',
          label: 'Linux — Fedora / RHEL / openSUSE (.rpm)',
        },
        {
          path: 'release/Yoru-*-linux-x64.AppImage',
          label: 'Linux — универсальный для любого дистрибутива (.AppImage)',
        },
        {
          path: 'release/SHA256SUMS.txt',
          label: 'SHA-256 контрольные суммы (SHA256SUMS.txt)',
        },
      ],
      successComment: false,
      failComment: false,
      failTitle: false,
      releasedLabels: false,
    }],
  ],
};
