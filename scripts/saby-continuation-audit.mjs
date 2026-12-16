// Run from the application root. Read only. No browser or external API.
// Pass the child job UUID and its parent UUID. Feed short-iso-precise
// journal lines from both runs on stdin. The JSON is for private review.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createInterface} from 'node:readline';
const [child,parent]=process.argv.slice(2);
const uuid=s=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const requireOk=(v,code)=>{if(!v)throw Error(code)};
const hash=s=>createHash('sha256').update(s).digest('hex');
const env=process.env;
const read=file=>{const st=fs.lstatSync(file);requireOk(st.isFile()&&st.size<64*1024*1024,'INVALID_FILE');return JSON.parse(fs.readFileSync(file,'utf8'))};
const tick=(obj,key,by=1)=>{obj[key]=(obj[key]||0)+by};
const safe=s=>typeof s==='string'&&/^[a-zA-Z0-9_]{1,90}$/.test(s)&&!Object.hasOwn(Object.prototype,s)?s:'unknown';
const codes=()=>Object.create(null);
const unique=a=>new Set(a).size;
const codeName='SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME';
const corp=s=>typeof s==='string'&&/^\d{10}$/.test(s);
const caption=s=>typeof s==='string'&&s.length<=300&&!/[\r\n@]|https?:|\d{10}/i.test(s)?s:null;
async function get(route){
  const res=await fetch('http://127.0.0.1:10000/api/jobs/'+route,{headers:{Authorization:'Bearer '+env.API_ACCESS_TOKEN.trim()},redirect:'error',signal:AbortSignal.timeout(30000)});
  requireOk(res.ok,'HTTP_'+res.status);
  return res.json();
}
function runStats(){
  return {started:false,finished:false,from_attempts:null,plans:[],visits:codes(),review:codes(),aliases:codes(),
    by_phase:codes(),order_phase:codes(),rejected_by_code:codes(),rollup:null,
    ip_name_reviews:0,late_seen:0,late_reconciled:0,deferrals:0,clicks:0,orders:[],parsed:0,rejected:0,
    checkpoints_ms:0,steps:codes(),readiness:codes(),timeouts:codes(),same_card:0,
    session_count:0,export_steps_ms:codes(),fleet_outcomes:codes(),first_log:null,last_log:null};
}
// Summarize the two passes independently. A retry is a visit, not an
// additional Excel order. Never expose raw page text or arbitrary log fields.
const numbers=(source,fields)=>Object.fromEntries(fields.filter(k=>Number.isSafeInteger(source?.[k])&&source[k]>=0)
  .map(k=>[k,source[k]]));
