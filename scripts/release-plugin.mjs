import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { setVersion } from './version.mjs';

export async function verifyRelease(_config, { nextRelease }) {
  if (nextRelease.version !== process.env.RELEASE_VERSION) {
    throw new Error('Release version changed since builds were started; refuse to publish mismatched binaries');
  }
  const expected = [
    `Yoru-${nextRelease.version}-windows-x64-setup.exe`,
    `Yoru-${nextRelease.version}-macos-arm64.dmg`,
    `Yoru-${nextRelease.version}-macos-x64.dmg`,
    `Yoru-${nextRelease.version}-linux-x64.AppImage`,
    `Yoru-${nextRelease.version}-linux-x64.deb`,
    `Yoru-${nextRelease.version}-linux-x64.rpm`,
    `Yoru-${nextRelease.version}-linux-x64.pkg.tar.zst`,
  ];
  const files = await readdir('release');
  if (files.length !== expected.length || expected.some(file => !files.includes(file))) {
    throw new Error(`Incomplete release: expected ${expected.join(', ')}`);
  }
  for (const file of expected) {
    const bytes = await readFile(`release/${file}`);
    if (bytes.length < 1_000_000) throw new Error(`Unexpectedly small installer: ${file}`);
  }
}

export async function prepare(_config, { nextRelease }) {
  await setVersion(nextRelease.version);
  const lines = [];
  for (const file of (await readdir('release')).sort()) {
    const bytes = await readFile(`release/${file}`);
    lines.push(`${createHash('sha256').update(bytes).digest('hex')}  ${file}`);
  }
  await writeFile('release/SHA256SUMS.txt', `${lines.join('\n')}\n`);
}

export function generateNotes(_config, context = {}) {
  const version = context?.nextRelease?.version || '';
  const tag = context?.nextRelease?.gitTag || (version ? `v${version}` : '');
  const link = (file) => (
    version && tag
      ? `[${file}](https://github.com/d0kur0/Yoru/releases/download/${tag}/${file})`
      : `\`${file}\``
  );
  const v = version || '<версия>';

  return [
    '### Что скачать',
    '',
    '| Система | Какой файл выбрать |',
    '| :--- | :--- |',
    `| **macOS (Apple Silicon — M1 / M2 / M3 / M4)** · почти все Mac с 2020 года | ${link(`Yoru-${v}-macos-arm64.dmg`)} |`,
    `| **macOS (Intel)** · старые Mac до 2020 года | ${link(`Yoru-${v}-macos-x64.dmg`)} |`,
    `| **Windows 10 / 11 (64-bit)** · обычный установщик | ${link(`Yoru-${v}-windows-x64-setup.exe`)} |`,
    `| **Linux — Ubuntu / Debian / Mint** | ${link(`Yoru-${v}-linux-x64.deb`)} |`,
    `| **Linux — Arch / Manjaro / EndeavourOS** | ${link(`Yoru-${v}-linux-x64.pkg.tar.zst`)} |`,
    `| **Linux — Fedora / RHEL / openSUSE** | ${link(`Yoru-${v}-linux-x64.rpm`)} |`,
    `| **Linux — любой дистрибутив (универсальный)** | ${link(`Yoru-${v}-linux-x64.AppImage`)} |`,
    '',
    '> **Как узнать, какой у вас Mac:** нажмите на яблоко **** в левом верхнем углу → **«Об этом Mac»** → строка **Чип / Процессор** (`Apple M1/M2/M3/M4` → Apple Silicon, `Intel` → Intel).',
    '',
    '#### Первый запуск на macOS',
    '',
    'Перетащите `Yoru.app` в папку **Программы (Applications)**. Сборка open-source и не подписана платным сертификатом Apple Developer, поэтому macOS может не дать открыть её с первого раза. Выполните один раз в **Терминале**:',
    '',
    '```sh',
    'xattr -dr com.apple.quarantine /Applications/Yoru.app',
    '```',
    '',
    'Если выдаст ошибку `Permission denied`, выполните ту же команду с `sudo`:',
    '',
    '```sh',
    'sudo xattr -dr com.apple.quarantine /Applications/Yoru.app',
    '```',
    '',
    'Потребуется ввести пароль от Mac *(когда вы его будете вводить, его не будет видно — не появятся даже звёздочки, так устроено в macOS/Unix; просто введите пароль и нажмите Enter)*.',
    '',
    '#### Первый запуск на Windows',
    '',
    'Если всплывёт **Windows SmartScreen**, нажмите **«Подробнее» → «Выполнить в любом случае»**. Для работы TUN-режима подтвердите запрос прав администратора (UAC).',
    '',
    '#### Права TUN на Linux',
    '',
    'На дистрибутивах с `systemd` (Ubuntu, Arch, Fedora) при первом включении TUN Yoru один раз запросит пароль через `pkexec` и поставит фоновую службу `yoru-helper.service`. На системах без `systemd`/polkit можно один раз выдать права на бинарник: `sudo setcap cap_net_admin,cap_net_bind_service+ep /usr/local/bin/Yoru`.',
    '',
    'Контрольные суммы SHA-256 приложены в `SHA256SUMS.txt`.',
  ].join('\n');
}
