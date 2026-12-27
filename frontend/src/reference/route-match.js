// First-match route evaluator matching internal/core/sets.go expansion order.
import { normalizeRouteOrder } from './route-order.js';
import {
  isValidIPv4,
  isValidIPv6,
  parseIPv6BigInt,
  parseCIDR,
  flattenSetConditions,
  extractUrlSuggestion,
} from './smart-condition.js';

function ipv4ToUint32(ip) {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

export function matchCIDR(cidr, ip) {
  const parsed = parseCIDR(cidr);
  const target = String(ip || '').trim();
  if (!parsed || !target) return false;
  if (parsed.family === 4) {
    if (!isValidIPv4(target)) return false;
    const mask = parsed.prefix === 0 ? 0 : (0xffffffff << (32 - parsed.prefix)) >>> 0;
    return ((ipv4ToUint32(parsed.ip) & mask) >>> 0) === ((ipv4ToUint32(target) & mask) >>> 0);
  }
  const targetV6 = parseIPv6BigInt(target);
  const netV6 = parseIPv6BigInt(parsed.ip);
  if (targetV6 === null || netV6 === null) return false;
  if (parsed.prefix === 0) return true;
  const shift = BigInt(128 - parsed.prefix);
  return (netV6 >> shift) === (targetV6 >> shift);
}

export function matchWildcard(pattern, text) {
  const p = String(pattern || '').toLowerCase();
  const t = String(text || '').toLowerCase();
  const regexStr = '^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try {
    return new RegExp(regexStr).test(t);
  } catch {
    return false;
  }
}

export function matchDomainSuffix(suffix, host) {
  const root = String(suffix || '').replace(/^\+\./, '').toLowerCase().replace(/\.$/, '');
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!root || !h) return false;
  return h === root || h.endsWith('.' + root);
}

function normalizePath(p) {
  return String(p || '').trim().replace(/\\/g, '/').toLowerCase();
}

function baseName(p) {
  const norm = String(p || '').trim().replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return (idx >= 0 ? norm.slice(idx + 1) : norm).toLowerCase();
}

export function matchProcess(ruleType, value, processInput) {
  const input = String(processInput || '').trim();
  if (!input) return false;
  const procBase = baseName(input);
  const procPath = normalizePath(input);
  const isInputPath = /[\\/]/.test(input);
  const val = String(value || '').trim();

  switch (ruleType) {
    case 'PROCESS-NAME':
      return procBase === val.toLowerCase();
    case 'PROCESS-NAME-WILDCARD':
      return matchWildcard(val, procBase);
    case 'PROCESS-PATH':
      return isInputPath && procPath === normalizePath(val);
    case 'PROCESS-PATH-WILDCARD':
      return isInputPath && matchWildcard(normalizePath(val), procPath);
    default:
      return false;
  }
}

function resolveEffectiveDestination(config, action, target = '') {
  if (action === 'DIRECT') return { effectiveAction: 'DIRECT', destination: 'Напрямую', missingTarget: false };
  if (action === 'REJECT') return { effectiveAction: 'REJECT', destination: 'Блокировать', missingTarget: false };
  if (target === '@fastest') {
    return { effectiveAction: 'PROXY', destination: 'Через VPN · минимальная задержка', missingTarget: false };
  }
  if (target) {
    const server = (config.servers || []).find(s => s.id === target);
    if (!server) {
      return { effectiveAction: 'REJECT', destination: 'Сервер удалён · блокировка', missingTarget: true };
    }
    return { effectiveAction: 'PROXY', destination: `Через VPN · ${server.name}`, missingTarget: false };
  }
  const mode = config.settings?.groupMode || (config.settings?.failover === false ? 'select' : 'fallback');
  const labels = {
    select: 'ручной выбор',
    fallback: 'резерв по приоритету',
    'url-test': 'минимальная задержка',
    'load-balance': 'балансировка',
  };
  const selected = (config.servers || []).find(s => s.id === config.selected);
  const suffix = mode === 'select' && selected ? selected.name : (labels[mode] || 'общая группа');
  return { effectiveAction: 'PROXY', destination: `Через VPN · ${suffix}`, missingTarget: false };
}

