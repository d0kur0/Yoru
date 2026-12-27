// Documentation-only preview. No native bindings or personal configuration.
import './reference/style.css';
import './reference/desktop.css';
import './reference/operations.css';
import 'overlayscrollbars/overlayscrollbars.css';
import { emptyConfig } from './reference/runtime.js';
import product from '../product.json';

window.APP_PRODUCT = product;
window.APP_DESKTOP = true;
document.documentElement.dataset.desktop = 'true';

let config = emptyConfig();
config.revision = 1;
config.settings.groupMode = 'fallback';
config.settings.latencyURL = 'https://www.gstatic.com/generate_204';
config.subscriptions = [
  { id: 'demo-sub', name: 'Моя подписка', url: 'https://subscription.example/servers', interval: '24', updated: new Date().toISOString() },
];
config.servers = [
  { id: 'ams', name: 'Amsterdam', country: 'Нидерланды', flag: '🇳🇱', protocol: 'VLESS', transport: 'Reality', host: 'nl.example', port: 443, subscription: 'demo-sub', options: { type: 'vless', server: 'nl.example', port: 443, tls: true, network: 'tcp', 'reality-opts': { 'public-key': 'DEMO' } } },
  { id: 'fra', name: 'Frankfurt', country: 'Германия', flag: '🇩🇪', protocol: 'Hysteria2', transport: 'TLS', host: 'de.example', port: 443, subscription: 'demo-sub', options: { type: 'hysteria2', server: 'de.example', port: 443, tls: true } },
  { id: 'hel', name: 'Helsinki', country: 'Финляндия', flag: '🇫🇮', protocol: 'Trojan', transport: 'TLS', host: 'fi.example', port: 443, subscription: '', options: { type: 'trojan', server: 'fi.example', port: 443, tls: true } },
];
config.selected = 'ams';
config.settings.fallbackEnabled = true;
config.settings.serverOrder = ['ams', 'fra', 'hel'];
config.sets = [
  {
    id: 'work',
    name: 'Рабочая сеть',
    enabled: true,
    action: 'DIRECT',
    domains: ['comeback.pw', '+.company.example'],
    keywords: [],
    resolvers: ['10.20.0.53'],
    cidrs: ['10.20.0.0/16'],
    processes: [],
    realIP: true,
    bypassTUN: true,
  },
  {
    id: 'media',
    name: 'Сервисы и приложения',
    enabled: true,
    action: 'PROXY',
    domains: ['+.openai.com', '+.github.com', '+.discord.com'],
    keywords: ['anthropic'],
    resolvers: [],
    cidrs: [],
    processes: ['Discord.exe'],
    realIP: false,
    bypassTUN: false,
  },
];
config.rules = [
  { id: 'r1', type: 'PROCESS-NAME', value: 'chrome.exe', action: 'PROXY', target: '', noResolve: false },
  { id: 'r2', type: 'DOMAIN', value: 'portal.company.example', action: 'DIRECT', target: '', noResolve: false },
  { id: 'r3', type: 'DOMAIN-SUFFIX', value: 'unwanted.example', action: 'REJECT', target: '', noResolve: false },
];
config.routeOrder = [
  { kind: 'rule', id: 'r2' },
  { kind: 'set', id: 'work' },
  { kind: 'rule', id: 'r1' },
  { kind: 'set', id: 'media' },
  { kind: 'rule', id: 'r3' },
];

