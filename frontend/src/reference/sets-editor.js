// Shared set list helper and tab-free fallback editor.
import {
  splitValues,
  detectCondition,
  flattenSetConditions,
  conditionBadge,
  isValidDnsResolver,
} from './smart-condition.js';

export { splitValues };

export function bindSetList(list, counts, esc) {
  const input = list.querySelector('input');
  const add = text => {
    const raw = typeof text === 'string' ? text : input.value;
    const values = [...list.querySelectorAll('[data-value]')].map(x => x.dataset.value);
    for (const v of splitValues(raw)) {
      if (!values.includes(v)) {
        values.push(v);
        list.querySelector('.list-values').insertAdjacentHTML(
          'beforeend',
          `<button type="button" class="list-token" data-value="${esc(v)}" aria-label="Удалить ${esc(v)}">${esc(v)} <span aria-hidden="true">×</span></button>`
        );
      }
    }
    input.value = '';
    counts();
    input.focus();
  };
  input.onpaste = e => {
    const text = e.clipboardData?.getData('text') || '';
    if (!/[\n,;]/.test(text)) return;
    e.preventDefault();
    add(input.value + text);
  };
  list.querySelector('.list-add').onclick = () => add(input.value);
  input.onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add(input.value);
    }
  };
  list.onclick = e => {
    e.target.closest('[data-value]')?.remove();
    counts();
  };
}

export function editSet({ item, getState, showModal, field, selectField, esc, upsert }) {
  const s = item
    ? structuredClone(item)
    : {
      id: crypto.randomUUID(),
      name: '',
      domains: [],
      keywords: [],
      processes: [],
      cidrs: [],
      resolvers: [],
      action: 'DIRECT',
      enabled: true,
      realIP: false,
      bypassTUN: false,
    };

  const renderConditionRows = () => flattenSetConditions(s).map(c =>
    `<div class="rv-cond-item" data-cond-bucket="${esc(c.bucket)}" data-cond-val="${esc(c.value)}">
      <span class="rv-badge ${c.badge.cls}">${esc(c.badge.label)}</span>
      <span class="rv-cond-val">${esc(c.value)}</span>
      <button type="button" class="icon-button" data-remove-cond aria-label="Удалить ${esc(c.value)}">×</button>
    </div>`
  ).join('') || '<div class="rv-cond-empty muted">Условия не добавлены</div>';

  const switchField = (label, key, help) =>
    `<label class="set-toggle"><span><strong>${label}</strong><small>${help}</small></span><input type="checkbox" role="switch" name="${key}" ${s[key] ? 'checked' : ''}><span class="set-toggle-track" aria-hidden="true"></span></label>`;

  showModal(
    item ? 'Изменить набор' : 'Новый набор маршрутизации',
    'Все условия набора в одном списке без вкладок.',
    `<div class="set-editor">
      <div class="set-basics">
        ${field('Название набора', 'name', s.name, 'Например, Рабочие сайты')}
        ${switchField('Набор включён', 'enabled', 'Выключенный набор сохраняется, но не применяется.')}
        ${selectField('Маршрут', 'action', [['DIRECT', 'Напрямую'], ['PROXY', 'Через VPN'], ['REJECT', 'Блокировать']], s.action)}
      </div>
      <div class="rv-smart-row">
        <input type="text" class="rv-input" id="se-smart-input" placeholder="comeback.pw, +.company.example, 10.20.0.0/16 или chrome.exe">
        <button type="button" class="button small" id="se-smart-add">Добавить</button>
      </div>
      <div class="rv-cond-list" id="se-cond-list">${renderConditionRows()}</div>
      <details class="rv-adv">
        <summary>Сеть и DNS (продвинутое)</summary>
        <div class="rv-adv-body">
          <div class="list-editor" data-list="resolvers">
            <div class="list-values">${(s.resolvers || []).map(v => `<button type="button" class="list-token" data-value="${esc(v)}" aria-label="Удалить ${esc(v)}">${esc(v)} <span aria-hidden="true">×</span></button>`).join('')}</div>
            <div class="process-picker-toolbar"><input aria-label="DNS для доменов набора" placeholder="10.20.0.53"><button type="button" class="button list-add">Добавить</button></div>
          </div>
          ${switchField('Реальные IP для доменов', 'realIP', 'Исключить домены набора из Fake-IP.')}
          ${switchField('Обход TUN', 'bypassTUN', 'Доступно только при маршруте «Напрямую».')}
        </div>
      </details>
    </div>`,
    f => {
      const action = f.get('action');
      const resolvers = [...document.querySelectorAll('#modal-form [data-list="resolvers"] [data-value]')].map(b => b.dataset.value);
      const pendingDns = splitValues(document.querySelector('#modal-form [data-list="resolvers"] input')?.value || '');
      for (const r of pendingDns) {
        if (!isValidDnsResolver(r)) throw Error(`Некорректный адрес DNS: ${r}`);
        if (!resolvers.includes(r)) resolvers.push(r);
      }
      const next = {
        id: s.id,
        name: String(f.get('name') || '').trim(),
        enabled: f.has('enabled'),
        domains: [...new Set(s.domains)],
        keywords: [...new Set(s.keywords)],
        processes: [...new Set(s.processes)],
        cidrs: [...new Set(s.cidrs)],
        action,
        resolvers: [...new Set(resolvers)],
        realIP: f.has('realIP'),
        bypassTUN: action === 'DIRECT' && f.has('bypassTUN'),
      };
      if (!next.name) throw Error('Укажите название набора.');
      getState().sets ||= [];
      upsert(getState().sets, next);
    }
  );

  const form = document.querySelector('#modal-form');
  const condInput = form.querySelector('#se-smart-input');
  const condList = form.querySelector('#se-cond-list');
  const addSmart = text => {
    const raw = typeof text === 'string' ? text : condInput.value;
    for (const token of splitValues(raw)) {
      const d = detectCondition(token);
      if (d.error) continue;
      if (!s[d.setBucket].includes(d.setValue)) s[d.setBucket].push(d.setValue);
    }
    condInput.value = '';
    condList.innerHTML = renderConditionRows();
    condInput.focus();
  };
  form.querySelector('#se-smart-add').onclick = () => addSmart(condInput.value);
  condInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addSmart(condInput.value); } };
  condList.onclick = e => {
    const itemEl = e.target.closest('[data-remove-cond]')?.closest('[data-cond-bucket]');
    if (!itemEl) return;
    const b = itemEl.dataset.condBucket;
    s[b] = s[b].filter(v => v !== itemEl.dataset.condVal);
    condList.innerHTML = renderConditionRows();
  };
  const dnsList = form.querySelector('[data-list="resolvers"]');
  if (dnsList) bindSetList(dnsList, () => {}, esc);
  const actionSelect = form.elements.action;
  const bypassCheckbox = form.elements.bypassTUN;
  if (actionSelect && bypassCheckbox) {
    actionSelect.addEventListener('change', () => {
      if (actionSelect.value !== 'DIRECT') {
        bypassCheckbox.checked = false;
        bypassCheckbox.disabled = true;
      } else {
        bypassCheckbox.disabled = false;
      }
    });
    if (actionSelect.value !== 'DIRECT') {
      bypassCheckbox.checked = false;
      bypassCheckbox.disabled = true;
    }
  }
}
