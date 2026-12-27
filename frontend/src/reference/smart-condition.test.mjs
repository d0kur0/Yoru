import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCondition,
  parseBatchInput,
  flattenSetConditions,
  isValidDnsResolver,
  findDnsConflicts,
} from './smart-condition.js';

test('distinguishes exact domain comeback.pw from subdomains +.comeback.pw', () => {
  const exact = detectCondition('comeback.pw');
  assert.equal(exact.error, '');
  assert.equal(exact.kind, 'domain');
  assert.equal(exact.ruleType, 'DOMAIN');
  assert.equal(exact.ruleValue, 'comeback.pw');
  assert.equal(exact.setBucket, 'domains');
  assert.equal(exact.setValue, 'comeback.pw');

  const sub = detectCondition('+.comeback.pw');
  assert.equal(sub.error, '');
  assert.equal(sub.kind, 'suffix');
  assert.equal(sub.ruleType, 'DOMAIN-SUFFIX');
  assert.equal(sub.ruleValue, 'comeback.pw');
  assert.equal(sub.setBucket, 'domains');
  assert.equal(sub.setValue, '+.comeback.pw');
});

test('suggests clean domain when full URL is pasted', () => {
  const res = detectCondition('https://comeback.pw/cats/136x/');
  assert.ok(res.error);
  assert.equal(res.urlSuggestion?.host, 'comeback.pw');
});

test('suggests +. prefix for *.domain wildcard mistake', () => {
  const res = detectCondition('*.comeback.pw');
  assert.ok(res.error);
  assert.equal(res.wildcardSuggestion, '+.comeback.pw');
});

test('parses IPv4 and IPv6 CIDRs and normalizes bare IPs to /32 and /128', () => {
  const net4 = detectCondition('10.20.0.0/16');
  assert.equal(net4.error, '');
  assert.equal(net4.ruleType, 'IP-CIDR');
  assert.equal(net4.setValue, '10.20.0.0/16');
  assert.equal(net4.normalized, false);

  const ip4 = detectCondition('10.20.0.53');
  assert.equal(ip4.error, '');
  assert.equal(ip4.ruleType, 'IP-CIDR');
  assert.equal(ip4.setValue, '10.20.0.53/32');
  assert.equal(ip4.normalized, true);

  const net6 = detectCondition('fd00::/8');
  assert.equal(net6.error, '');
  assert.equal(net6.ruleType, 'IP-CIDR6');
  assert.equal(net6.setValue, 'fd00::/8');

  const ip6 = detectCondition('2001:db8::1');
  assert.equal(ip6.error, '');
  assert.equal(ip6.ruleType, 'IP-CIDR6');
  assert.equal(ip6.setValue, '2001:db8::1/128');
  assert.equal(ip6.normalized, true);
});

test('detects process names, paths, and wildcards', () => {
  assert.equal(detectCondition('chrome.exe').ruleType, 'PROCESS-NAME');
  assert.equal(detectCondition('*chrome*').ruleType, 'PROCESS-NAME-WILDCARD');
  assert.equal(detectCondition('C:\\Games\\Client.exe').ruleType, 'PROCESS-PATH');
  assert.equal(detectCondition('/Applications/Google Chrome.app/*').ruleType, 'PROCESS-PATH-WILDCARD');
});

test('flags single bare word as ambiguous between keyword and process', () => {
  const word = detectCondition('ubisoft');
  assert.equal(word.error, '');
  assert.equal(word.ambiguous, true);
  assert.equal(word.kind, 'keyword');
  assert.deepEqual(word.alternatives.map(a => a.kind), ['keyword', 'process']);

  const asProc = detectCondition('launcher', { overrideType: 'PROCESS-NAME' });
  assert.equal(asProc.ambiguous, false);
  assert.equal(asProc.ruleType, 'PROCESS-NAME');
  assert.equal(asProc.setBucket, 'processes');
});

test('batch paste splits lines/commas/semicolons, deduplicates, and separates errors', () => {
  const existing = { domains: ['comeback.pw'], keywords: [], processes: ['chrome.exe'], cidrs: [] };
  const batch = parseBatchInput('comeback.pw, +.fkall.dev;\n10.20.0.53\nhttps://bad.example/path\nchrome.exe\n+.fkall.dev', existing);
  assert.deepEqual(batch.valid.map(i => i.setValue), ['+.fkall.dev', '10.20.0.53/32']);
  assert.equal(batch.duplicates.length, 3);
  assert.equal(batch.invalid.length, 1);
  assert.equal(batch.invalid[0].urlSuggestion?.host, 'bad.example');
});

test('flattenSetConditions matches sets.go expansion order', () => {
  const set = {
    domains: ['comeback.pw', '+.company.example'],
    keywords: ['ubisoft'],
    processes: ['chrome.exe', '*Client*'],
    cidrs: ['10.20.0.0/16', 'fd00::/8'],
  };
  const flat = flattenSetConditions(set);
  assert.deepEqual(flat.map(c => `${c.ruleType}:${c.value}`), [
    'DOMAIN:comeback.pw',
    'DOMAIN-SUFFIX:+.company.example',
    'DOMAIN-KEYWORD:ubisoft',
    'PROCESS-NAME:chrome.exe',
    'PROCESS-NAME-WILDCARD:*Client*',
    'IP-CIDR:10.20.0.0/16',
    'IP-CIDR6:fd00::/8',
  ]);
});

test('validates DNS resolvers and detects cross-set DNS conflicts', () => {
  assert.equal(isValidDnsResolver('10.20.0.53'), true);
  assert.equal(isValidDnsResolver('10.20.0.53#Ethernet 2'), true);
  assert.equal(isValidDnsResolver('https://1.1.1.1/dns-query'), true);
  assert.equal(isValidDnsResolver('not a dns'), false);

  const cfg = {
    dns: { policies: [{ domain: '+.corp.example', server: '10.0.0.53' }] },
    sets: [{ id: 's1', enabled: true, domains: ['+.a.example'], resolvers: ['1.1.1.1'] }],
  };
  const conflicts = findDnsConflicts(cfg, {
    id: 's2', enabled: true, domains: ['+.corp.example', '+.a.example'], resolvers: ['8.8.8.8'],
  });
  assert.deepEqual(conflicts.map(c => c.domain), ['+.corp.example', '+.a.example']);
});
