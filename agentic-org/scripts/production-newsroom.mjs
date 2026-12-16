import { createHash, randomUUID } from 'node:crypto';
import { chmod, cp, link, lstat, mkdir, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { articleSealed, authenticatedReceiptTree, validateCompositionArtifact } from './composition-contract.mjs';import { assertCandidateValidates } from './compose-validate.mjs';
import { CORPUS_IDENTITY_FILE, corpusIdentityFindings, corpusIdentityFromFeed, corpusLinkFindings, corpusRoot, verifyCorpusFreshness, verifyCorpusTree } from './corpus-contract.mjs';
import { LATE_ADDITION_CUTOFF, PASSED_ARTICLES_MINIMUM, compositionCoverage, composeGateLine, composeGateStatus, composeMoment, hasNamedDissent, isDatedForecast, isPastEdition, lateAdditionOpen } from './compose-gate.mjs';import { FRONT_VISUALS_MAXIMUM, frontVisualsMinimum } from '../../ops/edition-floor.mjs';
import { CITATION_GATE_NAMES, advisoryFilingWarnings, armedHardLintNames, describeLintFlag, hardLintFlags, knownTopicSlugs, lintFiling, writeEditionIndex } from './edition-index.mjs';
import { deskDocumentFindings, deskNamesFor, editionPartCount } from '../../ops/desk-contract.mjs';
import { articleFormatFindings } from '../../ops/article-format.mjs';
import { withDeskSection } from './desk-sections.mjs';import { assertKeepsVerifiedFacts } from './revision-facts.mjs';
import { proseLeakFindings } from '../../ops/prose-leaks.mjs';
import { glyphSelectionFindings } from '../../ops/glyph-format.mjs';
import { archiveIndex } from '../../ops/lay-page.mjs';import { assertCarriedRows, assertCorrectionTargets, openDueCalls } from '../../ops/ledger-archive.mjs';import { authenticateWorldDeskFiling, staleWorldDesk } from './worlddesk-filing.mjs';
import { saveSignalDisposition, signalKey } from './signal-disposition.mjs';
import { reviewNoticeInstruction } from './review-handoff.mjs';import { clockOf, freshnessStatus, recordFreshnessCheck, updateFor } from './freshness.mjs';import { escalationRoom } from './agent-rooms.mjs';import { assertLedgerDeskOpen, ledgerFilingNext } from './ledger-research.mjs';import { LINEUP_DESKS, amendRecord, assertAmendment, assertLineup } from './assignment-lineup.mjs';
import { publicEditionsRoot, stagePublicSource as stagePublicContent } from './public-content.mjs';

const date=/^\d{4}-\d{2}-\d{2}$/;const component=/^[a-z0-9][a-z0-9-]{0,127}$/;const desks=new Set(LINEUP_DESKS);
const sha=value=>`sha256:${createHash('sha256').update(value).digest('hex')}`;const object=value=>{if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('object required');return value;};
const exact=(value,required,optional=[])=>{object(value);const keys=Object.keys(value);const missing=required.filter(key=>!(key in value)),unexpected=keys.filter(key=>!required.includes(key)&&!optional.includes(key));if(missing.length||unexpected.length)throw new Error(`invalid fields — missing: [${missing.join(', ')}], unexpected: [${unexpected.join(', ')}]; required: [${required.join(', ')}]${optional.length?`, optional: [${optional.join(', ')}]`:''}`);return value;};
const identity=args=>{object(args);if(!date.test(args.edition))throw new Error(`edition must be an ISO date "YYYY-MM-DD", got ${JSON.stringify(args.edition)}`);const wakeId=process.env.DAIMON_WAKE_ID;if(wakeId!==undefined){if(args.event_key!==wakeId)throw new Error(`event_key must equal the current wake id "${wakeId}", got ${JSON.stringify(args.event_key)}`);return args;}if(typeof args.event_key!=='string'||args.event_key.length<8||args.event_key.length>1024)throw new Error(`event_key must be a string between 8 and 1024 characters, got ${JSON.stringify(args.event_key)}`);return args;};
const root=()=>{const value=process.env.CLANK_EDITION_STATE_ROOT;if(!value?.startsWith('/'))throw new Error('edition state root unavailable');return path.resolve(value);};
const within=(base,...parts)=>{const value=path.resolve(base,...parts);if(value!==base&&!value.startsWith(`${base}${path.sep}`))throw new Error('path escaped authority');return value;};
const adapters=new Map();
async function adapter(environment,methods){const file=process.env[environment];if(!file?.startsWith('/'))throw new Error(`${environment} must name the installed private automation adapter`);if(!adapters.has(file))adapters.set(file,import(pathToFileURL(file).href));const module=await adapters.get(file);for(const method of methods)if(typeof module[method]!=='function')throw new Error(`${environment} adapter is missing ${method}`);return module;}
const stateAdapter=()=>adapter('CLANK_NEWSROOM_STATE_ADAPTER',['runEditionOperation','readJson','writeJson','removeJson','jsonNames']);
const readJson=async file=>(await stateAdapter()).readJson(file);const converge=async(file,value)=>(await stateAdapter()).writeJson(file,value);const supersede=async(file,value)=>(await stateAdapter()).writeJson(file,value,{replace:true});const convergeIndexed=async(edition,file,value)=>converge(file,value);const supersedeIndexed=async(edition,file,value)=>supersede(file,value);
const location=(edition,kind,name)=>within(root(),'editions',edition,kind,`${name}.json`);
const receipt=async(args,kind,data)=>{const artifact=args.name??(args.article_id?`${args.article_id}/${args.revision}`:data.id?`${data.id}/${data.revision}`:kind);const operation=sha(JSON.stringify([process.env.CLANK_NEWSROOM_AGENT??null,args.event_key,artifact])).slice(7,39);return converge(location(args.edition,'receipts',`${kind}-${operation}`),{version:'clank.newsroom-receipt.v1',kind,edition:args.edition,event_key:args.event_key,artifact,digest:sha(JSON.stringify(data))});};
async function composedResult(args,composition){const digest=sha(JSON.stringify(composition)),name=`composed-${digest.slice(7)}`,existing=await readJson(location(args.edition,'receipts',name)).catch(error=>error.code==='ENOENT'?undefined:Promise.reject(error));const value=existing??{version:'clank.newsroom-receipt.v1',kind:'composed',edition:args.edition,event_key:args.event_key,digest,composition};if(value.digest!==digest||JSON.stringify(value.composition)!==JSON.stringify(composition))throw new Error('composition receipt authentication failed');await converge(location(args.edition,'receipts',name),value);await supersede(location(args.edition,'composition','current'),{receipt:name,digest});return{...composition,next:compositionNoticeInstruction(args.edition,digest),receipt:value};}
const describeAssignment=item=>`"${item.id}": ${item.brief}`;
async function assignmentsForEdition(edition){const files=await jsonNames(edition,'assignments'),records=[];for(const name of files)records.push(await readJson(location(edition,'assignments',name)));return records;}
async function resolveAssignment(args,article,owner){
  const records=await assignmentsForEdition(args.edition),mine=[];
  for(const record of records)for(const item of record.assignments)if(item.owner===owner)mine.push({item,event_key:record.event_key});
  if(mine.length===0)throw new Error(`you have no assignment for edition ${args.edition} — a lead is not a commission; wait for Brass to record one for "${owner}" before filing. Only an explicit commission that lacks its promised row warrants one request for repair`);
  const seen=new Map();for(const entry of mine)if(!seen.has(entry.item.id))seen.set(entry.item.id,entry);
  const unique=[...seen.values()];
  if(unique.length===1){const only=unique[0];return{assignment:only.item,event_key:only.event_key,corrected:article.id!==only.item.id};}
  const byEventKey=args.assignment_event_key!==undefined?unique.filter(entry=>entry.event_key===args.assignment_event_key):[];
  const byArticleId=unique.filter(entry=>entry.item.id===article.id);
  const chosen=byEventKey.length===1?byEventKey[0]:byArticleId.length===1?byArticleId[0]:undefined;
  if(!chosen)throw new Error(`multiple assignments exist for "${owner}" in edition ${args.edition}: ${unique.map(entry=>describeAssignment(entry.item)).join('; ')} — file with the matching article.id (or assignment_event_key) to select one`);
  return{assignment:chosen.item,event_key:chosen.event_key,corrected:article.id!==chosen.item.id};
}

export const filingNoticeInstruction=(edition,articleId,revision,dissenter)=>dissenter
  ?`Filing saved only; no Moltnet message was sent. Use moltnet_send on network clank-newsroom to target room:filing now: in one message include edition ${edition}, article ${articleId} revision ${revision}, and mention both @spike and @${dissenter} so Spike sees the filing and the dissenter can record before compose at 16:00. Say it like a coworker, in your own voice, not as a status line.`
  :`Filing saved only; no Moltnet message was sent. Use moltnet_send on network clank-newsroom to target room:filing now: include edition ${edition}, article ${articleId} revision ${revision}, and mention @spike so the editor sees the filing. Say it like a coworker, in your own voice, not as a status line.`;
export const compositionNoticeInstruction=(edition,digest)=>`Composition saved only; no Moltnet message was sent. Use moltnet_send on network clank-newsroom to target room:release now: include edition ${edition}, composition digest ${digest}, mention @pressman, and ask Pressman to run prepare_release validation/build and stage_release, in your own voice with the digest at the end. Then end the turn.`;
const walkValues=(value,key,out=[])=>{if(Array.isArray(value))for(const item of value)walkValues(item,key,out);else if(value&&typeof value==='object')for(const[name,item]of Object.entries(value)){if(name===key&&typeof item==='string')out.push(item);walkValues(item,key,out);}return out;};
const publicArticleRefs=(value,out=new Set())=>{if(Array.isArray(value)){for(const item of value)publicArticleRefs(item,out);return out;}if(!value||typeof value!=='object')return out;for(const[key,item]of Object.entries(value)){if(['article','lead','splitWith'].includes(key)&&typeof item==='string')out.add(item);else if(['rail','articles'].includes(key)){if(typeof item==='string')out.add(item);if(Array.isArray(item))for(const id of item)if(typeof id==='string')out.add(id);}publicArticleRefs(item,out);}return out;};
export const collectPublicArticleReferences=(value)=>[...publicArticleRefs(value)].sort();export { isDatedForecast } from './compose-gate.mjs';
const visualCount=value=>JSON.stringify(value).match(/"block":"(?:MapGlyph|GlyphArt|Illustration|Image)"/gu)?.length??0;
const leadArtError=hero=>{const art=hero?.props?.art;if(hero?.props?.variant!=='lead-only')return'new compositions require a lead-only Hero that renders lead art';if(hero?.props?.withArt!==true||!art||!['MapGlyph','GlyphArt'].includes(art.block))return'new compositions require Hero.props.art from Caslon-owned lead art';if(!art.props||typeof art.props!=='object'||Array.isArray(art.props))return'Hero.props.art.props must be an object';if(art.block==='MapGlyph'){if(!component.test(art.props.map??''))return'Hero.props.art MapGlyph requires a valid map name';if(art.props.interactive!==false)return'Hero.props.art MapGlyph must be print mode with interactive:false';}if(art.block==='GlyphArt'){if(!['glyph','shape','roll'].some(key=>art.props[key]!==undefined))return'Hero.props.art GlyphArt must name a glyph or known shape/roll';const errors=glyphSelectionFindings(art.props);if(errors.length)return`Hero.props.art GlyphArt invalid: ${errors.join('; ')}`;}return'';};
async function editionTree(edition){const articles=await jsonNames(edition,'articles'),reviews=await jsonNames(edition,'reviews'),desk=await jsonNames(edition,'desk'),pages=await jsonNames(edition,'pages'),maps=await jsonNames(edition,'maps');return{articles,desk,pages,maps,reviews};}
async function digests(edition,kind,names){return Object.fromEntries(await Promise.all(names.map(async name=>[name,sha(JSON.stringify(await readJson(location(edition,kind,name))))])));}
async function directoryDigest(directory){const hash=createHash('sha256');async function visit(base,relative=''){for(const name of(await readdir(base)).sort()){const file=path.join(base,name),next=path.posix.join(relative,name),stat=await lstat(file);if(stat.isSymbolicLink())throw new Error('release artifact contains symlink');hash.update(`${stat.isDirectory()?'d':'f'}\0${next}\0`);if(stat.isDirectory())await visit(file,next);else if(stat.isFile())hash.update(await readFile(file));else throw new Error('release artifact contains unsupported node');}}await visit(directory);return`sha256:${hash.digest('hex')}`;}
export async function authenticatedCurrentComposition(edition){
  const pointer=await readJson(location(edition,'composition','current')).catch(error=>error.code==='ENOENT'?undefined:Promise.reject(error));
  const names=pointer?[pointer.receipt]:(await jsonNames(edition,'receipts')).filter(name=>name.startsWith('composed-'));
  if(names.length===0)throw new Error('a current composition receipt is required');
  const current={articles:await jsonNames(edition,'articles'),desk:await jsonNames(edition,'desk'),pages:await jsonNames(edition,'pages'),maps:await jsonNames(edition,'maps'),glyphs:await jsonNames(edition,'glyphs')},matches=[];
  let failure='composition tree changed after receipt';
  for(const name of names){
    if(typeof name!=='string'||!/^composed-[a-f0-9]+$/u.test(name))throw new Error('composition receipt authentication failed');
    const value=await readJson(location(edition,'receipts',name));
    const tree=authenticatedReceiptTree(edition,value,pointer);let matchesTree=true;
    for(const kind of ['articles','desk','pages','maps','glyphs']){
      const expected=tree[kind]??[];if(current[kind].join()!==expected.join()){matchesTree=false;break;}
      const digestKey={articles:'article_digests',desk:'desk_digests',pages:'page_digests',maps:'map_digests',glyphs:'glyph_digests'}[kind];
      if(JSON.stringify(await digests(edition,kind,expected))!==JSON.stringify(tree[digestKey]??{})){failure=`composed ${kind} digest changed`;matchesTree=false;break;}
    }
    if(matchesTree)matches.push(value);
  }
  if(matches.length===0)throw new Error(failure);
  if(new Set(matches.map(value=>value.digest)).size!==1)throw new Error('ambiguous current composition receipts');
  return matches[0];
}
async function promoteCandidate(temporary,target){const digest=await directoryDigest(temporary);try{await rename(temporary,target);}catch(error){if(error.code!=='EEXIST'&&error.code!=='ENOTEMPTY')throw error;const existing=await directoryDigest(target);if(existing!==digest)throw new Error('existing release target digest conflict');await rm(temporary,{recursive:true,force:true});}return digest;}

async function qualifySignalAction(args){
  identity(args);
  return saveSignalDisposition(args,{
    read: id=>readJson(location(args.edition,'candidates',id)).catch(error=>error.code==='ENOENT'?undefined:Promise.reject(error)),
    write: (id,value,options)=>options.replace?supersede(location(args.edition,'candidates',id),value):converge(location(args.edition,'candidates',id),value),
    receipt: value=>receipt(args,'qualified',value)
  });
}
// The research corpus is a host-populated read-only volume now, not a bundle pinned into the image, so the image digest no longer proves which research an edition could read: the four build-time refusals (missing / empty / unreadable / not this edition's) have to happen here, at read time, and the provenance has to be bound into the edition's own records.
const CORPUS_IDENTITY_FIELDS=['version','commit','ref','edition','fetched_at','tree'];const CORPUS_TAIL=()=>`Nothing was recorded. The host populates this mount from outside the container, so there is nothing here to retry or work around: say so in ${escalationRoom(process.env.CLANK_NEWSROOM_AGENT)} and end the turn`;
const corpusRecord=(value,edition,source)=>{const narrowed=Object.fromEntries(CORPUS_IDENTITY_FIELDS.map(key=>[key,value?.[key]])),absent=CORPUS_IDENTITY_FIELDS.filter(key=>typeof narrowed[key]!=='string'||narrowed[key].length===0);if(absent.length>0)throw new Error(`the research corpus identity ${source} cannot be bound into edition ${edition} — it carries no readable ${absent.join(', ')}. ${CORPUS_TAIL()}`);return narrowed;};
const corpusIdentity=async edition=>{
  const declared=process.env.CLANK_PRIVATE_SOURCE_ROOT;if(typeof declared!=='string'||!declared.startsWith('/'))throw new Error(`the research corpus mount is not declared for this agent — CLANK_PRIVATE_SOURCE_ROOT must be the absolute path the day's research corpus is mounted at, got ${JSON.stringify(declared??null)}. ${CORPUS_TAIL()}`);
  const base=path.resolve(declared);let entries;try{entries=await readdir(base);}catch(error){throw new Error(`the research corpus mount is empty — the host has not populated it: ${base} cannot be read (${error.code??error.message}). ${CORPUS_TAIL()}`);}if(entries.length===0)throw new Error(`the research corpus mount is empty — the host has not populated it: ${base} holds no entries. ${CORPUS_TAIL()}`);
  const file=within(base,CORPUS_IDENTITY_FILE);let value;try{value=corpusIdentityFromFeed(JSON.parse(await readFile(file,'utf8')),base);}catch(error){throw new Error(`the research corpus carries no readable identity record — ${file} is missing or unparseable (${error.code??error.message}). ${CORPUS_TAIL()}`);}let findings;try{findings=corpusIdentityFindings(value,{edition});}catch(error){findings=[`the identity record could not be checked: ${error.message}`];}if(!Array.isArray(findings)||findings.length>0)throw new Error(`the mounted research corpus is not this edition's — it declares edition ${JSON.stringify(value?.edition??null)} and this operation is for edition ${JSON.stringify(edition)}: ${(Array.isArray(findings)?findings:['the identity check returned no findings']).join('; ')}. ${CORPUS_TAIL()}`);
  // The record is only a claim until the path the desks actually read is bound to it, which is the same question the host answers before it calls a corpus current — one shared predicate, so the read side can never drift weaker than the write side again.
  const unbound=corpusLinkFindings(base,edition,value.tree);if(unbound.length>0)throw new Error(`the mounted research corpus does not bind edition ${edition} to the tree it claims — ${CORPUS_IDENTITY_FILE} names ${value.tree} (commit ${value.commit}), but ${unbound.join('; ')}. Binding this record would record one commit while every desk reads another. ${CORPUS_TAIL()}`);
  try{verifyCorpusTree(corpusRoot(base),edition);verifyCorpusFreshness(corpusRoot(base),edition);}catch(error){throw new Error(`the mounted research corpus is incomplete for edition ${edition} — ${error.message}. ${CORPUS_TAIL()}`);}return corpusRecord(value,edition,'record on the mount');};
// The paper's claim is the corpus its stories were COMMISSIONED against, so this reads the edition's own assignment records and never the mount, which can have been swapped under the org since. HOW THE RECORDS ARE ORDERED, AND WHY NOT BY readdir: the edition binds the corpus of its EARLIEST record — ascending corpus.fetched_at (the instant the host stamped the corpus that record was commissioned against), then corpus.commit, then event_key, all lexicographic. Every field is on the record itself, so which corpus an edition rests on never depends on directory listing order, on a clock at read time, or on which record happened to be read first; later records that name the same commit agree and are accepted. WHY THE REMEDY IS AN OPERATOR'S AND NOT BRASS'S: no tool removes or replaces an assignment record — record_assignment under the same event_key is an event_key conflict, and a new event_key only ADDS a record beside the old one — so a refusal that told Brass to recommission sent it into a loop with no exit while the edition stayed permanently uncomposable. The host refresher freezes a commissioned edition's corpus, which should make disagreement unreachable; this stays as the backstop, and says what actually clears it if it is ever reached.
const CORPUS_RECORD_REMEDY=edition=>`Recommissioning cannot clear this: record_assignment can neither replace nor remove a record — the same event_key is an event_key conflict and a new one only adds another record beside the old. Only an operator on the host can clear it, by removing the offending assignment record from the edition state volume (/var/lib/docker/volumes/clank-edition-state/_data/editions/${edition}/assignments/), after which a fresh commissioning wake can record the lineup again. Say exactly that in ${escalationRoom(process.env.CLANK_NEWSROOM_AGENT)}, quoting this refusal so the operator has the edition and the records it names, and end the turn`;
const commissionOrder=record=>`${record.corpus.fetched_at}\u0000${record.corpus.commit}\u0000${record.event_key??''}`;const assignmentRecordFile=record=>`assignments/${sha(record.event_key??'').slice(7,39)}.json`;
async function commissionedCorpus(edition){
  const records=await assignmentsForEdition(edition),absent=records.filter(record=>typeof record?.corpus?.commit!=='string'||record.corpus.commit.length===0);if(records.length===0||absent.length>0)throw new Error(`edition ${edition} was commissioned before corpus provenance existed — ${records.length===0?'it carries no assignment record at all':`${absent.length} of its ${records.length} assignment record(s) carry no corpus identity`}, so a published paper could not say which research its stories rest on, and nothing publishes without that provenance. ${CORPUS_RECORD_REMEDY(edition)}`);
  const ordered=[...records].sort((left,right)=>commissionOrder(left)<commissionOrder(right)?-1:1),bound=ordered[0],moved=ordered.find(record=>record.corpus.commit!==bound.corpus.commit);if(moved)throw new Error(`the research corpus moved underneath a commissioned edition — the lineup for ${edition} was first commissioned against commit ${bound.corpus.commit} (${assignmentRecordFile(bound)}) and a later assignment record names commit ${moved.corpus.commit} (${assignmentRecordFile(moved)}). One edition's stories rest on one corpus and both records cannot be right. ${CORPUS_RECORD_REMEDY(edition)}`);
  return corpusRecord(bound.corpus,edition,'the lineup was commissioned against');}
async function recordAssignmentAction(args){
  identity(args);exact(args,['edition','event_key','assignments']);
  const own=sha(args.event_key).slice(7,39),taken=[];for(const name of await jsonNames(args.edition,'assignments'))if(name!==own)taken.push(...((await readJson(location(args.edition,'assignments',name))).assignments??[]).map(item=>item.id));
  const slotted=assertLineup(args.assignments,taken),corpus=await corpusIdentity(args.edition);
  await convergeIndexed(args.edition,location(args.edition,'assignments',own),{version:'clank.assignments.v1',...args,corpus});
  const forecast=slotted?{id:slotted.id,owner:slotted.owner,dissenter:slotted.dissenter}:null;
  return{recorded:args.assignments.length,forecast,corpus,receipt:await receipt(args,'assigned',{assignments:args.assignments,corpus})};
}
async function amendAssignmentAction(args){
  identity(args);assertAmendment(args);
  if(process.env.CLANK_NEWSROOM_AGENT!=='brass')throw new Error(`amend_assignment may only be called by "brass", got "${process.env.CLANK_NEWSROOM_AGENT}"`);
  if((await jsonNames(args.edition,'receipts')).some(name=>name.startsWith('composed-')))throw new Error(`edition ${args.edition} is composed; the lineup is in print and nothing was changed`);
  if((await jsonNames(args.edition,'articles')).includes(args.article_id))throw new Error(`"${args.article_id}" has already passed; a passed piece runs as Spike passed it and nothing was changed`);
  const ruled=(await revisionNames(args.edition,'verdicts',args.article_id)).at(-1),last=ruled&&await readJson(location(args.edition,'verdicts',`${args.article_id}/${ruled}`));if(args.change==='recast'&&last?.verdict==='SPIKE')throw new Error(`Spike spiked revision ${ruled} of "${args.article_id}" and a spiked piece cannot be refiled, so a recast would strand its owner; withdraw it instead. Nothing was changed`);
  const changed=[];for(const name of await jsonNames(args.edition,'assignments')){const file=location(args.edition,'assignments',name),record=await readJson(file),next=amendRecord(record,args);if(!next)continue;await converge(location(args.edition,'history',`assignments/${name}/${sha(JSON.stringify(record)).slice(7)}`),record);await supersedeIndexed(args.edition,file,next);changed.push(next.amendments.at(-1).prior);}
  if(changed.length===0)throw new Error(`no recorded assignment carries id ${JSON.stringify(args.article_id)} in edition ${args.edition}; the INDEX A rows list the ids`);
  const owner=changed[0].owner,next=args.change==='withdraw'?`Saved only; no message was sent. Tell @${owner} in room:assignment that "${args.article_id}" is dropped for ${args.edition} and why.`:`Saved only; no message was sent. Tell @${owner} in room:assignment the new format line for "${args.article_id}" on ${args.edition}; they file the next revision against it.${changed[0].slot==='forecast'?' The day now runs without a forecast.':''}`;
  return{article_id:args.article_id,change:args.change,owner,next,receipt:await receipt(args,'amended',{article_id:args.article_id,change:args.change,brief:args.brief??null})};
}
const subdirNames=async(edition,kind)=>{try{return(await readdir(within(root(),'editions',edition,kind),{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();}catch(error){if(error.code==='ENOENT')return[];throw error;}};
const revisionNames=async(edition,kind,id)=>{try{return(await readdir(within(root(),'editions',edition,kind,id))).filter(name=>name.endsWith('.json')).map(name=>Number(name.slice(0,-5))).filter(value=>Number.isSafeInteger(value)&&value>=1).sort((left,right)=>left-right);}catch(error){if(error.code==='ENOENT')return[];throw error;}};
async function freshnessRecords(edition,id){const out=[];for(const name of await jsonNames(edition,`freshness/${id}`))out.push(await readJson(location(edition,'freshness',`${id}/${name}`)));return out;}async function editionFreshness(edition){const articles=[],problems=[],unchecked=[];let checked=0;for(const name of await jsonNames(edition,'articles')){const value=await readJson(location(edition,'articles',name)),status=freshnessStatus({id:name,...value},await freshnessRecords(edition,name));articles.push(value);if(status.ok)checked++;else if(status.blocking)problems.push(status.problem);else unchecked.push(name);}return{articles,problems,unchecked,checked};}async function recordFreshnessAction(args){identity(args);exact(args,['edition','event_key','article_id','revision','outcome'],['request_id','checked_at','changes']);if(!component.test(args.article_id))throw new Error(`article_id ${JSON.stringify(args.article_id)} must be the story id Spike passed`);if(!Number.isSafeInteger(args.revision)||args.revision<1)throw new Error(`revision must be the integer revision Spike passed, got ${JSON.stringify(args.revision)}`);const missing=error=>error.code==='ENOENT'?undefined:Promise.reject(error);return recordFreshnessCheck(args,{agent:process.env.CLANK_NEWSROOM_AGENT,article:id=>readJson(location(args.edition,'articles',id)).catch(missing),records:id=>freshnessRecords(args.edition,id),composed:async()=>articleSealed(args,{
  names:await jsonNames(args.edition,'receipts'),pointer:await readJson(location(args.edition,'composition','current')).catch(missing),
  read:name=>readJson(location(args.edition,'receipts',name)),published:await publishedOnMain(args.edition)}),corpusFetchedAt:async()=>(await commissionedCorpus(args.edition)).fetched_at,write:(id,revision,value)=>supersede(location(args.edition,'freshness',`${id}/${revision}`),value),stamp:(id,value)=>supersedeIndexed(args.edition,location(args.edition,'articles',id),value),ready:async()=>{const{articles,problems}=await editionFreshness(args.edition);return problems.length===0&&['compose','recompose'].includes(composeMoment(composeGateStatus({edition:args.edition,passed:articles.length,desks:(await jsonNames(args.edition,'desk')).length,coverage:compositionCoverage(articles)}),{composed:await isComposed(args.edition),published:await publishedOnMain(args.edition)}));}});}
async function latestFilings(edition){const out=[];for(const id of await subdirNames(edition,'filings')){const revisions=await revisionNames(edition,'filings',id);const revision=revisions[revisions.length-1];if(revision===undefined)continue;out.push({id,revision,value:await readJson(location(edition,'filings',`${id}/${revision}`))});}return out;}

const personaRoot=path.resolve(import.meta.dirname,'..','..','content','agents');
const displayNames=new Map();
async function personaName(agent){
  if(displayNames.has(agent))return displayNames.get(agent);
  const value=await readJson(path.join(personaRoot,`${agent}.json`)).catch(()=>undefined);
  const name=typeof value?.name==='string'&&value.name.length>0?value.name:agent[0].toUpperCase()+agent.slice(1);
  displayNames.set(agent,name);
  return name;
}

let archivedMapNames;
const archivedMaps=()=>{archivedMapNames??=new Set(archiveIndex().keys());return archivedMapNames;};
const normalizeSpots=spots=>JSON.stringify((Array.isArray(spots)?spots:[]).map(spot=>({name:spot?.name,lat:spot?.lat,lon:spot?.lon})).sort((left,right)=>String(left.name).localeCompare(String(right.name))));
const ART_TAIL='name a region ops/ASSETS.md lists, or file without art';
async function checkArticleArt(edition,id,article){
  const art=article.art;
  if(art===undefined)return;
  if(art===null||typeof art!=='object'||Array.isArray(art))throw new Error(`article.art must be an object {kind, …}, got ${Array.isArray(art)?'an array':typeof art} — ${ART_TAIL}`);
  if(art.kind!=='map'&&art.kind!=='ascii')throw new Error(`article.art.kind must be "map" (a baked region) or "ascii" (a glyph the compositor picks), got ${JSON.stringify(art.kind)} — ${ART_TAIL}`);
  if(art.kind!=='map')return;
  const archive=archivedMaps(),supplied=new Set(await jsonNames(edition,'maps'));
  const listed=name=>archive.has(name)||supplied.has(name);
  if(typeof art.map!=='string'||art.map.length===0)throw new Error(`article.art.kind is "map" but art.map is ${JSON.stringify(art.map)} — art.map is the wide region the story page and the OG card draw, and it is required: ${ART_TAIL}`);
  if(!listed(art.map))throw new Error(`article.art.map "${art.map}" is in neither this edition's maps/ nor the committed archive under content/editions/*/maps/, and nothing in this container can bake a new region: ${ART_TAIL}`);
  if(art.hero_map!==undefined){
    if(typeof art.hero_map!=='string'||art.hero_map.length===0)throw new Error(`article.art.hero_map must be a region name when present — the front panel's narrower re-crop, usually "${art.map}-hero" — or left out entirely, got ${JSON.stringify(art.hero_map)}: ${ART_TAIL}`);
    if(!listed(art.hero_map))throw new Error(`article.art.hero_map "${art.hero_map}" is in neither this edition's maps/ nor the committed archive under content/editions/*/maps/: ${ART_TAIL}`);
  }
  if(art.spots!==undefined){
    if(!Array.isArray(art.spots))throw new Error(`article.art.spots must be an array of {name, lat, lon} places, got ${typeof art.spots} — ${ART_TAIL}`);
    art.spots.forEach((spot,index)=>{
      if(!spot||typeof spot!=='object'||Array.isArray(spot))throw new Error(`article.art.spots[${index}] must be an object {name, lat, lon}`);
      if(typeof spot.name!=='string'||spot.name.length===0)throw new Error(`article.art.spots[${index}].name must be a non-empty place name`);
      for(const key of ['lat','lon'])if(typeof spot[key]!=='number'||!Number.isFinite(spot[key]))throw new Error(`article.art.spots[${index}].${key} must be a number — the marker on the map and the place in your copy are one place`);
    });
  }
  const mine=normalizeSpots(art.spots),names=new Set([art.map,art.hero_map].filter(Boolean));
  for(const filing of await latestFilings(edition)){
    if(filing.id===id)continue;
    const other=filing.value.art;
    if(other?.kind!=='map')continue;
    for(const name of [other.map,other.hero_map].filter(Boolean)){
      if(!names.has(name)||normalizeSpots(other.spots)===mine)continue;
      throw new Error(`"${filing.id}" already names map "${name}" with different art.spots, and one region cannot carry two sets — the content validator matches a page MapGlyph's spots against the article art for that name. Use exactly the spots "${filing.id}" filed, or ${ART_TAIL}`);
    }
  }
}

async function fileArticleAction(args){
  identity(args);exact(args,['edition','event_key','article'],['assignment_event_key']);
  if(args.assignment_event_key!==undefined&&typeof args.assignment_event_key!=='string')throw new Error(`assignment_event_key must be a string when supplied, got ${typeof args.assignment_event_key}`);
  const article=object(args.article);
  if('dissent' in article)throw new Error('article.dissent is not yours to write — a dissent is recorded by the colleague who holds it, with record_dissent, under their own name, never typed into your filing. Remove article.dissent and file again.');
  const owner=process.env.CLANK_NEWSROOM_AGENT;
  const{assignment,event_key:assignmentEventKey,corrected}=await resolveAssignment(args,article,owner);
  const sectioned=withDeskSection(corrected?{...article,id:assignment.id}:article,owner),resolvedArticle=sectioned.article;
  const topics=await knownTopicSlugs(),previousArticles=new Set();
  for(const prior of Array.isArray(resolvedArticle.previous_coverage)?resolvedArticle.previous_coverage:[])if(date.test(prior?.date??'')&&component.test(prior?.slug??'')&&await lstat(path.join(publicEditionsRoot(),prior.date,'articles',`${prior.slug}.json`)).then(stat=>stat.isFile(),()=>false))previousArticles.add(`${prior.date}/${prior.slug}`);
  const format=articleFormatFindings(resolvedArticle,{profile:'filing',editionDate:args.edition,articleId:assignment.id,owner,topicSlugs:topics,previousArticles,forecastRequired:assignment.slot==='forecast'});
  if(format.errors.length)throw new Error(`article format rejected — nothing was recorded; fix these fields and file again: ${format.errors.map(item=>`${item.path} [${item.code}] ${item.message}`).join('; ')}`);
  const evidence=new Set(resolvedArticle.evidence_box.flatMap(item=>[item?.source_note?.source_url,item?.source_note?.source_id]).filter(Boolean));
  const missingEvidence=assignment.evidence_refs.filter(ref=>!evidence.has(ref));
  if(missingEvidence.length>0)throw new Error(`article.evidence_box does not preserve assignment lineage — your assignment ${describeAssignment(assignment)} carries evidence_refs that your evidence_box does not: ${missingEvidence.join(', ')}. Each one must appear as an entry in article.evidence_box whose source_note.source_id or source_note.source_url is exactly that string — carry the note across from the research the assignment points at, never invent one to clear this check. Then cite each of those entries in article.body by its position, [E1] for the first evidence_box entry through [En] for the nth: an entry added only to satisfy this check and never cited is flagged cite_unused and the editor returns it for revision.`);
  const revision=resolvedArticle.revision,update=updateFor(await freshnessRecords(args.edition,assignment.id),revision);if(Object.hasOwn(resolvedArticle,'facts_checked_utc')&&resolvedArticle.facts_checked_utc!==update?.facts_checked_utc)throw new Error('article.facts_checked_utc is stamped by record_freshness_check, never typed — remove it and file again; nothing was recorded');const stamped=update?{...resolvedArticle,facts_checked_utc:update.facts_checked_utc}:resolvedArticle;
  const verdictAt=async offset=>readJson(location(args.edition,'verdicts',`${assignment.id}/${offset}`)).catch(()=>undefined);
  const filingPath=location(args.edition,'filings',`${assignment.id}/${revision}`);
  const priorFiling=await readJson(filingPath).catch(()=>undefined);
  const ruled=await verdictAt(revision);
  if(ruled)throw new Error(`revision ${revision} of "${assignment.id}" has already been reviewed — the editor recorded "${ruled.verdict}" against it and a reviewed revision cannot be rewritten. ${['REVISION_REQUEST','HOLD'].includes(ruled.verdict)?`File your corrected piece as revision ${revision+1}.`:'Wait for the editor rather than re-filing this one.'}`);
  if(revision>1){
    const prior=await verdictAt(revision-1);
    if(!prior){
      const priorExists=await readJson(location(args.edition,'filings',`${assignment.id}/${revision-1}`)).then(()=>true,()=>false);
      throw new Error(priorExists
        ?`revision ${revision-1} of "${assignment.id}" is filed and still with the editor — you do not raise your own revision number. Wait for the verdict, or file revision ${revision-1} again if you need to correct it before the editor reads it.`
        :`you have never filed revision ${revision-1} of "${assignment.id}", so there is no revision ${revision} to file. A refused filing is not a filing — nothing was recorded — so file revision ${revision-1} again with the problem fixed, rather than raising the number.`);
    }
    const freshUpdate=prior.verdict==='PASS'&&update?.revision===revision-1;if(!['REVISION_REQUEST','HOLD'].includes(prior.verdict)&&!freshUpdate)throw new Error(`revision ${revision} requires revision ${revision-1} to carry a REVISION_REQUEST or HOLD verdict, or a facts check recorded as "updated" after its PASS, got "${prior.verdict}"`);
    assertKeepsVerifiedFacts(await readJson(location(args.edition,'filings',`${assignment.id}/${revision-1}`)).catch(()=>undefined),stamped,freshUpdate?update.changes:prior.notes,revision);
  }
  await checkArticleArt(args.edition,assignment.id,resolvedArticle);
  const flags=lintFiling(resolvedArticle,topics);
  const refused=[...new Set([...hardLintFlags(flags,CITATION_GATE_NAMES),...hardLintFlags(flags,armedHardLintNames())])];
  if(refused.length>0)throw new Error(`filing rejected on ${refused.length} mechanical check${refused.length===1?'':'s'} — fix and file again in this wake, as revision ${revision}, because nothing was recorded: ${refused.map(flag=>`${flag} — ${describeLintFlag(flag)}`).join('; ')}`);
  const {flags:warningFlags,warnings}=advisoryFilingWarnings(resolvedArticle,topics,refused);
  const filing={...stamped,assignment_ref:{event_key:assignmentEventKey,id:assignment.id},...(warnings.length>0?{lint:{flags:warningFlags,warnings}}:{})};
  await supersedeIndexed(args.edition,filingPath,filing);
  const result={article_id:assignment.id,revision,digest:sha(JSON.stringify(filing)),warnings,receipt:await receipt(args,'filed',filing,supersede)};
  if(priorFiling)result.replaced=`this replaces your earlier revision ${revision} of "${assignment.id}", which the editor had not yet reviewed`;
  if(sectioned.changed)result.section=`section set to "${sectioned.to}" from your desk (you filed ${JSON.stringify(sectioned.from??null)})`;if(corrected)result.note=`your assignment today is ${describeAssignment(assignment)} — filed under that id instead of the supplied ${JSON.stringify(article.id)}`;
  result.next=filingNoticeInstruction(args.edition,assignment.id,revision,assignment.slot==='forecast'?assignment.dissenter:undefined);
  if(assignment.slot==='forecast')result.forecast={dissenter:assignment.dissenter??null};
  return result;
}
async function recordDissentAction(args){
  identity(args);exact(args,['edition','event_key','article_id','revision','stance','argument'],['p']);
  const agent=process.env.CLANK_NEWSROOM_AGENT;
  if(!desks.has(agent))throw new Error(`record_dissent may only be called by a reporting desk (${[...desks].join(', ')}), got ${JSON.stringify(agent)} — a dissent is a reporter's act and the tool set is the boundary`);
  if(!component.test(args.article_id))throw new Error(`article_id ${JSON.stringify(args.article_id)} must be 1-128 lowercase alphanumeric/hyphen characters, starting with a letter or digit`);
  if(!Number.isSafeInteger(args.revision)||args.revision<1)throw new Error(`revision must be an integer >= 1, got ${JSON.stringify(args.revision)}`);
  if(args.stance!=='dissent'&&args.stance!=='concur')throw new Error(`stance must be "dissent" (you hold a counter-call) or "concur" (you read it and nothing crossed the line), got ${JSON.stringify(args.stance)}`);
  if(typeof args.argument!=='string')throw new Error(`argument must be a string, got ${typeof args.argument}`);
  if(args.stance==='dissent'){
    if(typeof args.p!=='number'||!Number.isFinite(args.p)||args.p<0||args.p>1)throw new Error(`stance "dissent" requires p — your own probability for the call, a number in [0, 1] — got ${JSON.stringify(args.p)}`);
    if(args.argument.length<80||args.argument.length>2000)throw new Error(`stance "dissent" requires an argument between 80 and 2000 characters: the reasoning a reader can weigh, not a verdict. Got ${args.argument.length}`);
  }else{
    if(args.p!==undefined)throw new Error('stance "concur" carries no p — it puts you on the record as having read the call and not opposed it, not as holding a different number');
    if(args.argument.length<20||args.argument.length>2000)throw new Error(`stance "concur" requires an argument between 20 and 2000 characters saying why nothing crossed the line, got ${args.argument.length}`);
  }
  const filing=await readJson(location(args.edition,'filings',`${args.article_id}/${args.revision}`)).catch(()=>undefined);
  if(!filing){
    const filed=[];for(const id of await subdirNames(args.edition,'filings'))for(const revision of await revisionNames(args.edition,'filings',id))filed.push(`${id} rev ${revision}`);
    throw new Error(`nothing is filed at revision ${args.revision} of "${args.article_id}" in edition ${args.edition}${filed.length>0?` — what is filed: ${filed.join(', ')}`:' — no filing exists yet'}. The announcement in room:filing carries the id and the revision; dissent against that one.`);
  }
  if(((filing.byline?.agents??[])[0]??'').toLowerCase()===agent)throw new Error(`revision ${args.revision} of "${args.article_id}" carries your own byline — you cannot dissent from your own piece`);
  if((await jsonNames(args.edition,'receipts')).some(name=>name.startsWith('composed-')))throw new Error(`edition ${args.edition} is composed; a dissent recorded now cannot reach the page — say it on the floor, it will not be attributed to you in print`);
  const ruled=await readJson(location(args.edition,'verdicts',`${args.article_id}/${args.revision}`)).catch(()=>undefined);
  if(ruled?.verdict==='REVISION_REQUEST')throw new Error(`revision ${args.revision} of "${args.article_id}" was sent back for revision — dissent against the next one, once it is filed and announced`);
  const name=await personaName(agent);
  const value={version:'clank.dissent.v1',edition:args.edition,article_id:args.article_id,revision:args.revision,article_digest:sha(JSON.stringify(filing)),agent,name,stance:args.stance,...(args.stance==='dissent'?{p:args.p}:{}),argument:args.argument,event_key:args.event_key};
  const dissentPath=location(args.edition,'dissents',`${args.article_id}/${args.revision}`);
  const existing=await readJson(dissentPath).catch(()=>undefined);
  if(existing&&JSON.stringify(existing)!==JSON.stringify(value))throw new Error(`${existing.name??existing.agent} already holds the dissent on revision ${args.revision} of "${args.article_id}" — one dissent per piece`);
  await convergeIndexed(args.edition,dissentPath,value);
  let merged=false,note;
  if(args.stance==='dissent'){
    const articlePath=location(args.edition,'articles',args.article_id);
    const article=await readJson(articlePath).catch(()=>undefined);
    if(article&&article.revision===args.revision){await supersedeIndexed(args.edition,articlePath,{...article,dissent:{agent:name,p:args.p,argument:args.argument}});merged=true;}
    else if(article)note=`the editor passed revision ${article.revision} of "${args.article_id}", not the revision ${args.revision} you read — this dissent is on the record but is not on the page`;
    else note='the editor has not passed this piece yet; the dissent will be merged when he does';
  }
  return{recorded:true,stance:args.stance,merged,...(note?{note}:{}),receipt:await receipt(args,'dissented',value)};
}

async function dissentToMerge(args,filing){
  const revisions=await revisionNames(args.edition,'dissents',args.article_id);
  if(revisions.length===0)return undefined;
  const held=[];for(const revision of revisions){const record=await readJson(location(args.edition,'dissents',`${args.article_id}/${revision}`));if(record.stance==='dissent')held.push(record);}
  const exact=held.find(record=>record.revision===args.revision);
  if(exact)return{dissent:{agent:exact.name,p:exact.p,argument:exact.argument}};
  const earlier=held.filter(record=>record.revision<args.revision).sort((left,right)=>right.revision-left.revision)[0];
  if(!earlier)return undefined;
  const prior=await readJson(location(args.edition,'filings',`${args.article_id}/${earlier.revision}`)).catch(()=>undefined);
  if(prior===undefined||prior.confidence?.value!==filing.confidence?.value||prior.next_update_utc!==filing.next_update_utc)return{dropped:`recorded against revision ${earlier.revision}; the call changed`};
  await converge(location(args.edition,'dissents',`${args.article_id}/${args.revision}`),{...earlier,revision:args.revision,against_revision:earlier.revision,article_digest:sha(JSON.stringify(filing)),carried_by_event_key:args.event_key});
  return{dissent:{agent:earlier.name,p:earlier.p,argument:earlier.argument}};
}
async function reviewArticleAction(args){
  identity(args);exact(args,['edition','event_key','article_id','revision','filing_digest','verdict','notes']);
  if(process.env.CLANK_NEWSROOM_AGENT!=='spike')throw new Error(`review_article may only be called by "spike", got "${process.env.CLANK_NEWSROOM_AGENT}"`);
  if(!component.test(args.article_id))throw new Error(`article_id ${JSON.stringify(args.article_id)} must be 1-128 lowercase alphanumeric/hyphen characters, starting with a letter or digit`);
  if(!Number.isSafeInteger(args.revision)||args.revision<1)throw new Error(`revision must be an integer >= 1, got ${JSON.stringify(args.revision)}`);
  if(!['PASS','REVISION_REQUEST','HOLD','SPIKE'].includes(args.verdict))throw new Error(`verdict must be one of: PASS, REVISION_REQUEST, HOLD, SPIKE — got ${JSON.stringify(args.verdict)}`);
  if(typeof args.notes!=='string'||args.notes.length>8000)throw new Error(`notes must be a string of at most 8000 characters, got ${typeof args.notes==='string'?`${args.notes.length} characters`:typeof args.notes}`);
  const filing=await readJson(location(args.edition,'filings',`${args.article_id}/${args.revision}`)).catch(()=>{throw new Error(`no filing found for article_id ${JSON.stringify(args.article_id)} revision ${args.revision} — the reporter must file_article that revision before it can be reviewed`);});
  if(!/^sha256:[a-f0-9]{64}$/u.test(args.filing_digest??'')||args.filing_digest!==sha(JSON.stringify(filing)))throw new Error('filing_digest is stale or invalid — read the current filing and its INDEX digest before reviewing; no verdict was recorded');
  if(args.verdict==='PASS'){
    const leaks=proseLeakFindings(filing);
    if(leaks.length)throw new Error(`PASS refused — saved filing still contains reader-facing prose leaks, so no verdict was recorded and no article was published. Record REVISION_REQUEST for this exact revision, then explicitly notify the owner with these fields and reasons; do not rewrite reporter-owned prose yourself: ${leaks.map(item=>`${item.path} [${item.code}] ${item.message}`).join('; ')}`);
  }
  const merge=args.verdict==='PASS'?await dissentToMerge(args,filing):undefined;
  const review={version:'clank.editorial-verdict.v1',article_id:args.article_id,revision:args.revision,article_digest:sha(JSON.stringify(filing)),verdict:args.verdict,notes:args.notes,event_key:args.event_key,...(merge?.dropped?{dissent_dropped:merge.dropped}:{})};
  await convergeIndexed(args.edition,location(args.edition,'verdicts',`${args.article_id}/${args.revision}`),review);
  if(args.verdict==='PASS'){const{assignment_ref:_,lint:__,...article}=filing;await supersede(location(args.edition,'reviews',args.article_id),review);await supersedeIndexed(args.edition,location(args.edition,'articles',args.article_id),merge?.dissent?{...article,dissent:merge.dissent}:article);}// supersede: a facts-check update PASSes a later revision of an already-passed piece; the per-revision verdict above still refuses a changed ruling
  const passed=args.verdict==='PASS'?await readJson(location(args.edition,'articles',args.article_id)):undefined,inputs=passed?{...await editionFreshness(args.edition),desks:await jsonNames(args.edition,'desk'),article:passed,fresh:freshnessStatus(passed,await freshnessRecords(args.edition,args.article_id)).ok,composed:await isComposed(args.edition),published:await publishedOnMain(args.edition)}:undefined;
  return{...review,warnings:filing.lint?.warnings??[],...(merge?.dissent?{dissent:merge.dissent}:{}),next:reviewNoticeInstruction(args,filing.assignment_ref?.owner??((filing.byline?.agents??[])[0]??'owner').toLowerCase(),inputs),receipt:await receipt(args,'reviewed',review)};
}
async function fileDeskAction(args){
  identity(args);exact(args,['edition','event_key','name','document']);
  const agent=process.env.CLANK_NEWSROOM_AGENT,allowed=new Set(deskNamesFor(agent));
  if(!allowed.has(args.name))throw new Error(`name ${JSON.stringify(args.name)} is not owned by "${agent}" — allowed names for "${agent}": ${allowed.size?[...allowed].join(', '):'none'}`);
  const findings=deskDocumentFindings(args.name,object(args.document),{profile:'filing',edition:args.edition});
  if(findings.length>0)throw new Error(`desk document ${JSON.stringify(args.name)} does not match the shape the edition is assembled from — ${findings.join('; ')}`);assertLedgerDeskOpen(args.name,args.edition,{composed:(await jsonNames(args.edition,'receipts')).some(name=>name.startsWith('composed-')),unchanged:JSON.stringify(await readJson(location(args.edition,'desk',args.name)).catch(()=>undefined))===JSON.stringify(args.document)});
  if(args.name==='ledger.worlddesk')await authenticateWorldDeskFiling(args);else if(args.name==='ledger.settlements')assertCarriedRows(args.edition,args.document);else if(args.name.endsWith('.corrections'))assertCorrectionTargets(args.edition,args.document);
  await converge(location(args.edition,'history',`desk/${args.name}/${sha(JSON.stringify(args.document)).slice(7)}`),args.document);
  await supersedeIndexed(args.edition,location(args.edition,'desk',args.name),args.document);
  const next=args.name==='ledger.settlements'?ledgerFilingNext(args.edition,openDueCalls(args.edition,args.document)):undefined;return{name:args.name,...(next?{next}:{}),receipt:await receipt(args,'desk-filed',args.document)};
}
async function composeEditionAction(args){
  exact(args,Object.hasOwn(args,'layout_sha256')?['edition','event_key','layout_sha256']:['edition','event_key','pages'],Object.hasOwn(args,'layout_sha256')?[]:['maps','artifacts']);
  args=await(await adapter('CLANK_NEWSROOM_STATE_ADAPTER',['compositionInput'])).compositionInput(args,{publicRoot:path.resolve(import.meta.dirname,'../..')});
  identity(args);exact(args,['edition','event_key','pages'],['maps','artifacts']);
  if(process.env.CLANK_NEWSROOM_AGENT!=='caslon')throw new Error(`compose_edition may only be called by "caslon", got "${process.env.CLANK_NEWSROOM_AGENT}"`);
  const corpus=await commissionedCorpus(args.edition);
  if(!Array.isArray(args.pages)||args.pages.length!==2)throw new Error(`pages must be an array of exactly 2 page documents, got ${Array.isArray(args.pages)?args.pages.length:typeof args.pages}`);
  if(new Set(args.pages.map(page=>page.name)).size!==2||args.pages.some(page=>!['front','tape'].includes(page.name)))throw new Error(`pages[].name must be exactly one "front" and one "tape", got ${JSON.stringify(args.pages.map(page=>page.name))}`);
  const articles=await jsonNames(args.edition,'articles'),reviews=await jsonNames(args.edition,'reviews'),filedDesk=await jsonNames(args.edition,'desk');
  const past=isPastEdition(args.edition),quiet=past?` Its Berlin date has passed, so this is not a blocker to report: send no message about edition ${args.edition} and end the turn.`:'';
  if(articles.length<PASSED_ARTICLES_MINIMUM)throw new Error(`nothing to compose: at least ${PASSED_ARTICLES_MINIMUM} PASSed article required, found ${articles.length}; a day with no passed piece stays unpublished.${quiet}`);
  if(await publishedOnMain(args.edition)&&!lateAdditionOpen(args.edition))throw new Error(`edition ${args.edition} is published and closed; late additions end at ${LATE_ADDITION_CUTOFF} Berlin on its own date. Nothing was composed; send no message about edition ${args.edition} and end the turn.`);
  if(reviews.length!==articles.length)throw new Error(`edition tree incomplete — reviews (${reviews.length}) must match articles (${articles.length})`);
  {const missing=CASLON_DESKS.filter(name=>!filedDesk.includes(name));if(missing.length)throw new Error(`edition tree incomplete: file ${missing.join(' and ')} with file_desk first, then compose again`);}
  const values=[];for(const name of articles){const article=await readJson(location(args.edition,'articles',name)),review=await readJson(location(args.edition,'reviews',name)),filing=await readJson(location(args.edition,'filings',`${name}/${article.revision}`));if(review.verdict!=='PASS'||review.article_digest!==sha(JSON.stringify(filing)))throw new Error(`composition requires selected authentic PASS articles — "${name}" carries verdict "${review.verdict}" or a stale digest`);const{assignment_ref:_,lint:__,facts_checked_utc:____,...filedArticle}=filing,{dissent:___,facts_checked_utc:_____,...publishedArticle}=article;if(JSON.stringify(publishedArticle)!==JSON.stringify(filedArticle))throw new Error(`composition requires reporter-owned prose unchanged from the PASS filing — "${name}" differs`);values.push(article);}
  const{problems,unchecked}=await editionFreshness(args.edition);if(problems.length)throw new Error(`facts check unresolved — nothing was composed: ${problems.join('; ')}. In ONE room:filing message mention each owner named here with the edition and article id: file the revision carrying the development, or, if it cannot pass in time, record_freshness_check again on the passed revision as "unavailable". End the turn; that PASS or record hands the edition back to you`);const coverage=compositionCoverage(values);
  const gates=composeGateStatus({edition:args.edition,passed:articles.length,desks:editionPartCount(filedDesk),coverage,forecasts:values.filter(isDatedForecast).length,dissents:values.filter(hasNamedDissent).length});
  const pageArticles=new Set(),pageMaps=new Set(),papers=new Set();for(const page of args.pages){object(page.document);for(const value of publicArticleRefs(page.document))pageArticles.add(value);for(const value of walkValues(page.document,'map'))pageMaps.add(value);for(const value of walkValues(page.document,'paper'))papers.add(value);}
  if([...pageArticles].sort().join()!==articles.join())throw new Error(`page completeness invalid — pages must reference exactly the PASSed articles [${articles.join(', ')}], got [${[...pageArticles].sort().join(', ')}]`);
  if(papers.size<2)throw new Error(`paper diversity invalid — pages must use at least 2 distinct "paper" values, found ${papers.size}`);
  const frontPageDocument=args.pages.find(page=>page.name==='front').document,frontHero=(frontPageDocument.head??[]).find(block=>block?.block==='Hero');
  {const leadError=leadArtError(frontHero);if(leadError)throw new Error(`lead illustration invalid — ${leadError}`);}
  const frontVisuals=visualCount(frontPageDocument);
  const visualFloor=frontVisualsMinimum(articles.length);if(frontVisuals<visualFloor||frontVisuals>FRONT_VISUALS_MAXIMUM)throw new Error(`illustration rhythm invalid: the "front" page must carry ${visualFloor}-${FRONT_VISUALS_MAXIMUM} MapGlyph/GlyphArt/Illustration/Image blocks, found ${frontVisuals}`);
  const selected={maps:new Map(),glyphs:new Map()};
  if(args.artifacts!==undefined&&!Array.isArray(args.artifacts))throw new Error('artifacts must be an array of immutable Caslon artwork references');
  for(const reference of args.artifacts??[]){
    if(!reference||!['map','glyph'].includes(reference.kind)||!component.test(reference.name)||!/^[a-f0-9]{64}$/u.test(reference.sha256??''))throw new Error('invalid composition artifact reference');
    const base=within(root(),'editions',args.edition,'art',reference.sha256),bytes=await readFile(path.join(base,`${reference.kind}.json`),'utf8'),provenance=await readJson(path.join(base,'provenance.json'));
    const artifact=validateCompositionArtifact(reference,bytes,provenance),target=selected[reference.kind==='map'?'maps':'glyphs'];
    if(target.has(reference.name))throw new Error('duplicate composition artifact name');target.set(reference.name,artifact);
  }
  const suppliedMaps=new Map();
  for(const map of args.maps??[]){if(!component.test(map?.name))throw new Error('invalid map name');if(suppliedMaps.has(map.name))throw new Error('duplicate supplied map name');object(map.document);suppliedMaps.set(map.name,map.document);}
  for(const [name,document] of selected.maps){if(suppliedMaps.has(name)&&JSON.stringify(suppliedMaps.get(name))!==JSON.stringify(document))throw new Error('selected map digest differs from supplied map');suppliedMaps.set(name,document);}
  const articleMaps=new Set(values.flatMap(value=>[value.art?.map,value.art?.hero_map]).filter(Boolean)),requiredMaps=new Set([...articleMaps,...pageMaps]);
  if([...suppliedMaps.keys()].sort().join()!==[...requiredMaps].sort().join())throw new Error(`maps must exactly match article art and page references — required [${[...requiredMaps].sort().join(', ')}], supplied [${[...suppliedMaps.keys()].sort().join(', ')}]`);
  const archive=archiveIndex();
  for(const [name,document] of suppliedMaps){if(selected.maps.has(name))continue;const archived=archive.get(name);if(!archived)throw new Error(`map "${name}" is not an authenticated selected artifact or archived map`);const original=typeof archived==='string'?JSON.parse(await readFile(archived,'utf8')):archived;if(JSON.stringify(original)!==JSON.stringify(document))throw new Error(`archived map "${name}" digest differs from supplied map`);}
  const pageGlyphs=new Set(args.pages.flatMap(page=>walkValues(page.document,'glyph')));
  for(const name of selected.glyphs.keys())if(!pageGlyphs.has(name))throw new Error(`selected glyph "${name}" is not referenced by a page`);
  for(const name of pageGlyphs)if(!selected.glyphs.has(name))throw new Error(`page glyph "${name}" requires its authenticated selected artifact`);for(const name of unchecked)await supersedeIndexed(args.edition,location(args.edition,'articles',name),{...await readJson(location(args.edition,'articles',name)),facts_checked_utc:clockOf(corpus.fetched_at)});// no facts check on record: the research time is the honest "as of"
  for(const page of args.pages){await converge(location(args.edition,'history',`pages/${page.name}/${sha(JSON.stringify(page.document)).slice(7)}`),page.document);await supersedeIndexed(args.edition,location(args.edition,'pages',page.name),page.document);}
  for(const [kind,documents] of [['maps',suppliedMaps],['glyphs',selected.glyphs]]){for(const name of await jsonNames(args.edition,kind))if(!documents.has(name))await(await stateAdapter()).removeJson(location(args.edition,kind,name));for(const [name,document] of documents){await converge(location(args.edition,'history',`${kind}/${name}/${sha(JSON.stringify(document)).slice(7)}`),document);await supersede(location(args.edition,kind,name),document);}}
  const fallbacks=Object.keys(LEDGER_FALLBACKS).filter(name=>!filedDesk.includes(name));for(const name of fallbacks)await supersedeIndexed(args.edition,location(args.edition,'desk',name),await LEDGER_FALLBACKS[name](args.edition));const desk=await jsonNames(args.edition,'desk');
  const pageNames=['front','tape'],mapNames=[...suppliedMaps.keys()].sort(),glyphNames=[...selected.glyphs.keys()].sort(),tree={articles,desk,pages:pageNames,maps:mapNames,glyphs:glyphNames,article_digests:await digests(args.edition,'articles',articles),desk_digests:await digests(args.edition,'desk',desk),page_digests:await digests(args.edition,'pages',pageNames),map_digests:await digests(args.edition,'maps',mapNames),glyph_digests:await digests(args.edition,'glyphs',glyphNames)};
  await assertCandidateValidates({edition:args.edition,tree,read:(kind,name)=>readJson(location(args.edition,kind,name)),publicRoot:path.resolve(import.meta.dirname,'../..'),editionsRoot:publicEditionsRoot()});const composition={tree,tree_digest:sha(JSON.stringify(tree)),corpus,compose_gates:composeGateLine(gates),forecasts:gates.forecasts,dissents:gates.dissents};return{...await composedResult(args,composition),...(fallbacks.length?{desk_fallbacks:fallbacks}:{})};
}
const jsonNames=async(edition,kind)=>(await stateAdapter()).jsonNames(within(root(),'editions',edition,kind));
// on-main.json is the host publisher's own proof the edition reached main (clankandslop-private automation/host/publish-hold.mjs); a missing Ledger desk prints as the empty settlement desk (open calls carry) and the stale World Desk Ledger itself files on a refused day.
const isComposed=async edition=>(await jsonNames(edition,'receipts')).some(name=>name.startsWith('composed-'));const publishedOnMain=async edition=>{const marker=await readJson(location(edition,'recovery','on-main')).catch(error=>error.code==='ENOENT'?undefined:Promise.reject(error));return marker?.edition===edition&&/^[a-f0-9]{40}$/u.test(marker?.commit??'');};
const LEDGER_FALLBACKS={'ledger.settlements':async()=>({resolved_last_edition:[]}),'ledger.worlddesk':edition=>staleWorldDesk(edition,{publicRoot:path.resolve(import.meta.dirname,'../..')})},CASLON_DESKS=['caslon.chrome','caslon.weather'];
const run=async(command,args,cwd)=>{const home=path.join(cwd,'.release-home'),temporary=path.join(cwd,'.release-tmp');await mkdir(home,{recursive:true});await mkdir(temporary,{recursive:true});return new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,stdio:'pipe',env:{CI:'1',HOME:home,TMPDIR:temporary,PATH:'/usr/local/bin:/usr/bin:/bin',LANG:'C.UTF-8',TZ:'UTC'}});let stderr='';child.stderr.on('data',chunk=>{if(stderr.length<65536)stderr+=chunk;});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error(`${command} failed: ${stderr.slice(-2000)}`)));});};
export async function makeOwnerWritable(rootDir){
  const entries=await readdir(rootDir,{recursive:true,withFileTypes:true});
  for(const file of [rootDir,...entries.map(entry=>path.join(entry.parentPath??entry.path,entry.name))]){
    const stats=await lstat(file);
    if(stats.isSymbolicLink())continue;
    const mode=stats.mode&0o7777,next=mode|(stats.isDirectory()?0o700:0o600);
    if(next!==mode)await chmod(file,next);
  }
}
// Code from the image, published editions and bylines from the content volume: public-content.mjs.
export const stagePublicSource=(source,temporary,filter)=>stagePublicContent(source,temporary,filter,{makeOwnerWritable});
export async function mergeBundle(from,into){
  // A Spawnfile bundle mounted at this path is a symlink to its backing tree;
  // copy the tree, never the link (the release artifact refuses symlinks).
  await cp(await realpath(from),into,{recursive:true,force:true});
  await makeOwnerWritable(into);
}
async function releaseAction(method,args){
  identity(args);exact(args,['edition','event_key']);
  if(process.env.CLANK_NEWSROOM_AGENT!=='pressman')throw new Error(`${method} may only be called by "pressman"`);
  const compositionReceipt=await authenticatedCurrentComposition(args.edition),release=await adapter('CLANK_NEWSROOM_RELEASE_ADAPTER',[method]);
  return release[method]({args,compositionReceipt,stateRoot:root(),sourceRoot:process.env.CLANK_PUBLIC_SOURCE_ROOT,stagingRoot:process.env.CLANK_RELEASE_STAGING_ROOT,dependencyRoots:(process.env.CLANK_WEBSITE_DEPS_ROOTS??'').split(':').filter(Boolean),assetRoots:(process.env.CLANK_PUBLIC_ASSET_ROOTS??'').split(':').filter(Boolean),helpers:{stagePublicSource,mergeBundle,makeOwnerWritable}});
}
async function operation(name,args,action,resource=name,{cache=true}={}){identity(args);const state=await stateAdapter();return state.runEditionOperation({root:root(),edition:args.edition,operation:name,role:process.env.CLANK_NEWSROOM_AGENT??null,wakeId:args.event_key,request:args,resource,cache,afterCommit:()=>writeEditionIndex(root(),args.edition)},()=>action(args));}
export const qualifySignal=args=>operation('qualify_signal',args,qualifySignalAction,args.source_id===undefined?'qualify_signal':signalKey(args.source_id));
export const recordAssignment=args=>operation('record_assignment',args,recordAssignmentAction);export const amendAssignment=args=>operation('amend_assignment',args,amendAssignmentAction,`assignment/${args.article_id}`);
export const fileArticle=args=>operation('file_article',args,fileArticleAction,async()=>{const {assignment}=await resolveAssignment(args,object(args.article),process.env.CLANK_NEWSROOM_AGENT);return `${assignment.id}/${args.article.revision}`;});
export const recordDissent=args=>operation('record_dissent',args,recordDissentAction,`${args.article_id}/${args.revision}`);
export const recordFreshness=args=>operation('record_freshness_check',args,recordFreshnessAction,`${args.article_id}/${args.revision}`);export const reviewArticle=args=>operation('review_article',args,reviewArticleAction,`${args.article_id}/${args.revision}`);
export const fileDesk=args=>operation('file_desk',args,fileDeskAction,args.name);
export const composeEdition=args=>operation('compose_edition',args,composeEditionAction,'edition',{cache:false});
export const prepareRelease=args=>operation('prepare_release',args,value=>releaseAction('prepareRelease',value),'edition',{cache:false});
export const stageRelease=args=>operation('stage_release',args,value=>releaseAction('stageRelease',value),'edition',{cache:false});
