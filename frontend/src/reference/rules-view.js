// Unified Rules screen: inline expanded sets (no 5-tab modal), smart condition input,
// instant full-text search, built-in route tester, and batched draft application.
import { normalizeRouteOrder } from './route-order.js';
import { ruleTypes, ruleType as getRuleTypeMeta } from './rule-types.js';
import { uniqueProcesses } from './process-list.js';
import { processIconMarkup, loadProcessIcons } from './process-icons.js';
import {
  splitValues,
  conditionBadge,
  detectCondition,
  flattenSetConditions,
  parseBatchInput,
  isValidDnsResolver,
  findDnsConflicts,
} from './smart-condition.js';
import { evaluateRoute } from './route-match.js';

const ACTION_LABELS = {
  DIRECT: 'Напрямую',
  PROXY: 'Через VPN',
  REJECT: 'Блокировать',
};

const SET_TYPE_OPTIONS = [
  ['auto', 'Авто'],
  ['domain', 'Домен'],
  ['suffix', 'Поддомены'],
  ['keyword', 'Слово'],
  ['process', 'Приложение'],
  ['cidr', 'IP / подсеть'],
];

const RULE_TYPE_OPTIONS = [
  ['auto', 'Авто'],
  ...ruleTypes.map(t => [t.id, t.label]),
];

function pluralChanges(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} изменение`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} изменения`;
  return `${n} изменений`;
}

function pluralConditions(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} условие`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} условия`;
  return `${n} условий`;
}

