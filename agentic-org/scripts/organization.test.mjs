import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, readdirSync, rmSync, statSync, realpathSync, writeFileSync as writeFileSyncUnchecked } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkRuntime } from './check-runtime.mjs';
import { provision } from './provision.mjs';
import { agents, declaredMoltnetSecretRefs, orgRoot } from './lib.mjs';
import { CODEX_ACCOUNT_MODEL, GROK_BROKER, SUPPORTED_ENGINES } from './engine-policy.mjs';
import { PASSED_ARTICLES_MINIMUM } from '../../ops/edition-floor.mjs';
import { parseManifest } from './check-instruction-budget.mjs';
import { effectiveAgentManifest, readRootManifest } from './effective-mcp.mjs';
import { PUBLISHER_TOOLS, engineByAgent, researchCorpusReaders, validateAgentDeclaration, validateNoPublishingCredential, validatePublisherSurface, validateEditorialContracts, validateLifecycle, validateManifest, validateMessage, validateRootDeclaration, validateRuntimeBindings, validateSchedule, validateTree } from './validate-org.mjs';

// Synthetic newsroom inputs: one daily cycle of lifecycle messages, a corpus
// manifest, the release receipts and every persona's voice boundary.
const testdata = () => JSON.parse(readFileSync(new URL('./organization.testdata.json', import.meta.url), 'utf8'));
const messages = () => testdata().dailyCycle;
const receipts = () => testdata().lifecycleReceipts;
const readVestaDocs = () => readFileSync(resolve(import.meta.dirname, '../agents/vesta/AGENTS.md'), 'utf8');
const validate = (items) => { const prior = []; for (const item of items) { validateMessage(item, prior); prior.push(item); } };
const admittedEnv = (root) => {
  const env = { CLANK_PRIVATE_ROOT: root, CLANK_BROKER_READY: 'yes', CLANK_MOLTNET_READY: 'yes', CLANK_NETWORK_POLICY_READY: 'yes', CLANK_GIT_POLICY_READY: 'yes' };
  for (const secretRef of declaredMoltnetSecretRefs) env[secretRef] = 'opaque';
  for (const agent of ['WORLD_SCOUT','KLAXON','FRONTIER','CLOSURE','COGSWORTH','SPROCKETT','FOREMAN','GRAVES','TINKERTON','VESTA','BRASS','SPIKE','LEDGER','CASLON','MORGUE','PRESSMAN']) { for (const part of ['HOME','XDG','WORKSPACE']) { const path = join(root, agent, part); mkdirSync(path, { recursive: true }); env[`CLANK_${agent}_${part}`] = path; } env[`CLANK_${agent}_CLI_LOGIN`] = 'opaque'; }
  return env;
};

