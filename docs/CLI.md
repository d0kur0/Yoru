# Локальное управление Yoru

Критерии приёмки

- Один локальный процесс владеет конфигурацией. Изменения проходят через SaveLive с проверкой revision, без перезапуска TUN.
- CLI и HTTP используют единые операции и безопасные представления. Доступ только через IPv4 loopback с проверкой Host и случайного токена.
- Чтение доступно без GUI. Запись без GUI требует --offline и исключает конкурирующих писателей.
- Проверяем авторизацию, маршруты, выборочные закрытия и сохранение на fake runner и временных файлах.

## Быстрый старт

Установщик и штатное обновление Yoru устанавливают консольный клиент вместе с приложением.

| Пакет | Путь к клиенту |
|---|---|
| Windows NSIS | `<папка установки Yoru>\yoru-ctl.exe` |
| macOS | `/Applications/Yoru.app/Contents/MacOS/yoru-ctl` |
| Linux DEB, RPM, Arch | `/usr/local/bin/yoru-ctl` |
| Linux AppImage | `./Yoru-*.AppImage ctl ...` |

На macOS и Linux вызов `Yoru ctl ...` (например, `/Applications/Yoru.app/Contents/MacOS/Yoru ctl --json status` или `./Yoru-*.AppImage ctl --json status`) полностью идентичен `yoru-ctl ...` и завершается без запуска GUI. На Windows используйте отдельный `yoru-ctl.exe`, так как `Yoru.exe` собран с GUI-подсистемой (`-H windowsgui`).

Укажите полный путь или добавьте каталог клиента в PATH. Для самостоятельной сборки выполните `go build ./cmd/yoru-ctl` из корня репозитория. GUI должен содержать Control API. Клиент не запускает GUI, ядро или TUN.

```sh
yoru-ctl --json status
yoru-ctl routing list
yoru-ctl --json routing match --host comeback.pw --process chrome.exe
ssh rita 'yoru-ctl --json status'
ssh rita 'yoru-ctl --json routing match --host link136-x.comeback.pw --process elementclient.exe'
```

Для SSH установите CLI на удалённом ПК и выполняйте команды от того же пользователя, под которым работает Yoru. SSH передаёт команду и ответ. HTTP и токен остаются на удалённом ПК. Проброс порта и перезапуск GUI для каждой команды не нужны.

CLI сохраняет обычные stdout, stderr и код возврата, в том числе в PowerShell. Агент с доступом к shell может использовать его без установки MCP-сервера, регистрации инструментов и дополнительного фонового процесса. Встроенный HTTP-обработчик имеет прямой доступ к единственному Manager. Внешний редактор файла мог бы потерять изменения при следующем обновлении подписки.

## Режимы

- `--json` выдаёт один объект JSON в stdout. Успех возвращает 0, ошибка — 1 и объект с полем `error`. Без флага ошибки идут в stderr. Для справки используйте `--help`.
- `--config-dir DIR` задаёт каталог клиента. Далее проверяются `YORU_CONFIG_DIR` и `os.UserConfigDir()/Yoru`. Стандартный путь Windows — `%APPDATA%\Yoru`. Тайм-аут HTTP по умолчанию составляет 35 секунд, меняется через `--timeout 10s`.
- `live` означает доступность GUI, `running` — работающий Mihomo. При остановленном ядре GUI всё равно сохраняет правки в Manager и на диск.
- Без работающего API команды status, servers list, routing list/match, sets list/show и rules list читают существующий config.json и возвращают `live=false`. Повреждённый файл остаётся на месте. После тайм-аута изменения не повторяются автоматически. Сначала проверьте состояние.
- Для записи при закрытом GUI явно передайте `--offline`. Клиент берёт системную блокировку control.lock, проверяет PID из control.json, валидирует конфигурацию, увеличивает revision и атомарно заменяет файл. Живой или недоступный для проверки PID блокирует запись. При работе со старой версией без Control API сначала полностью закройте её. Reload и операции с соединениями требуют работающего ядра.
- Для изменений конфигурации передавайте `--revision N` из предыдущего чтения. При конфликте перечитайте состояние и пересмотрите правку. Сохраняйте ID из ответа для следующих команд. Для серверов и наборов сначала ищется точный ID, затем уникальное имя без учёта регистра. При совпадении нескольких имён используйте ID из ошибки.

## Команды

Вместо KEY укажите ID или имя набора. Для LOCATION выберите один вариант из `--position top`, `--position bottom`, `--before ID`, `--after ID`. Если ID совпадают, укажите `rule:ID` или `set:ID`. Новые строки по умолчанию идут в конец общей очереди. ITEMS означает один или несколько повторяемых флагов `--domain`, `--keyword`, `--process`, `--cidr` со значениями.

```text
status
servers list
servers select ID-OR-NAME
routing list
routing match --host HOST [--process NAME] [--ip IP]
routing reorder set:ID rule:ID ... [--revision N]
rules list
rules add --type TYPE --value VALUE --action ACTION [--target ID] [LOCATION]
rules update ID [--type TYPE] [--value VALUE] [--action ACTION] [--target ID] [LOCATION]
rules move ID LOCATION
rules delete ID
sets list
sets show KEY
sets create --name NAME [--action ACTION] [ITEMS] [LOCATION]
sets enable KEY
sets disable KEY
sets add-item KEY ITEMS
sets remove-item KEY ITEMS
sets move KEY LOCATION
sets delete KEY
connections list [--host TEXT] [--process TEXT] [--chain TEXT]
connections close --id ID
connections close --host EXACT [--chain EXACT]
reload
```