function computeTunExclusions(config) {
  const list = [];
  const add = cidr => {
    if (cidr && !list.includes(cidr)) list.push(cidr);
  };
  for (const cidr of config.settings?.routeExclusions || []) add(cidr);
  for (const set of config.sets || []) {
    if (!set.enabled || !set.bypassTUN || set.action !== 'DIRECT') continue;
    for (const cidr of set.cidrs || []) add(cidr);
    for (const dns of set.resolvers || []) {
      let host = String(dns || '').trim();
      const hashIdx = host.indexOf('#');
      if (hashIdx >= 0) host = host.slice(0, hashIdx);
      try {
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(host)) host = new URL(host).hostname;
      } catch {}
      const ipv4Port = host.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
      if (ipv4Port) host = ipv4Port[1];
      const ipv6Port = host.match(/^\[([^\]]+)\]:\d+$/);
      if (ipv6Port) host = ipv6Port[1];
      if (isValidIPv4(host) && !host.startsWith('127.')) add(`${host}/32`);
      else if (isValidIPv6(host) && host !== '::1') add(`${host}/128`);
    }
  }
  return list;
}

function computeDnsNote(config, host) {
  if (!host) return '';
  for (const set of config.sets || []) {
    if (!set.enabled) continue;
    for (const d of set.domains || []) {
      const matched = d.startsWith('+. ') ? false : (d.startsWith('+.') ? matchDomainSuffix(d, host) : host === d.toLowerCase());
      if (matched && (set.resolvers?.length || set.realIP)) {
        const parts = [];
        if (set.resolvers?.length) parts.push(`DNS набора «${set.name}»: ${set.resolvers.join(', ')}`);
        if (set.realIP) parts.push('реальные IP (без Fake-IP)');
        return parts.join(' · ');
      }
    }
  }
  for (const p of config.dns?.policies || []) {
    const matched = p.domain.startsWith('+.') ? matchDomainSuffix(p.domain, host) : host === p.domain.toLowerCase();
    if (matched) return `DNS-политика: ${p.server}`;
  }
  return '';
}

function normalizeQuery(query) {
  let rawHost = String(query?.host || '').trim();
  let ip = String(query?.ip || '').trim();
  const process = String(query?.process || '').trim();

  const urlSug = extractUrlSuggestion(rawHost);
  if (urlSug) rawHost = urlSug.host;
  rawHost = rawHost.replace(/\.$/, '').toLowerCase();

  let host = rawHost;
  if (rawHost && (isValidIPv4(rawHost) || isValidIPv6(rawHost))) {
    if (!ip) ip = rawHost;
    host = '';
  }
  return { host, ip, process, rawHost };
}

function matchCondition(ruleType, value, q) {
  switch (ruleType) {
    case 'DOMAIN':
      return Boolean(q.host) && q.host === String(value || '').toLowerCase().replace(/\.$/, '');
    case 'DOMAIN-SUFFIX':
      return Boolean(q.host) && matchDomainSuffix(value, q.host);
    case 'DOMAIN-KEYWORD':
      return Boolean(q.host) && q.host.includes(String(value || '').toLowerCase());
    case 'PROCESS-NAME':
    case 'PROCESS-NAME-WILDCARD':
    case 'PROCESS-PATH':
    case 'PROCESS-PATH-WILDCARD':
      return matchProcess(ruleType, value, q.process);
    case 'IP-CIDR':
    case 'IP-CIDR6':
      return Boolean(q.ip) && matchCIDR(value, q.ip);
    default:
      return false;
  }
}