const beneath = (root, file) => {
  const rel = relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
const assertTemporaryPath = (file) => {
  const target = existsSync(file) ? realpathSync(file) : join(realpathSync(dirname(file)), relative(dirname(file), file));
  assert.ok(beneath(realpathSync(tmpdir()), target) && !beneath(realpathSync(orgRoot), target), 'test writes must stay in temporary directories outside the live org');
};
const writeFileSync = (file, ...args) => {
  assertTemporaryPath(file);
  return writeFileSyncUnchecked(file, ...args);
};
const orgFixtures = [];
test.after(() => { for (const root of orgFixtures) rmSync(root, { recursive: true, force: true }); });
const copiedOrg = () => {
  const root = mkdtempSync(join(tmpdir(), 'clank-org-'));
  orgFixtures.push(root);
  writeFileSync(join(root, 'Spawnfile'), readFileSync(join(orgRoot, 'Spawnfile')));
  mkdirSync(join(root, 'policies'));
  for (const name of readdirSync(join(orgRoot, 'policies'))) writeFileSync(join(root, 'policies', name), readFileSync(join(orgRoot, 'policies', name)));
  for (const name of agents) {
    mkdirSync(join(root, 'agents', name), { recursive: true });
    for (const file of ['Spawnfile', 'AGENTS.md', 'SOUL.md']) writeFileSync(join(root, 'agents', name, file), readFileSync(join(orgRoot, 'agents', name, file)));
  }
  return root;
};
const mutatedOrg = (agent, mutate) => {
  const root = copiedOrg();
  const file = join(root, 'agents', agent, 'Spawnfile');
  writeFileSync(file, mutate(readFileSync(file, 'utf8')));
  return root;
};

test('test writes reject live org paths before touching their bytes', () => {
  for (const file of ['policies/schedule.json', 'agents/klaxon/Spawnfile', 'agents/vesta/RUNBOOK.md']) {
    const target = join(orgRoot, file);
    const original = existsSync(target) ? readFileSync(target) : undefined;
    assert.throws(() => writeFileSync(target, 'must never be written'), /test writes must stay in temporary directories/u);
    if (original) assert.deepEqual(readFileSync(target), original);
    else assert.equal(existsSync(target), false);
  }
});

test('the daily cycle, corpus manifest, release receipts and voice boundaries satisfy the newsroom rules', () => {
  const data = testdata(), prior = [];
  for (const message of data.dailyCycle) { assert.doesNotThrow(() => validateMessage(message, prior), message.id); prior.push(message); }
  assert.doesNotThrow(() => validateManifest(data.corpusManifest));
  assert.doesNotThrow(() => validateLifecycle(data.lifecycleReceipts));
  for (const agent of agents) assert.ok(data.voiceBoundaries[agent]?.good && data.voiceBoundaries[agent]?.bad, `${agent} needs concrete good/bad voice examples`);
  assert.doesNotThrow(() => validateEditorialContracts(readVestaDocs(), readFileSync(resolve(import.meta.dirname, '../OPERATIONS.md'), 'utf8'), data.voiceBoundaries));
  assert.equal(data.dailyCycle.find((message) => message.id === 'spike-vesta-20260816')?.owner, 'spike', 'Spike must own the Vesta editorial spike');
});
test('corpus manifest mutations fail closed', () => {
  const manifest = testdata().corpusManifest;
  const unknown = structuredClone(manifest); unknown.artifacts[0].kind = 'rumour';
  assert.throws(() => validateManifest(unknown), /unknown private kind/u);
});
test('hostile envelope mutations reject for their intended reason', () => {
  const cases = [
    ['assigned recipient', 0, (m) => ({ ...m, recipient: 'nobody' }), /assignment recipient/],
    ['causal parent', 5, (m) => ({ ...m, causal_parent: 'assign-20260816' }), /parent transition/],
    ['edition', 5, (m) => ({ ...m, edition: '2026-08-17', release: '2026-08-17T16:00:00+02:00[Europe/Berlin]' }), /lifecycle identity/],
    ['release', 5, (m) => ({ ...m, release: '2026-08-16T16:19:00+02:00[Europe\/Berlin]' }), /release must/],
    ['correlation', 5, (m) => ({ ...m, correlation_id: 'wrong-correlation' }), /lifecycle correlation/],
    ['artifact lineage', 5, (m) => ({ ...m, derived_from: m.derived_from.slice(1) }), /causal artifact lineage/],
    ['revision', 7, (m) => ({ ...m, revision: 0 }), /refile must increment/],
    ['refile source', 7, (m) => ({ ...m, derived_from: m.derived_from.slice(0, 1) }), /refile requires filed artifact lineage/],
    ['article owner', 9, (m) => ({ ...m, article_owner: 'vesta' }), /article owner identity/],
    ['terminal state', 5, (m) => ({ ...m, terminal_state: 'OPEN' }), /terminal state/],
    ['unauthorized role', 8, (m) => ({ ...m, owner: 'cogsworth' }), /unauthorized PASS owner/]
  ];
  for (const [, index, mutate, reason] of cases) { const cycle = messages(); cycle[index] = mutate(cycle[index]); assert.throws(() => validate(cycle.slice(0, index + 1)), reason); }
});
test('native Brass checkpoints replace operator kickoff and polling', () => assert.doesNotThrow(validateSchedule));
test('all current policy files agree on 18:00 with historical receipts preserved',()=>{const runtime=JSON.parse(readFileSync(resolve(import.meta.dirname,'../policies/runtime.json'),'utf8'));const schedule=JSON.parse(readFileSync(resolve(import.meta.dirname,'../policies/schedule.json'),'utf8'));assert.equal(runtime.deadline,'18:00');assert.equal(schedule.deadline,runtime.deadline);assert.deepEqual(schedule.release_clock,[{before:'2026-09-08',deadline:'16:00'},{from:'2026-09-08',before:'2026-09-09',deadline:'22:00'},{from:'2026-09-09',deadline:'18:00'}]);const root=resolve(import.meta.dirname,'..');const visit=(directory)=>{for(const name of readdirSync(directory)){const file=join(directory,name);if(statSync(file).isDirectory())visit(file);else if(!name.endsWith('.test.mjs')&&!name.endsWith('.tar'))assert.doesNotMatch(readFileSync(file,'utf8'),/16:20/);}};visit(root);});
test('autonomy mutations fail closed', () => {
  const root = copiedOrg();
  assert.doesNotThrow(() => validateSchedule(root));
  const schedulePath = join(root, 'policies/schedule.json');
  const original = readFileSync(schedulePath, 'utf8');
  writeFileSync(schedulePath, original.replace('"operator_kickoff": false', '"operator_kickoff": true'));
  assert.throws(() => validateSchedule(root), /operator kickoff/u);
  writeFileSync(schedulePath, original);
  const klaxonPath = join(root, 'agents/klaxon/Spawnfile');
  const klaxon = readFileSync(klaxonPath, 'utf8');
  writeFileSync(klaxonPath, klaxon.replace('wake: all, allowed_wake_senders: [research-sensor]', 'wake: all'));
  assert.throws(() => validateSchedule(root), /Klaxon selective/u);
});
test('lifecycle release receipts reject duplicate publication and broken lineage', () => { const source=receipts(); assert.doesNotThrow(()=>validateLifecycle(source)); assert.throws(()=>validateLifecycle([...source,source.at(-1)]),/unique|cardinality/); const broken=structuredClone(source); broken.at(-1).causal_parent='missing'; assert.throws(()=>validateLifecycle(broken),/parent/); });
test('receipt shape adapter rejects extra and missing fields',()=>{const source=receipts();const extra=structuredClone(source);extra[0].unexpected=true;assert.throws(()=>validateLifecycle(extra),/shape/);const missing=structuredClone(source);delete missing[0].receipt_ref;assert.throws(()=>validateLifecycle(missing),/shape/);});
// The invariant is NOT "everyone is on Codex" — that is a roster, and it was
// encoded here as though it were a safety property, so moving the newsroom onto
// Grok broke eight tests that were only ever asserting the old roster. What has
// to hold is: every agent is assigned an engine that has a confinement contract,
// and its Spawnfile declares that engine and nothing else.
test('actual agent Spawnfile bytes select the assigned Daimon CLI engines', () => {
  assert.doesNotThrow(validateRuntimeBindings);
  assert.deepEqual(Object.keys(engineByAgent).sort(), [...agents].sort());
  for (const agent of agents) {
    assert.ok(SUPPORTED_ENGINES.includes(engineByAgent[agent]), `${agent} must be assigned an engine with a confinement contract`);
    assert.match(readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8'), new RegExp(`engine: ${engineByAgent[agent]}\\b`, 'u'), agent);
  }
  const root = mkdtempSync(join(tmpdir(), 'clank-runtime-bindings-'));
  writeFileSync(join(root, 'Spawnfile'), readFileSync(resolve(import.meta.dirname, '../Spawnfile'), 'utf8'));
  mkdirSync(join(root, 'agents', 'klaxon'), { recursive: true });
  const source = readFileSync(resolve(import.meta.dirname, '../agents/klaxon/Spawnfile'), 'utf8');
  const declared = `engine: ${engineByAgent.klaxon}`;
  // The Spawnfile moved off the assigned engine on its own, in both directions:
  // onto the deferred one, and onto the other supported one.
  for (const other of ['agy', ...SUPPORTED_ENGINES.filter((engine) => engine !== engineByAgent.klaxon)]) {
    writeFileSync(join(root, 'agents', 'klaxon', 'Spawnfile'), source.replace(declared, `engine: ${other}`));
    assert.throws(() => validateRuntimeBindings(root), /klaxon runtime engine declaration invalid/, other);
  }
  writeFileSync(join(root, 'agents', 'klaxon', 'Spawnfile'), source.replace('execution:', 'policy: { mode: strict, on_degrade: error }\nexecution:'));
  assert.throws(() => validateRuntimeBindings(root), /klaxon must not override Spawnfile policy/);
});
test('Daimon engine declarations preserve their real model-auth boundary', () => {
  // Per engine, against the contract in engine-policy.mjs, so this stays true
  // whichever engine an agent is on. The exhaustive per-field mutations live in
  // engine-policy.test.mjs; what is checked here is that the real declarations
  // satisfy their own engine and that the validator refuses a broken one.
  for (const agent of agents) {
    const bytes = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    assert.doesNotThrow(() => validateAgentDeclaration(agent, bytes));
    const primary = parseManifest(bytes).execution?.model?.primary;
    if (engineByAgent[agent] === 'codex') {
      assert.equal(primary.name, CODEX_ACCOUNT_MODEL, `${agent} must declare the supported Codex account model`);
      assert.doesNotMatch(bytes, /gpt-5\.4-mini/u, `${agent} must not declare the retired Codex account model`);
    } else {
      assert.equal(primary.provider, 'xai', agent);
      assert.equal(primary.auth?.method, 'grok', `${agent} must reach Grok through Daimon's broker, never an API key`);
      assert.ok(GROK_BROKER.models.includes(primary.name) && GROK_BROKER.efforts.includes(primary.reasoning_effort), `${agent} must pin a brokered model and effort`);
    }
  }
  const brass = readFileSync(resolve(import.meta.dirname, '../agents/brass/Spawnfile'), 'utf8');
  assert.throws(() => validateAgentDeclaration('brass', brass.replace('method: codex', 'method: api_key')), /Codex subscription intent invalid/u);
  assert.throws(() => validateAgentDeclaration('brass', brass.replace(`name: ${CODEX_ACCOUNT_MODEL}`, 'name: gpt-5.4-mini')), /Codex account model invalid/u);
  assert.throws(() => validateAgentDeclaration('brass', brass.replace('codex_policy: workspace-no-network', 'codex_policy: danger-full-access')), /codex_policy must be workspace-no-network/u);
  assert.throws(() => validateAgentDeclaration('brass', brass.replace(/reasoning_effort: \w+/u, 'reasoning_effort: high')), /Codex reasoning_effort invalid/u);
});
test('workspace resources enforce public modes and private corpus least privilege', () => {
  const scout = readFileSync(resolve(import.meta.dirname, '../agents/klaxon/Spawnfile'), 'utf8');
  assert.doesNotThrow(() => validateAgentDeclaration('klaxon', scout));
  assert.throws(() => validateAgentDeclaration('klaxon', scout.replace('  resources:', '  resources:\n    - { id: public-content, kind: volume, name: clank-klaxon-content, mount: ./content, mode: mutable, sharing: per_agent }')), /public content resource/);
  // The shared source bundle: Spawnfile-built, published content excluded, read-only.
  const root = readRootManifest();
  const sourceBundle = (manifest) => manifest.shared.workspace.resources.find((item) => item.id === 'newsroom-runtime');
  for (const [name, mutate] of [
    ['writable', (manifest) => { sourceBundle(manifest).mode = 'mutable'; }],
    ['hand-pinned archive', (manifest) => { Object.assign(sourceBundle(manifest), { source: '../newsroom-runtime.tar', sha256: `sha256:${'a'.repeat(64)}` }); delete sourceBundle(manifest).build; }],
    ['published content inside', (manifest) => { sourceBundle(manifest).build.files.exclude = sourceBundle(manifest).build.files.exclude.filter((item) => item !== 'content/editions'); }],
  ]) {
    const changed = structuredClone(root); mutate(changed);
    assert.throws(() => validateAgentDeclaration('klaxon', scout, changed), /newsroom runtime bundle/u, name);
  }
  const reporter = readFileSync(resolve(import.meta.dirname, '../agents/cogsworth/Spawnfile'), 'utf8');
  assert.throws(() => validateAgentDeclaration('cogsworth', reporter.replace('  docs: { system: AGENTS.md, soul: SOUL.md }', '  docs: { system: AGENTS.md, soul: SOUL.md }\n  resources:\n    - { id: private-corpus, kind: volume, name: clank-cogsworth-corpus, mount: ./private/corpus, mode: mutable, sharing: per_agent }')), /must not receive a private corpus/);
  const pressman = readFileSync(resolve(import.meta.dirname, '../agents/pressman/Spawnfile'), 'utf8');
  const staging = pressman.split('\n').find((line) => line.includes('{ id: public-content,'));
  assert.throws(() => validateAgentDeclaration('pressman', pressman.replace(staging, staging.replace('mode: mutable', 'mode: readonly'))), /public content resource/);
  assert.throws(() => validateAgentDeclaration('pressman', pressman.replace(staging, staging.replace('kind: volume', 'kind: git').replace('name: clank-release-staging, ', 'url: https://github.com/apresmoi/clankandslop.git, branch: staging, '))), /public content resource/);
});
test('all six reporter declarations reject broken validation identity, tools and entry point', () => {
  const root = readRootManifest();
  const validation = (manifest) => manifest.shared.environment.mcp_servers.find((item) => item.name === 'validation');
  for (const agent of ['cogsworth', 'sprockett', 'foreman', 'graves', 'tinkerton', 'vesta']) {
    const source = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    const server = source.split('\n').find((line) => line.includes('{ name: validation }'));
    assert.ok(server, `${agent} must select the validation server`);
    assert.doesNotThrow(() => validateAgentDeclaration(agent, source));
    for (const [name, changed] of [['missing server', source.replace(`${server}\n`, '')], ['duplicate server', source.replace(server, `${server}\n${server}`)]]) {
      assert.notEqual(changed, source, `${agent}: ${name} must mutate the actual declaration`);
      assert.throws(() => validateAgentDeclaration(agent, changed), /validation/u, `${agent}: ${name}`);
    }
    for (const [name, mutate] of [
      ['wrong transport', (server) => { server.transport = 'sse'; }],
      ['wrong entry point', (server) => { server.args = ['${workspace}/repos/newsroom/server.mjs']; }],
      ['another reporter identity', (server) => { server.env.CLANK_NEWSROOM_AGENT = 'spike'; }],
      ['another source root', (server) => { server.env.CLANK_PUBLIC_SOURCE_ROOT = '${workspace}/repos/newsroom-private'; }],
      ['write tool added', (server) => { server.tools = ['validate_article', 'file_article']; }],
    ]) {
      const changed = structuredClone(root); mutate(validation(changed));
      assert.throws(() => validateAgentDeclaration(agent, source, changed), /validation/u, `${agent}: ${name}`);
    }
    const doc = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/AGENTS.md`), 'utf8').replace(/\s+/gu, ' ');
    for (const phrase of ['ARTICLE_FORMAT.md', 'mcp_validation_validate_article', '{edition, article}', 'complete candidate', 'revalidate in the same wake', 'before any durable write', 'not proof of a source or quote', `"agents": ["${agent[0].toUpperCase()}${agent.slice(1)}"]`]) assert.ok(doc.includes(phrase), `${agent} needs ${phrase}`);
  }
});
test('only reporters may select the validation server', () => {
  const spike = readFileSync(resolve(import.meta.dirname, '../agents/spike/Spawnfile'), 'utf8');
  assert.throws(() => validateAgentDeclaration('spike', spike.replace('  mcp_servers:\n', '  mcp_servers:\n    - { name: validation }\n')), /must not receive the reporter validation surface/u);
});
test('Pressman implementation contains no network publisher, push, credential, or process execution path', () => { const source=readFileSync(resolve(import.meta.dirname,'newsroom.mjs'),'utf8'); assert.doesNotMatch(source,/child_process|execFile|spawn\(|fetch\(|https?:|git\s+push|credential|token/i); });
test('Ledger declares mounted source roots for desk filing from runtime MCP cwd', () => {
  const source = readFileSync(resolve(import.meta.dirname, '../agents/ledger/Spawnfile'), 'utf8');
  assert.doesNotThrow(() => validateAgentDeclaration('ledger', source));
  const publicRoot = 'CLANK_PUBLIC_SOURCE_ROOT: "${workspace}/repos/newsroom", ';
  const privateRoot = ', CLANK_PRIVATE_SOURCE_ROOT: "${workspace}/repos/newsroom-private"';
  for (const [name, changed] of [['missing public root', source.replace(publicRoot, '')], ['missing private root', source.replace(privateRoot, '')]]) {
    assert.notEqual(changed, source, name);
    assert.throws(() => validateAgentDeclaration('ledger', changed), /ledger newsroom .* source root invalid/u, name);
  }
});

// The research corpus is a host-populated volume now, so no image digest proves
// an agent can read it: the declaration IS the whole claim, and an undeclared
// mount means the tools that read it refuse every call. Removing the line must
// therefore fail validation rather than deploy an agent whose tools cannot run.
//
// The roster is READ from validate-org.mjs rather than restated here, because
// this test used to spell `caslon` into it and caslon reads nothing from the
// mount: compose_edition takes the corpus identity from the edition's own
// assignment records, deliberately, so a copied list is how a test ends up
// demanding a declaration that guarantees nothing.
test('the newsroom tools that read the research corpus declare its mount', () => {
  for (const agent of researchCorpusReaders) {
    const source = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    assert.doesNotThrow(() => validateAgentDeclaration(agent, source), agent);
    const line = 'CLANK_PRIVATE_SOURCE_ROOT: "${workspace}/repos/newsroom-private"';
    assert.ok(source.includes(line), `${agent} must declare the research corpus mount for its newsroom MCP server`);
    // The line sits in the agent's narrowing of the shared newsroom server, in
    // whichever shape that agent's override uses.
    const changed = [`env: { ${line} }, `, `, ${line}`, `${line}, `, `        ${line}\n`].reduce((text, form) => text === source ? source.replace(form, '') : text, source);
    assert.notEqual(changed, source, `${agent} declaration shape changed`);
    assert.throws(() => validateAgentDeclaration(agent, changed), /newsroom private source root invalid/u, agent);
  }
});

test('production roles declare exact newsroom tools and carry the folded editorial rules',()=>{const expected={klaxon:['qualify_signal'],brass:['record_assignment','amend_assignment','record_freshness_check'],cogsworth:['file_article','record_dissent','record_freshness_check'],sprockett:['file_article','record_dissent','record_freshness_check'],foreman:['file_article','record_dissent','record_freshness_check'],graves:['file_article','record_dissent','record_freshness_check'],tinkerton:['file_article','record_dissent','record_freshness_check'],vesta:['file_article','record_dissent','record_freshness_check'],spike:['review_article','file_desk'],ledger:['file_desk'],caslon:['file_desk','compose_edition'],pressman:['stage_release']};// Skill documents are gone: six reporters used to `cat` two or three
// identical SKILL.md files at the top of every wake. Their content now
// lives in the compiled AGENTS.md.
// No agent declares a skill; ownership and source truth remain in the prefix.
const foldedIntoAgentsMd=['a reporter alone revises its article','never fabricate provenance'];for(const[agent,tools]of Object.entries(expected)){const source=readFileSync(resolve(import.meta.dirname,`../agents/${agent}/Spawnfile`),'utf8');assert.match(source,/environment:\n  mcp_servers:/u);const newsroom=effectiveAgentManifest(agent,source).environment.mcp_servers.find(item=>item.name==='newsroom');assert.equal(newsroom?.transport,'stdio',agent);assert.equal(newsroom?.command,'/usr/local/bin/node',agent);assert.deepEqual(newsroom?.tools,tools,agent);for(const tool of tools)assert.match(source,new RegExp(`tools: \\[[^\\]]*${tool}`,'u'));assert.doesNotMatch(source,/^  skills:/mu,`${agent} must not declare a skill document`);assert.doesNotMatch(source,/SKILL\.md/u);const doc=readFileSync(resolve(import.meta.dirname,`../agents/${agent}/AGENTS.md`),'utf8').replace(/\s+/gu,' ').toLowerCase();if(['cogsworth','sprockett','foreman','graves','tinkerton','vesta'].includes(agent))for(const phrase of foldedIntoAgentsMd)assert.ok(doc.includes(phrase),`${agent} AGENTS.md lost the folded skill rule: ${phrase}`);assert.doesNotMatch(source,/clankandslop-private|deep-research|ChatGPT|Grok\.com/u);}});
// The composition floor is DERIVED here, never spelled. This test asserted the
// literal 'at least five articles' and so went red the moment 10ddd3e correctly
// lowered the floor to four everywhere it is enforced -- the one check meant to
// keep TEAM.md honest instead pinned the number TEAM.md had just stopped saying,
// and failed a document that was right. Same defect as #188's literal 5 in two
// enforcement sites, in a test's clothes: a test that restates the number it
// guards cannot notice that number moving, only break when it moves correctly.
const NUMBER_WORDS = Object.freeze({ 1: 'one', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven' });
const spelled = (value) => NUMBER_WORDS[value] ?? String(value);
test('production instructions describe natural-language handoffs, mechanical staging and external publication', () => {
  const team = readFileSync(resolve(import.meta.dirname, '../TEAM.md'), 'utf8');
  for (const phrase of ['natural-language', `at least ${spelled(PASSED_ARTICLES_MINIMUM)} article`, 'never pushes Git', 'host job holds the deploy key', 'A prompt prohibition is not network isolation', 'No agent opens a page or approves an image'])
    assert.ok(team.includes(phrase), `missing workflow rule: ${phrase}`);
  assert.doesNotMatch(team, /by path — never search for them/u);
});
test('production declarations build their bundles from public inputs and pin nothing by hand',()=>{for(const agent of agents){const source=readFileSync(resolve(import.meta.dirname,`../agents/${agent}/Spawnfile`),'utf8');assert.doesNotMatch(source,/sha256: sha256:|kind: git|github\.com\/apresmoi\/clankandslop|branch: staging|clankandslop-private/u,agent);for(const match of source.matchAll(/source: (\S+?),/gu))assert.equal(match[1],'../../etopo-relief.tar',`${agent} may only consume the prebuilt public relief grid`);}const pressman=effectiveAgentManifest('pressman',readFileSync(resolve(import.meta.dirname,'../agents/pressman/Spawnfile'),'utf8'));const deps=pressman.workspace.resources.find(item=>item.id==='website-deps'),assets=pressman.workspace.resources.find(item=>item.id==='public-assets');assert.match(deps.build.generated.image,/^node:24-bookworm-slim@sha256:[a-f0-9]{64}$/u,'the dependency install runs in a digest-pinned image');assert.ok(deps.build.generated.command.includes(deps.build.generated.image),'the provenance names the image the install ran in');assert.equal(deps.mount,'./deps');assert.equal(assets.build.files.root,'../../../website/public/og');assert.equal(assets.mount,'./assets/website/public/og');const env=pressman.environment.mcp_servers.find(item=>item.name==='newsroom').env;assert.match(env.CLANK_WEBSITE_DEPS_ROOTS,/\/deps$/u);assert.match(env.CLANK_PUBLIC_ASSET_ROOTS,/\/assets$/u);});
// The private research archive used to be the one bundle whose digest changed on
// its own cadence -- a daily repin -- and the one nothing asserted, so the
// Spawnfiles kept a digest the descriptor no longer named. It is not a bundle at
// all now: the corpus is the host-populated `clank-newsroom-corpus` volume
// declared in agentic-org/Spawnfile, so there is no digest to keep fresh and no
// per-agent pin to go stale. What replaced this check is the volume's own
// identity record and the call-time corpus refusals in scripts/corpus-contract.mjs.
test('no declaration pins the research corpus as a bundle any more',()=>{for(const agent of agents){const source=readFileSync(resolve(import.meta.dirname,`../agents/${agent}/Spawnfile`),'utf8');assert.doesNotMatch(source,/newsroom-private\.tar/u,`${agent} still pins the corpus as an image bundle`);}const root=readFileSync(resolve(import.meta.dirname,'../Spawnfile'),'utf8');assert.match(root,/kind: volume\n\s+name: clank-newsroom-corpus/u,'the corpus must be declared once, team-shared, on the root');});
test('receipt references reject hostile path components',()=>{const source=receipts();for(const ref of ['state/edition/receipts/has space','state/edition/receipts/Upper','state/edition/receipts/back\\slash','state/edition/receipts/é','state/edition/receipts/../bad','state/edition/receipts//bad','state/edition/receipts/bad/','state/edition/receipts/./bad']){const changed=structuredClone(source);changed[1].receipt_ref=ref;assert.throws(()=>validateLifecycle(changed),/reference/,ref);}const accepted=structuredClone(source);accepted[1].receipt_ref='state/edition/receipts/lower-case_1.0/file.json';assert.doesNotThrow(()=>validateLifecycle(accepted));});
test('Vesta and DATA boundary mutations fail closed',()=>{const vesta=readFileSync(resolve(import.meta.dirname,'../agents/vesta/AGENTS.md'),'utf8');const data=readFileSync(resolve(import.meta.dirname,'../OPERATIONS.md'),'utf8');const voices=testdata().voiceBoundaries;assert.doesNotThrow(()=>validateEditorialContracts(vesta,data,voices));for(const phrase of ['ordinary Record','boring null','observable falsifier','hidden hands','default-spike'])assert.throws(()=>validateEditorialContracts(vesta.replaceAll(phrase,'removed'),data,voices),/Vesta constraint/);assert.throws(()=>validateEditorialContracts(vesta,data.replace('public content: read-only','public content: mutable'),voices),/DATA boundary/);const forged=structuredClone(voices);forged.vesta.bad='A fine pattern.';assert.throws(()=>validateEditorialContracts(vesta,data,forged),/Vesta voice/);});
test('root declaration keeps Moltnet durable, authenticated, direct and secret-backed', () => {
  const root = readFileSync(resolve(import.meta.dirname, '../Spawnfile'), 'utf8');
  assert.doesNotThrow(() => validateRootDeclaration(root));
  assert.throws(() => validateRootDeclaration(root.replace('        mode: bearer', '        mode: none')), /bearer admission/);
  assert.throws(() => validateRootDeclaration(root.replace('        kind: sqlite', '        kind: memory')), /durable store/);
  assert.throws(() => validateRootDeclaration(root.replace('secret: CLANK_MOLTNET_OPERATOR_TOKEN', 'value: hardcoded-relay-token')), /token reference|token declaration/);
  assert.throws(() => validateRootDeclaration(root.replace('scopes: [attach, observe, write]', 'scopes: [attach, write]')), /Moltnet token boundary/);
  assert.throws(() => validateRootDeclaration(root.replace('scopes: [observe]', 'scopes: [observe, write]')), /observe-only console token/);
  assert.throws(() => validateRootDeclaration(root.replace('secret: CLANK_MOLTNET_RESEARCH_SENSOR_TOKEN', 'secret: CLANK_MOLTNET_GATHERER_TOKEN')), /research sensor token boundary/);
  assert.throws(() => validateRootDeclaration(root.replace('federation: [clank-observer, clank-luna]', 'federation: [legacy-peer]')), /federate only to the observer and Luna pairings/);
  assert.throws(() => validateRootDeclaration(root.replace(', research-sensor, klaxon', ', klaxon')), /research sensor local identity/);
  assert.throws(() => validateRootDeclaration(root.replace('members: [clank-luna:luna, gatherer, klaxon', 'members: [clank-luna:luna, klaxon')), /assignment kickoff participant/);
});
test('runtime and provision fail closed', () => { assert.equal(checkRuntime({}).ok, false); assert.throws(() => provision({ edition: '2026-08-16', privateRoot: '/tmp/nope', env: {} }), /runtime admission denied/); });
test('runtime rejects a repository private root and shared isolation paths', () => { const bad = { CLANK_PRIVATE_ROOT: process.cwd(), CLANK_WORLD_SCOUT_HOME: process.cwd(), CLANK_KLAXON_HOME: process.cwd() }; assert.match(checkRuntime(bad).missing.join(','), /private-root|not-isolated/); });
test('runtime rejects a private root equal to the repository root', () => { const root = mkdtempSync(join(tmpdir(), 'clank-runtime-')); const env = admittedEnv(root); env.CLANK_PRIVATE_ROOT = resolve(import.meta.dirname, '../..'); assert.deepEqual(checkRuntime(env).missing, ['private-root']); });
test('runtime requires Moltnet readiness and declaration-derived secret references', () => { const root = mkdtempSync(join(tmpdir(), 'clank-runtime-')); const env = admittedEnv(root); delete env.CLANK_MOLTNET_READY; delete env.CLANK_MOLTNET_CONSOLE_TOKEN; delete env.CLANK_MOLTNET_RESEARCH_SENSOR_TOKEN; assert.deepEqual(checkRuntime(env).missing, ['moltnet', 'moltnet-secret:CLANK_MOLTNET_CONSOLE_TOKEN', 'moltnet-secret:CLANK_MOLTNET_RESEARCH_SENSOR_TOKEN']); });
test('provision is dry by default', () => { const root = mkdtempSync(join(tmpdir(), 'clank-private-')); const env = admittedEnv(root); const result = provision({ edition: '2026-08-16', privateRoot: root, env }); assert.equal(result.dryRun, true); assert.equal(existsSync(join(root, '2026-08-16')), false); });

test('no agent declares a publishing credential, the publisher included', () => {
  const pressman = readFileSync(resolve(import.meta.dirname, '../agents/pressman/Spawnfile'), 'utf8');
  assert.doesNotThrow(() => validatePublisherSurface(pressman));
  assert.deepEqual([...PUBLISHER_TOOLS], ['stage_release']);
  assert.doesNotThrow(validateRuntimeBindings);
  // Each way the key could creep back into a container has to fail on its own.
  const creep = [
    ['a push tool', 'tools: [stage_release]', 'tools: [stage_release, push_edition]'],
    ['a secret reference', 'workspace:\n', '  secrets:\n    - { name: CLANK_DEPLOY_KEY_PUBLIC, required: true }\nworkspace:\n'],
    ['a key mount', '  resources:\n', '  resources:\n    - { id: deploy-keys, kind: volume, name: clank-pressman-deploy-keys, mount: ./secrets/ssh, mode: readonly, sharing: per_agent }\n'],
    ['the push binaries', 'workspace:\n', '  packages:\n    - { id: git, manager: apt, name: git }\nworkspace:\n'],
    ['key material', 'workspace:\n', '  # -----BEGIN OPENSSH PRIVATE KEY-----\nworkspace:\n'],
    ['an ssh identity path', 'workspace:\n', '  # IdentityFile /keys/id_ed25519\nworkspace:\n'],
    ['the host-side publisher itself', 'tools: [stage_release]', 'tools: [stage_release]\n      # runs scripts/publish-edition-branch.mjs']
  ];
  for (const [label, from, to] of creep) {
    assert.notEqual(pressman.indexOf(from), -1, label);
    assert.throws(() => validatePublisherSurface(pressman.replace(from, to)), /release tools|stay on the host/u, label);
  }
});

test('the deploy key and every ref restriction live outside every container', () => {
  // The host-side job must be unreachable from a compiled workspace: no agent
  // names it, and no agent declares anything a push would need.
  for (const agent of agents) {
    const source = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    assert.doesNotThrow(() => validateNoPublishingCredential(agent, source), agent);
  }
  const publisher = readFileSync(resolve(import.meta.dirname, 'publish-edition-branch.mjs'), 'utf8');
  assert.match(publisher, /THIS RUNS ON THE HOST, OUTSIDE EVERY CONTAINER/u);
  // The MCP surface is the other half: the server can only ever expose
  // stage_release to pressman, whatever else exists in the tree.
  const mcp = readFileSync(resolve(import.meta.dirname, 'production-newsroom-mcp.mjs'), 'utf8');
  assert.match(mcp, /pressman:\['stage_release'\]/u);
  assert.doesNotMatch(mcp, /push_edition|publish-edition-branch/u);
  const production = readFileSync(resolve(import.meta.dirname, 'production-newsroom.mjs'), 'utf8');
  assert.doesNotMatch(production, /push_edition|publish-edition-branch|DEPLOY_KEY|GIT_SSH_COMMAND/u);
  assert.throws(() => validateRuntimeBindings(mutatedOrg('ledger', (source) => source.replace('tools: [file_desk]', 'tools: [file_desk, push_edition]'))), /ledger runtime tools invalid: newsroom entry point or exact role tools are invalid/u);
});

test('every scheduled checkpoint owner carries a schedule that actually fires', () => {
  assert.doesNotThrow(validateSchedule);
  const owners = JSON.parse(readFileSync(resolve(import.meta.dirname, '../policies/schedule.json'), 'utf8')).spawnfile_schedule.owners;
  // Both publishing desks described a daily slot in prose and had no schedule
  // wiring at all, so neither had ever run on its own. This is the check: that
  // each one carries a real cron wired identically in policy and in its own
  // Spawnfile. The literal times are an operational choice that moves with the
  // edition (see policies/schedule.json), so they are read from policy rather
  // than frozen here -- pinning them made this test fail on every reschedule
  // while proving nothing about the wiring it exists to protect.
  for (const agent of ['ledger', 'pressman']) {
    const cron = owners[agent];
    assert.match(cron ?? '', /^\d+ \d+ \* \* \*$/u, agent);
    const source = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    assert.ok(source.startsWith(`schedule:\n  kind: cron\n  cron: "${cron}"\n  timezone: Europe/Berlin\n  jitter_seconds: 900\n  prompt: `, source.indexOf('schedule:\n')) && /^schedule:$/mu.test(source), agent);
  }
});

test('removing either publishing desk schedule fails closed', () => {
  const root = copiedOrg();
  assert.doesNotThrow(() => validateSchedule(root));
  const schedulePath = join(root, 'policies/schedule.json');
  const original = readFileSync(schedulePath, 'utf8');
  for (const agent of ['ledger', 'pressman']) {
    const agentPath = join(root, 'agents', agent, 'Spawnfile');
    const source = readFileSync(agentPath, 'utf8');
    const start = source.indexOf('schedule:\n'), end = source.indexOf('\nsurfaces:\n') + 1;
    writeFileSync(agentPath, source.slice(0, start) + source.slice(end));
    try { assert.throws(() => validateSchedule(root), /schedule authority invalid/u, agent); } finally { writeFileSync(agentPath, source); }
    // And the reverse: dropping it from the roster while the Spawnfile keeps it.
    writeFileSync(schedulePath, original.replace(new RegExp(`\\s*"${agent}": "[^"]+",?`, 'u'), '').replace(',\n    }', '\n    }'));
    try { assert.throws(() => validateSchedule(root), new RegExp(`${agent} checkpoint clock disagrees with native cron`, 'u'), agent); } finally { writeFileSync(schedulePath, original); }
  }
});

test('shared Git package is required by accepted revision history', () => {
  const source = readFileSync(resolve(import.meta.dirname, '../Spawnfile'), 'utf8');
  assert.doesNotThrow(() => validateRootDeclaration(source));
  assert.throws(() => validateRootDeclaration(source.replace('name: git }', 'name: missing-git }')), /shared Git package/);
});


test('each newsroom role declares bounded attention and removing it fails admission', () => {
  for (const agent of agents) {
    const source = readFileSync(resolve(import.meta.dirname, `../agents/${agent}/Spawnfile`), 'utf8');
    assert.doesNotThrow(() => validateAgentDeclaration(agent, source));
    const removed = source.replace(/    attention:\n(?:      [^\n]+\n)+/u, '');
    assert.notEqual(removed, source);
    assert.throws(() => validateAgentDeclaration(agent, removed), /explicit bounded attention declaration required/u);
    assert.throws(() => validateAgentDeclaration(agent, source.replace('max_batch_messages: 8', 'max_batch_messages: 0')), /explicit bounded attention declaration required/u);
  }
});

// --- an org that cannot compile must not be able to merge -------------------
// 2026-09-22: `operator` was added to room:release's member list so a host-side
// alarm bridge could post there. It compiled in nobody's head and in no test:
// `operator` is declared with `scopes: [admin, observe, write]` and NO
// `agents:` binding, so it is a client token, not something that can join a
// room. The compiler refuses the manifest outright —
//
//   Invalid Spawnfile manifest: network clank-newsroom room release
//   references unknown member operator
//
// — and the tree went green through CI and merged anyway, because every check
// here read the Spawnfile as text and none of them resolved a reference. The
// bridge never needed it: the successful live post at 09:43Z ran against the
// 09:02Z image, which predates the change, so a client token with `admin`
// scope already reaches the room.
//
// A real `spawnfile compile` needs Docker and a pinned runtime image, so it is
// out of reach in CI. The reference itself is not, and that is what broke.
export function roomMemberFindings(source) {
  const bound = new Set([...source.matchAll(/- \{ id: ([a-z-]+), secret: [A-Z_]+, scopes: \[[^\]]*\], agents: \[([a-z-]+)\] \}/gu)].map((match) => match[1]));
  const declared = new Set([...source.matchAll(/- \{ id: ([a-z-]+), secret: [A-Z_]+, scopes: \[[^\]]*\][^}]*\}/gu)].map((match) => match[1]));
  const findings = [];
  for (const room of source.matchAll(/- \{ id: ([a-z-]+), visibility: private, write_policy: members, federation: [^,]+(?:, )?[^,]*, members: \[([^\]]+)\] \}/gu)) {
    const [, id, members] = room;
    for (const member of members.split(',').map((item) => item.trim())) {
      if (member.includes(':')) continue; // a remote pairing, checked by validate-org
      if (bound.has(member)) continue;
      findings.push(declared.has(member)
        ? `room ${id} lists ${member}, which is declared but binds no agent — the compiler reads it as a client token, not a member`
        : `room ${id} references unknown member ${member}`);
    }
  }
  return findings;
}

