// Smart condition detection, normalization, validation, and batch parsing.

export const splitValues = text => String(text ?? '').split(/[\r\n,;]+/).map(v => v.trim()).filter(Boolean);

export const CONDITION_BADGES = {
  domain: { kind: 'domain', label: 'Домен', cls: 'rb-domain' },
  suffix: { kind: 'suffix', label: 'Поддомены', cls: 'rb-suffix' },
  keyword: { kind: 'keyword', label: 'Слово', cls: 'rb-keyword' },
  process: { kind: 'process', label: 'Приложение', cls: 'rb-app' },
  cidr: { kind: 'cidr', label: 'IP', cls: 'rb-ip' },
};

export function conditionBadge(kindOrRuleType) {
  switch (kindOrRuleType) {
    case 'DOMAIN':
    case 'domain':
      return CONDITION_BADGES.domain;
    case 'DOMAIN-SUFFIX':
    case 'suffix':
      return CONDITION_BADGES.suffix;
    case 'DOMAIN-KEYWORD':
    case 'keyword':
      return CONDITION_BADGES.keyword;
    case 'PROCESS-NAME':
    case 'PROCESS-NAME-WILDCARD':
    case 'PROCESS-PATH':
    case 'PROCESS-PATH-WILDCARD':
    case 'process':
      return CONDITION_BADGES.process;
    case 'IP-CIDR':
    case 'IP-CIDR6':
    case 'cidr':
      return CONDITION_BADGES.cidr;
    default:
      return { kind: 'domain', label: String(kindOrRuleType || 'Условие'), cls: 'rb-domain' };
  }
}

export function isValidIPv4(str) {
  const parts = String(str).split('.');
  if (parts.length !== 4) return false;
  return parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255 && (p.length === 1 || !p.startsWith('0')));
}

export function parseIPv6BigInt(str) {
  const raw = String(str).trim();
  if (!raw || !raw.includes(':')) return null;
  if (raw.includes(':::')) return null;
  const halves = raw.split('::');
  if (halves.length > 2) return null;

  const parseGroups = part => {
    if (!part) return [];
    const tokens = part.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (i === tokens.length - 1 && tok.includes('.')) {
        if (!isValidIPv4(tok)) return null;
        const oct = tok.split('.').map(Number);
        out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parseGroups(halves[0]);
  if (!left) return null;
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!right) return null;

  let groups;
  if (halves.length === 1) {
    if (left.length !== 8) return null;
    groups = left;
  } else {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array(missing).fill(0), ...right];
  }

  let acc = 0n;
  for (const g of groups) {
    acc = (acc << 16n) | BigInt(g);
  }
  return acc;
}

export function isValidIPv6(str) {
  return parseIPv6BigInt(str) !== null;
}

export function parseCIDR(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  const slashIdx = str.indexOf('/');
  const hasPrefix = slashIdx >= 0;
  const ipPart = hasPrefix ? str.slice(0, slashIdx) : str;
  const prefixStr = hasPrefix ? str.slice(slashIdx + 1) : '';

  if (isValidIPv4(ipPart)) {
    if (!hasPrefix) return { family: 4, ip: ipPart, prefix: 32, cidr: `${ipPart}/32`, normalized: true };
    if (!/^\d{1,2}$/.test(prefixStr)) return null;
    const prefix = Number(prefixStr);
    if (prefix < 0 || prefix > 32) return null;
    return { family: 4, ip: ipPart, prefix, cidr: `${ipPart}/${prefix}`, normalized: false };
  }

  if (isValidIPv6(ipPart)) {
    if (!hasPrefix) return { family: 6, ip: ipPart.toLowerCase(), prefix: 128, cidr: `${ipPart.toLowerCase()}/128`, normalized: true };
    if (!/^\d{1,3}$/.test(prefixStr)) return null;
    const prefix = Number(prefixStr);
    if (prefix < 0 || prefix > 128) return null;
    return { family: 6, ip: ipPart.toLowerCase(), prefix, cidr: `${ipPart.toLowerCase()}/${prefix}`, normalized: false };
  }

  return null;
}

