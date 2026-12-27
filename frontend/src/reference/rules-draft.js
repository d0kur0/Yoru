// Draft state manager for the Rules screen.
// Keeps routing edits local (0 SaveConfig calls) until explicit Apply (1 SaveConfig call).
import {
  normalizeRouteIds,
  normalizeRouteOrder,
  insertRoute,
  removeRoute,
  moveRoute,
  moveRouteToEdge,
  moveRouteBefore,
} from './route-order.js';
import { newRouteSets } from './route-sets-file.js';

// Strict v1.8.1 schema projection: no extra UI or backend-unsupported fields.
export function sanitizeRouteSet(set) {
  return {
    id: String(set.id || crypto.randomUUID()),
    name: String(set.name || '').trim(),
    enabled: Boolean(set.enabled),
    domains: [...new Set((set.domains || []).map(v => String(v).trim()).filter(Boolean))],
    keywords: [...new Set((set.keywords || []).map(v => String(v).trim()).filter(Boolean))],
    processes: [...new Set((set.processes || []).map(v => String(v).trim()).filter(Boolean))],
    cidrs: [...new Set((set.cidrs || []).map(v => String(v).trim()).filter(Boolean))],
    action: set.action || 'DIRECT',
    resolvers: [...new Set((set.resolvers || []).map(v => String(v).trim()).filter(Boolean))],
    realIP: Boolean(set.realIP),
    bypassTUN: set.action === 'DIRECT' ? Boolean(set.bypassTUN) : false,
  };
}

export function sanitizeRule(rule) {
  const out = {
    id: String(rule.id || crypto.randomUUID()),
    type: String(rule.type || 'DOMAIN'),
    value: String(rule.value || '').trim(),
    action: rule.action || 'PROXY',
  };
  if (out.action === 'PROXY' && rule.target) {
    out.target = String(rule.target);
  } else {
    out.target = '';
  }
  out.noResolve = Boolean(out.type.startsWith('IP-CIDR') && rule.noResolve);
  return out;
}

function extractRoutingSlice(config) {
  const normalized = normalizeRouteIds({
    sets: structuredClone(config.sets || []),
    rules: structuredClone(config.rules || []),
    routeOrder: structuredClone(config.routeOrder || []),
  });
  return {
    sets: (normalized.sets || []).map(sanitizeRouteSet),
    rules: (normalized.rules || []).map(sanitizeRule),
    routeOrder: normalizeRouteOrder(normalized),
    defaultAction: config.defaultAction || 'DIRECT',
  };
}

function routingSignature(slice) {
  return JSON.stringify({
    sets: (slice.sets || []).map(sanitizeRouteSet),
    rules: (slice.rules || []).map(sanitizeRule),
    routeOrder: normalizeRouteOrder(slice),
    defaultAction: slice.defaultAction || 'DIRECT',
  });
}

function externalContextSignature(config) {
  return JSON.stringify({
    routing: extractRoutingSlice(config),
    mode: config.settings?.mode || 'rule',
    dns: config.dns || null,
    servers: (config.servers || []).map(s => ({ id: s.id, name: s.name })),
  });
}