export function evaluateRoute(config, query, options = {}) {
  const q = normalizeQuery(query);
  const mode = config.settings?.mode || 'rule';
  const order = normalizeRouteOrder(config);
  const setsById = new Map((config.sets || []).map(s => [s.id, s]));
  const rulesById = new Map((config.rules || []).map(r => [r.id, r]));

  const hits = [];
  const missingWarningsBeforeWinner = [];
  let foundWinner = false;

  const maybeRecordMissing = (orderIndex, ref, label, ruleType, noResolve) => {
    if (foundWinner) return;
    if (ruleType.startsWith('PROCESS-') && !q.process) {
      missingWarningsBeforeWinner.push({
        orderIndex,
        ref,
        label,
        field: 'process',
        message: `Выше (№${String(orderIndex + 1).padStart(2, '0')} «${label}») есть правило по приложению — укажите процесс для точной проверки.`,
      });
    } else if (ruleType.startsWith('IP-CIDR') && !q.ip) {
      missingWarningsBeforeWinner.push({
        orderIndex,
        ref,
        label,
        field: 'ip',
        noResolve: Boolean(noResolve),
        message: `Выше (№${String(orderIndex + 1).padStart(2, '0')} «${label}») есть IP-правило${noResolve ? ' (no-resolve)' : ''} — укажите IP назначения, если он известен.`,
      });
    }
  };

  for (let i = 0; i < order.length; i++) {
    const ref = order[i];
    if (ref.kind === 'set') {
      const set = setsById.get(ref.id);
      if (!set || !set.enabled) continue;
      const conds = flattenSetConditions(set);
      let recordedProcMiss = false;
      let recordedIpMiss = false;
      for (const cond of conds) {
        if (cond.ruleType.startsWith('PROCESS-') && !q.process && !recordedProcMiss) {
          recordedProcMiss = true;
          maybeRecordMissing(i, ref, set.name, cond.ruleType, false);
        }
        if (cond.ruleType.startsWith('IP-CIDR') && !q.ip && !recordedIpMiss) {
          recordedIpMiss = true;
          maybeRecordMissing(i, ref, set.name, cond.ruleType, true);
        }
        if (matchCondition(cond.ruleType, cond.value, q)) {
          const dest = resolveEffectiveDestination(config, set.action, '');
          hits.push({
            isMatch: false,
            orderIndex: i,
            ref,
            label: set.name,
            setName: set.name,
            bucket: cond.bucket,
            condKind: cond.kind,
            ruleType: cond.ruleType,
            value: cond.value,
            action: set.action,
            effectiveAction: dest.effectiveAction,
            destination: dest.destination,
            missingTarget: dest.missingTarget,
            noResolve: cond.ruleType.startsWith('IP-CIDR'),
          });
          foundWinner = true;
        }
      }
    } else if (ref.kind === 'rule') {
      const rule = rulesById.get(ref.id);
      if (!rule) continue;
      maybeRecordMissing(i, ref, rule.value, rule.type, rule.noResolve);
      if (matchCondition(rule.type, rule.value, q)) {
        const dest = resolveEffectiveDestination(config, rule.action, rule.target || '');
        hits.push({
          isMatch: false,
          orderIndex: i,
          ref,
          label: rule.value,
          setName: '',
          bucket: null,
          condKind: rule.type === 'DOMAIN' ? 'domain' : rule.type === 'DOMAIN-SUFFIX' ? 'suffix' : rule.type === 'DOMAIN-KEYWORD' ? 'keyword' : rule.type.startsWith('PROCESS-') ? 'process' : 'cidr',
          ruleType: rule.type,
          value: rule.value,
          action: rule.action,
          target: rule.target || '',
          effectiveAction: dest.effectiveAction,
          destination: dest.destination,
          missingTarget: dest.missingTarget,
          noResolve: Boolean(rule.noResolve),
        });
        foundWinner = true;
      }
    }
  }

  const defaultAction = config.defaultAction || 'DIRECT';
  const matchDest = resolveEffectiveDestination(config, defaultAction, '');
  const fallbackMatch = {
    isMatch: true,
    orderIndex: order.length,
    ref: null,
    label: 'Остальной трафик (MATCH)',
    setName: '',
    condKind: 'match',
    ruleType: 'MATCH',
    value: 'MATCH',
    action: defaultAction,
    effectiveAction: matchDest.effectiveAction,
    destination: matchDest.destination,
    missingTarget: false,
  };

  const winner = hits[0] || fallbackMatch;
  const shadowedHits = hits.length > 1 ? hits.slice(1) : [];

  // TUN exclusions check for known IP
  let tunBypass = null;
  if (q.ip && config.settings?.tun !== false) {
    const exclusions = computeTunExclusions(config);
    const hitCidr = exclusions.find(cidr => matchCIDR(cidr, q.ip));
    if (hitCidr) {
      tunBypass = {
        matched: true,
        cidr: hitCidr,
        pendingTUN: Boolean(options.pendingTUN),
        message: options.pendingTUN
          ? `IP ${q.ip} попадает в обход TUN (${hitCidr}) — изменение адаптера вступит в силу после перезапуска ядра.`
          : `IP ${q.ip} попадает в обход TUN (${hitCidr}) — пойдёт по маршрутам ОС вне адаптера TUN.`,
      };
    }
  }

  const modeOverride = mode === 'global'
    ? {
      mode: 'global',
      action: 'PROXY',
      destination: resolveEffectiveDestination(config, 'PROXY', '').destination,
      message: 'Включён режим «Всё через VPN» — правила ниже сейчас не применяются. Ниже показан результат для режима «По правилам».',
    }
    : mode === 'direct'
      ? {
        mode: 'direct',
        action: 'DIRECT',
        destination: 'Напрямую',
        message: 'Включён режим «Всё напрямую» — правила ниже сейчас не применяются. Ниже показан результат для режима «По правилам».',
      }
      : null;

  return {
    mode,
    modeOverride,
    normalizedQuery: q,
    hasInput: Boolean(q.host || q.ip || q.process),
    winner,
    shadowedHits,
    fallbackMatch,
    missingFieldWarnings: missingWarningsBeforeWinner,
    tunBypass,
    dnsPolicyNote: computeDnsNote(config, q.host),
    exceptionPosition: winner.isMatch ? 'bottom' : { before: winner.ref },
  };
}
