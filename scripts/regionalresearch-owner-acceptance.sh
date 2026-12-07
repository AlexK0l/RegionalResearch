#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9 || { echo UPDATE_ALREADY_RUNNING; exit 1; }
LOG=/root/regionalresearch-owner-acceptance-install-$(date -u +%Y%m%d-%H%M%S).log
python3 -u - <<'PY' 2>&1 | tee "$LOG"
import os, re, json, time, sqlite3, shutil, subprocess, hashlib
from contextlib import closing
from pathlib import Path

APP=Path('/opt/regionalresearch')
S='regionalresearch'
OLD='bf527df5b34835e8bb9f6db12f11a4290a4892a9'
NEW='75be0e4ede678e23ea78e534a54d9eb759cac26f'
SOURCE='21a1b37d-71a1-4341-b556-82672f1a98ba'
SWEEP='d902599a-3838-4beb-bdf7-2dd77cbbba31'
TICKET='f893ad86-592b-494f-b51d-54ccf7c34616'
FILE_SHA='8e4ab9a83e09c69aee97d7c5edff8fcf6071f1e3424858d32826b1985659e3d5'
RECEIPT='cfc021aed008f1bb1100dc6bcf0f0037a78b006b947e807f907afd0d0c282aed'
STAMP=time.strftime('%Y%m%d-%H%M%S',time.gmtime())
BACKUP=Path('/var/backups/regionalresearch/owner-acceptance-'+STAMP)
DROP=Path('/run/systemd/system/regionalresearch.service.d/zz-owner-acceptance-'+STAMP+'.conf')
os.chdir(APP)

def need(ok,msg):
    if not ok: raise RuntimeError(msg)

def run(*args,capture=False,**kw):
    kw.setdefault('stdout',subprocess.PIPE if capture else None)
    p=subprocess.run(list(map(str,args)),check=True,text=True,**kw)
    return p.stdout.strip() if capture else None

def prop(k):
    return run('systemctl','show',S,'-p',k,'--value',capture=True)

def git(*args):
    return run('sudo','-n','-u','regionalresearch','env','GIT_TERMINAL_PROMPT=0','git',*args,capture=True)

def process_env(pid):
    env={}
    for item in Path('/proc/'+str(pid)+'/environ').read_bytes().split(b'\0'):
        if b'=' in item:
            k,v=item.split(b'=',1);env[os.fsdecode(k)]=os.fsdecode(v)
    return env

def nodecall(js,*args):
    pid=int(prop('MainPID'))
    need(pid>1,'SERVICE_PID_UNAVAILABLE')
    node=os.readlink('/proc/'+str(pid)+'/exe')
    return json.loads(run(node,'--env-file=.env','--input-type=module','-',*args,
        capture=True,env=process_env(pid),input=js,stderr=subprocess.PIPE))

def snapshot():
    return nodecall(r'''
import path from "node:path";
import {createHash} from "node:crypto";
const r=await fetch("http://127.0.0.1:10000/api/jobs",{headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN},signal:AbortSignal.timeout(15000)});
if(!r.ok)throw Error("HTTP_"+r.status);
const d=await r.json();if(!Array.isArray(d.jobs))throw Error("QUEUE_FORMAT");
const lower=(key,def)=>String(process.env[key]??def).trim().toLowerCase();
const account=String(process.env.SABY_LOGIN||"").trim().toLowerCase();
if(!account)throw Error("SABY_ACCOUNT_REQUIRED");
console.log(JSON.stringify({jobs:d.jobs.map(j=>({id:j.id,region:j.region,mode:j.mode,state:j.state,phase:j.phase??j.progress?.phase,percent:j.percent??j.progress?.percent})),
db:path.resolve(process.env.CHECKPOINT_DB_PATH||(process.env.RENDER?"/tmp/regionalresearch/checkpoints.sqlite":"data/checkpoints.sqlite")),
ledger:path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),account: createHash("sha256").update(account).digest("hex"),
version:Number(process.env.PIPELINE_VERSION||1),config:{native:lower("SABY_STAGE12_XLSX_PIPELINE_ENABLED","false"),
slots:lower("SABY_STAGE12_EXPORT_MAX_PENDING","1"),overlap:lower("SABY_STAGE12_LOOKUP_OVERLAP","poll"),priorityAI:lower("STAGE13_AI_SABY_ONLY_ENABLED","false"),
acceptanceSource:lower("SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID",""),acceptanceSweep:lower("SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID","")}}));
''')