function actionOptionsHtml(value) {
  return [['PROXY', 'Через VPN'], ['DIRECT', 'Напрямую'], ['REJECT', 'Блокировать']]
    .map(([k, t]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${t}</option>`)
    .join('');
}

function targetOptionsHtml(servers, currentTarget, esc) {
  const opts = [
    ['', 'Общая группа (режим из настроек серверов)'],
    ['@fastest', 'Минимальная задержка (автовыбор)'],
    ...(servers || []).map(s => [s.id, `${s.name} · ${s.protocol}`]),
  ];
  if (currentTarget && currentTarget !== '@fastest' && !(servers || []).some(s => s.id === currentTarget)) {
    opts.push([currentTarget, 'Сервер удалён — соединения блокируются']);
  }
  return opts
    .map(([v, label]) => `<option value="${esc(v)}" ${v === (currentTarget || '') ? 'selected' : ''}>${esc(label)}</option>`)
    .join('');
}

function setNetworkSummary(set) {
  const parts = [];
  if (set.resolvers?.length) parts.push(`DNS: ${set.resolvers.length}`);
  if (set.realIP) parts.push('реальные IP');
  if (set.bypassTUN && set.action === 'DIRECT') parts.push('обход TUN');
  return parts.join(' · ');
}

function routePillHtml(action, destination, esc) {
  const cls = action === 'DIRECT' ? 'rv-r-direct' : action === 'REJECT' ? 'rv-r-reject' : 'rv-r-proxy';
  const label = destination || ACTION_LABELS[action] || action;
  return `<span class="rv-route-tag ${cls}">${esc(label)}</span>`;
}

function badgeHtml(badge, esc) {
  return `<span class="rv-badge ${badge.cls}">${esc(badge.label)}</span>`;
}

function modeTitle(mode) {
  return { rule: 'По правилам', global: 'Всё через VPN', direct: 'Всё напрямую' }[mode] || 'По правилам';
}

export function createRulesView({
  draft,
  esc,
  icon,
  toast,
  getCoreStatus,
  getConnected,
  getLoadError,
  getRoutingApplyText,
  renderNetworkDetails,
  onApplyDraft,
  onDiscardDraft,
  onImportSets,
  onExportSets,
  onExportOneSet,
  onImportYaml,
  onWorkPreset,
  onOpenDnsPage,
  onReloadConfig,
  onResolveConflictReload,
}) {
  // UI-only state (never written into config.json!)
  let helpOpen = false;
  let filesMenuOpen = false;
  let openRowMenuKey = '';
  let searchQuery = '';
  let testerOpen = false;
  let testHost = '';
  let testProc = '';
  let testIp = '';

  // Expanded sets map: id -> boolean. New/unknown sets default to true (expanded) for immediate visibility.
  const expandedSets = new Map();
  let expandedInitialized = false;

  // Inline editing state
  let editingSetId = '';
  let editingRuleId = '';
  let editingCond = null; // { setId, bucket, value }
  let noticeBySetId = new Map(); // setId -> notice text (e.g. bypassTUN auto-disabled)
  let liveAnnouncement = '';

  // Inline Add Route panel state
  let addOpen = false;
  let addMode = 'single'; // 'single' | 'set'
  let addPosition = 'bottom'; // 'top' | 'bottom' | 'before:<kind>:<id>'
  let addSingle = {
    value: '',
    type: 'auto',
    action: 'PROXY',
    target: '',
    noResolve: false,
    path: '',
    error: '',
    procPickerOpen: false,
  };
  let addNewSet = createFreshSetDraft();

  // Cached running processes for inline pickers
  let procCache = null;
  let procLoading = false;
  let procError = '';
  let procSearch = '';
  let procPathMode = false;
  let openSetProcPickerId = '';
  let openRuleEditProcPicker = false;

  // Pending batch input confirmation per setId
  const pendingBatchBySet = new Map();

  function createFreshSetDraft() {
    // New empty set defaults: realIP: false, bypassTUN: false!
    return {
      name: '',
      enabled: true,
      action: 'DIRECT',
      domains: [],
      keywords: [],
      processes: [],
      cidrs: [],
      resolvers: [],
      realIP: false,
      bypassTUN: false,
      input: '',
      inputType: 'auto',
      dnsInput: '',
      error: '',
      bypassNotice: '',
      procPickerOpen: false,
    };
  }

  function ensureExpandedInit(sets) {
    if (expandedInitialized) return;
    expandedInitialized = true;
    const totalConds = sets.reduce((sum, s) => sum + flattenSetConditions(s).length, 0);
    sets.forEach((s, idx) => {
      expandedSets.set(s.id, totalConds <= 30 ? true : idx === 0);
    });
  }

  function isSetExpanded(setId) {
    if (!expandedSets.has(setId)) return true;
    return expandedSets.get(setId);
  }

  function allSetsExpanded(sets) {
    return sets.length > 0 && sets.every(s => isSetExpanded(s.id));
  }

  function parsePositionValue(posStr) {
    if (posStr === 'top') return 'top';
    if (posStr && posStr.startsWith('before:')) {
      const [, kind, ...rest] = posStr.split(':');
      const id = rest.join(':');
      if ((kind === 'set' || kind === 'rule') && id) return { before: { kind, id } };
    }
    return 'bottom';
  }

  function formatPositionValue(pos) {
    if (pos === 'top') return 'top';
    if (pos && typeof pos === 'object' && pos.before) return `before:${pos.before.kind}:${pos.before.id}`;
    return 'bottom';
  }

  function currentConfig() {
    return draft.viewConfig();
  }

  function currentEvaluation() {
    if (!testerOpen) return null;
    const status = getCoreStatus();
    return evaluateRoute(currentConfig(), { host: testHost, process: testProc, ip: testIp }, {
      pendingTUN: Boolean(status?.pendingTUN),
    });
  }

  function filterProjection(cfg) {
    const order = normalizeRouteOrder(cfg);
    const setsById = new Map((cfg.sets || []).map(s => [s.id, s]));
    const rulesById = new Map((cfg.rules || []).map(r => [r.id, r]));
    const q = searchQuery.trim().toLowerCase();

    const rows = [];
    let matchedConditionCount = 0;

    for (let i = 0; i < order.length; i++) {
      const ref = order[i];
      if (ref.kind === 'set') {
        const set = setsById.get(ref.id);
        if (!set) continue;
        const allConds = flattenSetConditions(set);
        if (!q) {
          rows.push({ orderIndex: i, ref, kind: 'set', item: set, conditions: allConds, totalConditions: allConds.length, matchedByName: false });
          continue;
        }
        const nameMatch = set.name.toLowerCase().includes(q);
        const matchingConds = allConds.filter(c =>
          c.value.toLowerCase().includes(q) || c.badge.label.toLowerCase().includes(q)
        );
        const resolverMatch = (set.resolvers || []).some(r => r.toLowerCase().includes(q));
        if (nameMatch || matchingConds.length > 0 || resolverMatch) {
          const shown = nameMatch ? allConds : (matchingConds.length ? matchingConds : allConds);
          matchedConditionCount += nameMatch ? Math.max(1, allConds.length) : Math.max(1, matchingConds.length);
          rows.push({
            orderIndex: i,
            ref,
            kind: 'set',
            item: set,
            conditions: shown,
            totalConditions: allConds.length,
            matchedByName: nameMatch,
            forceExpanded: true,
          });
        }
      } else {
        const rule = rulesById.get(ref.id);
        if (!rule) continue;
        const b = conditionBadge(rule.type);
        if (!q) {
          rows.push({ orderIndex: i, ref, kind: 'rule', item: rule, badge: b });
          continue;
        }
        if (
          rule.value.toLowerCase().includes(q) ||
          rule.type.toLowerCase().includes(q) ||
          b.label.toLowerCase().includes(q)
        ) {
          matchedConditionCount++;
          rows.push({ orderIndex: i, ref, kind: 'rule', item: rule, badge: b });
        }
      }
    }

    return { order, rows, matchedConditionCount, isFiltered: Boolean(q) };
  }

  function positionOptionsHtml(cfg, selectedPos) {
    const order = normalizeRouteOrder(cfg);
    const setsById = new Map((cfg.sets || []).map(s => [s.id, s]));
    const rulesById = new Map((cfg.rules || []).map(r => [r.id, r]));
    const opts = [
      ['top', 'В начало списка (приоритет №1)'],
      ['bottom', 'В конец, перед остальным трафиком'],
    ];
    order.forEach((ref, idx) => {
      const item = ref.kind === 'set' ? setsById.get(ref.id) : rulesById.get(ref.id);
      if (!item) return;
      const name = ref.kind === 'set' ? item.name : item.value;
      const shortName = name.length > 36 ? name.slice(0, 35) + '…' : name;
      opts.push([`before:${ref.kind}:${ref.id}`, `Выше №${String(idx + 1).padStart(2, '0')} · ${shortName}`]);
    });
    return opts
      .map(([v, label]) => `<option value="${esc(v)}" ${v === selectedPos ? 'selected' : ''}>${esc(label)}</option>`)
      .join('');
  }

  function renderInlineProcessPicker(contextKey) {
    const q = procSearch.trim().toLowerCase();
    const list = procCache
      ? procCache.filter(p => `${p.name} ${p.path || ''}`.toLowerCase().includes(q))
      : [];
    const body = procLoading
      ? `<div class="rv-proc-state">Загрузка списка процессов…</div>`
      : procError
        ? `<div class="rv-proc-state rv-error-text">${esc(procError)}</div>`
        : !list.length
          ? `<div class="rv-proc-state">Приложения не найдены. Можно ввести имя процесса вручную.</div>`
          : list.slice(0, 80).map(p => {
            const val = procPathMode && p.path ? p.path : p.name;
            const disabled = procPathMode && !p.path;
            return `<button type="button" class="rv-proc-item" data-rv-pick-proc="${esc(contextKey)}" data-proc-value="${esc(val)}" data-proc-name="${esc(p.name)}" data-proc-path="${esc(p.path || '')}" ${disabled ? 'disabled' : ''}>
              ${processIconMarkup(p.path, esc)}
              <span class="rv-proc-info"><strong>${esc(p.name)}</strong><small>${esc(p.path || 'Путь недоступен')}</small></span>
            </button>`;
          }).join('');
    queueMicrotask(() => loadProcessIcons(window.APP_API));
    return `<div class="rv-proc-drawer" data-rv-proc-drawer="${esc(contextKey)}">
      <div class="rv-proc-toolbar">
        <input type="search" class="rv-input rv-proc-search" data-rv-proc-search="${esc(contextKey)}" value="${esc(procSearch)}" placeholder="Найти запущенное приложение…" aria-label="Поиск запущенного приложения">
        <div class="segmented rv-proc-mode" role="group" aria-label="Что подставить">
          <button type="button" class="${!procPathMode ? 'selected' : ''}" data-rv-proc-mode="name" data-ctx="${esc(contextKey)}">Имя</button>
          <button type="button" class="${procPathMode ? 'selected' : ''}" data-rv-proc-mode="path" data-ctx="${esc(contextKey)}">Полный путь</button>
        </div>
        <button type="button" class="button small ghost" data-rv-proc-refresh="${esc(contextKey)}">${icon('refresh')}Обновить</button>
        <button type="button" class="icon-button" data-rv-proc-close="${esc(contextKey)}" aria-label="Скрыть список процессов">${icon('x')}</button>
      </div>
      <div class="rv-proc-list">${body}</div>
    </div>`;
  }

  async function ensureProcessesLoaded(force = false) {
    if (!force && procCache !== null) return;
    procLoading = true;
    procError = '';
    rerenderWorkspace();
    try {
      if (!window.APP_API?.ListProcesses) {
        throw Error('Список запущенных процессов доступен в desktop-приложении.');
      }
      const raw = JSON.parse(await window.APP_API.ListProcesses());
      const isWin = document.documentElement.dataset.platform === 'windows';
      procCache = uniqueProcesses(Array.isArray(raw) ? raw : [], isWin);
    } catch (err) {
      procError = err?.message || 'Не удалось получить список процессов.';
    } finally {
      procLoading = false;
      rerenderWorkspace();
    }
  }

  function renderDetectionHint(raw, overrideType, ctx, { allowBatchCreateSet = false } = {}) {
    const tokens = splitValues(raw);
    if (allowBatchCreateSet && tokens.length > 1) {
      return `<div class="rv-detect-line">
        <span>Вставлено <strong>${tokens.length}</strong> значений. Одиночное правило принимает одно условие —</span>
        <button type="button" class="button small" data-rv-batch-to-set>Создать набор с этими условиями</button>
      </div>`;
    }
    if (tokens.length > 1 && !allowBatchCreateSet) {
      return `<div class="rv-detect-line">
        <span>Пакетный ввод: <strong>${tokens.length}</strong> элементов. Нажмите «Добавить», чтобы распознать и добавить без дублей.</span>
      </div>`;
    }
    const d = detectCondition(raw, { overrideType });
    if (d.empty) {
      return `<div class="rv-detect-line muted">${esc(d.explain)}</div>`;
    }
    if (d.urlSuggestion) {
      return `<div class="rv-detect-line rv-detect-warn">
        <span>${esc(d.error)}</span>
        <button type="button" class="button small" data-rv-apply-suggestion="${esc(ctx)}" data-suggestion="${esc(d.urlSuggestion.host)}">Использовать домен ${esc(d.urlSuggestion.host)}</button>
      </div>`;
    }
    if (d.wildcardSuggestion) {
      return `<div class="rv-detect-line rv-detect-warn">
        <span>${esc(d.error)}</span>
        <button type="button" class="button small" data-rv-apply-suggestion="${esc(ctx)}" data-suggestion="${esc(d.wildcardSuggestion)}">Использовать ${esc(d.wildcardSuggestion)}</button>
      </div>`;
    }
    if (d.error) {
      return `<div class="rv-detect-line rv-error-text">${esc(d.error)}</div>`;
    }
    if (d.ambiguous && overrideType === 'auto') {
      return `<div class="rv-detect-line">
        ${badgeHtml(d.badge, esc)}
        <span>${esc(d.explain)}</span>
        <span class="rv-inline-choices">
          <button type="button" class="button small" data-rv-pick-type="${esc(ctx)}" data-pick-type="${allowBatchCreateSet ? 'DOMAIN-KEYWORD' : 'keyword'}">Слово в домене</button>
          <button type="button" class="button small" data-rv-pick-type="${esc(ctx)}" data-pick-type="${allowBatchCreateSet ? 'PROCESS-NAME' : 'process'}">Приложение</button>
        </span>
      </div>`;
    }
    return `<div class="rv-detect-line">
      ${badgeHtml(d.badge, esc)}
      <strong>${esc(d.value)}</strong>
      <span class="muted">→ ${esc(d.explain)}</span>
    </div>`;
  }

  function renderCiscoExample() {
    return `<details class="set-cisco-example rv-cisco-details">
      <summary>Пример: доступ через Cisco</summary>
      <div class="set-cisco-content">
        <p><strong>Домены:</strong> +.company.example, +.internal.example.</p>
        <p><strong>DNS:</strong> 10.20.0.53 и 10.20.0.54 (или 10.20.0.53#Ethernet 2 для привязки к виртуальному адаптеру Cisco).</p>
        <p><strong>Маршрутизация:</strong> выберите «Напрямую», включите «Реальные IP для доменов» и «Обход TUN». Добавьте рабочую подсеть, например 172.16.0.0/12. Её адреса и DNS набора пойдут по маршрутам ОС.</p>
      </div>
    </details>`;
  }

  function renderSetNetworkDetails(set, cfg, { isNewSet = false } = {}) {
    const netSummary = setNetworkSummary(set) || 'не задано';
    const setIdAttr = isNewSet ? '__new__' : set.id;
    const conflicts = isNewSet ? [] : findDnsConflicts(cfg, set);
    const bypassAllowed = set.action === 'DIRECT';
    const notice = isNewSet ? addNewSet.bypassNotice : (noticeBySetId.get(set.id) || '');

    return `<details class="rv-adv" data-rv-adv="${esc(setIdAttr)}">
      <summary>Сеть и DNS (продвинутое) <span class="rv-adv-summary">· ${esc(netSummary)}</span></summary>
      <div class="rv-adv-body">
        ${notice ? `<div class="rv-inline-notice">${esc(notice)}</div>` : ''}
        <div class="rv-dns-block">
          <div class="rv-dns-head">
            <strong>DNS для доменов набора</strong>
            <small>Применяются только к доменам этого набора. Формат: <code>10.20.0.53</code>, <code>10.20.0.53#Ethernet 2</code> или <code>https://…/dns-query</code>.</small>
          </div>
          ${(set.resolvers || []).length ? `<div class="list-values rv-dns-tokens">${set.resolvers.map(r =>
            `<button type="button" class="list-token" data-rv-del-dns="${esc(setIdAttr)}" data-dns="${esc(r)}" aria-label="Удалить DNS ${esc(r)}">${esc(r)} <span aria-hidden="true">×</span></button>`
          ).join('')}</div>` : ''}
          <div class="rv-dns-input-row">
            <input type="text" class="rv-input" data-rv-dns-input="${esc(setIdAttr)}" value="${isNewSet ? esc(addNewSet.dnsInput) : ''}" placeholder="10.20.0.53 или 10.20.0.53#Ethernet 2" aria-label="DNS-сервер для доменов набора">
            <button type="button" class="button small" data-rv-add-dns="${esc(setIdAttr)}">Добавить DNS</button>
          </div>
          ${conflicts.length ? `<div class="rv-error-text">${conflicts.map(c => `Конфликт DNS для ${esc(c.domain)}: уже задан ${esc(c.existing.join(', '))}`).join('<br>')}</div>` : ''}
        </div>
        <div class="rv-adv-switches">
          <label class="set-toggle">
            <span><strong>Реальные IP для доменов</strong><small>Исключить домены набора из Fake-IP, чтобы DNS возвращал настоящие адреса.</small></span>
            <input type="checkbox" role="switch" data-rv-set-flag="realIP" data-set-id="${esc(setIdAttr)}" ${set.realIP ? 'checked' : ''}>
            <span class="set-toggle-track" aria-hidden="true"></span>
          </label>
          <label class="set-toggle ${!bypassAllowed ? 'is-disabled' : ''}">
            <span><strong>Обход TUN</strong><small>${bypassAllowed
              ? 'IP-подсети и адреса DNS набора пойдут по маршрутам ОС вне адаптера TUN.'
              : 'Доступно только при маршруте «Напрямую».'}</small></span>
            <input type="checkbox" role="switch" data-rv-set-flag="bypassTUN" data-set-id="${esc(setIdAttr)}" ${set.bypassTUN && bypassAllowed ? 'checked' : ''} ${!bypassAllowed ? 'disabled' : ''}>
            <span class="set-toggle-track" aria-hidden="true"></span>
          </label>
        </div>
        ${renderCiscoExample()}
      </div>
    </details>`;
  }

  function renderHeader(cfg) {
    const dirty = draft.isDirty();
    const savedSetsCount = (draft.base.sets || []).length;
    const connected = getConnected();
    const loadError = getLoadError();
    const mode = cfg.settings?.mode || 'rule';
    const conflict = draft.externalConflict;

    return `<div class="rv-header">
      <div class="rv-title-block">
        <div class="rv-title-row">
          <h2>Правила маршрутизации</h2>
          <span class="rv-mode-pill ${mode !== 'rule' ? 'is-override' : ''}">${esc(modeTitle(mode))}</span>
        </div>
        <p class="rv-sub">Первое совпадение сверху определяет маршрут. Условия набора делят одну позицию.</p>
      </div>
      <div class="rv-toolbar">
        <button type="button" class="button ghost" data-rv-toggle-help aria-expanded="${helpOpen}">${icon('help')}Как работают правила</button>
        <div class="rv-menu-wrap">
          <button type="button" class="button ghost" data-rv-toggle-files aria-expanded="${filesMenuOpen}" aria-haspopup="menu">Импорт и экспорт ▾</button>
          <div class="rv-dropdown" role="menu" ${filesMenuOpen ? '' : 'hidden'}>
            <div class="rv-menu-group">Наборы Yoru (.json)</div>
            <button type="button" class="rv-menu-item" role="menuitem" data-rv-file="import-sets">
              <strong>Импортировать наборы (.json)</strong>
              <span>Добавить к текущим в черновик, не трогая серверы.</span>
            </button>
            <button type="button" class="rv-menu-item" role="menuitem" data-rv-file="export-sets" ${savedSetsCount ? '' : 'disabled'}>
              <strong>Экспортировать все наборы (.json)</strong>
              <span>${savedSetsCount
                ? (dirty ? 'Сохранит текущую применённую версию наборов.' : 'Сохранить все наборы условий в переносимый файл.')
                : 'Нет сохранённых наборов для экспорта.'}</span>
            </button>
            <button type="button" class="rv-menu-item" role="menuitem" data-rv-file="work-preset">
              <strong>Добавить шаблон рабочей сети (Cisco)</strong>
              <span>Готовый набор с примерами доменов, DNS и обхода TUN.</span>
            </button>
            <div class="rv-menu-sep"></div>
            <div class="rv-menu-group">Конфигурация Mihomo (.yaml)</div>
            <button type="button" class="rv-menu-item rv-menu-warn" role="menuitem" data-rv-file="import-yaml">
              <strong>Импортировать YAML…</strong>
              <span>Заменяет всю конфигурацию (серверы, DNS и правила). Покажет превью «Было → станет».</span>
            </button>
          </div>
        </div>
        <button type="button" class="button ${dirty ? '' : 'primary'}" data-rv-toggle-add aria-expanded="${addOpen}">${icon('plus')}Добавить маршрут</button>
      </div>
    </div>
    <div class="rv-status-line">
      <div class="routing-apply-status" role="status">${loadError ? `Не удалось загрузить настройки: ${esc(loadError)}` : esc(getRoutingApplyText())}</div>
      ${connected ? `<button type="button" class="button small ghost" data-action="reload-config">${icon('refresh')}Обновить конфигурацию</button>` : ''}
    </div>
    ${conflict ? `<div class="rv-conflict-banner" role="alert">
      <div><strong>Конфигурация изменилась извне</strong><p>${esc(conflict.message)}</p></div>
      <div class="rv-conflict-actions">
        <button type="button" class="button small" data-rv-conflict-reload>Обновить (сбросить черновик)</button>
        <button type="button" class="button small primary" data-rv-apply>Применить мой черновик поверх</button>
      </div>
    </div>` : ''}`;
  }

  function renderHelpPanel() {
    if (!helpOpen) return '';
    return `<section class="rv-panel rv-help-panel" aria-label="Справка по правилам">
      <div class="rv-panel-head">
        <strong>Как работают правила маршрутизации</strong>
        <button type="button" class="icon-button" data-rv-toggle-help aria-label="Скрыть справку">${icon('x')}</button>
      </div>
      <div class="rv-help-grid">
        <div class="rv-help-card">
          <b>1. Первое совпадение сверху</b>
          Чтобы сайт <span class="rv-code">comeback.pw</span> шёл напрямую, хотя браузер <span class="rv-code">chrome.exe</span> в VPN — поставьте <span class="rv-code">comeback.pw → Напрямую</span> <b>выше</b> правила для <span class="rv-code">chrome.exe</span>.
        </div>
        <div class="rv-help-card">
          <b>2. Точный домен vs поддомены</b>
          <span class="rv-code">comeback.pw</span> — только сам домен.<br>
          <span class="rv-code">+.comeback.pw</span> — домен и все его поддомены (<span class="rv-code">link136-x.comeback.pw</span>).
        </div>
        <div class="rv-help-card">
          <b>3. DNS, TUN и открытые соединения</b>
          Изменения применяются к новым соединениям; уже открытые сохраняют старый маршрут. DNS-политики и обход TUN действуют отдельно от порядка правил.
        </div>
      </div>
      <div class="rv-help-foot">
        <button type="button" class="text-link" data-page="dns">Настроить DNS →</button>
        <a class="text-link" href="https://wiki.metacubex.one/config/rules/" target="_blank" rel="noreferrer">Документация Mihomo ↗</a>
      </div>
    </section>`;
  }

  function renderAddPanel(cfg) {
    if (!addOpen) return '';
    const posHtml = positionOptionsHtml(cfg, addPosition);
    const detected = detectCondition(addSingle.value, { overrideType: addSingle.type });
    const showTarget = addSingle.action === 'PROXY';
    const showNoResolve = detected.ruleType === 'IP-CIDR' || detected.ruleType === 'IP-CIDR6';

    return `<section class="rv-panel rv-add-panel" aria-label="Добавление маршрута">
      <div class="rv-panel-head">
        <div class="rv-add-head-left">
          <strong>Добавить маршрут</strong>
          <div class="segmented" role="tablist" aria-label="Тип добавления">
            <button type="button" role="tab" aria-selected="${addMode === 'single'}" class="${addMode === 'single' ? 'selected' : ''}" data-rv-add-mode="single">Одно условие</button>
            <button type="button" role="tab" aria-selected="${addMode === 'set'}" class="${addMode === 'set' ? 'selected' : ''}" data-rv-add-mode="set">Набор условий</button>
          </div>
        </div>
        <button type="button" class="icon-button" data-rv-close-add aria-label="Закрыть добавление">${icon('x')}</button>
      </div>

      <div class="rv-add-position">
        <label class="rv-inline-label">
          <span>Куда вставить</span>
          <select class="route-select" data-rv-add-position aria-label="Позиция вставки">${posHtml}</select>
        </label>
      </div>

      ${addMode === 'single' ? `
        <div class="rv-smart-row">
          <input type="text" id="rv-add-value" class="rv-input" value="${esc(addSingle.value)}" placeholder="comeback.pw, +.company.example, 10.20.0.0/16 или chrome.exe" aria-label="Условие маршрута">
          <select class="route-select" id="rv-add-type" data-rv-add-type aria-label="Тип условия">
            ${RULE_TYPE_OPTIONS.map(([v, l]) => `<option value="${esc(v)}" ${v === addSingle.type ? 'selected' : ''}>${esc(l)}</option>`).join('')}
          </select>
          <button type="button" class="button small" data-rv-toggle-proc="add-single" aria-expanded="${addSingle.procPickerOpen}">Из запущенных…</button>
        </div>
        <div id="rv-add-hint">${renderDetectionHint(addSingle.value, addSingle.type, 'add-single', { allowBatchCreateSet: true })}</div>
        ${addSingle.procPickerOpen ? renderInlineProcessPicker('add-single') : ''}
        <div class="rv-add-route-row">
          <label class="rv-inline-label">
            <span>Маршрут</span>
            <select class="route-select" data-rv-add-action aria-label="Маршрут">${actionOptionsHtml(addSingle.action)}</select>
          </label>
          ${showTarget ? `<label class="rv-inline-label rv-target-label">
            <span>Через какой сервер</span>
            <select class="route-select" data-rv-add-target aria-label="Через какой сервер">${targetOptionsHtml(cfg.servers, addSingle.target, esc)}</select>
          </label>` : ''}
        </div>
        ${showNoResolve ? `<label class="rv-checkbox-row"><input type="checkbox" data-rv-add-noresolve ${addSingle.noResolve ? 'checked' : ''}> <span>Не запрашивать DNS ради проверки IP <small class="muted">(no-resolve)</small></span></label>` : ''}
        ${addSingle.error ? `<div class="rv-error-text" role="alert">${esc(addSingle.error)}</div>` : ''}
        <div class="rv-panel-actions">
          <button type="button" class="button ghost" data-rv-close-add>Отмена</button>
          <button type="button" class="button primary" data-rv-submit-single>Добавить в черновик</button>
        </div>
      ` : renderNewSetEditor(cfg)}
    </section>`;
  }

  function renderNewSetEditor(cfg) {
    const conds = flattenSetConditions(addNewSet);
    return `<div class="rv-new-set-editor">
      <div class="rv-set-meta-grid">
        <label class="rv-inline-label rv-grow">
          <span>Название набора</span>
          <input type="text" class="rv-input" id="rv-new-set-name" value="${esc(addNewSet.name)}" placeholder="Например, Сайты напрямую">
        </label>
        <label class="rv-inline-label">
          <span>Маршрут</span>
          <select class="route-select" data-rv-new-set-action aria-label="Маршрут набора">${actionOptionsHtml(addNewSet.action)}</select>
        </label>
        <label class="rv-switch-inline">
          <span>Включён</span>
          <button type="button" class="switch ${addNewSet.enabled ? 'on' : ''}" role="switch" aria-checked="${addNewSet.enabled}" data-rv-new-set-enabled aria-label="Включить набор"></button>
        </label>
      </div>

      <div class="rv-smart-row">
        <input type="text" class="rv-input" id="rv-new-set-cond" value="${esc(addNewSet.input)}" placeholder="Добавить домен, +.поддомены, слово, IP или приложение…" aria-label="Новое условие набора">
        <select class="route-select" data-rv-new-set-type aria-label="Тип условия">
          ${SET_TYPE_OPTIONS.map(([v, l]) => `<option value="${esc(v)}" ${v === addNewSet.inputType ? 'selected' : ''}>${esc(l)}</option>`).join('')}
        </select>
        <button type="button" class="button small" data-rv-new-set-add-cond>Добавить</button>
        <button type="button" class="button small ghost" data-rv-toggle-proc="add-set" aria-expanded="${addNewSet.procPickerOpen}">Из запущенных…</button>
      </div>
      <div id="rv-new-set-hint">${renderDetectionHint(addNewSet.input, addNewSet.inputType, 'add-set')}</div>
      ${addNewSet.procPickerOpen ? renderInlineProcessPicker('add-set') : ''}

      ${conds.length ? `<div class="rv-cond-list">${conds.map(c =>
        `<div class="rv-cond-item">
          ${badgeHtml(c.badge, esc)}
          <span class="rv-cond-val">${esc(c.value)}</span>
          <button type="button" class="icon-button rv-cond-del" data-rv-new-set-del-cond="${esc(c.bucket)}" data-val="${esc(c.value)}" aria-label="Удалить ${esc(c.value)}">${icon('x')}</button>
        </div>`
      ).join('')}</div>` : `<div class="rv-cond-empty muted">Условия пока не добавлены. Можно добавить несколько строк или через запятую.</div>`}

      ${renderSetNetworkDetails(addNewSet, cfg, { isNewSet: true })}
      ${addNewSet.error ? `<div class="rv-error-text" role="alert">${esc(addNewSet.error)}</div>` : ''}
      <div class="rv-panel-actions">
        <button type="button" class="button ghost" data-rv-close-add>Отмена</button>
        <button type="button" class="button primary" data-rv-submit-set>Добавить набор в черновик</button>
      </div>
    </div>`;
  }

  function renderSearchAndControls(cfg, projection) {
    const sets = cfg.sets || [];
    const expandedAll = allSetsExpanded(sets);
    return `<div class="rv-search-bar">
      <div class="rv-search-wrap">
        <input type="search" id="rv-search" class="rv-input rv-search-input" value="${esc(searchQuery)}" placeholder="Найти домен, подсеть, приложение или набор…" aria-label="Поиск по правилам и условиям">
        ${searchQuery ? `<button type="button" class="icon-button rv-search-clear" data-rv-clear-search aria-label="Очистить поиск">${icon('x')}</button>` : ''}
      </div>
      <div class="rv-search-actions">
        ${sets.length ? `<button type="button" class="button ghost" data-rv-toggle-all-sets>${expandedAll ? 'Свернуть все' : 'Развернуть все'}</button>` : ''}
        <button type="button" class="button ${testerOpen ? 'is-active' : ''}" data-rv-toggle-tester aria-expanded="${testerOpen}">${icon('search')}Проверить адрес</button>
      </div>
    </div>
    <div id="rv-search-meta" class="rv-search-meta">${renderSearchMetaHtml(projection)}</div>`;
  }

  function renderSearchMetaHtml(projection) {
    if (!projection.isFiltered) return '';
    return `<span class="rv-meta-pill">Найдено: ${pluralConditions(projection.matchedConditionCount)}</span>
      <span class="muted">Очистите поиск, чтобы менять порядок строк.</span>
      <button type="button" class="text-link" data-rv-clear-search>Очистить поиск</button>`;
  }

  function renderTesterPanel() {
    if (!testerOpen) return '';
    const evaluation = currentEvaluation();
    return `<section class="rv-panel rv-tester-panel" aria-label="Проверка маршрута">
      <div class="rv-panel-head">
        <div>
          <strong>Проверить адрес: какое правило сработает первым?</strong>
          <small class="muted rv-tester-note">Проверяется новое соединение по ${draft.isDirty() ? 'черновику' : 'текущим правилам'} · без DNS-запросов</small>
        </div>
        <button type="button" class="icon-button" data-rv-toggle-tester aria-label="Скрыть проверку адреса">${icon('x')}</button>
      </div>
      <div class="rv-tester-inputs">
        <label class="rv-tester-field">
          <span>Адрес (домен или IP)</span>
          <input type="text" id="rv-test-host" class="rv-input" value="${esc(testHost)}" placeholder="comeback.pw">
        </label>
        <label class="rv-tester-field">
          <span>Приложение <small class="muted">(необязательно)</small></span>
          <input type="text" id="rv-test-proc" class="rv-input" value="${esc(testProc)}" placeholder="chrome.exe">
        </label>
        <label class="rv-tester-field">
          <span>IP назначения <small class="muted">(необязательно)</small></span>
          <input type="text" id="rv-test-ip" class="rv-input" value="${esc(testIp)}" placeholder="10.20.0.53">
        </label>
      </div>
      <div id="rv-tester-verdict">${renderVerdictHtml(evaluation)}</div>
    </section>`;
  }

  function renderVerdictHtml(evaluation) {
    if (!evaluation || !evaluation.hasInput) {
      return `<div class="rv-verdict rv-verdict-empty muted">Введите домен, приложение или IP, чтобы увидеть, какая строка сработает первой.</div>`;
    }
    const w = evaluation.winner;
    const sourceBadge = draft.isDirty() ? 'По черновику' : 'По текущим правилам';
    const num = w.isMatch ? 'В конце' : `№${String(w.orderIndex + 1).padStart(2, '0')}`;
    const condBadge = w.isMatch ? null : conditionBadge(w.ruleType);

    const whoHtml = w.isMatch
      ? `Сработал <strong>Остальной трафик (MATCH)</strong> — ни одно правило выше не подошло.`
      : w.setName
        ? `Сработал <strong>${num} «${esc(w.setName)}»</strong> → ${badgeHtml(condBadge, esc)} <span class="rv-code">${esc(w.value)}</span>`
        : `Сработало правило <strong>${num}</strong> → ${badgeHtml(condBadge, esc)} <span class="rv-code">${esc(w.value)}</span>`;

    const shadowedHtml = evaluation.shadowedHits.length
      ? `<div class="rv-verdict-sub">Ниже перекрыто (${evaluation.shadowedHits.length}): ${evaluation.shadowedHits.slice(0, 3).map(h =>
        `№${String(h.orderIndex + 1).padStart(2, '0')} ${esc(h.setName ? `${h.setName} (${h.value})` : h.value)} → ${esc(ACTION_LABELS[h.effectiveAction] || h.effectiveAction)}`
      ).join('; ')}</div>`
      : '';

    const missingHtml = evaluation.missingFieldWarnings.length
      ? `<div class="rv-verdict-warn">${evaluation.missingFieldWarnings.slice(0, 2).map(m => `<div>⚠ ${esc(m.message)}</div>`).join('')}</div>`
      : '';

    const modeHtml = evaluation.modeOverride
      ? `<div class="rv-verdict-warn">⚠ ${esc(evaluation.modeOverride.message)}</div>`
      : '';

    const tunHtml = evaluation.tunBypass
      ? `<div class="rv-verdict-sub">TUN: ${esc(evaluation.tunBypass.message)}</div>`
      : '';

    const dnsHtml = evaluation.dnsPolicyNote
      ? `<div class="rv-verdict-sub">DNS: ${esc(evaluation.dnsPolicyNote)}</div>`
      : '';

    const exceptionBtnLabel = w.isMatch
      ? 'Добавить правило перед MATCH'
      : `Добавить исключение выше ${num}`;

    return `<div class="rv-verdict">
      <div class="rv-verdict-main">
        <div class="rv-verdict-top">
          <span class="rv-meta-pill">${esc(sourceBadge)}</span>
          ${routePillHtml(w.effectiveAction, w.destination, esc)}
          ${w.missingTarget ? `<span class="rv-error-text">Закреплённый сервер удалён</span>` : ''}
        </div>
        ${modeHtml}
        <div class="rv-verdict-who">${whoHtml}</div>
        ${shadowedHtml}
        ${missingHtml}
        ${tunHtml}
        ${dnsHtml}
      </div>
      <div class="rv-verdict-actions">
        ${!w.isMatch ? `<button type="button" class="button small ghost" data-rv-jump-winner="${esc(w.ref.kind)}:${esc(w.ref.id)}">Перейти к строке</button>` : ''}
        <button type="button" class="button small primary" data-rv-add-exception>${esc(exceptionBtnLabel)}</button>
      </div>
    </div>`;
  }

  function renderRuleInlineEditor(rule, cfg) {
    const showTarget = rule.action === 'PROXY';
    const showNoResolve = rule.type.startsWith('IP-CIDR');
    const isProcess = rule.type.startsWith('PROCESS-');
    const meta = getRuleTypeMeta(rule.type);

    return `<div class="rv-inline-editor" data-rv-rule-editor="${esc(rule.id)}">
      <div class="rv-inline-editor-grid">
        <label class="rv-inline-label">
          <span>Тип условия</span>
          <select class="route-select" data-rv-er-type aria-label="Тип правила">
            ${ruleTypes.map(t => `<option value="${esc(t.id)}" ${t.id === rule.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
          </select>
        </label>
        <label class="rv-inline-label rv-grow">
          <span>Значение</span>
          <div class="rv-input-with-btn">
            <input type="text" class="rv-input" data-rv-er-value value="${esc(rule.value)}" placeholder="${esc(meta.placeholder)}">
            ${isProcess ? `<button type="button" class="button small" data-rv-toggle-proc="edit-rule" aria-expanded="${openRuleEditProcPicker}">Из запущенных…</button>` : ''}
          </div>
        </label>
      </div>
      <div class="rv-detect-line muted">${esc(meta.description)} <span class="rv-code">${esc(meta.example)}</span></div>
      ${isProcess && openRuleEditProcPicker ? renderInlineProcessPicker('edit-rule') : ''}
      <div class="rv-add-route-row">
        <label class="rv-inline-label">
          <span>Маршрут</span>
          <select class="route-select" data-rv-er-action aria-label="Маршрут правила">${actionOptionsHtml(rule.action)}</select>
        </label>
        ${showTarget ? `<label class="rv-inline-label rv-target-label">
          <span>Через какой сервер</span>
          <select class="route-select" data-rv-er-target aria-label="Через какой сервер">${targetOptionsHtml(cfg.servers, rule.target, esc)}</select>
        </label>` : ''}
      </div>
      ${showNoResolve ? `<label class="rv-checkbox-row"><input type="checkbox" data-rv-er-noresolve ${rule.noResolve ? 'checked' : ''}> <span>Не запрашивать DNS ради проверки IP <small class="muted">(no-resolve)</small></span></label>` : ''}
      <div class="rv-error-text" data-rv-er-error role="alert"></div>
      <div class="rv-panel-actions">
        <button type="button" class="button ghost" data-rv-er-cancel>Отмена</button>
        <button type="button" class="button primary" data-rv-er-save="${esc(rule.id)}">Готово</button>
      </div>
    </div>`;
  }

  function renderSetBody(set, row, cfg, evaluation) {
    const isEditingMeta = editingSetId === set.id;
    const isWinnerSet = evaluation?.hasInput && !evaluation.winner.isMatch && evaluation.winner.ref?.kind === 'set' && evaluation.winner.ref.id === set.id;
    const winnerCondValue = isWinnerSet ? evaluation.winner.value : '';
    const winnerCondBucket = isWinnerSet ? evaluation.winner.bucket : '';
    const batch = pendingBatchBySet.get(set.id);
    const procOpen = openSetProcPickerId === set.id;

    return `<div class="rv-set-body" data-rv-set-body="${esc(set.id)}">
      ${isEditingMeta ? `<div class="rv-set-meta-edit">
        <label class="rv-inline-label rv-grow">
          <span>Название набора</span>
          <input type="text" class="rv-input" data-rv-es-name="${esc(set.id)}" value="${esc(set.name)}" aria-label="Название набора">
        </label>
        <label class="rv-inline-label">
          <span>Маршрут</span>
          <select class="route-select" data-rv-es-action="${esc(set.id)}" aria-label="Маршрут набора">${actionOptionsHtml(set.action)}</select>
        </label>
        <button type="button" class="button small primary" data-rv-es-done="${esc(set.id)}">Готово</button>
      </div>` : ''}

      <div class="rv-smart-row rv-set-smart-add" data-rv-set-add-wrap="${esc(set.id)}">
        <input type="text" class="rv-input" data-rv-set-input="${esc(set.id)}" placeholder="Добавить домен, +.поддомены, IP, слово или приложение…" aria-label="Добавить условие в набор ${esc(set.name)}">
        <select class="route-select" data-rv-set-input-type="${esc(set.id)}" aria-label="Тип добавляемого условия">
          ${SET_TYPE_OPTIONS.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}
        </select>
        <button type="button" class="button small" data-rv-set-add-btn="${esc(set.id)}">Добавить</button>
        <button type="button" class="button small ghost" data-rv-toggle-proc="set:${esc(set.id)}" aria-expanded="${procOpen}">Из запущенных…</button>
      </div>
      <div class="rv-set-hint" data-rv-set-hint="${esc(set.id)}"></div>
      ${procOpen ? renderInlineProcessPicker(`set:${set.id}`) : ''}

      ${batch ? renderBatchPreview(set.id, batch) : ''}

      ${row.conditions.length ? `<div class="rv-cond-list">${row.conditions.map(c => {
        const isHit = isWinnerSet && c.bucket === winnerCondBucket && c.value === winnerCondValue;
        const isEditingThis = editingCond && editingCond.setId === set.id && editingCond.bucket === c.bucket && editingCond.value === c.value;
        if (isEditingThis) {
          return `<div class="rv-cond-item rv-cond-editing">
            <select class="route-select" data-rv-ec-type aria-label="Тип условия">
              ${SET_TYPE_OPTIONS.filter(([k]) => k !== 'auto').map(([v, l]) => `<option value="${esc(v)}" ${v === c.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}
            </select>
            <input type="text" class="rv-input" data-rv-ec-value value="${esc(c.value)}" aria-label="Значение условия">
            <button type="button" class="button small primary" data-rv-ec-save>Сохранить</button>
            <button type="button" class="button small ghost" data-rv-ec-cancel>Отмена</button>
          </div>`;
        }
        return `<div class="rv-cond-item ${isHit ? 'is-cond-hit' : ''}">
          ${badgeHtml(c.badge, esc)}
          <span class="rv-cond-val">${esc(c.value)}</span>
          ${isHit ? '<span class="rv-winner-pill">Сработало</span>' : ''}
          <div class="rv-cond-actions">
            <button type="button" class="icon-button" data-rv-edit-cond="${esc(set.id)}" data-bucket="${esc(c.bucket)}" data-val="${esc(c.value)}" aria-label="Изменить ${esc(c.value)}">${icon('edit')}</button>
            <button type="button" class="icon-button" data-rv-del-cond="${esc(set.id)}" data-bucket="${esc(c.bucket)}" data-val="${esc(c.value)}" aria-label="Удалить ${esc(c.value)}">${icon('x')}</button>
          </div>
        </div>`;
      }).join('')}</div>` : `<div class="rv-cond-empty muted">В наборе пока нет условий. Добавьте домен, подсеть или приложение выше.</div>`}

      ${renderSetNetworkDetails(set, cfg)}
    </div>`;
  }

  function renderBatchPreview(setId, batch) {
    return `<div class="rv-batch-box">
      <div class="rv-batch-summary">
        <strong>Распознано из вставки:</strong>
        к добавлению ${batch.valid.length}${batch.duplicates.length ? ` · дублей пропущено: ${batch.duplicates.length}` : ''}${batch.invalid.length ? ` · с ошибками: ${batch.invalid.length}` : ''}
      </div>
      ${batch.valid.length ? `<div class="rv-batch-list">${batch.valid.map(item =>
        `<span class="rv-batch-chip">${badgeHtml(item.badge, esc)} <span>${esc(item.setValue)}</span></span>`
      ).join('')}</div>` : ''}
      ${batch.invalid.length ? `<div class="rv-error-text">Проблемные строки останутся в поле ввода: ${batch.invalid.map(i => esc(i.raw)).join(', ')}</div>` : ''}
      <div class="rv-panel-actions">
        <button type="button" class="button small ghost" data-rv-batch-cancel="${esc(setId)}">Отмена</button>
        ${batch.valid.length ? `<button type="button" class="button small primary" data-rv-batch-confirm="${esc(setId)}">Добавить ${batch.valid.length}</button>` : ''}
      </div>
    </div>`;
  }

  function renderRowCard(row, totalOrderLen, isFiltered, cfg, evaluation) {
    const key = `${row.kind}:${row.item.id}`;
    const num = String(row.orderIndex + 1).padStart(2, '0');
    const isWinner = evaluation?.hasInput && !evaluation.winner.isMatch && evaluation.winner.ref?.kind === row.kind && evaluation.winner.ref.id === row.item.id;
    const upDisabled = isFiltered || row.orderIndex === 0;
    const downDisabled = isFiltered || row.orderIndex === totalOrderLen - 1;
    const moveHint = isFiltered ? 'Очистите поиск, чтобы менять порядок' : '';
    const menuOpen = openRowMenuKey === key;

    if (row.kind === 'set') {
      const set = row.item;
      const expanded = row.forceExpanded || isSetExpanded(set.id) || editingSetId === set.id;
      const netSummary = setNetworkSummary(set);
      return `<article class="rv-card ${!set.enabled ? 'is-disabled' : ''} ${isWinner ? 'is-winner' : ''}" data-route-key="${esc(key)}">
        <div class="rv-row-main">
          <div class="rv-order-box" title="${esc(moveHint)}">
            <span class="rv-idx">${num}</span>
            <div class="rv-arrows">
              <button type="button" class="rv-arrow-btn" data-rv-move="${esc(set.id)}" data-kind="set" data-dir="-1" aria-label="Поднять набор ${esc(set.name)}" ${upDisabled ? 'disabled' : ''}>${icon('up')}</button>
              <button type="button" class="rv-arrow-btn" data-rv-move="${esc(set.id)}" data-kind="set" data-dir="1" aria-label="Опустить набор ${esc(set.name)}" ${downDisabled ? 'disabled' : ''}>${icon('down')}</button>
            </div>
          </div>
          <div class="rv-row-body">
            <button type="button" class="rv-set-toggle" data-rv-expand="${esc(set.id)}" aria-expanded="${expanded}">
              <span class="rv-chevron ${expanded ? 'is-open' : ''}" aria-hidden="true">▸</span>
              <span class="rv-set-name">${esc(set.name)}</span>
            </button>
            <span class="rv-meta-pill">${esc(pluralConditions(row.totalConditions))}</span>
            ${netSummary ? `<span class="rv-meta-pill rv-meta-net">${esc(netSummary)}</span>` : ''}
            ${!set.enabled ? '<span class="rv-meta-pill rv-meta-off">Выключен</span>' : ''}
            ${isWinner ? '<span class="rv-winner-pill">Сработало</span>' : ''}
          </div>
          <div class="rv-row-right">
            ${routePillHtml(set.action, ACTION_LABELS[set.action], esc)}
            <button type="button" class="switch ${set.enabled ? 'on' : ''}" role="switch" aria-checked="${!!set.enabled}" aria-label="Включить набор ${esc(set.name)}" data-rv-toggle-set="${esc(set.id)}"></button>
            <div class="rv-menu-wrap">
              <button type="button" class="icon-button rv-more-btn" data-rv-row-menu="${esc(key)}" aria-expanded="${menuOpen}" aria-haspopup="menu" aria-label="Действия для набора ${esc(set.name)}">⋯</button>
              <div class="rv-dropdown rv-row-dropdown" role="menu" ${menuOpen ? '' : 'hidden'}>
                <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="edit-set" data-id="${esc(set.id)}"><strong>Изменить название и маршрут</strong></button>
                <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="move-top" data-kind="set" data-id="${esc(set.id)}" ${upDisabled ? 'disabled' : ''}><strong>Переместить в начало</strong></button>
                <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="move-bottom" data-kind="set" data-id="${esc(set.id)}" ${downDisabled ? 'disabled' : ''}><strong>Переместить в конец</strong></button>
                <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="export-set" data-id="${esc(set.id)}"><strong>Экспортировать набор (.json)</strong></button>
                <div class="rv-menu-sep"></div>
                <button type="button" class="rv-menu-item rv-menu-danger" role="menuitem" data-rv-row-act="delete-set" data-id="${esc(set.id)}"><strong>Удалить набор</strong></button>
              </div>
            </div>
          </div>
        </div>
        ${expanded ? renderSetBody(set, row, cfg, evaluation) : ''}
      </article>`;
    }

    // Single rule row
    const rule = row.item;
    const isEditing = editingRuleId === rule.id;
    let targetLabel = '';
    let missingTarget = false;
    if (rule.action === 'PROXY' && rule.target) {
      if (rule.target === '@fastest') targetLabel = 'Минимальная задержка';
      else {
        const srv = (cfg.servers || []).find(s => s.id === rule.target);
        if (srv) targetLabel = srv.name;
        else { targetLabel = 'Сервер удалён · блокировка'; missingTarget = true; }
      }
    }

    return `<article class="rv-card rv-rule-card ${isWinner ? 'is-winner' : ''}" data-route-key="${esc(key)}">
      <div class="rv-row-main">
        <div class="rv-order-box" title="${esc(moveHint)}">
          <span class="rv-idx">${num}</span>
          <div class="rv-arrows">
            <button type="button" class="rv-arrow-btn" data-rv-move="${esc(rule.id)}" data-kind="rule" data-dir="-1" aria-label="Поднять правило ${esc(rule.value)}" ${upDisabled ? 'disabled' : ''}>${icon('up')}</button>
            <button type="button" class="rv-arrow-btn" data-rv-move="${esc(rule.id)}" data-kind="rule" data-dir="1" aria-label="Опустить правило ${esc(rule.value)}" ${downDisabled ? 'disabled' : ''}>${icon('down')}</button>
          </div>
        </div>
        <div class="rv-row-body">
          ${badgeHtml(row.badge, esc)}
          <span class="rv-rule-val">${esc(rule.value)}</span>
          ${rule.noResolve ? '<span class="rv-meta-pill">no-resolve</span>' : ''}
          ${targetLabel ? `<span class="rv-meta-pill ${missingTarget ? 'rv-meta-danger' : ''}">${esc(targetLabel)}</span>` : ''}
          ${isWinner ? '<span class="rv-winner-pill">Сработало</span>' : ''}
        </div>
        <div class="rv-row-right">
          ${routePillHtml(missingTarget ? 'REJECT' : rule.action, missingTarget ? 'Блокировать' : ACTION_LABELS[rule.action], esc)}
          <div class="rv-menu-wrap">
            <button type="button" class="icon-button rv-more-btn" data-rv-row-menu="${esc(key)}" aria-expanded="${menuOpen}" aria-haspopup="menu" aria-label="Действия для правила ${esc(rule.value)}">⋯</button>
            <div class="rv-dropdown rv-row-dropdown" role="menu" ${menuOpen ? '' : 'hidden'}>
              <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="edit-rule" data-id="${esc(rule.id)}"><strong>Изменить</strong></button>
              <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="move-top" data-kind="rule" data-id="${esc(rule.id)}" ${upDisabled ? 'disabled' : ''}><strong>Переместить в начало</strong></button>
              <button type="button" class="rv-menu-item" role="menuitem" data-rv-row-act="move-bottom" data-kind="rule" data-id="${esc(rule.id)}" ${downDisabled ? 'disabled' : ''}><strong>Переместить в конец</strong></button>
              <div class="rv-menu-sep"></div>
              <button type="button" class="rv-menu-item rv-menu-danger" role="menuitem" data-rv-row-act="delete-rule" data-id="${esc(rule.id)}"><strong>Удалить правило</strong></button>
            </div>
          </div>
        </div>
      </div>
      ${isEditing ? renderRuleInlineEditor(rule, cfg) : ''}
    </article>`;
  }

  function renderListHtml(cfg, projection, evaluation) {
    const isMatchWinner = evaluation?.hasInput && evaluation.winner.isMatch;
    if (projection.isFiltered && !projection.rows.length) {
      return `<div class="rv-empty-search">
        <p>По запросу <strong>«${esc(searchQuery)}»</strong> ничего не найдено.</p>
        <div class="rv-panel-actions">
          <button type="button" class="button" data-rv-clear-search>Очистить поиск</button>
          <button type="button" class="button primary" data-rv-add-from-search>${icon('plus')}Добавить маршрут</button>
        </div>
      </div>`;
    }

    const cards = projection.rows.length
      ? projection.rows.map(r => renderRowCard(r, projection.order.length, projection.isFiltered, cfg, evaluation)).join('')
      : `<div class="route-empty" role="status">Пока нет правил и наборов. Нажмите «Добавить маршрут», чтобы направить нужный трафик.</div>`;

    const matchCard = `<article class="rv-card rv-match-card ${isMatchWinner ? 'is-winner' : ''}">
      <div class="rv-row-main">
        <div class="rv-order-box"><span class="rv-idx rv-idx-match">В конце</span></div>
        <div class="rv-row-body">
          <strong class="rv-match-title">Остальной трафик</strong>
          <span class="rv-meta-pill">MATCH · если ничего не совпало</span>
          ${isMatchWinner ? '<span class="rv-winner-pill">Сработало</span>' : ''}
        </div>
        <div class="rv-row-right">
          <select class="route-select" data-rv-default-action aria-label="Маршрут остального трафика">${actionOptionsHtml(cfg.defaultAction)}</select>
        </div>
      </div>
    </article>`;

    return `<div class="rv-list">${cards}${matchCard}</div>`;
  }

  function renderDraftBar() {
    const dirty = draft.isDirty();
    if (!dirty) return '';
    const count = draft.changeCount();
    const applying = draft.applying;
    return `<div class="rv-draft-bar" role="region" aria-label="Неприменённые изменения правил">
      <div class="rv-draft-info">
        <strong>Черновик · ${esc(pluralChanges(count))}</strong>
        <span>Изменения ещё не отправлены в ядро — можно спокойно переставлять и править дальше.</span>
      </div>
      <div class="rv-draft-actions">
        ${draft.canUndo ? `<button type="button" class="button small ghost" data-rv-undo ${applying ? 'disabled' : ''}>Отменить удаление</button>` : ''}
        <button type="button" class="button" data-rv-discard ${applying ? 'disabled' : ''}>Отменить</button>
        <button type="button" class="button primary" data-rv-apply ${applying ? 'disabled aria-busy="true"' : ''}>${applying ? '<span class="button-spinner" aria-hidden="true"></span>Применяем…' : 'Применить изменения'}</button>
      </div>
    </div>`;
  }

  function renderPage() {
    const cfg = currentConfig();
    ensureExpandedInit(cfg.sets || []);
    const projection = filterProjection(cfg);
    const evaluation = currentEvaluation();

    return `<section class="rules-workspace rv-workspace" data-rv-root>
      <div class="sr-only" id="rv-live-region" role="status" aria-live="polite">${esc(liveAnnouncement)}</div>
      ${renderHeader(cfg)}
      ${renderHelpPanel()}
      ${renderAddPanel(cfg)}
      ${renderSearchAndControls(cfg, projection)}
      ${renderTesterPanel()}
      <div id="rv-list-container">${renderListHtml(cfg, projection, evaluation)}</div>
      ${renderNetworkDetails()}
      <div id="rv-draft-bar-wrap">${renderDraftBar()}</div>
    </section>`;
  }

  // Targeted DOM refreshes to keep search/tester input focus rock-solid!
  function updateListAndSearchOnly() {
    const root = document.querySelector('[data-rv-root]');
    if (!root) return;
    const cfg = currentConfig();
    const projection = filterProjection(cfg);
    const evaluation = currentEvaluation();
    const listBox = root.querySelector('#rv-list-container');
    if (listBox) listBox.innerHTML = renderListHtml(cfg, projection, evaluation);
    const metaBox = root.querySelector('#rv-search-meta');
    if (metaBox) metaBox.innerHTML = renderSearchMetaHtml(projection);
    const clearBtn = root.querySelector('.rv-search-clear');
    if (searchQuery && !clearBtn) {
      root.querySelector('.rv-search-wrap')?.insertAdjacentHTML('beforeend',
        `<button type="button" class="icon-button rv-search-clear" data-rv-clear-search aria-label="Очистить поиск">${icon('x')}</button>`);
    } else if (!searchQuery && clearBtn) {
      clearBtn.remove();
    }
  }

  function updateTesterVerdictAndListOnly() {
    const root = document.querySelector('[data-rv-root]');
    if (!root) return;
    const cfg = currentConfig();
    const projection = filterProjection(cfg);
    const evaluation = currentEvaluation();
    const verdictBox = root.querySelector('#rv-tester-verdict');
    if (verdictBox) verdictBox.innerHTML = renderVerdictHtml(evaluation);
    const listBox = root.querySelector('#rv-list-container');
    if (listBox) listBox.innerHTML = renderListHtml(cfg, projection, evaluation);
  }

  function rerenderWorkspace() {
    const main = document.querySelector('#main');
    if (!main || main.dataset.page !== 'rules') return;
    const scrollTop = main.scrollTop;
    const openDetails = new Set([...main.querySelectorAll('details[open]')].map(d => d.dataset.rvAdv || d.className));
    main.innerHTML = renderPage();
    main.querySelectorAll('details').forEach(d => {
      if (openDetails.has(d.dataset.rvAdv || d.className)) d.open = true;
    });
    main.scrollTop = scrollTop;
  }

  function announce(msg) {
    liveAnnouncement = msg;
    const live = document.querySelector('#rv-live-region');
    if (live) live.textContent = msg;
  }

  // Handle adding a condition into an existing set (inputText is ALWAYS a string, never an Event!).
  function addConditionToSet(setId, inputText, overrideType = 'auto') {
    const set = draft.draft.sets.find(s => s.id === setId);
    if (!set) return { ok: false };
    const tokens = splitValues(inputText);
    if (!tokens.length) return { ok: false, error: 'Введите значение условия.' };

    if (tokens.length > 1) {
      const batch = parseBatchInput(inputText, set, { overrideType });
      if (!batch.valid.length && !batch.invalid.length && batch.duplicates.length) {
        toast('Все указанные условия уже есть в этом наборе');
        return { ok: true, cleared: true };
      }
      pendingBatchBySet.set(setId, batch);
      rerenderWorkspace();
      return { ok: true, batch: true };
    }

    const detected = detectCondition(tokens[0], { overrideType });
    if (detected.error) {
      return { ok: false, error: detected.error, detected };
    }
    const added = draft.addSetConditions(setId, [detected]);
    if (added === 0) {
      toast('Такое условие уже есть в наборе');
      return { ok: true, cleared: true };
    }
    announce(`Добавлено условие ${detected.setValue} в «${set.name}»`);
    rerenderWorkspace();
    const nextInput = document.querySelector(`[data-rv-set-input="${CSS.escape(setId)}"]`);
    if (nextInput) nextInput.focus({ preventScroll: true });
    return { ok: true, cleared: true };
  }

  function addConditionToNewSet(inputText, overrideType = 'auto') {
    const tokens = splitValues(inputText);
    if (!tokens.length) {
      addNewSet.error = 'Введите условие для добавления в набор.';
      rerenderWorkspace();
      return;
    }
    const batch = parseBatchInput(inputText, addNewSet, { overrideType });
    if (batch.valid.length) {
      for (const item of batch.valid) {
        addNewSet[item.setBucket].push(item.setValue);
      }
      addNewSet.error = batch.invalid.length
        ? `Не добавлено (${batch.invalid.length}): ${batch.invalid.map(i => i.raw).join(', ')}`
        : '';
      addNewSet.input = batch.invalid.map(i => i.raw).join('\n');
    } else if (batch.invalid.length) {
      addNewSet.error = batch.invalid[0].error || 'Проверьте формат значения.';
    } else if (batch.duplicates.length) {
      addNewSet.error = 'Это условие уже добавлено.';
      addNewSet.input = '';
    }
    rerenderWorkspace();
    document.querySelector('#rv-new-set-cond')?.focus({ preventScroll: true });
  }

  function submitSingleRule() {
    const tokens = splitValues(addSingle.value);
    if (!tokens.length) {
      addSingle.error = 'Укажите домен, IP или приложение.';
      rerenderWorkspace();
      return;
    }
    if (tokens.length > 1) {
      addSingle.error = 'Вставлено несколько значений. Нажмите «Создать набор с этими условиями» или оставьте одно.';
      rerenderWorkspace();
      return;
    }
    const detected = detectCondition(tokens[0], { overrideType: addSingle.type });
    if (detected.error) {
      addSingle.error = detected.error;
      rerenderWorkspace();
      return;
    }
    const rule = {
      id: crypto.randomUUID(),
      type: detected.ruleType,
      value: detected.ruleValue,
      action: addSingle.action,
      target: addSingle.action === 'PROXY' ? addSingle.target : '',
      noResolve: detected.ruleType.startsWith('IP-CIDR') ? addSingle.noResolve : false,
    };
    const pos = parsePositionValue(addPosition);
    draft.upsertRule(rule, pos);
    addOpen = false;
    addSingle = { value: '', type: 'auto', action: 'PROXY', target: '', noResolve: false, path: '', error: '', procPickerOpen: false };
    announce(`Добавлено правило ${rule.value} в черновик`);
    rerenderWorkspace();
  }

  function submitNewSet() {
    const name = addNewSet.name.trim();
    if (!name) {
      addNewSet.error = 'Укажите название набора.';
      rerenderWorkspace();
      document.querySelector('#rv-new-set-name')?.focus();
      return;
    }
    // Absorb any unsubmitted text in condition input if valid
    if (addNewSet.input.trim()) {
      const batch = parseBatchInput(addNewSet.input, addNewSet, { overrideType: addNewSet.inputType });
      if (batch.invalid.length) {
        addNewSet.error = batch.invalid[0].error || 'Проверьте введённое условие перед добавлением набора.';
        rerenderWorkspace();
        return;
      }
      for (const item of batch.valid) addNewSet[item.setBucket].push(item.setValue);
    }
    const newSet = {
      id: crypto.randomUUID(),
      name,
      enabled: addNewSet.enabled,
      domains: addNewSet.domains,
      keywords: addNewSet.keywords,
      processes: addNewSet.processes,
      cidrs: addNewSet.cidrs,
      action: addNewSet.action,
      resolvers: addNewSet.resolvers,
      realIP: addNewSet.realIP,
      bypassTUN: addNewSet.action === 'DIRECT' ? addNewSet.bypassTUN : false,
    };
    const conflicts = findDnsConflicts(currentConfig(), newSet);
    if (conflicts.length) {
      addNewSet.error = `Конфликт DNS для ${conflicts[0].domain}: уже указан другой DNS.`;
      rerenderWorkspace();
      return;
    }
    const saved = draft.upsertSet(newSet, parsePositionValue(addPosition));
    expandedSets.set(saved.id, true);
    addOpen = false;
    addNewSet = createFreshSetDraft();
    announce(`Набор «${saved.name}» добавлен в черновик`);
    rerenderWorkspace();
  }

  function openExceptionFromTester() {
    const evaluation = currentEvaluation();
    if (!evaluation) return;
    addOpen = true;
    addMode = 'single';
    addPosition = formatPositionValue(evaluation.exceptionPosition);
    const q = evaluation.normalizedQuery;
    let initialValue = '';
    let initialType = 'auto';
    if (q.host) {
      initialValue = q.host;
      initialType = 'DOMAIN';
    } else if (q.process) {
      initialValue = q.process;
      initialType = /[\\/]/.test(q.process) ? 'PROCESS-PATH' : 'PROCESS-NAME';
    } else if (q.ip) {
      initialValue = q.ip;
      initialType = q.ip.includes(':') ? 'IP-CIDR6' : 'IP-CIDR';
    }
    // Suggest opposite action to the current winner
    const suggestedAction = evaluation.winner.effectiveAction === 'DIRECT' ? 'PROXY' : 'DIRECT';
    addSingle = {
      value: initialValue,
      type: initialType,
      action: suggestedAction,
      target: '',
      noResolve: false,
      path: '',
      error: '',
      procPickerOpen: false,
    };
    rerenderWorkspace();
    document.querySelector('.rv-add-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    document.querySelector('#rv-add-value')?.focus();
  }

  function openAddFromConnection({ value, path, action }) {
    addOpen = true;
    addMode = 'single';
    addPosition = 'top';
    addSingle = {
      value: value || '',
      type: 'PROCESS-NAME',
      action: action || 'PROXY',
      target: '',
      noResolve: false,
      path: path || '',
      error: '',
      procPickerOpen: false,
    };
    rerenderWorkspace();
    document.querySelector('#rv-add-value')?.focus();
  }

  function openWorkPresetInDraft(preset) {
    const saved = draft.upsertSet({
      ...preset,
      id: crypto.randomUUID(),
    }, 'bottom');
    expandedSets.set(saved.id, true);
    editingSetId = saved.id;
    announce(`Добавлен шаблон «${saved.name}» в черновик`);
    rerenderWorkspace();
    document.querySelector(`[data-route-key="set:${CSS.escape(saved.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function closeMenus({ restoreFocus = false } = {}) {
    const hadFiles = filesMenuOpen;
    const hadRow = openRowMenuKey;
    if (!hadFiles && !hadRow) return false;
    filesMenuOpen = false;
    openRowMenuKey = '';
    rerenderWorkspace();
    if (restoreFocus) {
      if (hadFiles) document.querySelector('[data-rv-toggle-files]')?.focus({ preventScroll: true });
      else if (hadRow) document.querySelector(`[data-rv-row-menu="${CSS.escape(hadRow)}"]`)?.focus({ preventScroll: true });
    }
    return true;
  }

  // Event delegation scoped to the Rules workspace
  function bindEvents() {
    document.addEventListener('click', e => {
      const root = document.querySelector('[data-rv-root]');
      if (!root) return;

      // Close menus when clicking outside
      if ((filesMenuOpen || openRowMenuKey) && !e.target.closest('.rv-menu-wrap')) {
        closeMenus();
      }

      const btn = e.target.closest('button');
      if (!btn || !root.contains(btn)) return;
      const d = btn.dataset;

      // Header & Menus
      if (d.rvToggleHelp !== undefined) { helpOpen = !helpOpen; rerenderWorkspace(); return; }
      if (d.rvToggleFiles !== undefined) { openRowMenuKey = ''; filesMenuOpen = !filesMenuOpen; rerenderWorkspace(); return; }
      if (d.rvToggleAdd !== undefined) {
        addOpen = !addOpen;
        filesMenuOpen = false;
        openRowMenuKey = '';
        rerenderWorkspace();
        if (addOpen) document.querySelector('#rv-add-value, #rv-new-set-name')?.focus();
        return;
      }
      if (d.rvCloseAdd !== undefined) { addOpen = false; rerenderWorkspace(); return; }
      if (d.rvAddMode) { addMode = d.rvAddMode; rerenderWorkspace(); return; }

      if (d.rvFile) {
        filesMenuOpen = false;
        rerenderWorkspace();
        if (d.rvFile === 'import-sets') void onImportSets();
        if (d.rvFile === 'export-sets') void onExportSets();
        if (d.rvFile === 'work-preset') void onWorkPreset();
        if (d.rvFile === 'import-yaml') void onImportYaml();
        return;
      }

      if (d.rvConflictReload !== undefined) {
        void onResolveConflictReload();
        return;
      }

      // Search & Collapse All & Tester
      if (d.rvClearSearch !== undefined) {
        searchQuery = '';
        const input = root.querySelector('#rv-search');
        if (input) { input.value = ''; input.focus(); }
        updateListAndSearchOnly();
        return;
      }
      if (d.rvAddFromSearch !== undefined) {
        addOpen = true;
        addMode = 'single';
        addSingle.value = searchQuery.trim();
        addSingle.type = 'auto';
        addSingle.error = '';
        rerenderWorkspace();
        document.querySelector('#rv-add-value')?.focus();
        return;
      }
      if (d.rvToggleAllSets !== undefined) {
        const sets = currentConfig().sets || [];
        const nextVal = !allSetsExpanded(sets);
        sets.forEach(s => expandedSets.set(s.id, nextVal));
        rerenderWorkspace();
        return;
      }
      if (d.rvToggleTester !== undefined) {
        testerOpen = !testerOpen;
        if (testerOpen && !testHost && searchQuery.trim()) {
          const sq = searchQuery.trim();
          if (sq.includes('.') || sq.includes(':')) testHost = sq;
        }
        rerenderWorkspace();
        if (testerOpen) document.querySelector('#rv-test-host')?.focus();
        return;
      }
      if (d.rvJumpWinner) {
        const [kind, ...rest] = d.rvJumpWinner.split(':');
        const id = rest.join(':');
        if (kind === 'set') expandedSets.set(id, true);
        rerenderWorkspace();
        const card = document.querySelector(`[data-route-key="${CSS.escape(d.rvJumpWinner)}"]`);
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (d.rvAddException !== undefined) { openExceptionFromTester(); return; }

      // Add Single / New Set
      if (d.rvBatchToSet !== undefined) {
        const batch = parseBatchInput(addSingle.value, null);
        addMode = 'set';
        addNewSet = createFreshSetDraft();
        addNewSet.action = addSingle.action;
        for (const item of batch.valid) addNewSet[item.setBucket].push(item.setValue);
        if (batch.invalid.length) addNewSet.input = batch.invalid.map(i => i.raw).join('\n');
        rerenderWorkspace();
        document.querySelector('#rv-new-set-name')?.focus();
        return;
      }
      if (d.rvSubmitSingle !== undefined) { submitSingleRule(); return; }
      if (d.rvSubmitSet !== undefined) { submitNewSet(); return; }
      if (d.rvNewSetEnabled !== undefined) { addNewSet.enabled = !addNewSet.enabled; rerenderWorkspace(); return; }
      if (d.rvNewSetAddCond !== undefined) {
        const input = root.querySelector('#rv-new-set-cond');
        addConditionToNewSet(input ? input.value : addNewSet.input, addNewSet.inputType);
        return;
      }
      if (d.rvNewSetDelCond) {
        addNewSet[d.rvNewSetDelCond] = addNewSet[d.rvNewSetDelCond].filter(v => v !== d.val);
        rerenderWorkspace();
        return;
      }

      // Suggestions & Ambiguity picks
      if (d.rvApplySuggestion) {
        const ctx = d.rvApplySuggestion;
        const val = d.suggestion;
        if (ctx === 'add-single') { addSingle.value = val; addSingle.error = ''; rerenderWorkspace(); document.querySelector('#rv-add-value')?.focus(); }
        else if (ctx === 'add-set') { addNewSet.input = val; addNewSet.error = ''; rerenderWorkspace(); document.querySelector('#rv-new-set-cond')?.focus(); }
        else if (ctx.startsWith('set:')) {
          const setId = ctx.slice(4);
          const input = root.querySelector(`[data-rv-set-input="${CSS.escape(setId)}"]`);
          if (input) {
            input.value = val;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
          }
        }
        return;
      }
      if (d.rvPickType) {
        const ctx = d.rvPickType;
        const picked = d.pickType;
        if (ctx === 'add-single') { addSingle.type = picked; rerenderWorkspace(); }
        else if (ctx === 'add-set') { addNewSet.inputType = picked; rerenderWorkspace(); }
        else if (ctx.startsWith('set:')) {
          const setId = ctx.slice(4);
          const sel = root.querySelector(`[data-rv-set-input-type="${CSS.escape(setId)}"]`);
          if (sel) {
            sel.value = picked;
            const triggerVal = sel.closest('.custom-select')?.querySelector('.select-value');
            if (triggerVal) triggerVal.textContent = sel.selectedOptions[0]?.textContent || '';
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        return;
      }

      // Inline Process Picker controls
      if (d.rvToggleProc) {
        const ctx = d.rvToggleProc;
        if (ctx === 'add-single') {
          addSingle.procPickerOpen = !addSingle.procPickerOpen;
          if (addSingle.procPickerOpen) void ensureProcessesLoaded();
        } else if (ctx === 'add-set') {
          addNewSet.procPickerOpen = !addNewSet.procPickerOpen;
          if (addNewSet.procPickerOpen) void ensureProcessesLoaded();
        } else if (ctx === 'edit-rule') {
          openRuleEditProcPicker = !openRuleEditProcPicker;
          if (openRuleEditProcPicker) void ensureProcessesLoaded();
        } else if (ctx.startsWith('set:')) {
          const id = ctx.slice(4);
          openSetProcPickerId = openSetProcPickerId === id ? '' : id;
          if (openSetProcPickerId) void ensureProcessesLoaded();
        }
        rerenderWorkspace();
        return;
      }
      if (d.rvProcClose) {
        const ctx = d.rvProcClose;
        if (ctx === 'add-single') addSingle.procPickerOpen = false;
        else if (ctx === 'add-set') addNewSet.procPickerOpen = false;
        else if (ctx === 'edit-rule') openRuleEditProcPicker = false;
        else openSetProcPickerId = '';
        rerenderWorkspace();
        return;
      }
      if (d.rvProcRefresh) { void ensureProcessesLoaded(true); return; }
      if (d.rvProcMode) {
        procPathMode = d.rvProcMode === 'path';
        rerenderWorkspace();
        return;
      }
      if (d.rvPickProc) {
        const ctx = d.rvPickProc;
        const val = d.procValue;
        if (ctx === 'add-single') {
          addSingle.value = val;
          addSingle.type = procPathMode ? 'PROCESS-PATH' : 'PROCESS-NAME';
          addSingle.procPickerOpen = false;
          addSingle.error = '';
          rerenderWorkspace();
          document.querySelector('#rv-add-value')?.focus();
        } else if (ctx === 'add-set') {
          if (val && !addNewSet.processes.includes(val)) addNewSet.processes.push(val);
          addNewSet.procPickerOpen = false;
          rerenderWorkspace();
        } else if (ctx === 'edit-rule') {
          const input = root.querySelector('[data-rv-er-value]');
          if (input) input.value = val;
          openRuleEditProcPicker = false;
          rerenderWorkspace();
        } else if (ctx.startsWith('set:')) {
          const setId = ctx.slice(4);
          draft.addSetConditions(setId, [{ setBucket: 'processes', setValue: val }]);
          openSetProcPickerId = '';
          announce(`Добавлено приложение ${val}`);
          rerenderWorkspace();
        }
        return;
      }

      // Row expand, toggle, move, menu
      if (d.rvExpand) {
        expandedSets.set(d.rvExpand, !isSetExpanded(d.rvExpand));
        rerenderWorkspace();
        return;
      }
      if (d.rvToggleSet) {
        draft.toggleSet(d.rvToggleSet);
        rerenderWorkspace();
        return;
      }
      if (d.rvMove) {
        if (searchQuery.trim()) return;
        const dir = Number(d.dir);
        const moved = draft.move(d.kind, d.rvMove, dir);
        if (moved) {
          const idx = draft.draft.routeOrder.findIndex(r => r.kind === d.kind && r.id === d.rvMove);
          announce(`Перемещено на позицию ${String(idx + 1).padStart(2, '0')}`);
          rerenderWorkspace();
          const sameBtn = document.querySelector(`[data-rv-move="${CSS.escape(d.rvMove)}"][data-kind="${d.kind}"][data-dir="${dir}"]`);
          const targetBtn = sameBtn?.disabled
            ? sameBtn.parentElement?.querySelector('[data-rv-move]:not(:disabled)')
            : sameBtn;
          targetBtn?.focus({ preventScroll: true });
          targetBtn?.closest('.rv-card')?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (d.rvRowMenu) {
        filesMenuOpen = false;
        openRowMenuKey = openRowMenuKey === d.rvRowMenu ? '' : d.rvRowMenu;
        rerenderWorkspace();
        return;
      }
      if (d.rvRowAct) {
        openRowMenuKey = '';
        if (d.rvRowAct === 'edit-set') {
          expandedSets.set(d.id, true);
          editingSetId = editingSetId === d.id ? '' : d.id;
          rerenderWorkspace();
          document.querySelector(`[data-rv-es-name="${CSS.escape(d.id)}"]`)?.focus();
        } else if (d.rvRowAct === 'edit-rule') {
          editingRuleId = editingRuleId === d.id ? '' : d.id;
          openRuleEditProcPicker = false;
          rerenderWorkspace();
          document.querySelector('[data-rv-er-value]')?.focus();
        } else if (d.rvRowAct === 'move-top') {
          draft.moveToEdge(d.kind, d.id, 'top');
          announce('Перемещено в начало списка');
          rerenderWorkspace();
        } else if (d.rvRowAct === 'move-bottom') {
          draft.moveToEdge(d.kind, d.id, 'bottom');
          announce('Перемещено в конец списка');
          rerenderWorkspace();
        } else if (d.rvRowAct === 'export-set') {
          rerenderWorkspace();
          void onExportOneSet(d.id);
        } else if (d.rvRowAct === 'delete-set') {
          draft.deleteSet(d.id);
          if (editingSetId === d.id) editingSetId = '';
          announce('Набор удалён из черновика');
          rerenderWorkspace();
        } else if (d.rvRowAct === 'delete-rule') {
          draft.deleteRule(d.id);
          if (editingRuleId === d.id) editingRuleId = '';
          announce('Правило удалено из черновика');
          rerenderWorkspace();
        }
        return;
      }

      // Set meta inline edit
      if (d.rvEsDone) {
        const nameInput = root.querySelector(`[data-rv-es-name="${CSS.escape(d.rvEsDone)}"]`);
        if (nameInput && nameInput.value.trim()) {
          draft.updateSetMeta(d.rvEsDone, { name: nameInput.value.trim() });
        }
        editingSetId = '';
        rerenderWorkspace();
        return;
      }

      // Existing Set smart condition add (explicitly reads input.value, NEVER PointerEvent!)
      if (d.rvSetAddBtn) {
        const setId = d.rvSetAddBtn;
        const input = root.querySelector(`[data-rv-set-input="${CSS.escape(setId)}"]`);
        const typeSel = root.querySelector(`[data-rv-set-input-type="${CSS.escape(setId)}"]`);
        const res = addConditionToSet(setId, input ? input.value : '', typeSel ? typeSel.value : 'auto');
        if (res.error) {
          const hint = root.querySelector(`[data-rv-set-hint="${CSS.escape(setId)}"]`);
          if (hint) hint.innerHTML = `<div class="rv-detect-line rv-error-text">${esc(res.error)}</div>`;
        } else if (res.cleared && input) {
          input.value = '';
        }
        return;
      }

      // Batch confirm / cancel
      if (d.rvBatchConfirm) {
        const batch = pendingBatchBySet.get(d.rvBatchConfirm);
        if (batch?.valid?.length) {
          draft.addSetConditions(d.rvBatchConfirm, batch.valid);
          announce(`Добавлено ${batch.valid.length} условий`);
        }
        const leftover = batch?.invalid?.map(i => i.raw).join('\n') || '';
        pendingBatchBySet.delete(d.rvBatchConfirm);
        rerenderWorkspace();
        const input = document.querySelector(`[data-rv-set-input="${CSS.escape(d.rvBatchConfirm)}"]`);
        if (input && leftover) input.value = leftover;
        return;
      }
      if (d.rvBatchCancel) {
        pendingBatchBySet.delete(d.rvBatchCancel);
        rerenderWorkspace();
        return;
      }

      // Set condition edit / delete
      if (d.rvDelCond) {
        draft.removeSetCondition(d.rvDelCond, d.bucket, d.val);
        rerenderWorkspace();
        return;
      }
      if (d.rvEditCond) {
        editingCond = { setId: d.rvEditCond, bucket: d.bucket, value: d.val };
        rerenderWorkspace();
        document.querySelector('[data-rv-ec-value]')?.focus();
        return;
      }
      if (d.rvEcCancel !== undefined) {
        editingCond = null;
        rerenderWorkspace();
        return;
      }
      if (d.rvEcSave !== undefined && editingCond) {
        const valInput = root.querySelector('[data-rv-ec-value]');
        const typeSel = root.querySelector('[data-rv-ec-type]');
        const detected = detectCondition(valInput?.value || '', { overrideType: typeSel?.value || 'auto' });
        if (detected.error) {
          toast(detected.error);
          return;
        }
        draft.replaceSetCondition(editingCond.setId, editingCond.bucket, editingCond.value, detected);
        editingCond = null;
        rerenderWorkspace();
        return;
      }

      // Set DNS resolvers add/delete
      if (d.rvAddDns) {
        const id = d.rvAddDns;
        const input = root.querySelector(`[data-rv-dns-input="${CSS.escape(id)}"]`);
        const values = splitValues(input?.value || '');
        if (!values.length) return;
        const bad = values.find(v => !isValidDnsResolver(v));
        if (bad) {
          toast(`Некорректный адрес DNS: ${bad}`);
          return;
        }
        if (id === '__new__') {
          for (const v of values) if (!addNewSet.resolvers.includes(v)) addNewSet.resolvers.push(v);
          addNewSet.dnsInput = '';
        } else {
          draft.addSetResolver(id, values);
        }
        rerenderWorkspace();
        return;
      }
      if (d.rvDelDns) {
        const id = d.rvDelDns;
        if (id === '__new__') {
          addNewSet.resolvers = addNewSet.resolvers.filter(v => v !== d.dns);
        } else {
          draft.removeSetResolver(id, d.dns);
        }
        rerenderWorkspace();
        return;
      }

      // Inline rule editor save/cancel
      if (d.rvErCancel !== undefined) {
        editingRuleId = '';
        openRuleEditProcPicker = false;
        rerenderWorkspace();
        return;
      }
      if (d.rvErSave) {
        const box = root.querySelector(`[data-rv-rule-editor="${CSS.escape(d.rvErSave)}"]`);
        if (!box) return;
        const type = box.querySelector('[data-rv-er-type]')?.value;
        const rawVal = box.querySelector('[data-rv-er-value]')?.value || '';
        const action = box.querySelector('[data-rv-er-action]')?.value || 'PROXY';
        const target = action === 'PROXY' ? (box.querySelector('[data-rv-er-target]')?.value || '') : '';
        const noResolve = Boolean(box.querySelector('[data-rv-er-noresolve]')?.checked);
        const detected = detectCondition(rawVal, { overrideType: type });
        if (!rawVal.trim() || detected.error) {
          const errEl = box.querySelector('[data-rv-er-error]');
          if (errEl) errEl.textContent = detected.error || 'Укажите значение правила.';
          return;
        }
        draft.upsertRule({
          id: d.rvErSave,
          type: detected.ruleType,
          value: detected.ruleValue,
          action,
          target,
          noResolve: detected.ruleType.startsWith('IP-CIDR') && noResolve,
        });
        editingRuleId = '';
        openRuleEditProcPicker = false;
        announce('Правило обновлено в черновике');
        rerenderWorkspace();
        return;
      }

      // Draft bar actions
      if (d.rvUndo !== undefined) {
        const label = draft.undo();
        if (label) toast(`Отменено: ${label}`);
        rerenderWorkspace();
        return;
      }
      if (d.rvDiscard !== undefined) {
        onDiscardDraft();
        rerenderWorkspace();
        return;
      }
      if (d.rvApply !== undefined) {
        void onApplyDraft();
        return;
      }
    });

    // Input events (live search, live route tester, live smart condition hint!)
    document.addEventListener('input', e => {
      const root = document.querySelector('[data-rv-root]');
      if (!root || !root.contains(e.target)) return;
      const el = e.target;

      if (el.id === 'rv-search') {
        searchQuery = el.value;
        updateListAndSearchOnly();
        return;
      }
      if (el.id === 'rv-test-host') { testHost = el.value; updateTesterVerdictAndListOnly(); return; }
      if (el.id === 'rv-test-proc') { testProc = el.value; updateTesterVerdictAndListOnly(); return; }
      if (el.id === 'rv-test-ip') { testIp = el.value; updateTesterVerdictAndListOnly(); return; }

      if (el.id === 'rv-add-value') {
        const prevD = detectCondition(addSingle.value, { overrideType: addSingle.type });
        addSingle.value = el.value;
        addSingle.error = '';
        const nextD = detectCondition(addSingle.value, { overrideType: addSingle.type });
        const hintEl = root.querySelector('#rv-add-hint');
        if (hintEl) hintEl.innerHTML = renderDetectionHint(addSingle.value, addSingle.type, 'add-single', { allowBatchCreateSet: true });
        if (prevD.ruleType.startsWith('IP-CIDR') !== nextD.ruleType.startsWith('IP-CIDR')) {
          rerenderWorkspace();
          const reEl = document.querySelector('#rv-add-value');
          if (reEl) { reEl.focus(); reEl.setSelectionRange(reEl.value.length, reEl.value.length); }
        }
        return;
      }
      if (el.id === 'rv-new-set-name') { addNewSet.name = el.value; addNewSet.error = ''; return; }
      if (el.id === 'rv-new-set-cond') {
        addNewSet.input = el.value;
        const hintEl = root.querySelector('#rv-new-set-hint');
        if (hintEl) hintEl.innerHTML = renderDetectionHint(addNewSet.input, addNewSet.inputType, 'add-set');
        return;
      }
      if (el.dataset.rvDnsInput === '__new__') {
        addNewSet.dnsInput = el.value;
        return;
      }
      if (el.dataset.rvSetInput) {
        const setId = el.dataset.rvSetInput;
        const typeSel = root.querySelector(`[data-rv-set-input-type="${CSS.escape(setId)}"]`);
        const hintEl = root.querySelector(`[data-rv-set-hint="${CSS.escape(setId)}"]`);
        if (hintEl) hintEl.innerHTML = renderDetectionHint(el.value, typeSel?.value || 'auto', `set:${setId}`);
        return;
      }
      if (el.dataset.rvProcSearch) {
        procSearch = el.value;
        const drawer = el.closest('.rv-proc-drawer');
        const ctx = el.dataset.rvProcSearch;
        if (drawer) {
          const q = procSearch.trim().toLowerCase();
          const list = procCache
            ? procCache.filter(p => `${p.name} ${p.path || ''}`.toLowerCase().includes(q))
            : [];
          const listEl = drawer.querySelector('.rv-proc-list');
          if (listEl) {
            listEl.innerHTML = list.length
              ? list.slice(0, 80).map(p => {
                const val = procPathMode && p.path ? p.path : p.name;
                const disabled = procPathMode && !p.path;
                return `<button type="button" class="rv-proc-item" data-rv-pick-proc="${esc(ctx)}" data-proc-value="${esc(val)}" data-proc-name="${esc(p.name)}" data-proc-path="${esc(p.path || '')}" ${disabled ? 'disabled' : ''}>
                  ${processIconMarkup(p.path, esc)}
                  <span class="rv-proc-info"><strong>${esc(p.name)}</strong><small>${esc(p.path || 'Путь недоступен')}</small></span>
                </button>`;
              }).join('')
              : '<div class="rv-proc-state">Приложения не найдены.</div>';
            queueMicrotask(() => loadProcessIcons(window.APP_API));
          }
        }
        return;
      }
    });

    // Change events (selects & checkboxes)
    document.addEventListener('change', e => {
      const root = document.querySelector('[data-rv-root]');
      if (!root || !root.contains(e.target)) return;
      const el = e.target;
      const d = el.dataset;

      if (d.rvDefaultAction !== undefined) {
        draft.setDefaultAction(el.value);
        rerenderWorkspace();
        return;
      }
      if (d.rvAddPosition !== undefined) { addPosition = el.value; return; }
      if (d.rvAddType !== undefined) { addSingle.type = el.value; rerenderWorkspace(); return; }
      if (d.rvAddAction !== undefined) { addSingle.action = el.value; rerenderWorkspace(); return; }
      if (d.rvAddTarget !== undefined) { addSingle.target = el.value; return; }
      if (d.rvAddNoresolve !== undefined) { addSingle.noResolve = el.checked; return; }

      if (d.rvNewSetAction !== undefined) {
        const nextAction = el.value;
        if (nextAction !== 'DIRECT' && addNewSet.bypassTUN) {
          addNewSet.bypassTUN = false;
          addNewSet.bypassNotice = 'Обход TUN отключён, так как он доступен только для маршрута «Напрямую».';
        } else {
          addNewSet.bypassNotice = '';
        }
        addNewSet.action = nextAction;
        rerenderWorkspace();
        return;
      }
      if (d.rvNewSetType !== undefined) {
        addNewSet.inputType = el.value;
        const hintEl = root.querySelector('#rv-new-set-hint');
        if (hintEl) hintEl.innerHTML = renderDetectionHint(addNewSet.input, addNewSet.inputType, 'add-set');
        return;
      }

      if (d.rvSetInputType) {
        const setId = d.rvSetInputType;
        const input = root.querySelector(`[data-rv-set-input="${CSS.escape(setId)}"]`);
        const hintEl = root.querySelector(`[data-rv-set-hint="${CSS.escape(setId)}"]`);
        if (hintEl && input) hintEl.innerHTML = renderDetectionHint(input.value, el.value, `set:${setId}`);
        return;
      }

      if (d.rvEsAction) {
        const setId = d.rvEsAction;
        const res = draft.updateSetMeta(setId, { action: el.value });
        if (res.bypassAutoDisabled) {
          noticeBySetId.set(setId, 'Обход TUN автоматически выключен: он доступен только для маршрута «Напрямую».');
          toast('Обход TUN выключен (доступен только для «Напрямую»)');
        } else {
          noticeBySetId.delete(setId);
        }
        rerenderWorkspace();
        return;
      }

      if (d.rvSetFlag) {
        const id = d.setId;
        if (id === '__new__') {
          addNewSet[d.rvSetFlag] = el.checked;
        } else {
          draft.updateSetMeta(id, { [d.rvSetFlag]: el.checked });
        }
        rerenderWorkspace();
        return;
      }

      // Inline rule editor reactive fields
      if (d.rvErType !== undefined || d.rvErAction !== undefined) {
        const box = el.closest('[data-rv-rule-editor]');
        if (!box) return;
        const ruleId = box.dataset.rvRuleEditor;
        const cur = draft.draft.rules.find(r => r.id === ruleId);
        if (!cur) return;
        const updated = {
          ...cur,
          type: box.querySelector('[data-rv-er-type]')?.value || cur.type,
          value: box.querySelector('[data-rv-er-value]')?.value || cur.value,
          action: box.querySelector('[data-rv-er-action]')?.value || cur.action,
          target: box.querySelector('[data-rv-er-target]')?.value || cur.target || '',
          noResolve: Boolean(box.querySelector('[data-rv-er-noresolve]')?.checked),
        };
        box.outerHTML = renderRuleInlineEditor(updated, currentConfig());
        return;
      }
    });

    // Keyboard shortcuts: Enter in smart inputs, Escape for dropdowns/panels
    document.addEventListener('keydown', e => {
      const root = document.querySelector('[data-rv-root]');
      if (!root) return;

      if (e.key === 'Escape') {
        if (closeMenus({ restoreFocus: true })) {
          e.preventDefault();
          return;
        }
        if (editingCond) { editingCond = null; rerenderWorkspace(); e.preventDefault(); return; }
        if (editingRuleId) { editingRuleId = ''; openRuleEditProcPicker = false; rerenderWorkspace(); e.preventDefault(); return; }
        if (editingSetId) { editingSetId = ''; rerenderWorkspace(); e.preventDefault(); return; }
        if (addOpen) { addOpen = false; rerenderWorkspace(); e.preventDefault(); return; }
      }

      if (e.key === 'Enter' && root.contains(e.target)) {
        const el = e.target;
        if (el.id === 'rv-add-value') { e.preventDefault(); submitSingleRule(); return; }
        if (el.id === 'rv-new-set-cond') { e.preventDefault(); addConditionToNewSet(el.value, addNewSet.inputType); return; }
        if (el.dataset.rvSetInput) {
          e.preventDefault();
          const setId = el.dataset.rvSetInput;
          const typeSel = root.querySelector(`[data-rv-set-input-type="${CSS.escape(setId)}"]`);
          const res = addConditionToSet(setId, el.value, typeSel?.value || 'auto');
          if (res.error) {
            const hint = root.querySelector(`[data-rv-set-hint="${CSS.escape(setId)}"]`);
            if (hint) hint.innerHTML = `<div class="rv-detect-line rv-error-text">${esc(res.error)}</div>`;
          } else if (res.cleared) {
            el.value = '';
          }
          return;
        }
        if (el.dataset.rvDnsInput) {
          e.preventDefault();
          root.querySelector(`[data-rv-add-dns="${CSS.escape(el.dataset.rvDnsInput)}"]`)?.click();
          return;
        }
        if (el.dataset.rvEcValue !== undefined) {
          e.preventDefault();
          root.querySelector('[data-rv-ec-save]')?.click();
          return;
        }
      }
    });

    // Multi-value paste support in set condition inputs
    document.addEventListener('paste', e => {
      const root = document.querySelector('[data-rv-root]');
      if (!root || !root.contains(e.target)) return;
      const el = e.target;
      if (!el.dataset.rvSetInput && el.id !== 'rv-new-set-cond') return;
      const text = e.clipboardData?.getData('text') || '';
      if (!/[\r\n,;]/.test(text)) return;
      e.preventDefault();
      const combined = el.value ? `${el.value}\n${text}` : text;
      if (el.id === 'rv-new-set-cond') {
        addConditionToNewSet(combined, addNewSet.inputType);
      } else {
        const setId = el.dataset.rvSetInput;
        const typeSel = root.querySelector(`[data-rv-set-input-type="${CSS.escape(setId)}"]`);
        addConditionToSet(setId, combined, typeSel?.value || 'auto');
      }
    });
  }

  return {
    renderPage,
    rerenderWorkspace,
    bindEvents,
    openAddFromConnection,
    openWorkPresetInDraft,
    resetUiState() {
      filesMenuOpen = false;
      openRowMenuKey = '';
      editingSetId = '';
      editingRuleId = '';
      editingCond = null;
      pendingBatchBySet.clear();
      noticeBySetId.clear();
    },
  };
}