export function isValidDnsResolver(raw) {
  const v = String(raw || '').trim();
  if (!v || /[\r\n\t]/.test(v)) return false;
  let base = v;
  const hashIdx = v.indexOf('#');
  if (hashIdx >= 0) {
    base = v.slice(0, hashIdx);
    const iface = v.slice(hashIdx + 1);
    if (!iface || iface.trim() !== iface || /[#,&]/.test(iface)) return false;
  }
  if (/^(https|tls|quic):\/\/\S+$/i.test(base)) {
    try {
      const u = new URL(base);
      return Boolean(u.hostname);
    } catch {
      return false;
    }
  }
  // IP or IP:port or [IPv6]:port
  if (isValidIPv4(base) || isValidIPv6(base)) return true;
  const ipv4Port = base.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/);
  if (ipv4Port) {
    const port = Number(ipv4Port[2]);
    return isValidIPv4(ipv4Port[1]) && port >= 1 && port <= 65535;
  }
  const ipv6Port = base.match(/^\[([^\]]+)\]:(\d{1,5})$/);
  if (ipv6Port) {
    const port = Number(ipv6Port[2]);
    return isValidIPv6(ipv6Port[1]) && port >= 1 && port <= 65535;
  }
  return false;
}

export function extractUrlSuggestion(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(v)) {
    try {
      const u = new URL(v);
      const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (host) return { host, raw: v };
    } catch {
      return null;
    }
  }
  // Looks like domain/path (not a filesystem path starting with / or C:\ or containing \)
  if (!v.includes('\\') && !v.startsWith('/') && v.includes('/')) {
    const slash = v.indexOf('/');
    const head = v.slice(0, slash);
    const tail = v.slice(slash + 1);
    // Avoid mistaking IP/prefix or Unix relative paths with spaces
    if (!parseCIDR(v) && head.includes('.') && !/\s/.test(head) && !/\.(exe|app|bin)$/i.test(head) && tail !== '') {
      const cleanHost = head.replace(/:\d+$/, '').toLowerCase();
      if (isValidDomainBody(cleanHost)) return { host: cleanHost, raw: v };
    }
  }
  return null;
}

function isValidDomainBody(d) {
  if (!d || /[* /:,\t\r\n]/.test(d)) return false;
  if (d.startsWith('.') || d.endsWith('.') || d.includes('..')) return false;
  return /^[a-zA-Z0-9.-]+$/.test(d);
}

export function processRuleTypeFor(value) {
  const v = String(value || '').trim();
  const isPath = /[\\/]/.test(v);
  const isWildcard = /[*?]/.test(v);
  if (isPath) return isWildcard ? 'PROCESS-PATH-WILDCARD' : 'PROCESS-PATH';
  return isWildcard ? 'PROCESS-NAME-WILDCARD' : 'PROCESS-NAME';
}

const PROCESS_EXT_RE = /\.(exe|app|bin|dll|msi|com|bat|cmd|ps1|sh)$/i;

