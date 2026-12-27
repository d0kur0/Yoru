import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRulesDraft } from './rules-draft.js';

function makeConfig() {
  return {
    revision: 3,
    servers: [{ id: 's1', name: 'AMS' }],
    selected: 's1',
    settings: { mode: 'rule', tun: true, autostart: false },
    dns: { servers: ['1.1.1.1'], policies: [] },
    sets: [
      {
        id: 'set-a',
        name: 'A',
        enabled: true,
        domains: ['comeback.pw'],
        keywords: [],
        processes: [],
        cidrs: ['10.20.0.0/16'],
        action: 'DIRECT',
        resolvers: ['10.20.0.53'],
        realIP: true,
        bypassTUN: true,
      },
    ],
    rules: [
      { id: 'r1', type: 'PROCESS-NAME', value: 'chrome.exe', action: 'PROXY', target: '', noResolve: false },
      { id: 'r2', type: 'DOMAIN', value: 'example.com', action: 'DIRECT', target: '', noResolve: false },
    ],
    routeOrder: [
      { kind: 'set', id: 'set-a' },
      { kind: 'rule', id: 'r1' },
      { kind: 'rule', id: 'r2' },
    ],
    defaultAction: 'DIRECT',
  };
}

test('10 move steps trigger 0 SaveConfig calls, apply triggers 1, discard triggers 0', async () => {
  const cfg = makeConfig();
  const draft = createRulesDraft(cfg);
  let saveCalls = 0;
  let lastSavedPayload = null;

  const fakeSave = async snapshot => {
    saveCalls++;
    lastSavedPayload = snapshot;
    return { ...snapshot, revision: snapshot.revision + 1 };
  };

  // 10 consecutive moves
  for (let i = 0; i < 5; i++) {
    draft.move('rule', 'r2', -1);
    draft.move('rule', 'r2', -1);
    draft.move('rule', 'r2', 1);
    draft.move('rule', 'r2', 1);
  }
  // Back to exact original order -> isDirty() must be false -> 0 saves!
  assert.equal(draft.isDirty(), false);
  const skipped = await draft.apply(fakeSave);
  assert.equal(skipped.skipped, true);
  assert.equal(saveCalls, 0);

  // Now move r2 to top + toggle set + change defaultAction
  draft.move('rule', 'r2', -1);
  draft.move('rule', 'r2', -1);
  draft.toggleSet('set-a');
  draft.setDefaultAction('PROXY');
  assert.equal(draft.isDirty(), true);
  assert.equal(saveCalls, 0);

  // Discard resets with 0 saves
  draft.discard();
  assert.equal(draft.isDirty(), false);
  assert.equal(saveCalls, 0);
  assert.equal(draft.draft.defaultAction, 'DIRECT');

  // Redo move and apply -> exactly 1 SaveConfig call
  draft.moveToEdge('rule', 'r2', 'top');
  assert.equal(saveCalls, 0);
  const res = await draft.apply(fakeSave);
  assert.equal(res.saved, true);
  assert.equal(saveCalls, 1);
  assert.equal(draft.isDirty(), false);
  assert.deepEqual(lastSavedPayload.routeOrder.map(r => r.id), ['r2', 'set-a', 'r1']);
});

test('saved sets and rules strictly match v1.8.1 config.json schema with zero extra fields', async () => {
  const cfg = makeConfig();
  const draft = createRulesDraft(cfg);

  draft.upsertSet({
    id: 'set-new',
    name: 'New Set',
    enabled: true,
    domains: ['a.example'],
    keywords: [],
    processes: [],
    cidrs: [],
    action: 'PROXY',
    resolvers: [],
    realIP: false,
    bypassTUN: true, // must be forced false for PROXY
    expanded: true,  // extra UI field -> must be stripped
    target: 's1',    // unsupported v1.8.1 field -> must be stripped
  }, 'top');

  draft.upsertRule({
    id: 'r-new',
    type: 'IP-CIDR',
    value: '10.0.0.1/32',
    action: 'PROXY',
    target: 's1',
    noResolve: true,
    extraField: 'nope',
  }, 'bottom');

  let saved = null;
  await draft.apply(async snap => { saved = snap; return { ...snap, revision: 4 }; });

  const expectedSetKeys = ['action', 'bypassTUN', 'cidrs', 'domains', 'enabled', 'id', 'keywords', 'name', 'processes', 'realIP', 'resolvers'];
  for (const s of saved.sets) {
    assert.deepEqual(Object.keys(s).sort(), expectedSetKeys);
  }
  const newSet = saved.sets.find(s => s.id === 'set-new');
  assert.equal(newSet.bypassTUN, false);
  assert.equal('target' in newSet, false);
  assert.equal('expanded' in newSet, false);

  const expectedRuleKeys = ['action', 'id', 'noResolve', 'target', 'type', 'value'];
  for (const r of saved.rules) {
    assert.deepEqual(Object.keys(r).sort(), expectedRuleKeys);
  }
});

test('changing set action away from DIRECT automatically disables bypassTUN', () => {
  const draft = createRulesDraft(makeConfig());
  const res = draft.updateSetMeta('set-a', { action: 'PROXY' });
  assert.equal(res.bypassAutoDisabled, true);
  assert.equal(draft.draft.sets[0].action, 'PROXY');
  assert.equal(draft.draft.sets[0].bypassTUN, false);
});

test('undo restores deleted condition and rule', () => {
  const draft = createRulesDraft(makeConfig());
  draft.removeSetCondition('set-a', 'domains', 'comeback.pw');
  assert.deepEqual(draft.draft.sets[0].domains, []);
  draft.undo();
  assert.deepEqual(draft.draft.sets[0].domains, ['comeback.pw']);
});

test('external sync preserves draft on unrelated changes and flags conflict on routing changes', () => {
  const cfg = makeConfig();
  const draft = createRulesDraft(cfg);
  draft.move('rule', 'r2', -1);

  // Unrelated setting change (autostart)
  const unrelated = structuredClone(cfg);
  unrelated.revision = 4;
  unrelated.settings.autostart = true;
  const r1 = draft.onExternalSync(unrelated);
  assert.equal(r1.action, 'preserved');
  assert.equal(draft.externalConflict, null);
  assert.equal(draft.isDirty(), true);

  // External routing change (defaultAction changed)
  const conflicting = structuredClone(unrelated);
  conflicting.revision = 5;
  conflicting.defaultAction = 'REJECT';
  const r2 = draft.onExternalSync(conflicting);
  assert.equal(r2.action, 'conflict');
  assert.ok(draft.externalConflict);
  // Draft order is NOT clobbered
  assert.deepEqual(draft.draft.routeOrder.map(r => r.id), ['set-a', 'r2', 'r1']);
});

test('failed apply retains draft so user can fix and retry', async () => {
  const draft = createRulesDraft(makeConfig());
  draft.move('rule', 'r2', -1);
  const res = await draft.apply(async () => null);
  assert.equal(res.saved, false);
  assert.equal(draft.isDirty(), true);
  assert.deepEqual(draft.draft.routeOrder.map(r => r.id), ['set-a', 'r2', 'r1']);
});