test('every room member resolves to an agent-bound network member', () => {
  const source = readFileSync(resolve(import.meta.dirname, '..', 'Spawnfile'), 'utf8');
  assert.deepEqual(roomMemberFindings(source), []);

  // The exact shape that shipped: a client token in a room's member list.
  assert.deepEqual(
    roomMemberFindings(source.replace('caslon, pressman]', 'caslon, pressman, operator]')),
    ['room release lists operator, which is declared but binds no agent — the compiler reads it as a client token, not a member']
  );
  // And an id that is not declared at all.
  assert.deepEqual(
    roomMemberFindings(source.replace('caslon, pressman]', 'caslon, pressman, nobody]')),
    ['room release references unknown member nobody']
  );
});

// The published editions are DATA on a daily cadence: the host lands them in the
// `clank-newsroom-content` volume and no archive the image is built from may carry
// them, or every edition becomes a repin, a moved `main` and a nightly rebuild.
test('the published editions are a team fed volume, never part of the image archive', async () => {
  const { CONTENT_FEED_PATHS: paths } = await import('./public-content.mjs');
  assert.ok(paths.includes('content/log'));
  const release = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/release-image.yml'), 'utf8');
  for (const dir of paths) {
    assert.equal(release.split(`- "${dir}/**"`).length - 1, 2, `release checks must ignore ${dir} for both events`);
    assert.ok(release.includes(`':!${dir}'`), `image verification must exclude ${dir}`);
  }
  const resources = readRootManifest().shared.workspace.resources;
  const source = resources.find((item) => item.id === 'newsroom-runtime');
  for (const path of paths) assert.ok(source.build.files.exclude.includes(path), `${path} must stay out of the newsroom-runtime bundle`);
  assert.ok(!source.build.files.exclude.includes('content'), 'the topic view and roster are not day-varying and stay in the image');
  const volume = resources.find((item) => item.id === 'public-content-volume');
  assert.deepEqual(volume.feed.git.paths, paths, 'the content feed lands exactly the paths the image leaves out');
  assert.equal(volume.feed.git.repo, '..');
  assert.deepEqual(volume.feed.validate, ['node', 'scripts/content-validate.mjs']);
  assert.ok(volume.feed.keep >= 3);
  const root = readFileSync(resolve(import.meta.dirname, '../Spawnfile'), 'utf8');
  assert.match(root, /- id: public-content-volume\n\s+kind: volume\n\s+name: clank-newsroom-content\n\s+mount: \.\/repos\/newsroom-content\n\s+mode: mutable\n\s+sharing: team/u);
});