export function createRulesDraft(initialConfig) {
  let baseConfig = structuredClone(initialConfig);
  let baseSlice = extractRoutingSlice(baseConfig);
  let baseSig = routingSignature(baseSlice);
  let draft = structuredClone(baseSlice);
  let editOps = 0;
  let undoStack = [];
  let applying = false;
  let externalConflict = null;

  const pushUndo = label => {
    undoStack.push({ label, snapshot: structuredClone(draft) });
    if (undoStack.length > 20) undoStack.shift();
  };

  const normalizeDraft = () => {
    draft.routeOrder = normalizeRouteOrder(draft);
  };

  const isDirty = () => routingSignature(draft) !== baseSig;

  const changeCount = () => {
    if (!isDirty()) return 0;
    return Math.max(1, editOps);
  };

  const viewConfig = () => ({
    ...baseConfig,
    sets: draft.sets,
    rules: draft.rules,
    routeOrder: draft.routeOrder,
    defaultAction: draft.defaultAction,
  });

  const resetFromConfig = nextConfig => {
    baseConfig = structuredClone(nextConfig);
    baseSlice = extractRoutingSlice(baseConfig);
    baseSig = routingSignature(baseSlice);
    draft = structuredClone(baseSlice);
    editOps = 0;
    undoStack = [];
    externalConflict = null;
  };

  const onExternalSync = nextConfig => {
    if (!isDirty()) {
      resetFromConfig(nextConfig);
      return { action: 'synced' };
    }
    const prevExt = externalContextSignature(baseConfig);
    const nextExt = externalContextSignature(nextConfig);
    baseConfig = structuredClone(nextConfig);
    baseSlice = extractRoutingSlice(baseConfig);
    baseSig = routingSignature(baseSlice);
    if (prevExt !== nextExt) {
      externalConflict = {
        revision: nextConfig.revision || 0,
        message: 'Конфигурация обновилась вне этого экрана. Проверьте изменения перед применением черновика.',
      };
      return { action: 'conflict', conflict: externalConflict };
    }
    return { action: 'preserved' };
  };

  return {
    get draft() { return draft; },
    get base() { return baseSlice; },
    get baseConfig() { return baseConfig; },
    get applying() { return applying; },
    get externalConflict() { return externalConflict; },
    get canUndo() { return undoStack.length > 0; },
    get lastUndoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; },

    isDirty,
    changeCount,
    viewConfig,
    resetFromConfig,
    onExternalSync,

    move(kind, id, direction) {
      const prev = draft.routeOrder;
      const next = moveRoute(draft, kind, id, direction);
      if (next.some((ref, i) => ref.kind !== prev[i]?.kind || ref.id !== prev[i]?.id)) {
        draft.routeOrder = next;
        editOps++;
        return true;
      }
      return false;
    },

    moveToEdge(kind, id, edge) {
      const prev = draft.routeOrder;
      const next = moveRouteToEdge(draft, kind, id, edge);
      if (next.some((ref, i) => ref.kind !== prev[i]?.kind || ref.id !== prev[i]?.id)) {
        draft.routeOrder = next;
        editOps++;
        return true;
      }
      return false;
    },

    moveBefore(kind, id, beforeRef) {
      const prev = draft.routeOrder;
      const next = moveRouteBefore(draft, kind, id, beforeRef);
      if (next.some((ref, i) => ref.kind !== prev[i]?.kind || ref.id !== prev[i]?.id)) {
        draft.routeOrder = next;
        editOps++;
        return true;
      }
      return false;
    },

    toggleSet(id) {
      const set = draft.sets.find(s => s.id === id);
      if (!set) return false;
      set.enabled = !set.enabled;
      editOps++;
      return true;
    },

    setDefaultAction(action) {
      if (draft.defaultAction === action) return false;
      draft.defaultAction = action;
      editOps++;
      return true;
    },

    upsertRule(rule, position = 'bottom') {
      const clean = sanitizeRule(rule);
      const idx = draft.rules.findIndex(r => r.id === clean.id);
      if (idx < 0) {
        draft.rules.push(clean);
        draft.routeOrder = insertRoute(draft, 'rule', clean.id, position);
      } else {
        draft.rules[idx] = clean;
        normalizeDraft();
      }
      editOps++;
      return clean;
    },

    deleteRule(id) {
      const target = draft.rules.find(r => r.id === id);
      if (!target) return false;
      pushUndo(`Удалено правило ${target.value}`);
      draft.rules = draft.rules.filter(r => r.id !== id);
      draft.routeOrder = removeRoute(draft, 'rule', id);
      editOps++;
      return true;
    },

    upsertSet(set, position = 'bottom') {
      const clean = sanitizeRouteSet(set);
      const idx = draft.sets.findIndex(s => s.id === clean.id);
      if (idx < 0) {
        draft.sets.push(clean);
        draft.routeOrder = insertRoute(draft, 'set', clean.id, position);
      } else {
        draft.sets[idx] = clean;
        normalizeDraft();
      }
      editOps++;
      return clean;
    },

    deleteSet(id) {
      const target = draft.sets.find(s => s.id === id);
      if (!target) return false;
      pushUndo(`Удалён набор «${target.name}»`);
      draft.sets = draft.sets.filter(s => s.id !== id);
      draft.routeOrder = removeRoute(draft, 'set', id);
      editOps++;
      return true;
    },

    updateSetMeta(id, patch) {
      const set = draft.sets.find(s => s.id === id);
      if (!set) return { updated: false, bypassAutoDisabled: false };
      let bypassAutoDisabled = false;
      if (patch.name !== undefined) set.name = String(patch.name).trim() || set.name;
      if (patch.enabled !== undefined) set.enabled = Boolean(patch.enabled);
      if (patch.realIP !== undefined) set.realIP = Boolean(patch.realIP);
      if (patch.action !== undefined) {
        if (patch.action !== 'DIRECT' && set.bypassTUN) {
          set.bypassTUN = false;
          bypassAutoDisabled = true;
        }
        set.action = patch.action;
      }
      if (patch.bypassTUN !== undefined) {
        set.bypassTUN = set.action === 'DIRECT' ? Boolean(patch.bypassTUN) : false;
      }
      if (patch.resolvers !== undefined) {
        set.resolvers = [...new Set(patch.resolvers.map(v => String(v).trim()).filter(Boolean))];
      }
      editOps++;
      return { updated: true, bypassAutoDisabled };
    },

    addSetConditions(setId, conditions) {
      const set = draft.sets.find(s => s.id === setId);
      if (!set) return 0;
      let added = 0;
      for (const cond of conditions) {
        const bucket = cond.setBucket || cond.bucket;
        const val = cond.setValue ?? cond.value;
        if (!['domains', 'keywords', 'processes', 'cidrs'].includes(bucket) || !val) continue;
        set[bucket] ||= [];
        if (!set[bucket].some(v => v.toLowerCase() === val.toLowerCase())) {
          set[bucket].push(val);
          added++;
        }
      }
      if (added > 0) editOps++;
      return added;
    },

    removeSetCondition(setId, bucket, value) {
      const set = draft.sets.find(s => s.id === setId);
      if (!set || !Array.isArray(set[bucket])) return false;
      const before = set[bucket].length;
      if (!set[bucket].includes(value)) return false;
      pushUndo(`Удалено условие ${value}`);
      set[bucket] = set[bucket].filter(v => v !== value);
      if (set[bucket].length !== before) {
        editOps++;
        return true;
      }
      return false;
    },

    replaceSetCondition(setId, oldBucket, oldValue, nextCond) {
      const set = draft.sets.find(s => s.id === setId);
      if (!set || !Array.isArray(set[oldBucket])) return false;
      const idx = set[oldBucket].indexOf(oldValue);
      if (idx < 0) return false;
      const nextBucket = nextCond.setBucket || nextCond.bucket;
      const nextVal = nextCond.setValue ?? nextCond.value;
      if (!['domains', 'keywords', 'processes', 'cidrs'].includes(nextBucket) || !nextVal) return false;
      if (oldBucket === nextBucket) {
        set[oldBucket][idx] = nextVal;
        set[oldBucket] = [...new Set(set[oldBucket])];
      } else {
        set[oldBucket].splice(idx, 1);
        set[nextBucket] ||= [];
        if (!set[nextBucket].includes(nextVal)) set[nextBucket].push(nextVal);
      }
      editOps++;
      return true;
    },

    addSetResolver(setId, resolvers) {
      const set = draft.sets.find(s => s.id === setId);
      if (!set) return 0;
      set.resolvers ||= [];
      let added = 0;
      for (const r of resolvers) {
        const clean = String(r || '').trim();
        if (clean && !set.resolvers.includes(clean)) {
          set.resolvers.push(clean);
          added++;
        }
      }
      if (added > 0) editOps++;
      return added;
    },

    removeSetResolver(setId, resolver) {
      const set = draft.sets.find(s => s.id === setId);
      if (!set || !Array.isArray(set.resolvers)) return false;
      const before = set.resolvers.length;
      set.resolvers = set.resolvers.filter(v => v !== resolver);
      if (set.resolvers.length !== before) {
        editOps++;
        return true;
      }
      return false;
    },

    importSets(incoming) {
      const added = newRouteSets(draft.sets, incoming).map(sanitizeRouteSet);
      if (!added.length) return [];
      draft.sets = [...draft.sets, ...added];
      normalizeDraft();
      editOps++;
      return added;
    },

    undo() {
      const item = undoStack.pop();
      if (!item) return null;
      draft = item.snapshot;
      normalizeDraft();
      return item.label;
    },

    discard() {
      draft = structuredClone(baseSlice);
      editOps = 0;
      undoStack = [];
      externalConflict = null;
    },

    async apply(saveSnapshot) {
      if (applying) return { saved: false, busy: true };
      if (!isDirty()) return { saved: false, skipped: true };
      applying = true;
      try {
        const merged = structuredClone(baseConfig);
        merged.sets = draft.sets.map(sanitizeRouteSet);
        merged.rules = draft.rules.map(sanitizeRule);
        merged.routeOrder = normalizeRouteOrder({ ...merged, routeOrder: draft.routeOrder });
        merged.defaultAction = draft.defaultAction || 'DIRECT';
        const savedConfig = await saveSnapshot(merged);
        if (savedConfig) {
          resetFromConfig(savedConfig);
          return { saved: true, config: savedConfig };
        }
        return { saved: false };
      } finally {
        applying = false;
      }
    },
  };
}