export function detectCondition(rawInput, options = {}) {
  const raw = String(rawInput ?? '').trim();
  const override = options.overrideType || null;

  if (!raw) {
    return {
      raw: '',
      empty: true,
      kind: 'domain',
      ruleType: override && override !== 'auto' ? mapOverrideToRuleType(override, '') : 'DOMAIN',
      setBucket: 'domains',
      value: '',
      ruleValue: '',
      setValue: '',
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: '',
      badge: CONDITION_BADGES.domain,
      explain: 'Введите домен (comeback.pw), поддомены (+.comeback.pw), IP/подсеть, слово или приложение (.exe).',
    };
  }

  // If user explicitly chose a concrete override type (not 'auto'), honor it and validate accordingly.
  if (override && override !== 'auto') {
    return buildOverridden(raw, override);
  }

  // 1. Check full URL first (e.g. https://comeback.pw/cats/136x/)
  const urlSug = extractUrlSuggestion(raw);
  if (urlSug) {
    const isIp = isValidIPv4(urlSug.host) || isValidIPv6(urlSug.host);
    return {
      raw,
      empty: false,
      kind: isIp ? 'cidr' : 'domain',
      ruleType: isIp ? (isValidIPv6(urlSug.host) ? 'IP-CIDR6' : 'IP-CIDR') : 'DOMAIN',
      setBucket: isIp ? 'cidrs' : 'domains',
      value: urlSug.host,
      ruleValue: isIp ? parseCIDR(urlSug.host).cidr : urlSug.host,
      setValue: isIp ? parseCIDR(urlSug.host).cidr : urlSug.host,
      ambiguous: false,
      urlSuggestion: urlSug,
      wildcardSuggestion: null,
      normalized: false,
      error: `Укажите домен без протокола и пути — например, ${urlSug.host}.`,
      badge: isIp ? CONDITION_BADGES.cidr : CONDITION_BADGES.domain,
      explain: `Распознан URL. Правила маршрутизации работают по домену, без https:// и пути.`,
    };
  }

  // 2. Check *.example.com mistake -> suggest +.example.com
  if (/^\*\.[a-zA-Z0-9.-]+$/.test(raw)) {
    const root = raw.slice(2).toLowerCase();
    return {
      raw,
      empty: false,
      kind: 'suffix',
      ruleType: 'DOMAIN-SUFFIX',
      setBucket: 'domains',
      value: `+.${root}`,
      ruleValue: root,
      setValue: `+.${root}`,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: `+.${root}`,
      normalized: false,
      error: `Для домена и поддоменов используйте +.${root} вместо *.`,
      badge: CONDITION_BADGES.suffix,
      explain: `Для поддоменов в Yoru используется префикс +. (${root} и все поддомены).`,
    };
  }

  // 3. Check IP / CIDR (IPv4 or IPv6, with or without prefix)
  const parsedCidr = parseCIDR(raw);
  if (parsedCidr) {
    const rt = parsedCidr.family === 6 ? 'IP-CIDR6' : 'IP-CIDR';
    return {
      raw,
      empty: false,
      kind: 'cidr',
      ruleType: rt,
      setBucket: 'cidrs',
      value: parsedCidr.cidr,
      ruleValue: parsedCidr.cidr,
      setValue: parsedCidr.cidr,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: parsedCidr.normalized,
      error: '',
      badge: CONDITION_BADGES.cidr,
      explain: parsedCidr.normalized
        ? `Один IPv${parsedCidr.family}-адрес — автоматически добавится маска /${parsedCidr.prefix} (${parsedCidr.cidr}).`
        : `IPv${parsedCidr.family}-подсеть ${parsedCidr.cidr}.`,
    };
  }

  // Invalid IP-like input with slash (e.g. 999.1.1.1/24 or 10.0.0.1/99)
  if (/^[\d.:a-fA-F]+\/\d+$/.test(raw) && (raw.includes('.') || raw.includes(':'))) {
    return {
      raw,
      empty: false,
      kind: 'cidr',
      ruleType: raw.includes(':') ? 'IP-CIDR6' : 'IP-CIDR',
      setBucket: 'cidrs',
      value: raw,
      ruleValue: raw,
      setValue: raw,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: 'Некорректный IP или префикс подсети (для IPv4: /0–/32, для IPv6: /0–/128).',
      badge: CONDITION_BADGES.cidr,
      explain: 'Проверьте адрес и маску подсети.',
    };
  }

  // 4. Process: executable extensions, file paths, or wildcards (*, ?)
  if (PROCESS_EXT_RE.test(raw) || /[\\/]/.test(raw) || /[*?]/.test(raw)) {
    const rt = processRuleTypeFor(raw);
    const explainMap = {
      'PROCESS-NAME': `весь трафик процесса ${raw}`,
      'PROCESS-NAME-WILDCARD': `процессы, чьё имя подходит под маску ${raw}`,
      'PROCESS-PATH': `процесс по пути ${raw}`,
      'PROCESS-PATH-WILDCARD': `процессы, чей путь подходит под маску ${raw}`,
    };
    return {
      raw,
      empty: false,
      kind: 'process',
      ruleType: rt,
      setBucket: 'processes',
      value: raw,
      ruleValue: raw,
      setValue: raw,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: /[\r\n\t]/.test(raw) ? 'Имя или путь процесса не должны содержать переносы строк.' : '',
      badge: CONDITION_BADGES.process,
      explain: `Приложение · ${explainMap[rt]}.`,
    };
  }

  // 5. Subdomains with +. prefix
  if (raw.startsWith('+.')) {
    const body = raw.slice(2).toLowerCase();
    const valid = isValidDomainBody(body);
    return {
      raw,
      empty: false,
      kind: 'suffix',
      ruleType: 'DOMAIN-SUFFIX',
      setBucket: 'domains',
      value: `+.${body}`,
      ruleValue: body,
      setValue: `+.${body}`,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: valid ? '' : 'Некорректный домен после +.: укажите вида +.company.example.',
      badge: CONDITION_BADGES.suffix,
      explain: valid ? `${body} и все его поддомены.` : 'Укажите корректное доменное имя после +.',
    };
  }

  // 6. Exact domain (contains a dot, no spaces)
  if (raw.includes('.') && !/\s/.test(raw)) {
    const lower = raw.toLowerCase();
    const valid = isValidDomainBody(lower);
    return {
      raw,
      empty: false,
      kind: 'domain',
      ruleType: 'DOMAIN',
      setBucket: 'domains',
      value: lower,
      ruleValue: lower,
      setValue: lower,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: valid ? '' : 'Некорректное доменное имя: допустимы буквы, цифры, дефис и точки.',
      badge: CONDITION_BADGES.domain,
      explain: valid ? `только ${lower}, без поддоменов.` : 'Проверьте написание домена.',
    };
  }

  // 7. Single word without dot/slash/wildcard (ambiguous: keyword vs process!)
  if (!/\s/.test(raw) && !/[:/]/.test(raw)) {
    const lower = raw.toLowerCase();
    return {
      raw,
      empty: false,
      kind: 'keyword',
      ruleType: 'DOMAIN-KEYWORD',
      setBucket: 'keywords',
      value: lower,
      ruleValue: lower,
      setValue: lower,
      ambiguous: true,
      alternatives: [
        { type: 'DOMAIN-KEYWORD', kind: 'keyword', label: 'Слово в домене' },
        { type: 'PROCESS-NAME', kind: 'process', label: 'Приложение' },
      ],
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: '',
      badge: CONDITION_BADGES.keyword,
      explain: `Одиночное слово «${raw}» — может быть фрагментом домена или именем приложения.`,
    };
  }

  // 8. Anything with spaces (e.g. "Google Chrome" on macOS) -> likely process name
  if (!/[\r\n\t]/.test(raw) && !/:\/\//.test(raw)) {
    const rt = processRuleTypeFor(raw);
    return {
      raw,
      empty: false,
      kind: 'process',
      ruleType: rt,
      setBucket: 'processes',
      value: raw,
      ruleValue: raw,
      setValue: raw,
      ambiguous: false,
      urlSuggestion: null,
      wildcardSuggestion: null,
      normalized: false,
      error: '',
      badge: CONDITION_BADGES.process,
      explain: `Приложение · имя процесса «${raw}».`,
    };
  }

  return {
    raw,
    empty: false,
    kind: 'domain',
    ruleType: 'DOMAIN',
    setBucket: 'domains',
    value: raw,
    ruleValue: raw,
    setValue: raw,
    ambiguous: false,
    urlSuggestion: null,
    wildcardSuggestion: null,
    normalized: false,
    error: 'Не удалось распознать условие. Выберите тип вручную или проверьте формат.',
    badge: CONDITION_BADGES.domain,
    explain: 'Выберите нужный тип условия вручную.',
  };
}

