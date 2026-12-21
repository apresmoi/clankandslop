import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateRootDeclaration } from './validate-org.mjs';

const source = readFileSync(new URL('../Spawnfile', import.meta.url), 'utf8');
const federation = '[clank-observer]';
const rooms = ['conference', 'assignment', 'filing', 'sensor', 'research', 'release'];

function rejects(before: string, after: string, reason: RegExp) {
  assert.ok(source.includes(before), `mutation target absent: ${before}`);
  const mutated = source.replace(before, after);
  assert.notEqual(mutated, source);
  assert.throws(() => validateRootDeclaration(mutated), reason);
}

test('the observer is the only declared peer', () => {
  assert.doesNotThrow(() => validateRootDeclaration(source));
  const runtimeMembers = source.split('members:\n')[1].split('external_participants:')[0];
  assert.ok(!runtimeMembers.includes('luna'));
});

test('editorial rooms reject any extra peer or remote writer', () => {
  for (const room of rooms) {
    const prefix = `id: ${room}, visibility: private, write_policy: members, federation: `;
    for (const value of ['none', 'all', '[clank-observer, clank-luna]', '[clank-luna]', '[rogue-peer]', '[clank-observer, clank-luna, rogue-peer]']) {
      rejects(`${prefix}${federation}`, `${prefix}${value}`, /federate only to the observer/);
    }
    const members = `${prefix}${federation}, members: [`;
    for (const remote of ['clank-luna:luna', 'clank-observer:watcher']) {
      rejects(members, `${members}${remote}, `, /unauthorized remote member/);
    }
  }
});

test('an extra or duplicate relay pairing fails', () => {
  const entry = '        - id: clank-observer';
  rejects(entry, [
    '        - id: rogue-peer',
    '          remote_network_id: rogue-peer',
    '          remote_network_name: Rogue Peer',
    '          token_secret: CLANK_MOLTNET_PAIR_ROGUE_TOKEN',
    '          relay: { url: "wss://rogue.invalid", room: rogue-room, token_secret: CLANK_MOLTNET_RELAY_ROGUE_TOKEN }',
    entry,
  ].join('\n'), /only the observer pairing/);
  rejects(entry, [entry, entry].join('\n'), /only the observer pairing/);
});

for (const [id, suffix, room] of [
  ['clank-observer', 'OBSERVER', 'VdoP-HC5isGQksHo5dYpnQ'],
]) {
  test(`${id} preserves pair-only credentials, its identity and relay coordinates`, () => {
    const token = `{ id: ${id}, secret: CLANK_MOLTNET_PAIR_${suffix}_TOKEN, scopes: [pair] }`;
    rejects(token, token.replace('[pair]', '[pair, admin]'), /pair-scoped, agent-free/);
    rejects(token, token.replace(' }', ', agents: [brass] }'), /pair-scoped, agent-free/);
    rejects(`          - ${token}\n`, '', /token declaration/);
    rejects(`remote_network_id: ${id}`, 'remote_network_id: clank-newsroom', /pairing identity invalid/);
    rejects(`room: ${room}`, 'room: some-other-room', /paired client coordinates/);
    rejects(`token_secret: CLANK_MOLTNET_RELAY_${suffix}_TOKEN`, 'token_secret: WRONG_RELAY_TOKEN', /paired client coordinates/);
    rejects(`token_secret: CLANK_MOLTNET_PAIR_${suffix}_TOKEN`, 'token: an-actual-secret-value', /secret references only|pairing identity/);
    const relay = `          relay: { url: "wss://moltnet-relay.alicenet.workers.dev", room: ${room}, token_secret: CLANK_MOLTNET_RELAY_${suffix}_TOKEN }`;
    rejects(relay, '          remote_base_url: https://peer.invalid', /inbound base url|inbound federation peer/);
  });
}

const machines = '- { id: machines, visibility: private, write_policy: members, federation: none, members: [ops] }';

test('operational errors stay local to ops', () => {
  for (const peer of ['[clank-observer]', '[clank-luna]', 'all', '[rogue-peer]']) {
    rejects(machines, machines.replace('federation: none', `federation: ${peer}`), /machines must stay local/);
  }
  for (const member of ['klaxon', 'brass', 'gatherer', 'research-sensor', 'clank-observer:watcher', 'clank-luna:luna']) {
    rejects(machines, machines.replace('[ops]', `[ops, ${member}]`), /only ops/);
  }
  rejects(machines, machines.replace('[ops]', '[clank-luna:luna]'), /only ops/);
  rejects(machines, machines.replace('visibility: private', 'visibility: public'), /room federation declarations invalid/);
  rejects(`      ${machines}\n`, '', /room federation declarations invalid/);
});

test('ops reports through its own write token and never the operator identity', () => {
  const token = '{ id: ops, secret: CLANK_MOLTNET_OPS_TOKEN, scopes: [attach, observe, write], agents: [ops] }';
  rejects(token, token.replace('agents: [ops]', 'agents: [brass]'), /operational error reporter token boundary invalid/);
  rejects(token, token.replace('[attach, observe, write]', '[admin, observe, write]'), /operational error reporter token boundary invalid/);
  rejects(token, token.replace('CLANK_MOLTNET_OPS_TOKEN', 'CLANK_MOLTNET_OPERATOR_TOKEN'), /operational error reporter token boundary invalid/);
  rejects('auth: { token_id: ops }', 'auth: { token_id: operator }', /operational error reporter participant invalid/);
});