def ro(db):
    c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=30)
    c.row_factory=sqlite3.Row
    return c

def source_cursor(db,version):
    with closing(ro(db)) as c:
        r=c.execute('SELECT region,phase,status,pipeline_version,payload FROM research_checkpoints WHERE id=?',(SOURCE,)).fetchone()
        need(r is not None and r['region']=='Рязанская область' and r['phase']=='saby' and
            r['status']=='resumable' and r['pipeline_version']==version,'SOURCE_CHECKPOINT_CHANGED')
        cp=json.loads(r['payload']);s=cp.get('saby_pass_state') or {}
        attempted=s.get('attempted') or [];planned=s.get('planned_inns') or []
        need(s.get('strategy')=='full_card_v3' and s.get('xlsx_pipeline_id')==SWEEP and
            s.get('phase_index')==0 and len(planned)==413 and len(set(planned))==413 and
            len(attempted)==364 and len(set(attempted))==364 and
            all(k.startswith('full:') and k[5:] in planned for k in attempted),'SOURCE_CURSOR_CHANGED')
        return {'phase':'saby','planned':413,'full_attempted':364,'retry_attempted':0,'sweep_id':SWEEP,
            'payload_sha256':hashlib.sha256(r['payload'].encode('utf-8')).hexdigest()}

def idle(db):
    with closing(ro(db)) as c:
        for table in ('queued_research_jobs','memory_paused_jobs'):
            need(c.execute('SELECT count(*) FROM '+table).fetchone()[0]==0,'DURABLE_QUEUE_NOT_IDLE')

def receipt(ledger,account):
    root=ledger/account
    need(root.is_dir() and root.resolve()==root and not (root/'account.lock').exists(),'ACCOUNT_NOT_IDLE')
    files=list(root.glob('sweep-*/ledger.json'))
    need(0<len(files)<=1024,'ACCOUNT_LEDGER_MISSING')
    found=[]
    keys=set()
    for f in files:
        need(f.is_file() and not f.is_symlink() and f.resolve()==f,'UNSAFE_LEDGER_PATH')
        data=json.loads(f.read_text())
        need(data.get('version')==3 and isinstance(data.get('items'),list),'LEDGER_FORMAT')
        for t in data['items']:
            need(t['state'] in ('parsed','fallback'),'UNRESOLVED_EXPORT_EXISTS')
            k=t.get('receipt_key')
            if k:
                need(k not in keys,'DUPLICATE_RECEIPT')
                keys.add(k)
            if t['id']==TICKET:
                found.append((f,t))
    need(len(keys)<=9000 and len(found)==1,'RECEIPT_SCOPE_CHANGED')
    f,t=found[0]
    need(f.parent.name=='sweep-'+SWEEP and t['state']=='parsed' and
         t['owner']['inn']=='6221003459' and t['receipt_key']==RECEIPT and
         t['file_sha256']==FILE_SHA,'RECOVERED_RECEIPT_CHANGED')
    need((f.parent/('observation-'+TICKET+'.json')).is_file(),'RECOVERED_OBSERVATION_MISSING')
    return {'state':'parsed','inn':t['owner']['inn'],'export_receipts':len(keys),'file_sha256':FILE_SHA}

def clean_dropin():
    if DROP.exists():
        DROP.unlink();run('systemctl','daemon-reload')