function mapOverrideToRuleType(override, raw) {
  switch (override) {
    case 'domain': return 'DOMAIN';
    case 'suffix': return 'DOMAIN-SUFFIX';
    case 'keyword': return 'DOMAIN-KEYWORD';
    case 'process': return processRuleTypeFor(raw);
    case 'cidr': return raw.includes(':') ? 'IP-CIDR6' : 'IP-CIDR';
    default: return override;
  }
}

function buildOverridden(raw, override) {
  const rt = mapOverrideToRuleType(override, raw);
  const urlSug = extractUrlSuggestion(raw);

  if (rt === 'DOMAIN') {
    const clean = raw.replace(/^\+\./, '').toLowerCase();
    const valid = isValidDomainBody(clean);
    return {
      raw, empty: false, kind: 'domain', ruleType: 'DOMAIN', setBucket: 'domains',
      value: clean, ruleValue: clean, setValue: clean,
      ambiguous: false, urlSuggestion: valid ? null : urlSug, wildcardSuggestion: null,
      normalized: raw.startsWith('+.'),
      error: valid ? '' : 'Точный домен: укажите вида comeback.pw без https:// и пути.',
      badge: CONDITION_BADGES.domain,
      explain: valid ? `только ${clean}, без поддоменов.` : 'Проверьте формат точного домена.',
    };
  }

  if (rt === 'DOMAIN-SUFFIX') {
    const clean = raw.replace(/^\+\./, '').toLowerCase();
    const valid = isValidDomainBody(clean);
    return {
      raw, empty: false, kind: 'suffix', ruleType: 'DOMAIN-SUFFIX', setBucket: 'domains',
      value: `+.${clean}`, ruleValue: clean, setValue: `+.${clean}`,
      ambiguous: false, urlSuggestion: valid ? null : urlSug, wildcardSuggestion: null,
      normalized: !raw.startsWith('+.'),
      error: valid ? '' : 'Поддомены: укажите вида comeback.pw или +.comeback.pw без https://.',
      badge: CONDITION_BADGES.suffix,
      explain: valid ? `${clean} и все его поддомены.` : 'Проверьте формат домена для поддоменов.',
    };
  }

  if (rt === 'DOMAIN-KEYWORD') {
    const clean = raw.toLowerCase();
    const valid = Boolean(clean) && !/[ /:\t\r\n]/.test(clean);
    return {
      raw, empty: false, kind: 'keyword', ruleType: 'DOMAIN-KEYWORD', setBucket: 'keywords',
      value: clean, ruleValue: clean, setValue: clean,
      ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: false,
      error: valid ? '' : 'Часть домена: укажите текст без пробелов, протокола и пути.',
      badge: CONDITION_BADGES.keyword,
      explain: valid ? `любой домен, содержащий «${clean}».` : 'Укажите фрагмент без пробелов и слешей.',
    };
  }

  if (rt === 'IP-CIDR' || rt === 'IP-CIDR6') {
    const parsed = parseCIDR(raw);
    const wantFamily = rt === 'IP-CIDR6' ? 6 : 4;
    if (!parsed) {
      return {
        raw, empty: false, kind: 'cidr', ruleType: rt, setBucket: 'cidrs',
        value: raw, ruleValue: raw, setValue: raw,
        ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: false,
        error: wantFamily === 6 ? 'Укажите IPv6 или подсеть, например fd00::/8.' : 'Укажите IPv4 или подсеть, например 10.20.0.0/16.',
        badge: CONDITION_BADGES.cidr,
        explain: 'Проверьте формат IP-адреса или подсети.',
      };
    }
    const finalRt = parsed.family === 6 ? 'IP-CIDR6' : 'IP-CIDR';
    if (override === 'IP-CIDR' && parsed.family !== 4) {
      return {
        raw, empty: false, kind: 'cidr', ruleType: 'IP-CIDR', setBucket: 'cidrs',
        value: parsed.cidr, ruleValue: parsed.cidr, setValue: parsed.cidr,
        ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: false,
        error: 'Это IPv6-адрес. Выберите тип IPv6 (IP-CIDR6) или Авто.',
        badge: CONDITION_BADGES.cidr,
        explain: 'Для IPv6 требуется тип IP-CIDR6.',
      };
    }
    if (override === 'IP-CIDR6' && parsed.family !== 6) {
      return {
        raw, empty: false, kind: 'cidr', ruleType: 'IP-CIDR6', setBucket: 'cidrs',
        value: parsed.cidr, ruleValue: parsed.cidr, setValue: parsed.cidr,
        ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: false,
        error: 'Это IPv4-адрес. Выберите тип IPv4 (IP-CIDR) или Авто.',
        badge: CONDITION_BADGES.cidr,
        explain: 'Для IPv4 требуется тип IP-CIDR.',
      };
    }
    return {
      raw, empty: false, kind: 'cidr', ruleType: finalRt, setBucket: 'cidrs',
      value: parsed.cidr, ruleValue: parsed.cidr, setValue: parsed.cidr,
      ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: parsed.normalized,
      error: '',
      badge: CONDITION_BADGES.cidr,
      explain: parsed.normalized
        ? `Один IPv${parsed.family}-адрес — автоматически добавится /${parsed.prefix} (${parsed.cidr}).`
        : `IPv${parsed.family}-подсеть ${parsed.cidr}.`,
    };
  }

  // PROCESS-*
  const valid = Boolean(raw) && !/[\r\n\t]/.test(raw);
  const explainMap = {
    'PROCESS-NAME': `точное имя процесса ${raw}`,
    'PROCESS-NAME-WILDCARD': `имя процесса по маске ${raw}`,
    'PROCESS-PATH': `точный путь процесса ${raw}`,
    'PROCESS-PATH-WILDCARD': `путь процесса по маске ${raw}`,
  };
  return {
    raw, empty: false, kind: 'process', ruleType: rt, setBucket: 'processes',
    value: raw, ruleValue: raw, setValue: raw,
    ambiguous: false, urlSuggestion: null, wildcardSuggestion: null, normalized: false,
    error: valid ? '' : 'Укажите корректное имя или путь процесса.',
    badge: CONDITION_BADGES.process,
    explain: `Приложение · ${explainMap[rt] || raw}.`,
  };
}