// The research corpus is the private repo's edition/<today> branch, validated by
// the corpus contract and frozen at the noon cutoff -- the rules the retired host
// refresher enforced. The private tools carry only public additions (the site's
// fonts, the bundle builders) and install the art server's dependencies in a
// digest-pinned image on the runtime's platform.
test('the corpus and private-tools feeds keep the newsroom rules and add nothing private to the image', () => {
  const resources = readRootManifest().shared.workspace.resources;
  const corpus = resources.find((item) => item.id === 'research-corpus');
  assert.equal(corpus.feed.git.repo, '../clankandslop-private');
  assert.deepEqual(corpus.feed.git.ref, { template: 'origin/edition/${date:Europe/Berlin}' }, 'no fallback: a missing branch waits before the cutoff and refuses after it');
  assert.deepEqual(corpus.feed.git.paths, ['${date:Europe/Berlin}'], 'the feed selects only the edition folder: the served tree carries no private code and no other date');
  assert.deepEqual(corpus.feed.freeze, { after: '12:00', timezone: 'Europe/Berlin' });
  assert.deepEqual(corpus.feed.validate, ['node', 'scripts/corpus-contract.mjs']);
  assert.ok(corpus.feed.keep >= 3);
  const tools = resources.find((item) => item.id === 'newsroom-private-tools');
  assert.match(tools.feed.prepare.image, /^node:24-bookworm-slim@sha256:[a-f0-9]{64}$/u);
  assert.equal(tools.feed.prepare.platform, 'linux/amd64');
  assert.deepEqual(tools.feed.include.map((entry) => entry.from), ['../website/public/fonts', 'bundles'], 'only public directories are staged into the private tree');
  assert.deepEqual(tools.feed.prepare.command, ['node', '.feed/bundles/private-tools-prepare.mjs']);
  // The image's bundles never reach into the private checkout.
  for (const resource of resources.filter((item) => item.kind === 'bundle')) assert.doesNotMatch(JSON.stringify(resource), /clankandslop-private/u, resource.id);
});

// One prompt per agent: a task file beside AGENTS.md is how procedure drifts
// out of the compiled instructions, so the tree refuses one.
test('an agent folder with a RUNBOOK.md fails validation', () => {
  const root = copiedOrg();
  assert.doesNotThrow(() => validateTree(root));
  const stray = join(root, 'agents/vesta/RUNBOOK.md');
  writeFileSync(stray, '# stray\n');
  assert.throws(() => validateTree(root), /vesta has a RUNBOOK.md/u);
});
