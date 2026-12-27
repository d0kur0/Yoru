## [1.9.0](https://github.com/d0kur0/Yoru/compare/v1.8.1...v1.9.0) (2026-12-27)

### Features

* **cli:** add local control API, yoru-ctl client, and Yoru ctl subcommand ([1d30122](https://github.com/d0kur0/Yoru/commit/1d30122afd2bbfd25a4f2f0ab17f0d0d797c6871))
* **ui:** redesign routing rules workspace with inline sets, route tester, and draft mode ([a20b8df](https://github.com/d0kur0/Yoru/commit/a20b8dfb3f1f7c2008e2fabec98435777d44f626))


### Что скачать

| Система | Какой файл выбрать |
| :--- | :--- |
| **macOS (Apple Silicon — M1 / M2 / M3 / M4)** · почти все Mac с 2020 года | [Yoru-1.9.0-macos-arm64.dmg](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-macos-arm64.dmg) |
| **macOS (Intel)** · старые Mac до 2020 года | [Yoru-1.9.0-macos-x64.dmg](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-macos-x64.dmg) |
| **Windows 10 / 11 (64-bit)** · обычный установщик | [Yoru-1.9.0-windows-x64-setup.exe](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-windows-x64-setup.exe) |
| **Linux — Ubuntu / Debian / Mint** | [Yoru-1.9.0-linux-x64.deb](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-linux-x64.deb) |
| **Linux — Arch / Manjaro / EndeavourOS** | [Yoru-1.9.0-linux-x64.pkg.tar.zst](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-linux-x64.pkg.tar.zst) |
| **Linux — Fedora / RHEL / openSUSE** | [Yoru-1.9.0-linux-x64.rpm](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-linux-x64.rpm) |
| **Linux — любой дистрибутив (универсальный)** | [Yoru-1.9.0-linux-x64.AppImage](https://github.com/d0kur0/Yoru/releases/download/v1.9.0/Yoru-1.9.0-linux-x64.AppImage) |

> **Как узнать, какой у вас Mac:** нажмите на яблоко **** в левом верхнем углу → **«Об этом Mac»** → строка **Чип / Процессор** (`Apple M1/M2/M3/M4` → Apple Silicon, `Intel` → Intel).

#### Первый запуск на macOS

Перетащите `Yoru.app` в папку **Программы (Applications)**. Сборка open-source и не подписана платным сертификатом Apple Developer, поэтому macOS может не дать открыть её с первого раза. Выполните один раз в **Терминале**:

```sh
xattr -dr com.apple.quarantine /Applications/Yoru.app
```

Если выдаст ошибку `Permission denied`, выполните ту же команду с `sudo`:

```sh
sudo xattr -dr com.apple.quarantine /Applications/Yoru.app
```

Потребуется ввести пароль от Mac *(когда вы его будете вводить, его не будет видно — не появятся даже звёздочки, так устроено в macOS/Unix; просто введите пароль и нажмите Enter)*.

#### Первый запуск на Windows

Если всплывёт **Windows SmartScreen**, нажмите **«Подробнее» → «Выполнить в любом случае»**. Для работы TUN-режима подтвердите запрос прав администратора (UAC).

#### Права TUN на Linux

На дистрибутивах с `systemd` (Ubuntu, Arch, Fedora) при первом включении TUN Yoru один раз запросит пароль через `pkexec` и поставит фоновую службу `yoru-helper.service`. На системах без `systemd`/polkit можно один раз выдать права на бинарник: `sudo setcap cap_net_admin,cap_net_bind_service+ep /usr/local/bin/Yoru`.

Контрольные суммы SHA-256 приложены в `SHA256SUMS.txt`.

## [1.8.1](https://github.com/d0kur0/Yoru/compare/v1.8.0...v1.8.1) (2026-12-25)

### Bug Fixes

* **linux:** handle Cisco vpnc-script resolv.conf override and Ubuntu AppArmor WebKit sandbox ([ef2e761](https://github.com/d0kur0/Yoru/commit/ef2e7611a735870fc7b12bf75a1843feb1fe2b34))


### Installers

- **Windows x64:** `-setup.exe`
- **macOS:** `arm64` (Apple Silicon) or `x64` (Intel) `.dmg` — drag `Yoru.app` to Applications.
- **Linux x64:** `.deb` (Ubuntu/Debian), `.pkg.tar.zst` (Arch), `.rpm` (Fedora/openSUSE), or universal `.AppImage` (`chmod +x` and run).

#### macOS first launch

These open-source builds are unsigned (macOS uses an ad-hoc signature without Apple notarization), so macOS Gatekeeper blocks the first launch. After moving `Yoru.app` to `/Applications`, run once in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Yoru.app
```

#### Linux TUN permissions

On systemd desktops (Ubuntu, Arch, Fedora), Yoru installs a persistent `yoru-helper.service` once via `pkexec` on first TUN connect. On minimal/non-systemd systems without polkit, grant capabilities once: `sudo setcap cap_net_admin,cap_net_bind_service+ep /path/to/Yoru`.

SHA-256 checksums are attached in `SHA256SUMS.txt`.

## [1.8.0](https://github.com/d0kur0/Yoru/compare/v1.7.0...v1.8.0) (2026-12-25)

### Features

* **linux:** add Linux desktop support with privileged TUN helper, DNS integration, and release packages ([f111ec9](https://github.com/d0kur0/Yoru/commit/f111ec915621096ec560b04e4c4de64d5317551b))

### Bug Fixes

* **ci:** install GTK4/WebKitGTK before Go checks on Linux runner ([d9db528](https://github.com/d0kur0/Yoru/commit/d9db5288ea88f9277ef62661fd7ad06aa8b05377))
* **linux:** attach TUN DNS hooks when running directly with root privileges ([352c4ae](https://github.com/d0kur0/Yoru/commit/352c4aea7158b2ee6577467329b9d65ec9d23fbf))


### Installers

- **Windows x64:** `-setup.exe`
- **macOS:** `arm64` (Apple Silicon) or `x64` (Intel) `.dmg` — drag `Yoru.app` to Applications.
- **Linux x64:** `.deb` (Ubuntu/Debian), `.pkg.tar.zst` (Arch), `.rpm` (Fedora/openSUSE), or universal `.AppImage` (`chmod +x` and run).

#### macOS first launch

These open-source builds are unsigned (macOS uses an ad-hoc signature without Apple notarization), so macOS Gatekeeper blocks the first launch. After moving `Yoru.app` to `/Applications`, run once in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Yoru.app
```

#### Linux TUN permissions

On systemd desktops (Ubuntu, Arch, Fedora), Yoru installs a persistent `yoru-helper.service` once via `pkexec` on first TUN connect. On minimal/non-systemd systems without polkit, grant capabilities once: `sudo setcap cap_net_admin,cap_net_bind_service+ep /path/to/Yoru`.

SHA-256 checksums are attached in `SHA256SUMS.txt`.

## [1.7.0](https://github.com/d0kur0/Yoru/compare/v1.6.0...v1.7.0) (2026-12-25)

### Features

* **subscriptions:** send HWID headers for Remnawave compatibility and flush macOS DNS cache ([47115f2](https://github.com/d0kur0/Yoru/commit/47115f2d10df8d8811e75259c476f9f513b07bf1))

### Bug Fixes

* **macos:** auto-sync corporate DNS interfaces on VPN tunnel changes ([e7a2229](https://github.com/d0kur0/Yoru/commit/e7a2229cbef6707db47db00909266745aa4d16b1))
* **macos:** register per-domain SupplementalMatchDomains with SearchOrder 1 for Yoru TUN DNS ([794ee55](https://github.com/d0kur0/Yoru/commit/794ee55b790f66bf54f19ced94f565f55a11d9b3))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag `Yoru.app` to Applications.

#### macOS first launch

These open-source builds are unsigned (macOS uses an ad-hoc signature without Apple notarization), so macOS Gatekeeper blocks the first launch. After moving `Yoru.app` to `/Applications`, run once in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Yoru.app
```

SHA-256 checksums are attached in `SHA256SUMS.txt`.

## [1.6.0](https://github.com/d0kur0/Yoru/compare/v1.5.4...v1.6.0) (2026-12-24)

### Features

* **macos:** add persistent LaunchDaemon helper, Cisco DNS interface detection, and wildcard set processes ([dd49ef7](https://github.com/d0kur0/Yoru/commit/dd49ef780e4aa2c35ab89b35bdfc11bc3bdfb86c))

### Bug Fixes

* **macos:** route macOS system DNS through Yoru TUN ahead of Cisco AnyConnect ([dd2ca8e](https://github.com/d0kur0/Yoru/commit/dd2ca8e0b1c38cf003ff4c097153b4493b9e14b6))
* **ui:** fix route set list Add button and mention process wildcards ([a4dbf4e](https://github.com/d0kur0/Yoru/commit/a4dbf4e1589be26469f7b3e5e5e1740f2cbbe828))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag `Yoru.app` to Applications.

#### macOS first launch

These open-source builds are unsigned (macOS uses an ad-hoc signature without Apple notarization), so macOS Gatekeeper blocks the first launch. After moving `Yoru.app` to `/Applications`, run once in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Yoru.app
```

SHA-256 checksums are attached in `SHA256SUMS.txt`.

## [1.5.4](https://github.com/d0kur0/Yoru/compare/v1.5.3...v1.5.4) (2026-11-19)

### Bug Fixes

* **core:** start with large or unreadable configuration ([f5df7e5](https://github.com/d0kur0/Yoru/commit/f5df7e5679b7c2a61b866a2650a7c599b6da2188))
* **core:** stop reporting pending changes for UI-only edits ([4d49544](https://github.com/d0kur0/Yoru/commit/4d49544c8e5f5363401d8b91e6ed100356954b6c))
* **latency:** reuse core health checks and measure servers in one batch ([ec70570](https://github.com/d0kur0/Yoru/commit/ec70570696227e5f4494f6dbf4ddc8d03dbdb7de))
* **proxy:** drop the recovery record when another app owns the proxy ([a34dfae](https://github.com/d0kur0/Yoru/commit/a34dfae3ca41d7db1817f305c2f6b04a774f27ff))
* **ui:** keep dialogs open on drag release and escape dialog titles ([ed82d46](https://github.com/d0kur0/Yoru/commit/ed82d4646c54d463a5bdfe70b7618ed17b329720))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.5.3](https://github.com/d0kur0/Yoru/compare/v1.5.2...v1.5.3) (2026-11-14)

### Bug Fixes

* run core with high process priority ([ddbdb3f](https://github.com/d0kur0/Yoru/commit/ddbdb3fdfa647b8fcec9950bd6cfe937614e5b99))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.5.2](https://github.com/d0kur0/Yoru/compare/v1.5.1...v1.5.2) (2026-10-28)

### Bug Fixes

* clear stale optional fields when replacing configuration ([b8ba891](https://github.com/d0kur0/Yoru/commit/b8ba891b288f547807f1cc99205b7c75f2039c15))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.5.1](https://github.com/d0kur0/Yoru/compare/v1.5.0...v1.5.1) (2026-10-25)

### Bug Fixes

* preserve integer XHTTP options after saving configuration ([02ff452](https://github.com/d0kur0/Yoru/commit/02ff452a0db4f2185e97e5ebc72733f012521cc7))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.5.0](https://github.com/d0kur0/Yoru/compare/v1.4.2...v1.5.0) (2026-10-25)

### Features

* sync complete configuration from a personal HTTPS URL ([c53d4cc](https://github.com/d0kur0/Yoru/commit/c53d4cc93fffcb587c5a5551ce90b57544c154fd))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.4.2](https://github.com/d0kur0/Yoru/compare/v1.4.1...v1.4.2) (2026-10-02)

### Bug Fixes

* request macOS TUN privileges for the networking core ([73e13b4](https://github.com/d0kur0/Yoru/commit/73e13b46d58bf3e2e089e4adde5bf46936545a53))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.4.1](https://github.com/d0kur0/Yoru/compare/v1.4.0...v1.4.1) (2026-09-28)

### Bug Fixes

* allow DNS servers pinned to network interfaces ([158fe12](https://github.com/d0kur0/Yoru/commit/158fe127f92de19baf6acac8c690d50d1c3c66a0))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.4.0](https://github.com/d0kur0/Yoru/compare/v1.3.2...v1.4.0) (2026-09-27)

### Features

* unify routing rules and sets in one priority list ([108ba77](https://github.com/d0kur0/Yoru/commit/108ba775d01fe92e034fc18e89f03a9c8d28db75))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.3.2](https://github.com/d0kur0/Yoru/compare/v1.3.1...v1.3.2) (2026-09-25)

### Bug Fixes

* install Windows updates silently and relaunch ([5d07428](https://github.com/d0kur0/Yoru/commit/5d0742893b2a8af83756f0376038a79d02160367))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.3.1](https://github.com/d0kur0/Yoru/compare/v1.3.0...v1.3.1) (2026-09-25)

### Bug Fixes

* apply live proxy edits and clarify connection checks ([832b2fb](https://github.com/d0kur0/Yoru/commit/832b2fb3ccd58e47ef394ff6c5727a784d1f5d74))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.3.0](https://github.com/d0kur0/Yoru/compare/v1.2.1...v1.3.0) (2026-09-25)

### Features

* check and install application updates ([1956efd](https://github.com/d0kur0/Yoru/commit/1956efdeb93a5e7a4daa4c5704ac35f416be411c))

### Bug Fixes

* authenticate bundled core metadata in CI ([4549237](https://github.com/d0kur0/Yoru/commit/454923793092c2b90e57fee6d5706406d9773076))
* preserve TUN when switching VPN servers ([f829623](https://github.com/d0kur0/Yoru/commit/f829623e85cb14f807eb5c6d8ebdfb2fd5d65e9e))
* resolve NSIS path before Windows packaging ([cc6d820](https://github.com/d0kur0/Yoru/commit/cc6d82015d3352016579d0ed8d1b34b586f97f01))
* retry incomplete NSIS installation in CI ([f659b83](https://github.com/d0kur0/Yoru/commit/f659b83c12c0ae04e237b92fbcf407f217d3f4b0))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.2.1](https://github.com/d0kur0/Yoru/compare/v1.2.0...v1.2.1) (2026-09-22)

### Bug Fixes

* encode Windows autostart task as UTF-16 ([1a48665](https://github.com/d0kur0/Yoru/commit/1a48665f49a17a1db230ea958bd2b5ea42a3d8a0))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.2.0](https://github.com/d0kur0/Yoru/compare/v1.1.1...v1.2.0) (2026-09-22)

### Features

* reload routing live and organize rule editors ([7f5a0ed](https://github.com/d0kur0/Yoru/commit/7f5a0ed24aee5e0273723c53ba96546216457a0c))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.1.1](https://github.com/d0kur0/Yoru/compare/v1.1.0...v1.1.1) (2026-09-19)

### Bug Fixes

* elevate Windows app before startup ([bc168cd](https://github.com/d0kur0/Yoru/commit/bc168cd0496dbd4fa4000318192cb73b08ea7892))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## [1.1.0](https://github.com/d0kur0/Yoru/compare/v1.0.0...v1.1.0) (2026-09-19)

### Features

* request Windows admin rights once for TUN instead of every launch ([26d43c5](https://github.com/d0kur0/Yoru/commit/26d43c5f860073d2fcd528fe43929235486b22ba))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.

## 1.0.0 (2026-09-18)

### Features

* add portable route sets and live VPN settings ([d4e370e](https://github.com/d0kur0/Yoru/commit/d4e370e63714cfe2e3b729be30c4d443fd434d70))
* introduce Yoru desktop client ([9161b33](https://github.com/d0kur0/Yoru/commit/9161b337b0970be7c9f1fb2cf1ced5a47f83b9c5))

### Bug Fixes

* serialize go mod tidy before npm ci to stop packaging race ([7f35c63](https://github.com/d0kur0/Yoru/commit/7f35c63e0e3a3c852f8a2285c13a615967fd26c7))


### Installers

Windows x64: `-setup.exe`. macOS: choose `arm64` for Apple Silicon or `x64` for Intel, open the DMG and drag Yoru to Applications.

These builds are unsigned (macOS uses an ad-hoc signature), without Apple notarization. The operating system may require approval to launch them. SHA-256 checksums are attached.