export function flattenSetConditions(set) {
  const out = [];
  for (const d of set?.domains || []) {
    const isSuffix = d.startsWith('+. ');
    const suffix = d.startsWith('+.');
    const kind = suffix && !isSuffix ? 'suffix' : 'domain';
    out.push({
      bucket: 'domains',
      kind,
      ruleType: kind === 'suffix' ? 'DOMAIN-SUFFIX' : 'DOMAIN',
      value: d,
      badge: conditionBadge(kind),
    });
  }
  for (const kw of set?.keywords || []) {
    out.push({
      bucket: 'keywords',
      kind: 'keyword',
      ruleType: 'DOMAIN-KEYWORD',
      value: kw,
      badge: conditionBadge('keyword'),
    });
  }
  for (const p of set?.processes || []) {
    out.push({
      bucket: 'processes',
      kind: 'process',
      ruleType: processRuleTypeFor(p),
      value: p,
      badge: conditionBadge('process'),
    });
  }
  for (const c of set?.cidrs || []) {
    out.push({
      bucket: 'cidrs',
      kind: 'cidr',
      ruleType: c.includes(':') ? 'IP-CIDR6' : 'IP-CIDR',
      value: c,
      badge: conditionBadge('cidr'),
    });
  }
  return out;
}

export function parseBatchInput(text, existingSet = null, options = {}) {
  const tokens = splitValues(text);
  const seen = new Set();
  if (existingSet) {
    for (const bucket of ['domains', 'keywords', 'processes', 'cidrs']) {
      for (const val of existingSet[bucket] || []) {
        seen.add(`${bucket}:${val.toLowerCase()}`);
      }
    }
  }
  const items = [];
  const valid = [];
  const duplicates = [];
  const invalid = [];
  const ambiguous = [];

  for (const token of tokens) {
    const detected = detectCondition(token, options);
    const key = `${detected.setBucket}:${detected.setValue.toLowerCase()}`;
    const isDup = !detected.error && seen.has(key);
    const entry = { ...detected, duplicate: isDup };
    items.push(entry);
    if (detected.error) {
      invalid.push(entry);
    } else if (isDup) {
      duplicates.push(entry);
    } else {
      seen.add(key);
      valid.push(entry);
      if (detected.ambiguous) ambiguous.push(entry);
    }
  }
  return { tokens, items, valid, duplicates, invalid, ambiguous };
}

export function findDnsConflicts(config, candidateSet) {
  if (!candidateSet?.enabled || !candidateSet.resolvers?.length) return [];
  const resolversKey = JSON.stringify(candidateSet.resolvers);
  const claimed = new Map();
  for (const p of config?.dns?.policies || []) {
    const arr = claimed.get(p.domain) || [];
    arr.push(p.server);
    claimed.set(p.domain, arr);
  }
  for (const s of config?.sets || []) {
    if (s.id === candidateSet.id || !s.enabled || !s.resolvers?.length) continue;
    for (const d of s.domains || []) {
      if (!claimed.has(d)) claimed.set(d, s.resolvers);
    }
  }
  const conflicts = [];
  for (const d of candidateSet.domains || []) {
    const existing = claimed.get(d);
    if (existing && JSON.stringify(existing) !== resolversKey) {
      conflicts.push({ domain: d, existing });
    }
  }
  return conflicts;
}