const demoProcesses = [
  { pid: 1120, name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { pid: 2248, name: 'elementclient.exe', path: 'C:\\Games\\ComebackPW\\element\\elementclient.exe' },
  { pid: 3412, name: 'Discord.exe', path: 'C:\\Users\\User\\AppData\\Local\\Discord\\app-1.0\\Discord.exe' },
  { pid: 4088, name: 'Code.exe', path: 'C:\\Users\\User\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe' },
  { pid: 5192, name: 'Telegram.exe', path: 'C:\\Users\\User\\AppData\\Roaming\\Telegram Desktop\\Telegram.exe' },
  { pid: 6010, name: 'Steam.exe', path: 'C:\\Program Files (x86)\\Steam\\Steam.exe' },
];

const rows = [
  ['chrome.exe', 'chatgpt.com', 'PROXY', 18400000, 430000],
  ['Discord.exe', 'gateway.discord.gg', 'PROXY', 3200000, 810000],
  ['Code.exe', 'github.com', 'PROXY', 4800000, 92000],
  ['chrome.exe', 'portal.company.example', 'DIRECT', 7200000, 260000],
  ['Steam.exe', 'store.steampowered.com', 'PROXY', 68000000, 1200000],
  ['elementclient.exe', 'link136-x.comeback.pw', 'PROXY', 14200000, 910000],
];

const started = Date.now() - 1047000;
let down = 106 * 1024 ** 2;
let up = 12 * 1024 ** 2;
let statusPoll = 0;
let pendingTUN = false;
const demoTraffic = [3.2, 4.8, 3.6, 6.4, 5.1, 7.2, 4.3, 5.8, 3.9, 6.1];

const stats = { saveCount: 0, reloadCount: 0, lastSaved: null, failNextSave: false };
window.__DEMO_STATS = stats;

function tunBypassSig(cfg) {
  return JSON.stringify({
    ex: cfg.settings?.routeExclusions || [],
    sets: (cfg.sets || []).filter(s => s.enabled && s.bypassTUN && s.action === 'DIRECT').map(s => [s.cidrs, s.resolvers]),
  });
}

window.APP_API = {
  LoadConfig: async () => JSON.stringify(config),
  SaveConfig: async raw => {
    if (stats.failNextSave) {
      stats.failNextSave = false;
      throw new Error('Демо-ошибка сохранения (имитация отказа)');
    }
    const next = JSON.parse(raw);
    for (const s of next.sets || []) {
      if (s.bypassTUN && s.action !== 'DIRECT') {
        throw new Error('Обход TUN доступен только для направления «Напрямую»');
      }
      if (!s.name) throw new Error('Некорректное имя набора');
    }
    if (tunBypassSig(next) !== tunBypassSig(config)) {
      pendingTUN = true;
    }
    next.revision = (config.revision || 0) + 1;
    config = structuredClone(next);
    stats.saveCount++;
    stats.lastSaved = structuredClone(config);
    return JSON.stringify(config);
  },
  ReloadConfig: async () => {
    stats.reloadCount++;
    return '';
  },
  Status: async () => {
    const traffic = demoTraffic[statusPoll++ % demoTraffic.length];
    down += traffic * 1024 ** 2;
    up += traffic * 0.18 * 1024 ** 2;
    return JSON.stringify({
      installed: true,
      bundled: true,
      running: true,
      pendingTUN,
      version: 'v1.19.30',
      revision: config.revision,
      started,
      activeServer: config.selected || 'ams',
      downloadTotal: down,
      uploadTotal: up,
      connections: rows.map(([app, host, action, d, u], i) => ({
        id: String(i),
        app,
        host,
        action,
        down: d,
        up: u,
        type: 'tcp',
        processPath: demoProcesses.find(p => p.name.toLowerCase() === app.toLowerCase())?.path || '',
        ip: '',
        rule: 'DomainSuffix',
      })),
    });
  },
  ListProcesses: async () => JSON.stringify(demoProcesses),
  WorkPreset: async () => JSON.stringify({
    id: 'work',
    name: 'Рабочие ресурсы',
    enabled: false,
    domains: ['+.company.example', '+.internal.example', '+.service.example', '+.local'],
    keywords: [],
    processes: [],
    cidrs: ['172.16.0.0/12', '10.20.0.53/32', '10.20.0.54/32'],
    action: 'DIRECT',
    resolvers: ['10.20.0.53', '10.20.0.54'],
    realIP: true,
    bypassTUN: true,
  }),
  ImportRouteSets: async () => JSON.stringify([
    {
      id: 'imported-demo',
      name: 'Игровые сайты (импорт)',
      enabled: true,
      domains: ['+.steampowered.com', 'store.epicgames.com'],
      keywords: [],
      processes: [],
      cidrs: [],
      action: 'PROXY',
      resolvers: [],
      realIP: false,
      bypassTUN: false,
    },
  ]),
  ExportRouteSets: async () => true,
  ImportYAML: async () => JSON.stringify({
    config: { ...structuredClone(config), servers: config.servers.slice(0, 2), rules: config.rules.slice(0, 1) },
    warnings: ['Демо-превью импорта YAML: количество серверов и правил изменится.'],
  }),
  OpenExternalURL: async () => {},
  TestServerLatency: async id => ({ ams: 42, fra: 58, hel: 67 })[id],
  TestRunningServerLatency: async () => 42,
  MeasureServers: async ids => JSON.stringify(Object.fromEntries(ids.map(id => [id, ({ ams: 42, fra: 58, hel: 67 })[id] || 80]))),
  ServerLatencies: async () => JSON.stringify({}),
  LogsLocation: async () => 'C:\\Users\\User\\AppData\\Roaming\\Yoru\\logs',
  OpenLogsFolder: async () => { throw new Error('Папка доступна в установленном приложении'); },
  ProcessIcon: async () => '',
  SyncConfigURL: async () => { throw new Error('Демонстрационный режим: конфигурация не заменяется'); },
};

const status = document.createElement('div');
status.id = 'operation-status'; status.hidden = true; document.body.append(status);
await import('./reference/app.js');
await import('./reference/controls.js');
await import('./reference/scrollbars.js');