Направления — DIRECT, PROXY и REJECT. У одиночных правил с направлением PROXY можно выбрать сервер по ID или `@fastest`. Для снятия привязки используйте `--target=`. Отсутствующий закреплённый сервер приводит к REJECT. При выборе основного сервера Yoru ставит его первым в PROXY. Группы fallback, url-test и load-balance сохраняют свои алгоритмы.

## Пример для агента

Сначала проверьте порядок и маршруты для браузера и игры. Если игра уже имеет более приоритетное правило процесса, сохраните его выше нового домена. В примере RULE — ID строки браузера, N — текущая ревизия. Подставьте их из routing list.

```sh
yoru-ctl --json routing list
yoru-ctl routing match --host comeback.pw --process elementclient.exe
yoru-ctl routing match --host link136-x.comeback.pw --process elementclient.exe
yoru-ctl rules add --type DOMAIN --value comeback.pw --action DIRECT --before RULE --revision N
yoru-ctl routing match --host comeback.pw --process chrome.exe
yoru-ctl routing match --host comeback.pw --process elementclient.exe
yoru-ctl routing match --host link136-x.comeback.pw --process elementclient.exe
yoru-ctl connections list --host comeback.pw
```

DOMAIN совпадает только с корнем. DOMAIN-SUFFIX включает корень и поддомены. DOMAIN-KEYWORD ищет подстроку. Если есть подходящий набор DIRECT с нужным приоритетом, можно выполнить `yoru-ctl sets add-item Web --domain comeback.pw`. Повтор не создаёт дубликат. Запись `+.comeback.pw` охватила бы и поддомены. Если процесс и браузер находятся в одном наборе либо отсутствует отдельное правило игры, одно доменное правило не обеспечит исключение процесса. Сначала проверьте и согласуйте порядок.

Существующие соединения сохраняют прежний маршрут. Для точечного закрытия после проверки списка доступна `yoru-ctl connections close --id ID`. Поиск списка использует подстроку. Закрытие по host использует точное имя и может затронуть несколько приложений. Фильтр chain при закрытии требует точное совпадение одного звена. Массовое закрытие без ID или host запрещено. При сбое в середине серии часть соединений может уже закрыться.

## HTTP v1

Сервер слушает только `127.0.0.1:0`. При старте Yoru атомарно заменяет control.json в каталоге конфигурации. Файл содержит pid, port, token, version, startedAt. Права Unix — 0600, Windows наследует ACL каталога профиля. При завершении удаляется файл с собственными PID и токеном. Храните каталог приватным. Любой, кто читает этот файл, получает права управления.

Каждый запрос требует Host `127.0.0.1:PORT` или `localhost:PORT` и заголовок `Authorization: Bearer TOKEN`. Токен генерируется из 32 случайных байт, кодируется hex и сравнивается за постоянное время. CLI игнорирует системный HTTP-прокси и не следует редиректам. Не передавайте токен в аргументах, логах или переписке. Ответы ограничены публичными полями. Ошибки ядра обобщаются, URL резолверов сокращаются до схемы и узла. Имена, процессы, домены и объёмы трафика всё равно приватны.

Пути ниже имеют префикс `/v1`. Тело запроса — объект JSON до 1 МиБ. Ответы содержат live, для конфигурации также revision. Изменения возвращают id и новую revision. Ошибки включают HTTP 400 для некорректной операции, 401 для Host или авторизации, 409 для конфликта revision и 413 для превышения размера.

| Метод и путь | Данные |
|---|---|
| GET /status | pid, version, running, mode, defaultAction, selectedServer с id и name, pendingTUN, configSyncConfigured, lastError |
| GET /servers | servers со значениями id, name, protocol, subscriptionId, selected, latencyMs |
| POST /servers/select | id или name, необязательная revision |
| GET /routing | defaultAction, items в порядке routeOrder. CLI фильтрует этот список для rules list и sets list/show |
| POST /routing/match | host, process и/или ip. Ответ содержит matched, index с нуля в общей очереди, kind, id, name, ruleType, ruleValue, action, target, targetName. Для MATCH возвращаются false и индекс −1 |
| POST /routing/reorder | Полный массив routeOrder из объектов с kind и id без повторов и пропусков |
| POST /rules, PATCH /rules/{id}, DELETE /rules/{id} | type, value, action, target, noResolve. PATCH меняет только переданные поля |
| POST /sets, PATCH /sets/{id}, DELETE /sets/{id} | name, enabled, action, domains, keywords, processes, cidrs, dnsServers, realIP, bypassTUN. Новый набор по умолчанию включён и направлен в DIRECT |
| POST /sets/{id}/items | op со значением add или remove и массивы domains, keywords, processes, cidrs в одной транзакции |
| GET /connections | Query host, process, chain. В connections возвращаются id, host, destinationIP, destinationPort, process, rule, rulePayload, chains, upload, download, start |
| DELETE /connections | JSON с id либо host и необязательным chain. Ответ содержит число closed |
| POST /core/reload | Manager.ReloadConfig для текущего состояния в памяти |

POST и PATCH правил и наборов поддерживают before, after либо position. Для DELETE конфигурации можно передать только revision. Например, тело добавления элементов имеет вид `{"op":"add","domains":["comeback.pw"],"revision":42}`.

Трассировка моделирует [очередь правил](ROUTING.md) по указанным данным. Она не выполняет DNS-запросов, не определяет процесс по сокету и не учитывает обход TUN операционной системой. Для IP-CIDR передайте IP. В режимах global и direct очередь может не использоваться. Проверяйте фактический маршрут через connections. При изменении исключений TUN флаг pendingTUN означает, что для этих исключений потребуется отдельный перезапуск. GUI перечитывает возросшую revision через обычный опрос статуса, когда закрыто модальное окно и завершены локальные сохранения.