def save_env(content,meta):
    f=APP/('.env.owner-acceptance-'+STAMP)
    try:
        with f.open('xb') as out:
            out.write(content);os.fchown(out.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(out.fileno(),meta.st_mode&0o777);out.flush();os.fsync(out.fileno())
        os.replace(f,APP/'.env')
    finally:
        if f.exists():f.unlink()

def set_env(content,key,value):
    pattern=re.compile(r'(?m)^[ \t]*(?:export[ \t]+)?'+re.escape(key)+r'[ \t]*=.*$')
    matches=pattern.findall(content)
    need(len(matches)<=1,'DUPLICATE_SETTING_'+key)
    return pattern.sub(key+'='+value,content,count=1) if matches else content.rstrip('\n')+'\n'+key+'='+value+'\n'

def space(db,ledger):
    with closing(ro(db)) as c:
        size=c.execute('PRAGMA page_count').fetchone()[0]*c.execute('PRAGMA page_size').fetchone()[0]
    ledgersize=sum(f.stat().st_size for f in ledger.rglob('*') if f.is_file() and not f.is_symlink())
    required=size+ledgersize+1073741824
    free=shutil.disk_usage(BACKUP.parent).free
    print('DISK_SPACE_MIB available='+str(free//1048576),'required='+str((required+1048575)//1048576))
    need(free>required,'INSUFFICIENT_BACKUP_SPACE')

def preflight(node,env,db):
    # Real recovered observation, actual immutable regional rows, and the
    # candidate's importer. Only an in-memory clone is ever changed.
    js=r'''
import {DatabaseSync} from "node:sqlite";
import {readSabyStage12LocalReceipts} from "./src/sabyStage12ExportStore.js";
import {sabyLocalReceiptDisposition,planSabyLocalReceiptImport} from "./src/sabyStage12LocalReplay.js";
import {sabyEligibleRows,sabyInn,applySabyEnrichment} from "./src/sabyEnrichment.js";
import path from "node:path";
const [db,source,sweep,sha]=process.argv.slice(2);
const need=(ok,c)=>{if(!ok)throw Error("ACCEPTANCE_PREFLIGHT_"+c)};
let payload;const c=new DatabaseSync(db,{readOnly:true});
try{payload=JSON.parse(c.prepare("SELECT payload FROM research_checkpoints WHERE id=?").get(source).payload)}finally{c.close()}
const local=await readSabyStage12LocalReceipts({directory:path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),account:process.env.SABY_LOGIN,sweepId:sweep});
need(local,"STORE");
const x=await local.cached("6221003459");
need(x?.ticket.file_sha256===sha&&x.observation.fleet?.exported_rows===70,"RECOVERED_FILE");
const selected=sabyEligibleRows(payload.final_result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible.filter(e=>sabyInn(e.row["ИНН"])==="6221003459");
need(selected.length===1,"EXACT_ROW");
const {row,transport}=selected[0],disposition=sabyLocalReceiptDisposition(row,x.ticket);
need(disposition==="local_import"||disposition==="already_applied","LOCAL_DISPOSITION_"+disposition);
let imported=null;
if(disposition==="local_import"){
  const plan=planSabyLocalReceiptImport({...x,row,transport,phoneOwners:new Map()});
  need(plan.record?.workbook_import?.file_sha256===sha,"IMPORT_RECORD");
  const clone=structuredClone(row),a=applySabyEnrichment(clone,plan.record,{transport});
  need(a.status==="ok"&&clone.__evidence?.saby?.workbook_import?.file_sha256===sha,"APPLICATION");
  imported={reported:clone.__evidence.saby.workbook_fleet?.count??null,
    candidate:clone.__evidence.saby.workbook_import.candidate_fleet?.count??null,
    fleet_status:clone.__evidence.saby.workbook_import.fleet_status};
}
console.log(JSON.stringify({disposition,exported_rows:70,imported,read_only:true,new_saves:0}));
'''
    result=json.loads(run(node,'--max-old-space-size=256','--env-file=.env','--input-type=module','-',db,SOURCE,SWEEP,FILE_SHA,
       env=env,input=js,capture=True))
    print('LOCAL_REPLAY_PREFLIGHT_VERIFIED',json.dumps(result,ensure_ascii=False))

def launch():
    # One normal UI API submission only. Never retry an uncertain POST.
    return nodecall(r'''
const id=process.argv[2];
const r=await fetch("http://127.0.0.1:10000/api/jobs",{method:"POST",
headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN,"Content-Type":"application/json"},
body:JSON.stringify({mode:"saby_only",checkpointId:id}),signal:AbortSignal.timeout(30000)});
const j=await r.json();
if(r.status!==202){console.log(JSON.stringify({ok:false,status:r.status,code:j.code||"API_REJECTED"}))}
else if(!/^[a-f0-9-]{36}$/.test(j.id||"")||j.mode!=="saby_only"||j.resumedFrom!==id){throw Error("UNEXPECTED_SUBMISSION_RESPONSE")}
else console.log(JSON.stringify({ok:true,id:j.id,region:j.region,mode:j.mode,resumedFrom:j.resumedFrom}));
''',SOURCE)

installed=False
drained=False
queue_verified=False
start_attempted=False
env_original=None
env_meta=None
try:
    need(os.geteuid()==0,'RUN_AS_ROOT')
    print('=== VERIFY LIVE VERSION AND ACCEPTANCE SCOPE ===')
    need(prop('ActiveState')=='active','SERVICE_NOT_ACTIVE')
    head=git('rev-parse','HEAD')
    before=snapshot()
    expected_config={'native':'true','slots':'1','overlap':'poll','priorityAI':'false',
       'acceptanceSource':SOURCE,'acceptanceSweep':SWEEP}
    if head==NEW:
        need(before['config']==expected_config,'INSTALLED_CONFIG_CHANGED')
        print('ACCEPTANCE_ALREADY_INSTALLED_NO_NEW_JOB')
        for j in before['jobs']:
            if j['region']=='Рязанская область':print('REGIONAL_JOB',json.dumps(j,ensure_ascii=False))
        raise SystemExit(0)
    need(head==OLD,'UNEXPECTED_REVISION')
    need(before['config']=={**expected_config,'acceptanceSource':'','acceptanceSweep':''},'UNEXPECTED_RUNTIME_CONFIG')
    git('diff','--quiet','HEAD','--','src','public','scripts','test','server.js','package.json','package-lock.json','docs','.env.example')
    git('fetch','origin','feat/saby-stage12-rebuild')
    need(git('rev-parse','FETCH_HEAD')==NEW,'REMOTE_REVISION_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    git('diff','--quiet',OLD,NEW,'--','data','exports','package.json','package-lock.json')
    need(not prop('ExecStop'),'CUSTOM_EXECSTOP')
    db=Path(before['db']);ledger=Path(before['ledger'])
    need(db==APP/'data/checkpoints.sqlite' and db.is_file() and ledger.is_dir() and ledger.resolve()==ledger,'UNEXPECTED_RUNTIME_PATH')
    need(not any(j['state'] in ('active','waiting','cancelling') for j in before['jobs']),'RESEARCH_QUEUE_NOT_IDLE')
    idle(db)
    cursor=source_cursor(db,before['version'])
    print('SOURCE_CURSOR',json.dumps(cursor,ensure_ascii=False))
    print('RECOVERED_RECEIPT',json.dumps(receipt(ledger,before['account']),ensure_ascii=False))
    env_original=(APP/'.env').read_bytes();env_meta=(APP/'.env').stat()
    updated_env=set_env(env_original.decode('utf-8'),'SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID',SOURCE)
    updated_env=set_env(updated_env,'SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID',SWEEP)
    pid=int(prop('MainPID'));node=os.readlink('/proc/'+str(pid)+'/exe');service_env=process_env(pid)
    space(db,ledger)
    BACKUP.mkdir(parents=True,mode=0o700)
    (BACKUP/'jobs-before.json').write_text(json.dumps(before,ensure_ascii=False,indent=2),encoding='utf-8')
    (BACKUP/'source-cursor.json').write_text(json.dumps(cursor,ensure_ascii=False,indent=2),encoding='utf-8')
    shutil.copy2('.env',BACKUP/'.env');os.chmod(BACKUP/'.env',0o600)
    DROP.parent.mkdir(parents=True,exist_ok=True)
    DROP.write_text('[Service]\nKillMode=mixed\nKillSignal=SIGTERM\nTimeoutStopSec=infinity\nSendSIGKILL=no\n')
    run('systemctl','daemon-reload')
    need(prop('KillMode')=='mixed' and prop('TimeoutStopUSec')=='infinity' and prop('SendSIGKILL')=='no','UNSAFE_STOP_CONFIG')
    since='@'+str(int(time.time())-1)
    print('=== GRACEFUL STOP ===')
    run('systemctl','stop',S)
    need(prop('ActiveState')=='inactive' and prop('MainPID')=='0','SERVICE_NOT_STOPPED')
    log=run('journalctl','-u',S,'--since',since,'--no-pager','-o','cat','--grep=SERVICE_SHUTDOWN_DRAINED',capture=True)
    need('[SERVICE_SHUTDOWN_DRAINED]' in log,'SHUTDOWN_NOT_CONFIRMED')
    clean_dropin();drained=True
    print('SERVICE_SHUTDOWN_DRAINED')
    idle(db);need(source_cursor(db,before['version'])==cursor,'SOURCE_CHANGED_DURING_STOP')
    receipt(ledger,before['account']);queue_verified=True
    print('=== VERIFIED BACKUP ===')
    space(db,ledger)
    with closing(ro(db)) as src, closing(sqlite3.connect(BACKUP/'checkpoints.sqlite')) as dst:
        src.backup(dst,pages=512,sleep=0.1)
        need(dst.execute('PRAGMA quick_check').fetchall()==[('ok',)],'SQLITE_BACKUP_INVALID')
    os.chmod(BACKUP/'checkpoints.sqlite',0o600)
    shutil.copytree(ledger,BACKUP/'saby-native-exports',symlinks=True)
    print('BACKUP_VERIFIED',BACKUP)
    print('=== INSTALL SCOPED ACCEPTANCE CANDIDATE ===')
    git('checkout','--detach',NEW);installed=True
    need(git('rev-parse','HEAD')==NEW,'INSTALL_REVISION_MISMATCH')
    for f in git('diff','--name-only',OLD,NEW).splitlines():
        if f.endswith(('.js','.mjs')):run(node,'--check',f)
    preflight(node,service_env,db)
    save_env(updated_env.encode('utf-8'),env_meta)
    Path('/root/regionalresearch-owner-acceptance.since').write_text(time.strftime('%Y-%m-%d %H:%M:%S UTC',time.gmtime())+'\n')
    start_attempted=True
    run('systemctl','start',S)
    after=None
    for _ in range(60):
        try:after=snapshot();break
        except Exception:time.sleep(2)
    need(after is not None,'API_NOT_READY')
    need(all(after[k]==before[k] for k in ('db','ledger','account','version')) and after['config']==expected_config,'ACCEPTANCE_CONFIG_NOT_VERIFIED')
    need(not any(j['state'] in ('active','waiting','cancelling') for j in after['jobs']),'QUEUE_NOT_IDLE_AFTER_START')
    need(source_cursor(db,before['version'])==cursor,'SOURCE_CHANGED_BEFORE_ACCEPTANCE')
    (BACKUP/'jobs-after.json').write_text(json.dumps(after,ensure_ascii=False,indent=2),encoding='utf-8')
    print('UPDATE_COMPLETE',NEW)
    print('POLL_REMAINS_DEFAULT')
    print('=== START NORMAL SABY-ONLY FIRST-PASS ACCEPTANCE ===')
    try:j=launch()
    except Exception:
        print('ACCEPTANCE_SUBMISSION_UNCERTAIN_DO_NOT_REPEAT')
        raise RuntimeError('CHECK_UI_OR_API_JOBS_BEFORE_RETRY')
    need(j.get('ok') is True,'ACCEPTANCE_API_REJECTED '+str(j.get('status'))+' '+str(j.get('code')))
    (BACKUP/'acceptance-job.json').write_text(json.dumps(j,ensure_ascii=False,indent=2),encoding='utf-8')
    Path('/root/regionalresearch-owner-acceptance.job').write_text(j['id']+'\n')
    print('ACCEPTANCE_JOB_STARTED',j['id'],j['region'])
    print('FIRST_PASS_ONLY; RETRY_QUEUE_PRESERVED; NO_OPENAI')
    print('BACKUP='+str(BACKUP))
except SystemExit:
    raise
except BaseException as e:
    print('UPDATE_ERROR',type(e).__name__,str(e))
    state=prop('ActiveState')
    if state=='deactivating':
        print('GRACEFUL_STOP_IN_PROGRESS_NO_FORCE_KILL')
    else:
        clean_dropin()
        if drained and queue_verified and not start_attempted and prop('MainPID')=='0':
            if installed:git('checkout','--detach',OLD)
            if env_original is not None:save_env(env_original,env_meta)
            run('systemctl','start',S)
            print('PREVIOUS_VERSION_RESTARTED_WITH_DURABLE_QUEUE')
        elif start_attempted:print('DO_NOT_ROLL_BACK_DATABASE_AFTER_START')
        elif drained:print('DURABLE_QUEUE_NOT_VERIFIED_SERVICE_LEFT_STOPPED')
    print('BACKUP='+str(BACKUP))
    raise SystemExit(1)
PY
echo "LOG=$LOG"
