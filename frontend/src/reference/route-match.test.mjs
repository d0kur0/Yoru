import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRoute, matchCIDR, matchDomainSuffix } from './route-match.js';

function baseConfig() {
  return {
    servers: [{ id: 'srv-nl', name: 'Amsterdam' }],
    selected: 'srv-nl',
    settings: { mode: 'rule', tun: true, routeExclusions: ['192.168.0.0/16'] },
    dns: { policies: [] },
    sets: [
      {
        id: 'direct-sites',
        name: 'Сайты напрямую',
        enabled: true,
        action: 'DIRECT',
        domains: ['comeback.pw', '+.company.example'],
        keywords: [],
        processes: [],
        cidrs: ['10.20.0.0/16'],
        resolvers: ['10.20.0.53'],
        realIP: true,
        bypassTUN: true,
      },
      {
        id: 'disabled-set',
        name: 'Выключенный набор',
        enabled: false,
        action: 'REJECT',
        domains: ['comeback.pw'],
        keywords: [],
        processes: [],
        cidrs: [],
        resolvers: [],
        realIP: false,
        bypassTUN: false,
      },
    ],
    rules: [
      { id: 'r-chrome', type: 'PROCESS-NAME', value: 'chrome.exe', action: 'PROXY', target: '', noResolve: false },
      { id: 'r-pinned', type: 'DOMAIN', value: 'pinned.example', action: 'PROXY', target: 'deleted-srv', noResolve: false },
    ],
    routeOrder: [
      { kind: 'set', id: 'disabled-set' },
      { kind: 'set', id: 'direct-sites' },
      { kind: 'rule', id: 'r-chrome' },
      { kind: 'rule', id: 'r-pinned' },
    ],
    defaultAction: 'DIRECT',
  };
}

test('exact domain above chrome.exe wins DIRECT and shadows chrome.exe; reversed order wins PROXY', () => {
  const cfg = baseConfig();
  const res1 = evaluateRoute(cfg, { host: 'comeback.pw', process: 'chrome.exe' });
  assert.equal(res1.winner.effectiveAction, 'DIRECT');
  assert.equal(res1.winner.setName, 'Сайты напрямую');
  assert.equal(res1.winner.value, 'comeback.pw');
  assert.equal(res1.shadowedHits.length, 1);
  assert.equal(res1.shadowedHits[0].value, 'chrome.exe');
  assert.deepEqual(res1.exceptionPosition, { before: { kind: 'set', id: 'direct-sites' } });

  // Reverse order: put chrome.exe above direct-sites
  cfg.routeOrder = [
    { kind: 'rule', id: 'r-chrome' },
    { kind: 'set', id: 'direct-sites' },
  ];
  const res2 = evaluateRoute(cfg, { host: 'comeback.pw', process: 'chrome.exe' });
  assert.equal(res2.winner.effectiveAction, 'PROXY');
  assert.equal(res2.winner.value, 'chrome.exe');
  assert.equal(res2.shadowedHits[0].setName, 'Сайты напрямую');
});

test('subdomain link136-x.comeback.pw does NOT match exact domain comeback.pw', () => {
  const cfg = baseConfig();
  const res = evaluateRoute(cfg, { host: 'link136-x.comeback.pw', process: 'elementclient.exe' });
  assert.equal(res.winner.isMatch, true);
  assert.equal(res.winner.effectiveAction, 'DIRECT');
  assert.equal(res.exceptionPosition, 'bottom');
});

test('suffix matches domain and subdomains at DNS boundary, not sibling domains', () => {
  assert.equal(matchDomainSuffix('+.company.example', 'company.example'), true);
  assert.equal(matchDomainSuffix('+.company.example', 'api.company.example'), true);
  assert.equal(matchDomainSuffix('+.company.example', 'notcompany.example'), false);
});

test('disabled set is skipped even when placed first', () => {
  const cfg = baseConfig();
  const res = evaluateRoute(cfg, { host: 'comeback.pw' });
  assert.equal(res.winner.ref.id, 'direct-sites');
  assert.equal(res.winner.effectiveAction, 'DIRECT');
});

test('deleted pinned server target evaluates to REJECT with missingTarget flag', () => {
  const cfg = baseConfig();
  const res = evaluateRoute(cfg, { host: 'pinned.example' });
  assert.equal(res.winner.action, 'PROXY');
  assert.equal(res.winner.effectiveAction, 'REJECT');
  assert.equal(res.winner.missingTarget, true);
});

test('global and direct mode report override while still simulating rule queue', () => {
  const cfg = baseConfig();
  cfg.settings.mode = 'global';
  const res = evaluateRoute(cfg, { host: 'comeback.pw' });
  assert.equal(res.modeOverride.mode, 'global');
  assert.equal(res.modeOverride.action, 'PROXY');
  assert.equal(res.winner.ref.id, 'direct-sites');

  cfg.settings.mode = 'direct';
  const res2 = evaluateRoute(cfg, { host: 'comeback.pw', process: 'chrome.exe' });
  assert.equal(res2.modeOverride.mode, 'direct');
  assert.equal(res2.modeOverride.action, 'DIRECT');
});

test('warns when earlier process or IP rule cannot be checked due to empty field', () => {
  const cfg = baseConfig();
  const res = evaluateRoute(cfg, { host: 'unknown.example' });
  assert.equal(res.winner.isMatch, true);
  assert.ok(res.missingFieldWarnings.some(w => w.field === 'process'));
  assert.ok(res.missingFieldWarnings.some(w => w.field === 'ip'));
});

test('CIDR matching supports IPv4, IPv6, TUN bypass and pendingTUN notice', () => {
  assert.equal(matchCIDR('10.20.0.0/16', '10.20.5.9'), true);
  assert.equal(matchCIDR('10.20.0.0/16', '10.21.0.1'), false);
  assert.equal(matchCIDR('fd00::/8', 'fd12:3456::1'), true);
  assert.equal(matchCIDR('fd00::/8', '2001:db8::1'), false);

  const cfg = baseConfig();
  const res = evaluateRoute(cfg, { ip: '10.20.0.53' }, { pendingTUN: true });
  assert.equal(res.winner.ref.id, 'direct-sites');
  assert.equal(res.tunBypass.matched, true);
  assert.equal(res.tunBypass.pendingTUN, true);
});