function summary(d){
  const counts=["commercial","eligible","invalid","duplicates","unresolved","phones_missing",
    "emails_missing","employees_missing","revenue_missing","fleet_missing","prior_saby_evidence"];
  return {before:numbers(d.baseline,counts),after:numbers(d.after,counts),
    completed:d.full_sweep_completed===true,no_openai_requests:d.no_openai_requests===true,
    timing:numbers(d.regional_timing,["segments","recorded_active_ms","segment_ms"]),
    workload:numbers(d.regional_workload,["attempts","unique_visited","repeat_visits","owners_with_repeats"]),
    scheduling:numbers(d.retry_scheduling,["companies","contact_sections_avoided","fleet_sections_avoided","visits_avoided"]),
    native:numbers(d.native_metrics,["cacheHits","visibleCards","cardFallbacks","reusedLookups","recoveredReceipts","blockedRecoveries"])};
}
async function main(){
  requireOk(uuid(child)&&uuid(parent)&&child!==parent,'JOB_IDS');
  requireOk(env.API_ACCESS_TOKEN?.trim()&&env.SABY_LOGIN?.trim(),'CONFIG');
  const account=hash(env.SABY_LOGIN.trim().toLowerCase());
  const a=runStats(),b=runStats(),jobs=new Map([[parent,a],[child,b]]);
  const problems=new Set(),outcomes=new Map(),people=new Set(),attempts=new Set();
  const prepareMs=new Map(),namePhases=new Map();let active=null,phase="unknown";
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    if(line.length>200000)continue;
    const m=/\[([A-Z_0-9]+)\] (\{.*\})\s*$/.exec(line);if(!m)continue;
    const k=m[1];let d;try{d=JSON.parse(m[2])}catch{continue}
    if(k==='JOB_START'){active=jobs.get(d.id);if(active){prepareMs.clear();phase="unknown";requireOk(d.mode==='saby_only'&&!active.started,'AMBIGUOUS_RUN');active.started=true}continue}
    if(!active)continue;
    const time=line.split(' ',1)[0];
    if(/^\d{4}-\d{2}-\d{2}T/.test(time)&&Number.isFinite(Date.parse(time))){
      active.first_log??=time;active.last_log=time;
    }
    if(k==='JOB_FINISH'){if(jobs.get(d.id)===active){active.finished=true;active=null}continue}
    const s=active,i=d.inn;
    if(k==='SABY_WHOLE_REGION_START'){
      if(s===b)requireOk(d.source_job_id===parent,'WRONG_PARENT');
      s.from_attempts=d.prior_attempts;s.new_openai_requests=d.new_openai_requests;
    }
    if(k==='SABY_WHOLE_REGION_RESULT')s.rollup=summary(d);
    if(k==='SABY_SECTION_PLAN'){
      phase=safe(d.phase);
      s.plans.push({phase,scheduled:d.scheduled,visited:d.visited});
    }
    if(k==='SABY_SECTION_TIMING'||k==='SABY_SECTION_REVIEW'){
      const agg=s.by_phase[safe(d.phase)]??={totals:codes(),review:codes(),requested:codes()};
      if(k==='SABY_SECTION_TIMING'){
        for(const [key,n] of Object.entries(numbers(d,["visit_ms","checkpoint_ms","saved_card_hits","saved_card_misses",
          "full_searches","ready_contacts_ms","ready_financials_ms","ready_fleet_ms","contacts_ms","financials_ms","fleet_ms"])))
          tick(agg.totals,key,n);
        const sections=["contacts","financials","trucks"].filter(key=>d[key]===true).join("+");
        tick(agg.requested,sections||"unspecified");
      }else tick(agg.review,safe(d.code));
    }
    if(k==='SABY_SECTION_TIMING'){
      const key=d.phase+':'+i; if(attempts.has(key))tick(s.visits,'repeat_same_phase');
      attempts.add(key);tick(s.visits,safe(d.phase));s.checkpoints_ms+=Number(d.checkpoint_ms)||0;
    }
    if(k==='SABY_SECTION_REVIEW'){
      tick(s.review,safe(d.code));
      if(d.code==='card_legal_name_unverified'){
        if(corp(i)){
          problems.add(i);
          if(!namePhases.has(i))namePhases.set(i,new Set());
          namePhases.get(i).add(safe(d.phase));
        }
        else if(/^\d{12}$/.test(i)){s.ip_name_reviews++;people.add(i)}
      }
    }
    if(k==='SABY_FLEET_OUTCOME'&&corp(i)){outcomes.set(i,safe(d.status));tick(s.fleet_outcomes,safe(d.status))}
    if(k==='SABY_FULL_CARD_READY'){
      tick(s.readiness,safe(d.section));
      if(d.status==='budget_exhausted')tick(s.timeouts,safe(d.section));
    }
    if(k==='SABY_INDIVIDUAL_LOOKUP'&&d.stage==='registered_alias_outcome')
      tick(s.aliases,[safe(d.reason),safe(d.public_verification?.reason),safe(d.private_registry?.reason)].join('/'));
    if(k!=='SABY_STAGE12_XLSX')continue;
    switch(d.stage){
      case 'stage12_xlsx_session':s.session_count++;break;
      case 'stage12_owner_step':{
        const ms=Number(d.elapsed_ms)||0;
        tick(s.steps,safe(d.operation),ms);
        if(d.operation==='prepare')prepareMs.set(i,ms);
        else if(s.orders.includes(i)||d.operation==='submit')tick(s.export_steps_ms,safe(d.operation),ms);
        break;
      }
      case 'late_export_ui':s.late_seen++;break;
      case 'late_export_reconciled':if(d.new_save===false)s.late_reconciled++;break;
      case 'stage12_owner_deferred':s.deferrals++;break;
      case 'save_click_start':s.clicks++;break;
      case 'stage12_export_in_flight':if(corp(i)){s.orders.push(i);tick(s.order_phase,phase);tick(s.export_steps_ms,'prepare',prepareMs.get(i)||0)}break;
      case 'stage12_export_parsed':s.parsed++;break;
      case 'stage12_export_rejected':s.rejected++;tick(s.rejected_by_code,safe(d.parse_code));break;
      case 'stage12_same_card_supplement':s.same_card++;break;
    }
  }
  requireOk(a.started&&b.started&&b.from_attempts!=null,'JOURNAL_INCOMPLETE');
  const cp=await get(child+'/checkpoint'),s=cp.saby_pass_state;
  requireOk(cp.saby_continuation_source_job_id===parent&&cp.source_mode==='saby'&&
    cp.saby_continuation_root_job_id===cp.saby_whole_region_run?.root_source_id&&
    cp.saby_continuation_root_job_id===env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID&&
    uuid(s?.xlsx_pipeline_id)&&Array.isArray(s.attempted),'CHECKPOINT_SCOPE');
  const dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||'data/saby-native-exports',account,'sweep-'+s.xlsx_pipeline_id);
  const items=read(path.join(dir,'ledger.json')).items;
  requireOk(Array.isArray(items)&&items.every(t=>uuid(t.id)&&corp(t.owner?.inn)),'LEDGER_FORMAT');
  const stats=codes(),rejected=new Map(),ledgerInns=new Set(),issues=[];
  for(const t of items){
    const inn=t.owner.inn;ledgerInns.add(inn);tick(stats,safe(t.state));
    if(!['parsed','fallback'].includes(t.state))continue;
    if(t.state==='fallback'&&t.reason!=='parse_failed')continue;
    const file=path.join(dir,(t.state==='parsed'?'observation-':'rejected-')+t.id+'.json');
    if(!fs.existsSync(file)){issues.push('missing_artifact');continue}
    const x=read(file);
    if(!t.receipt_key||x.id!==t.id||x.receipt_key!==t.receipt_key){issues.push('receipt_mismatch');continue}
    if(t.state==='parsed'){
      const ident=x.observation?.identity;
      if(!x.observation||ident?.inn!==inn||ident?.kpp!==t.owner.kpp||ident?.status!=='matched_export'||
        x.sha!==hash(JSON.stringify(x.observation)))issues.push('observation_mismatch');
    }else{
      if(x.inn!==inn||!Number.isSafeInteger(x.byte_count)||!/^[a-f0-9]{64}$/.test(x.file_sha256)){issues.push('rejection_mismatch');continue}
      if(x.reason===codeName)rejected.set(inn,{bytes:x.byte_count,sha256:x.file_sha256,owner:caption(t.owner.name),
        kpp:t.owner.kpp,registered_pair:Boolean(t.owner.registered_alias),last_fleet:outcomes.get(inn)||null});
    }
  }
  const sources=new Map();
  for(const list of ['direct_buyers','intermediaries','leasing'])for(const row of cp.final_result[list]){
    const i=String(row['ИНН']||'').trim();if(corp(i))sources.set(i,sources.has(i)?null:row);
  }
  const rows=[];
  const db=new DatabaseSync(path.resolve(env.SABY_COMPANY_REGISTRY_PATH||'data/saby_companies.sqlite'),{readOnly:true});
  try{
    db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=3500;BEGIN');
    const query=db.prepare("SELECT DISTINCT o.kpp,json_extract(p.projection,'$.name') AS name,json_extract(p.projection,'$.ogrn') AS ogrn FROM observations o JOIN sources s ON s.id=o.source_id JOIN payloads p ON p.hash=o.payload_hash WHERE s.account=? AND o.inn=? AND s.kind='bulk' ORDER BY o.kpp,name,ogrn LIMIT 11");
    for(const i of new Set([...problems,...rejected.keys()])){
      const row=sources.get(i),bulk=query.all(account,i),v=row?.__evidence?.girbo_finance_backfill?.projection;
      rows.push({inn:i,source:caption(row?.['Организация']),name_review:problems.has(i),
        name_review_phases:[...(namePhases.get(i)||[])],rejection:rejected.get(i)||null,
        bulk_truncated:bulk.length>10,bulk:bulk.slice(0,10).map(x=>({name:caption(x.name),kpp:x.kpp,ogrn:/^\d{13}$/.test(x.ogrn)?x.ogrn:null,
          same_triplet_as_saved_report:!!v&&v.inn===i&&v.kpp===x.kpp&&/^\d{13}$/.test(x.ogrn)&&v.ogrn===x.ogrn}))});
    }
  }finally{db.close()}
  const all=[...a.orders,...b.orders],receipts=items.map(x=>x.receipt_key).filter(Boolean);
  for(const run of [a,b]){run.order_count=run.orders.length;delete run.orders}
  const keys=s.attempted,stored=new Set(keys);
  const result={version:2,parent:a,child:b,checkpoint:{phase:safe(cp.phase),phase_index:s.phase_index,
    retry:keys.filter(x=>x.startsWith('retry:')).length,unique_visited:unique(keys.map(x=>x.split(':')[1])),
    cursor_duplicate_keys:keys.length-stored.size,stored_visits_without_log:keys.filter(k=>!attempts.has(k)).length,
    full:keys.filter(x=>x.startsWith('full:')).length,attempts:keys.length,finished:cp.saby_stats?.fullSweepCompleted===true,
    circuit_open:cp.saby_stats?.circuitOpen,pass_total:cp.saby_stats?.passTotal,pass_done:cp.saby_stats?.passProcessed,
    pending_deferrals:Object.keys(s.xlsx_owner_deferrals||{}).length,
    workbook_counters:s.xlsx_metrics?{ordered:s.xlsx_metrics.acknowledged,parsed:s.xlsx_metrics.parsed,rejected:s.xlsx_metrics.rejected}:null,
    deferred:cp.saby_stats?.deferred,blocked:cp.saby_stats?.xlsxBlocked,logged_visits_absent:[...attempts].filter(k=>!stored.has(k)).length},
    sweep:{states:stats,duplicate_inns:items.length-ledgerInns.size,duplicate_receipts:receipts.length-unique(receipts),
      repeat_inn_in_log:all.length-unique(all),orders_missing_from_ledger:all.filter(i=>!ledgerInns.has(i)).length,
      artifact_issues:issues},ip_unique:people.size,corporate_unique:problems.size,rejections:rejected.size,rows};
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  console.error('AUDIT_OK',JSON.stringify({full:result.checkpoint.full,retry:result.checkpoint.retry,
    attempts:keys.length,unique_visited:result.checkpoint.unique_visited,job_finished:b.finished,
    sweep_finished:result.checkpoint.finished,states:stats,issues:issues.length,repeat_orders:result.sweep.repeat_inn_in_log,
    duplicate_receipts:result.sweep.duplicate_receipts,after:b.rollup?.after}));
}
main().catch(e=>{console.error('AUDIT_STOP',/^[A-Z_0-9]{1,65}$/.test(e.message)?e.message:e.code||'READ_FAILURE');process.exitCode=1});
