// The VPS serves the UI and API from the same origin. Only the legacy
// standalone Render UI needs a separate backend URL.
const API_BASE_URL=window.location.hostname==="regionalresearch-ui.onrender.com"
  ?"https://regionalresearch.onrender.com"
  :"";
const REGIONS=["Республика Адыгея","Республика Алтай","Республика Башкортостан","Республика Бурятия","Республика Дагестан","Республика Ингушетия","Кабардино-Балкарская Республика","Республика Калмыкия","Карачаево-Черкесская Республика","Республика Карелия","Республика Коми","Республика Марий Эл","Республика Мордовия","Республика Саха (Якутия)","Республика Северная Осетия — Алания","Республика Татарстан","Республика Тыва","Удмуртская Республика","Республика Хакасия","Чеченская Республика","Чувашская Республика","Алтайский край","Забайкальский край","Камчатский край","Краснодарский край","Красноярский край","Пермский край","Приморский край","Ставропольский край","Хабаровский край","Амурская область","Архангельская область","Астраханская область","Белгородская область","Брянская область","Владимирская область","Волгоградская область","Вологодская область","Воронежская область","Ивановская область","Иркутская область","Калининградская область","Калужская область","Кемеровская область — Кузбасс","Кировская область","Костромская область","Курганская область","Курская область","Ленинградская область","Липецкая область","Магаданская область","Московская область","Мурманская область","Нижегородская область","Новгородская область","Новосибирская область","Омская область","Оренбургская область","Орловская область","Пензенская область","Псковская область","Ростовская область","Рязанская область","Самарская область","Саратовская область","Сахалинская область","Свердловская область","Смоленская область","Тамбовская область","Тверская область","Томская область","Тульская область","Тюменская область","Ульяновская область","Челябинская область","Ярославская область","Москва","Санкт-Петербург","Еврейская автономная область","Ненецкий автономный округ","Ханты-Мансийский автономный округ — Югра","Чукотский автономный округ","Ямало-Ненецкий автономный округ"];

const e={
  region:document.querySelector("#region"),
  regions:document.querySelector("#regions"),
  regionCheckpointBox:document.querySelector("#regionCheckpointBox"),
  regionCheckpointText:document.querySelector("#regionCheckpointText"),
  regionResume:document.querySelector("#regionResumeBtn"),
  regionSaby:document.querySelector("#regionSabyBtn"),
  savedXlsx:document.querySelector("#savedXlsxBtn"),
  savedJson:document.querySelector("#savedJsonBtn"),
  start:document.querySelector("#startBtn"),
  jobsSummary:document.querySelector("#jobsSummary"),
  runtimeMemory:document.querySelector("#runtimeMemory"),
  jobsList:document.querySelector("#jobsList"),
  selectedJob:document.querySelector("#selectedJob"),
  etaCountdown:document.querySelector("#etaCountdown"),
  etaHint:document.querySelector("#etaHint"),
  refreshJobs:document.querySelector("#refreshJobsBtn"),
  billingResume:document.querySelector("#billingResumeBtn"),
  resume:document.querySelector("#resumeBtn"),
  sabyResume:document.querySelector("#sabyResumeBtn"),
  checkpoint:document.querySelector("#checkpointBtn"),
  serviceStatus:document.querySelector("#serviceStatus"),
  cancel:document.querySelector("#cancelBtn"),
  progressCard:document.querySelector("#progressCard"),
  statusTitle:document.querySelector("#statusTitle"),
  statusText:document.querySelector("#statusText"),
  percent:document.querySelector("#percent"),
  bar:document.querySelector("#progressBar"),
  steps:document.querySelector("#steps"),
  contactBox:document.querySelector("#contactBox"),
  error:document.querySelector("#errorBox"),
  resultCard:document.querySelector("#resultCard"),
  resultEyebrow:document.querySelector("#resultEyebrow"),
  resultTitle:document.querySelector("#resultTitle"),
  resultSummary:document.querySelector("#resultSummary"),
  download:document.querySelector("#downloadBtn"),
  downloadJson:document.querySelector("#downloadJsonBtn"),
  downloadAudit:document.querySelector("#downloadAuditBtn"),
  logout:document.querySelector("#logoutBtn")
};

REGIONS.forEach(r=>{const o=document.createElement("option");o.value=r;e.regions.append(o)});

let config=null;
let backendReady=false;
let currentJobId=localStorage.getItem("sat_current_job")||"";
let pollTimer=null;
// Prevent stacked /api/jobs/:id requests if the proxy briefly stalls.
const pollsInFlight=new Set();
let lastPollTransportError="";
let timerTick=null;
let lastProgress=null;
let regionCheckpoint=null;
let regionSabyCheckpoint=null;
let regionCheckpointTimer=null;
let jobsTimer=null;
let lastJobs=[];
let selectedEta=null;
let selectedEtaReceivedAt=0;
let startRequestPending=false;

const LAST_REGION_KEY="sat_last_region";
const BROWSER_CHECKPOINT_STORAGE_KEY="sat_browser_checkpoint_v1";
let browserCheckpointSyncInFlight=null;
let lastBrowserCheckpointSignature="";

e.region.value=localStorage.getItem(LAST_REGION_KEY)||"";

function loadBrowserCheckpointRecord(){
  try{
    const raw=sessionStorage.getItem(BROWSER_CHECKPOINT_STORAGE_KEY);
    if(!raw)return null;
    const record=JSON.parse(raw);
    const checkpoint=record?.checkpoint;
    if(Number(checkpoint?.version)!==1||!String(checkpoint?.region||"").trim())return null;
    return record;
  }catch(err){
    console.warn("Не удалось прочитать checkpoint из sessionStorage:",err);
    return null;
  }
}

function saveBrowserCheckpoint(checkpoint,jobId=""){
  try{
    if(Number(checkpoint?.version)!==1||!String(checkpoint?.region||"").trim())return false;
    sessionStorage.setItem(BROWSER_CHECKPOINT_STORAGE_KEY,JSON.stringify({
      job_id:String(jobId||""),
      saved_at:new Date().toISOString(),
      checkpoint
    }));
    return true;
  }catch(err){
    console.warn("Не удалось сохранить checkpoint в sessionStorage:",err);
    return false;
  }
}

function clearBrowserCheckpoint(region=""){
  try{
    const record=loadBrowserCheckpointRecord();
    if(!region||!record||String(record.checkpoint?.region||"").trim()===String(region||"").trim()){
      sessionStorage.removeItem(BROWSER_CHECKPOINT_STORAGE_KEY);
      lastBrowserCheckpointSignature="";
    }
  }catch{}
}

function browserCheckpointForRegion(region){
  const record=loadBrowserCheckpointRecord();
  const checkpoint=record?.checkpoint;
  if(!checkpoint||String(checkpoint.region||"").trim()!==String(region||"").trim())return null;
  const pipelineVersion=Number(checkpoint.pipeline_version||0);
  return {
    id:String(record.job_id||""),
    region:String(checkpoint.region||""),
    mode:String(checkpoint.source_mode||checkpoint.mode||"full"),
    pipeline_version:pipelineVersion,
    status:String(checkpoint.phase||"")==="completed"?"completed":"resumable",
    phase:String(checkpoint.phase||""),
    completed_stage:Number(checkpoint.completed_stage||0),
    completed_final_batches:Number(checkpoint.completed_final_batches||0),
    created_at:checkpoint.created_at||null,
    updated_at:checkpoint.updated_at||record.saved_at||null,
    compatible:!config?.pipelineVersion||!pipelineVersion||pipelineVersion===Number(config.pipelineVersion),
    source:"browser",
    browser_checkpoint:checkpoint,
    contacts_deferred:Array.isArray(checkpoint.contact_unsearched_ids)?checkpoint.contact_unsearched_ids.length:0,
    continuation_available:Array.isArray(checkpoint.contact_unsearched_ids)&&checkpoint.contact_unsearched_ids.length>0
  };
}

function checkpointTimestamp(checkpoint){
  const parsed=Date.parse(checkpoint?.updated_at||checkpoint?.created_at||"");
  return Number.isFinite(parsed)?parsed:0;
}

function chooseLatestCheckpoint(backendCheckpoint,browserCheckpoint){
  if(!backendCheckpoint)return browserCheckpoint||null;
  if(!browserCheckpoint)return {...backendCheckpoint,source:"backend"};
  const backend={...backendCheckpoint,source:"backend"};
  return checkpointTimestamp(browserCheckpoint)>=checkpointTimestamp(backendCheckpoint)
    ?browserCheckpoint
    :backend;
}

async function syncBrowserCheckpointFromBackend(jobId,summary=null){
  if(!jobId)return false;
  const signature=JSON.stringify({
    jobId,
    phase:summary?.phase||"",
    completed_stage:Number(summary?.completed_stage||0),
    completed_final_batches:Number(summary?.completed_final_batches||0),
    enrichment_completed:Number(summary?.enrichment_completed||0),
    contacts_completed:Number(summary?.contacts_completed||0),
    updated_at:summary?.updated_at||""
  });
  if(signature===lastBrowserCheckpointSignature)return true;
  if(browserCheckpointSyncInFlight)return browserCheckpointSyncInFlight;

  browserCheckpointSyncInFlight=(async()=>{
    try{
      const checkpoint=await api("/api/jobs/"+encodeURIComponent(jobId)+"/checkpoint");
      const saved=saveBrowserCheckpoint(checkpoint,jobId);
      if(saved)lastBrowserCheckpointSignature=signature;
      return saved;
    }catch(err){
      console.warn("Не удалось синхронизировать checkpoint в браузер:",err);
      return false;
    }finally{
      browserCheckpointSyncInFlight=null;
    }
  })();
  return browserCheckpointSyncInFlight;
}

function headers(json=false){
  const h={};
  const token=sessionStorage.getItem("regionalresearch_api_token")||"";
  if(token)h["Authorization"]="Bearer "+token;
  if(json)h["Content-Type"]="application/json";
  return h;
}

function apiUrl(url){
  return API_BASE_URL+(url.startsWith("/")?url:"/"+url);
}

async function api(url,options={}){
  const r=await fetch(apiUrl(url),{
    ...options,
    headers:{...headers(Boolean(options.body)),...(options.headers||{})}
  });
  const data=await r.json().catch(()=>({}));
  if(!r.ok){
    if(r.status===401){
      if(r.headers.get("x-auth-mode")==="browser-session" && API_BASE_URL===""){
        window.location.replace("/login");
        throw new Error("Срок входа истёк. Откройте страницу авторизации.");
      }
      const token=window.prompt("Доступ к исследованию: введите API_ACCESS_TOKEN");
      if(token){sessionStorage.setItem("regionalresearch_api_token",token.trim()); return api(url,options);}
    }
    const err=new Error(data.error||("HTTP "+r.status));
    err.status=r.status;
    err.code=data.code||"";
    err.data=data;
    throw err;
  }
  return data;
}

function formatCheckpointPhase(phase){
  return ({
    starting:"подготовка",
    discovery:"этапы discovery",
    pre_identity:"pre-identity",
    identity:"identity / ИНН",
    final_batches:"финальная подготовка",
    dedupe:"глобальная дедупликация",
    qualification:"финальная qualification",
    final_inn:"финальная проверка ИНН",
    enrichment:"enrichment",
    statistics:"статистика",
    contacts:"контакты",
    saby:"Saby — контакты и транспорт",
    priority:"Этап 13 — итоговый коэффициент",
    completed:"завершено"
  })[phase]||phase||"неизвестный этап";
}

function savedCheckpointDownloadId(){
  // A newer Saby-only child contains the latest enrichment. Fall back to
  // the complete full research, including strictly recoverable Stage13.
  return regionSabyCheckpoint?.id ||
    (["priority","completed"].includes(regionCheckpoint?.phase)?
      regionCheckpoint?.id:"") || "";
}
function updateSavedDownloadControls(){
  const available=Boolean(savedCheckpointDownloadId());
  for(const button of [e.savedXlsx,e.savedJson]){
    button.hidden=!available;
    button.disabled=!available;
  }
}

function renderRegionCheckpoint(checkpoint){
  regionCheckpoint=checkpoint||null;
  const finished=checkpoint?.status==="completed"&&!checkpoint.continuation_available;
  e.regionResume.hidden=Boolean(finished);
  if(!checkpoint){
    e.regionCheckpointBox.hidden=true;
    e.regionResume.disabled=true;
    e.start.textContent="Запустить исследование";
    updateSavedDownloadControls();
    return;
  }

  const updated=checkpoint.updated_at
    ?new Date(checkpoint.updated_at).toLocaleString("ru-RU")
    :"неизвестно";
  const batch=Number(checkpoint.completed_final_batches||0);
  const missingContacts=Number(checkpoint.contacts_deferred||0);
  const missingSaby=Number(checkpoint.saby_deferred||0);
  const sourceText=checkpoint.source==="browser"?"браузер":"backend / SQLite";
  const savedContacts=checkpoint.stage11_completed===true ||
    ["saby","priority","completed"].includes(checkpoint.phase);
  const stageHint=savedContacts
    ?" · этап 11 сохранён · этапы 10–11 повторно не выполняются"
    :checkpoint.phase==="contacts"
      ?" · этап 11: сохранён промежуточный прогресс"
      :"";
  e.regionCheckpointText.textContent=
    (checkpoint.status==="completed"
      ?"Исследование завершено; осталось проверить: контакты "+missingContacts+", Saby "+missingSaby+" · "
      :"Есть незавершённое исследование · ")+formatCheckpointPhase(checkpoint.phase)+
    " · завершено discovery-этапов: "+Number(checkpoint.completed_stage||0)+
    (batch?" · final batches: "+batch:"")+
    " · сохранено: "+updated+
    " · источник: "+sourceText+stageHint+
    (checkpoint.compatible===false?" · версия pipeline несовместима":"");
  e.regionCheckpointBox.hidden=false;
  e.regionResume.disabled=Boolean(finished)||checkpoint.compatible===false;
  e.start.textContent="Начать новое исследование (возможны OpenAI-запросы)";
  // This action may re-enter paid stages; distinguish it from Saby-only.
  e.regionResume.textContent="Продолжить исследование (возможны OpenAI-запросы)";
  updateSavedDownloadControls();
}

function renderRegionSabyCheckpoint(checkpoint){
  regionSabyCheckpoint=checkpoint||null;
  e.regionSaby.hidden=!checkpoint;
  e.regionSaby.disabled=!checkpoint;
  e.regionSaby.classList.toggle("secondary",!checkpoint);
  if(!checkpoint){updateSavedDownloadControls();return;}
  const count=Number(checkpoint.saby_deferred||0);
  const info=checkpoint.saby_bootstrap
    ? "Готовое исследование из SQLite · компаний в исследовании: "+
      Number(checkpoint.saby_total||0)+
      " · для Saby отобрано: "+count+
      " (по проверенным ИНН и необходимым разделам) · исходный результат сохраняется"
    : "В SQLite сохранён незавершённый Saby · компаний осталось: "+count;
  e.regionSaby.textContent=checkpoint.saby_bootstrap
    ? "Дополнить через Saby (без OpenAI)"
    : "Продолжить только Saby (без OpenAI)";
  e.start.textContent="Начать новое исследование (возможны OpenAI-запросы)";
  if(e.regionCheckpointBox.hidden){
    e.regionCheckpointBox.hidden=false;
    e.regionResume.hidden=true;
    e.regionCheckpointText.textContent=info+
      " · без повторения этапов 1–11 и без OpenAI";
  }else{
    e.regionCheckpointText.textContent+=" · "+info;
  }
  updateSavedDownloadControls();
}

async function refreshRegionCheckpoint(){
  const region=e.region.value.trim();
  if(!region){
    renderRegionCheckpoint(null);
    renderRegionSabyCheckpoint(null);
    return;
  }

  const browserCheckpoint=browserCheckpointForRegion(region);
  if(!backendReady){
    renderRegionCheckpoint(browserCheckpoint);
    renderRegionSabyCheckpoint(null);
    return;
  }

  try{
    const data=await api("/api/checkpoints?region="+encodeURIComponent(region)+"&mode=full");
    renderRegionCheckpoint(chooseLatestCheckpoint(data.checkpoint||null,browserCheckpoint));
    renderRegionSabyCheckpoint(data.saby_checkpoint||null);
  }catch(err){
    console.warn("Не удалось проверить checkpoint региона на backend:",err);
    renderRegionCheckpoint(browserCheckpoint);
    renderRegionSabyCheckpoint(null);
  }
}

function scheduleRegionCheckpointRefresh(){
  localStorage.setItem(LAST_REGION_KEY,e.region.value.trim());
  if(regionCheckpointTimer)clearTimeout(regionCheckpointTimer);
  regionCheckpointTimer=setTimeout(refreshRegionCheckpoint,350);
}

function formatDuration(ms){
  const total=Math.max(0,Math.floor(Number(ms||0)/1000));
  const h=Math.floor(total/3600);
  const m=Math.floor((total%3600)/60);
  const s=total%60;
  if(h>0)return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");
  return String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");
}

function stepStateText(item){
  const base=item.detail||({waiting:"ожидает",running:"выполняется",done:"выполнен"}[item.status]||item.status);
  const durationPrefix=item.durationLabel?String(item.durationLabel)+": ":"";
  if(item.status==="running"&&item.startedAt&&!item.completedAt){
    return base+" · "+durationPrefix+formatDuration(Date.now()-Number(item.startedAt));
  }
  // Saby-only can finish an invocation in a resumable waiting state.
  // Show its frozen elapsed time rather than restarting the UI clock.
  if((item.status==="done"||item.durationLabel)&&item.startedAt&&item.completedAt){
    return base+" · "+durationPrefix+formatDuration(Number(item.completedAt)-Number(item.startedAt));
  }
  return base;
}

function renderSteps(statuses){
  if(!Array.isArray(statuses)||!statuses.length)return;
  e.steps.innerHTML="";
  for(const item of statuses){
    const li=document.createElement("li");
    if(item.status==="running")li.classList.add("active");
    if(item.status==="done")li.classList.add("done");
    const dot=document.createElement("span");
    dot.className="dot";
    dot.textContent=String(item.step??"");
    const name=document.createElement("span");
    name.textContent=String(item.name??"");
    const state=document.createElement("span");
    state.className="state";
    state.textContent=String(stepStateText(item));
    li.append(dot,name,state);
    e.steps.append(li);
  }
}



function remainingEtaMs(eta, receivedAt, now=Date.now()){
  if(eta?.status!=="estimated" || !Number.isFinite(Number(eta.remainingMs)))
    return null;
  const elapsed=Math.max(0,now-Number(receivedAt||now));
  return Math.max(0,Number(eta.remainingMs)-elapsed);
}

function etaLabel(eta, receivedAt, now=Date.now()){
  if(eta?.status==="estimated"){
    const remaining=remainingEtaMs(eta,receivedAt,now);
    if(remaining===null)return "Время уточняется";
    if(remaining<1000)return "Пересчитываем прогноз…";
    return "≈ "+formatDuration(Math.ceil(remaining/1000)*1000);
  }
  if(eta?.status==="completed")return "Завершено";
  if(eta?.status==="queued")return "Ожидание очереди";
  if(eta?.status==="memory_wait")return "Ожидание свободной ОЗУ";
  if(eta?.status==="memory_pausing")return "Сохранение перед паузой";
  if(eta?.status==="calibrating")return "Оцениваем скорость этапов…";
  if(eta?.status==="recalibrating")return "Уточняем прогноз…";
  if(eta?.status==="finishing")return "Сохраняем результат…";
  if(eta?.status==="failed")return "Исследование завершилось с ошибкой";
  if(eta?.status==="cancelled")return "Исследование остановлено";
  if(eta?.status==="cancelling")return "Останавливаем…";
  return "Оценка пока недоступна";
}

function updateEtaDisplay(){
  if(!e.etaCountdown)return;
  e.etaCountdown.textContent=etaLabel(selectedEta,selectedEtaReceivedAt);
  e.etaHint.textContent=selectedEta?.reason ||
    "Прогноз появляется после первых этапов и не гарантирует точное время завершения.";
}

function updateJobEtaLabels(){
  if(!e.jobsList)return;
  for(const card of e.jobsList.querySelectorAll(".jobs-item")){
    const job=lastJobs.find(item=>item.id===card.dataset.jobId);
    const details=card.querySelector(".jobs-details");
    if(!job || !details)continue;
    details.textContent=jobStateText(job)+
      (job.state==="active" && job.eta?.status==="estimated"
        ?" · осталось "+etaLabel(job.eta,job.etaReceivedAt)
        :"");
  }
}

function jobStateText(job){
  const names={active:"Выполняется",waiting:"Ожидает",queued:"В очереди",
    completed:"Завершено",failed:"Ошибка",cancelled:"Остановлено",interrupted:"Прервано",
    cancelling:"Останавливается"};
  if(job.phase==="billing_wait")return "Пауза OpenAI · пополните баланс";
  if(job.phase==="memory_paused")return "Пауза по ОЗУ · автовозобновление";
  if(job.phase==="memory_wait")return "Ожидает свободную ОЗУ";
  if(job.memoryPauseRequested)return "Сохраняем данные перед паузой";
  if(job.phase==="saby_memory_wait")return "Saby: освобождаем память для Chromium";
  if(job.state==="waiting"&&job.phase==="queued")
    return "В очереди"+(job.queuePosition?" №"+job.queuePosition:"");
  if(job.state==="active")return names.active+" · "+Math.round(Number(job.percent||0))+"%";
  return names[job.state]||job.state;
}

function renderJobs(payload){
  const jobs=Array.isArray(payload?.jobs)?payload.jobs:[];
  lastJobs=jobs;
  const q=payload?.queue||{};
  const active=jobs.filter(j=>j.state==="active").length;
  const waiting=jobs.filter(j=>j.state==="waiting").length;
  e.jobsSummary.textContent="Активно: "+active+" / "+Number(q.limit||2)+
    (waiting?" · в очереди: "+waiting:"")+
    " · сохранённые исследования доступны из SQLite после перезапуска";
  if(e.billingResume)e.billingResume.hidden=!payload?.billing?.blocked;
  if(payload?.billing?.blocked)e.jobsSummary.textContent+=" · платные запросы приостановлены: баланс OpenAI";
  const memory=payload?.memory||{};
  const nodeMiB=Number(memory.node_rss_mib);
  const allMiB=Number(memory.cgroup_total_mib);
  if(Number.isFinite(nodeMiB)&&Number.isFinite(allMiB)){
    e.runtimeMemory.textContent="ОЗУ: Node.js "+nodeMiB+
      " МиБ · весь сервис с Chromium и кэшем "+allMiB+
      " МиБ · JS-объекты "+Number(memory.node_heap_used_mib||0)+" МиБ";
  }else if(Number.isFinite(nodeMiB)){
    e.runtimeMemory.textContent="ОЗУ Node.js "+nodeMiB+
      " МиБ · JS-объекты "+Number(memory.node_heap_used_mib||0)+
      " МиБ · память Chromium отдельная";
  }else e.runtimeMemory.textContent="Данные об ОЗУ пока недоступны";
  const guard=q.memory;
  if(guard?.enabled){
    const free=Number(guard.availableMiB),reserve=Number(guard.reserveMiB);
    e.runtimeMemory.textContent+=(Number.isFinite(free)?" · доступно "+free+" МиБ":"")+
      (Number.isFinite(reserve)?" · резерв "+reserve+" МиБ":"")+
      (Number.isFinite(guard.effectiveLimit)?" · расчётный допуск по ОЗУ: "+guard.effectiveLimit:"")+
      (Number.isFinite(guard.requiredAvailableMiB)&&!guard.saby_browser?
        " · для следующего запуска нужно "+guard.requiredAvailableMiB+" МиБ":"")+
      (guard.limitedByMemory?" · запуск по памяти ограничен":"")+
      (guard.paused?" · на паузе: "+guard.paused:"");
    if(guard.saby_browser){
      const saby=guard.saby_browser;
      e.runtimeMemory.textContent+=" · приоритет Saby: "+saby.region+
        (saby.state==="waiting"?" (ожидает "+saby.required_available_mib+" МиБ для Chromium)":
          saby.state==="active"?" (Chromium выполняется)":" (сохранение перед паузой)");
    }
  }
  e.jobsList.replaceChildren();
  if(!jobs.length){
    const p=document.createElement("p");
    p.className="note";
    p.textContent="Исследований пока нет. Выберите регион и запустите первое.";
    e.jobsList.append(p);
    return;
  }
  for(const item of jobs){
    const b=document.createElement("button");
    b.type="button";
    b.className="jobs-item"+(item.id===currentJobId?" selected":"");
    b.dataset.jobId=item.id;
    const name=document.createElement("span");
    name.className="jobs-name";
    name.textContent=(item.region||"Регион не указан")+
      (item.mode==="saby_only"?" · только Saby":"");
    const details=document.createElement("span");
    details.className="jobs-details";
    const savedPhases={starting:"начало",discovery:"поиск",pre_identity:"идентификация",identity:"идентификация",
      final_batches:"идентификация",dedupe:"дедупликация",qualification:"квалификация",
      final_inn:"проверка ИНН",enrichment:"обогащение",statistics:"статистика",
      contacts:"контакты",saby:"Saby",priority:"приоритет",completed:"завершено"};
    details.textContent=jobStateText(item)+
      (["waiting","interrupted"].includes(item.state)&&savedPhases[item.checkpointPhase]?
        " · сохранено: "+savedPhases[item.checkpointPhase]+
          (item.checkpointPhase==="discovery"&&Number(item.checkpointStage)>0?
            " "+Number(item.checkpointStage)+"/9":""):"")+
      (item.state==="active" && item.eta?.status==="estimated"
        ?" · осталось "+etaLabel(item.eta,item.etaReceivedAt)
        :"");
    b.append(name,details);
    b.onclick=()=>{void activateJob(item.id,{changeRegion:true});};
    e.jobsList.append(b);
  }
}

async function refreshJobs(){
  if(!backendReady)return;
  try{
    const state=await api("/api/jobs");
    const receivedAt=Date.now();
    renderJobs({...state,jobs:(state.jobs||[]).map(job=>({...job,etaReceivedAt:receivedAt}))});
    if(!currentJobId&&lastJobs.length){
      await activateJob(lastJobs[0].id,{changeRegion:true});
    }
  }catch(error){
    console.warn("Не удалось обновить список заданий:",error);
    e.jobsSummary.textContent="Список исследований временно недоступен: "+error.message;
  }
}

async function activateJob(id,{changeRegion=false}={}){
  if(!id)return;
  if(pollTimer){clearInterval(pollTimer);pollTimer=null;}
  currentJobId=id;
  localStorage.setItem("sat_current_job",id);
  const item=lastJobs.find(job=>job.id===id);
  if(changeRegion&&item?.region){
    e.region.value=item.region;
    localStorage.setItem(LAST_REGION_KEY,item.region);
    void refreshRegionCheckpoint();
  }
  e.selectedJob.textContent="Выбрано: "+(item?.region||e.region.value.trim()||"регион")+
    " · "+id;
  selectedEta=null;
  selectedEtaReceivedAt=0;
  updateEtaDisplay();
  e.progressCard.hidden=false;
  e.resultCard.hidden=true;
  e.error.hidden=true;
  e.error.textContent="";
  e.resume.hidden=true;
  e.resume.disabled=true;
  e.sabyResume.hidden=true;
  e.sabyResume.disabled=true;
  e.checkpoint.hidden=true;
  e.checkpoint.disabled=true;
  renderJobs({jobs:lastJobs,queue:{limit:config?.maxActiveFullJobs||2}});
  await poll();
  if(currentJobId===id)pollTimer=setInterval(poll,2000);
}

function setControlsRunning(running){
  // Running the selected study must never block launching another region.
  e.start.disabled=!backendReady||startRequestPending;
  e.cancel.disabled=!running;
  if(running){
    e.resume.disabled=true;
    e.sabyResume.disabled=true;
    e.checkpoint.disabled=true;
  }
}

function resetIdleState(){
  currentJobId="";
  localStorage.removeItem("sat_current_job");
  lastProgress=null;
  selectedEta=null;
  selectedEtaReceivedAt=0;
  updateEtaDisplay();
  if(pollTimer){clearInterval(pollTimer);pollTimer=null;}
  e.error.hidden=true;
  e.error.textContent="";
  e.resultCard.hidden=true;
  e.contactBox.hidden=true;
  e.progressCard.hidden=true;
  e.cancel.disabled=true;
  e.resume.hidden=true;
  e.resume.disabled=true;
  e.sabyResume.hidden=true;
  e.sabyResume.disabled=true;
  e.checkpoint.hidden=true;
  e.checkpoint.disabled=true;
  regionCheckpoint=null;
  regionSabyCheckpoint=null;
  updateSavedDownloadControls();
  e.regionSaby.hidden=true;
  e.regionSaby.disabled=true;
  e.regionCheckpointBox.hidden=true;
  e.regionResume.disabled=true;
  e.start.textContent="Запустить исследование";
  if(backendReady)e.start.disabled=false;
  if(config?.steps){
    renderSteps((config.steps||[]).map((name,i)=>({
      step:i+1,
      name,
      status:"waiting",
      detail:"ожидает"
    })));
  }
}

function setProgress(p){
  lastProgress=p||{};
  const value=Math.max(0,Math.min(100,Number(p.percent||0)));
  e.percent.textContent=value+"%";
  e.bar.style.width=value+"%";
  renderSteps(p.statuses);

  const labels={
    queued:"В очереди",
    billing_wait:"Пауза: баланс OpenAI исчерпан",
    memory_wait:"Ожидание оперативной памяти",
    memory_paused:"Исследование на паузе по памяти",
    starting:"Подготовка",
    research:"Исследование",
    dedupe:"Объединение и дедупликация",
    google_ai:"Поиск контактов",
    saby:"Saby: контакты и транспорт",
    saby_memory_wait:"Saby: ожидание памяти для Chromium",
    priority:"Этап 13: приоритет покупателей",
    qualification:"Identity, дедупликация и A/B/C",
    completed:"Готово",
    cancelled:"Остановлено",
    saby_paused:"Saby приостановлен — данные сохранены"
  };
  e.statusTitle.textContent=labels[p.phase]||"Исследование";

  if(p.memoryPauseRequested){
    e.statusTitle.textContent="Сохранение перед паузой по памяти";
    e.statusText.textContent="Завершаем текущий безопасный пакет, сохраняем результат в SQLite.";
    e.contactBox.hidden=true;
  }else if(p.phase==="billing_wait"){
    e.statusText.textContent="Прогресс сохранён. После пополнения баланса нажмите кнопку продолжения платных исследований.";
    e.contactBox.hidden=true;
  }else if(p.phase==="memory_paused"||p.phase==="memory_wait"){
    e.statusText.textContent=p.phase==="memory_paused"?
      "Контрольная точка сохранена. Исследование автоматически продолжится при достаточной свободной ОЗУ.":
      "Запуск автоматически возобновится при достаточной свободной ОЗУ.";
    e.contactBox.hidden=true;
  }else if(p.phase==="saby_memory_wait"){
    e.statusText.textContent="Контрольная точка сохранена. Другие исследования освобождают память; Chromium откроется автоматически при достаточном запасе ОЗУ.";
    e.contactBox.hidden=true;
  }else if(p.phase==="queued"){
    e.statusText.textContent="Ожидание запуска · позиция "+Number(p.queuePosition||1);
    e.contactBox.hidden=true;
  }else if(p.phase==="google_ai"){
    const cur=Number(p.contactCurrent||0);
    const total=Number(p.contactTotal||0);
    const s=p.contactStats||{};
    e.statusText.textContent="Поиск и проверка контактов";
    e.contactBox.hidden=false;
    e.contactBox.textContent=
      "Обработано компаний: "+cur+" / "+total+
      (p.contactCompany?" · "+p.contactCompany:"")+
      (s.ok!==undefined
        ?" · найдено: "+(s.ok||0)+", недоступно: "+(s.unavailable||0)+", не найдено: "+(s.notFound||0)
        :"");
  }else if(p.phase==="saby"||p.phase==="saby_paused"){
    const stats=p.sabyStats||{};
    if(p.girboStats){
      const g=p.girboStats;
      e.statusText.textContent="ГИР БО ФНС: проверка выручки";
      e.contactBox.hidden=false;
      e.contactBox.textContent="Проверено: "+Number(g.processed||0)+" / "+Number(g.scheduled||0)+
        " · выручка: +"+Number(g.added||0);
      return;
    }
    if(p.publicContactStats){
      const c=p.publicContactStats;
      e.statusText.textContent="Дополнительный поиск контактов в открытых источниках";
      e.contactBox.hidden=false;
      e.contactBox.textContent="Проверено: "+Number(c.current||0)+" / "+Number(c.total||0)+
        " · телефоны: +"+Number(c.phone_added||0)+" · почта: +"+Number(c.email_added||0);
      return;
    }
    e.statusText.textContent=p.phase==="saby_paused"
      ?"Автоматические попытки восстановления завершены. Результат доступен для скачивания."
      :stats.restarting?"Повторное подключение к Saby · "+Number(stats.browserRestarts||0)+
        " / "+Number(stats.maxBrowserRestarts||2)
      :stats.phaseLabel||"Проверка контактов и грузовых автомобилей в Saby";
    e.contactBox.hidden=false;
    e.contactBox.textContent=(stats.passCount?
      "Проход "+stats.passIndex+"/"+stats.passCount+" · "+Number(stats.passProcessed||0)+" / "+Number(stats.passTotal||0)+" · ":
      "")+"Посещено компаний: "+Number(p.sabyCurrent||0)+
      " / "+Number(p.sabyTotal||0)+
      (Number.isFinite(stats.verified)?" · подтверждено: "+stats.verified:"")+
      (stats.skippedLegalCessation?" · прекращена деятельность: "+stats.skippedLegalCessation:"")+
      " · телефоны: +"+Number(stats.phonesAdded||0)+
      (stats.phoneCoverage?" ("+Number(stats.phoneCoverage.with_phone||0)+" / "+Number(stats.phoneCoverage.rows||0)+")":"")+
      " · транспорт: +"+Number(stats.transportsAdded||0)+
      " · на проверку: "+Number(stats.review||0)+
      (stats.passIndex===1&&Number.isFinite(stats.retryPending)?" · кандидатов на повтор: до "+stats.retryPending:"")+
      (stats.retrySkippedScopedEmpty?" · подтверждено пустых запросов: "+stats.retrySkippedScopedEmpty:"")+
      (stats.regionalTiming?.segments>1&&Number.isSafeInteger(stats.regionalTiming.recorded_active_ms)&&
        stats.regionalTiming.recorded_active_ms>=0?
        " · учтённое время прохода: "+formatDuration(stats.regionalTiming.recorded_active_ms)+
        (stats.regionalTiming.prior_time_unknown?" (предыдущая история неполная)":" (без перерывов между запусками)"):"")+
      (p.sabyRecoveryText?" · "+p.sabyRecoveryText:"");
  }else if(p.phase==="priority"){
    e.contactBox.hidden=true;
    e.statusText.textContent="Этап 13: каталог моделей и OpenAI для неизвестных типов (при необходимости)";
  }else{
    e.contactBox.hidden=true;
    e.statusText.textContent=p.step?("Этап "+p.step):"";
  }
}

async function poll(restoring=false){
  if(!currentJobId)return;
  const requestedJobId=currentJobId;
  if(pollsInFlight.has(requestedJobId))return;
  pollsInFlight.add(requestedJobId);
  try{
    const d=await api("/api/jobs/"+encodeURIComponent(requestedJobId));
    if(requestedJobId!==currentJobId)return;
    // A transient proxy error is not a failed study. Clear the red banner
    // when this same job is reachable again, but preserve unrelated errors.
    if(lastPollTransportError && e.error.textContent===lastPollTransportError){
      e.error.hidden=true;
      e.error.textContent="";
    }
    lastPollTransportError="";
    selectedEta=d.eta||null;
    selectedEtaReceivedAt=Date.now();
    updateEtaDisplay();
    e.selectedJob.textContent="Выбрано: "+(d.region||"регион")+" · "+requestedJobId;
    e.progressCard.hidden=false;
    setProgress(d.progress||{});

    // Saby-only already saves each company in durable SQLite. Repeatedly
    // copying its entire multi-hundred-company checkpoint to sessionStorage
    // wastes memory, serializes large JSON and adds HTTP load for no benefit.
    if(!config?.durableCheckpoints&&d.mode!=="saby_only"&&d.resume_available&&d.checkpoint){
      if(!d.progress?.memoryPauseRequested&&
        !["memory_paused","memory_wait","saby_memory_wait"].includes(d.progress?.phase))
        void syncBrowserCheckpointFromBackend(requestedJobId,d.checkpoint);
    }

    const sabyCanResume=Number(d.checkpoint?.saby_deferred||0)>0 &&
      ["saby","completed"].includes(d.checkpoint?.phase);
    if(d.state==="completed"){
      if(pollTimer){clearInterval(pollTimer);pollTimer=null;}
      setControlsRunning(false);
      e.resume.hidden=d.mode==="saby_only"||!d.continuation_available;
      e.resume.disabled=d.mode==="saby_only"||!d.continuation_available;
      e.resume.textContent="Продолжить исследование (возможны OpenAI-запросы)";
      e.sabyResume.hidden=!sabyCanResume;
      e.sabyResume.disabled=!sabyCanResume;
      e.checkpoint.hidden=!d.resume_available;
      e.checkpoint.disabled=!d.resume_available;
      e.resultCard.hidden=false;
      const r=d.result||{};
      const sabyOutstanding=Number(r.saby?.deferred||0)>0 &&
        Number(r.saby?.scheduled||0)>0;
      const sabyInterrupted=(Boolean(r.saby?.browserError||r.saby?.circuitOpen) ||
        (Number(r.saby?.scheduled||0)>0 &&
          Number(r.saby?.processed||0)===0)) && Number(r.saby?.scheduled||0)>0;
      const paused=(d.mode==="saby_only"&&d.checkpoint?.phase==="saby") ||
        (d.mode!=="saby_only"&&(sabyInterrupted||sabyOutstanding));
      e.resultEyebrow.textContent=paused?"Частичный результат":"Готово";
      e.resultTitle.textContent=paused?
        (d.mode==="saby_only"
          ?"Saby приостановлен — все собранные данные сохранены"
          :"Исследование сохранено · Saby требует продолжения"):
        "Итоговый файл сформирован";
      if(paused)e.statusTitle.textContent="Saby: продолжение доступно";
      const c=r.counts||{};
      const g=r.contacts||{};
      e.sabyResume.textContent=d.mode==="saby_only"&&r.saby?.fullSweepCompleted
        ?"Повторить Saby для неподтверждённых компаний"
        :"Продолжить только Saby (без OpenAI)";
      // Saby-only reuses the source contact_stats, which is NOT the last
      // Saby attempt and can lack a total counter. Never label it as Saby work.
      const contactSummary=d.mode==="saby_only"
        ? "Saby за запуск: обработано "+Number(r.saby?.processed||0)+
          ", подтверждены данные по "+Number(r.saby?.verified||0)+
          ". Всего завершено через Saby: "+
          Number(d.checkpoint?.saby_completed||0)+"."
        : "Проверено компаний: "+Number(g.total||0)+
          ", контакты подтверждены для "+Number(g.ok||0)+".";
      e.resultSummary.textContent=
        "Прямые покупатели: "+(c.direct_buyers||0)+
        ", посредники: "+(c.intermediaries||0)+
        ", лизинг: "+(c.leasing||0)+
        ". "+contactSummary+
        (paused?" Автоматические переподключения: "+
          Number(r.saby?.browserRestarts||0)+
          ". Данные сохранены; продолжение Saby доступно через эту страницу."+
          (r.saby?.browserError
            ?" Причина остановки Saby: "+
              String(r.saby.browserError).slice(0,190)+".":""):"")+
        (r.quality
          ?" Финальная проверка: A "+(r.quality.grades?.A||0)+
            ", B "+(r.quality.grades?.B||0)+
            ", C "+(r.quality.grades?.C||0)+
            ", REVIEW "+(r.quality.review_records||0)+
            ", исключены "+(r.quality.excluded_records||0)+
            ", без подтверждённого ИНН "+(r.quality.without_inn_commercial||0)+"."
          :"")+
        (d.continuation_available
          ?" Отложено: контакты "+Number(d.checkpoint?.contacts_deferred||0)+
            ", Saby "+Number(d.checkpoint?.saby_deferred||0)+
            (d.mode==="saby_only"
              ?(r.saby?.fullSweepCompleted
                ?". Вся очередь Saby проверена. Неподтверждённые карточки сохранены; повторный обход необязателен."
                :". Можно продолжить только Saby без OpenAI.")
              :". Выберите подходящий способ продолжения.")
          :"");
      return;
    }

    if(d.state==="failed"||d.state==="cancelled"||d.state==="interrupted"){
      if(pollTimer){clearInterval(pollTimer);pollTimer=null;}
      setControlsRunning(false);
      e.resume.hidden=d.mode==="saby_only"||!d.resume_available;
      e.resume.disabled=d.mode==="saby_only"||!d.resume_available;
      e.sabyResume.hidden=!sabyCanResume;
      e.sabyResume.disabled=!sabyCanResume;
      e.checkpoint.hidden=!d.resume_available;
      e.checkpoint.disabled=!d.resume_available;
      e.resume.textContent="Продолжить исследование (возможны OpenAI-запросы)";
      e.statusTitle.textContent=d.state==="interrupted"?"Прервано при остановке сервера":d.state==="cancelled"?"Остановлено":"Ошибка";
      e.statusText.textContent=d.state==="cancelled"
        ?(d.error||"Исследование остановлено пользователем.")
        :d.state==="interrupted"?(d.resume_available?
          "Сохранённые данные доступны. Продолжение может повторить незавершённый платный запрос.":
          "Сохранённая контрольная точка недоступна. Автоматический повтор не выполнялся."):
          "Исследование завершилось с ошибкой.";
      if(d.state==="failed"){
        e.error.hidden=false;
        e.error.textContent="Ошибка: "+(d.error||"задание завершилось с ошибкой")+
          (d.resume_available?" · Доступно продолжение с последнего checkpoint.":"");
      }
      if(restoring&&d.state==="cancelled"&&!d.resume_available){
        resetIdleState();
      }
      return;
    }

    if(d.state==="cancelling"){
      setControlsRunning(true);
      e.cancel.disabled=true;
      e.statusTitle.textContent="Останавливаем";
      e.statusText.textContent="Прерываем активные запросы…";
      return;
    }

    setControlsRunning(true);
    e.resume.hidden=true;
    e.sabyResume.hidden=true;
    e.checkpoint.hidden=!d.resume_available;
    e.checkpoint.disabled=!d.resume_available;
  }catch(err){
    if(requestedJobId!==currentJobId)return;
    if(err?.status===404){
      const region=e.region.value.trim();
      resetIdleState();
      if(region)await refreshRegionCheckpoint();
      return;
    }
    lastPollTransportError=String(err?.message||"Ошибка связи с сервером");
    e.error.hidden=false;
    e.error.textContent=lastPollTransportError;
  }finally{
    pollsInFlight.delete(requestedJobId);
  }
}

async function start(){
  if(startRequestPending)return;
  const region=e.region.value.trim();
  if(!region){
    alert("Выберите или введите регион.");
    return;
  }

  // A fresh run may repeat paid discovery/identity/contact queries.
  // Do not silently replace the user's existing Saby-only work.
  if((regionSabyCheckpoint?.id||regionCheckpoint?.id) &&
     !confirm("Для региона уже есть сохранённое исследование. Новое исследование может "
       +"снова расходовать бюджет OpenAI. Продолжить именно НОВОЕ исследование?"))
    return;
  localStorage.setItem(LAST_REGION_KEY,region);
  startRequestPending=true;
  e.start.disabled=true;
  e.error.hidden=true;
  e.error.textContent="";
  try{
    const d=await api("/api/jobs",{
      method:"POST",
      body:JSON.stringify({region,mode:"full",startFresh:true})
    });
    clearBrowserCheckpoint(region);
    renderRegionCheckpoint(null);
    renderRegionSabyCheckpoint(null);
    await refreshJobs();
    await activateJob(d.id);
  }catch(err){
    if(err.code==="REGION_JOB_ACTIVE"&&err.data?.existingJobId){
      await refreshJobs();
      await activateJob(err.data.existingJobId);
    }else{
      e.error.hidden=false;
      e.error.textContent=err.message;
    }
  }finally{
    startRequestPending=false;
    e.start.disabled=!backendReady;
    void refreshJobs();
  }
}

async function startRegionResume(){
  const checkpoint=regionCheckpoint;
  if(!checkpoint)return;

  e.error.hidden=true;
  e.resultCard.hidden=true;
  e.contactBox.hidden=true;
  e.progressCard.hidden=false;
  e.regionResume.disabled=true;
  setControlsRunning(true);

  try{
    const payload={mode:"resume"};
    if(checkpoint.source==="browser"&&checkpoint.browser_checkpoint){
      payload.checkpoint=checkpoint.browser_checkpoint;
    }else if(checkpoint.id){
      payload.checkpointId=checkpoint.id;
    }else if(checkpoint.browser_checkpoint){
      payload.checkpoint=checkpoint.browser_checkpoint;
    }else{
      throw new Error("Checkpoint для продолжения недоступен");
    }

    const d=await api("/api/jobs",{
      method:"POST",
      body:JSON.stringify(payload)
    });
    if(checkpoint.source==="browser"&&checkpoint.browser_checkpoint){
      saveBrowserCheckpoint(checkpoint.browser_checkpoint,d.id);
    }
    renderRegionCheckpoint(null);
    await refreshJobs();
    await activateJob(d.id);
  }catch(err){
    e.regionResume.disabled=false;
    setControlsRunning(false);
    e.error.hidden=false;
    e.error.textContent=err.message;
  }
}

// Only persisted SQLite snapshots are accepted by this endpoint. No full
// paid research pipeline is invoked, and the original checkpoint is retained.
async function startSabyOnly(checkpointId,button){
  if(!checkpointId)return;
  if(button)button.disabled=true;
  e.error.hidden=true;
  e.error.textContent="";
  try{
    const d=await api("/api/jobs",{
      method:"POST",
      body:JSON.stringify({mode:"saby_only",checkpointId})
    });
    renderRegionCheckpoint(null);
    renderRegionSabyCheckpoint(null);
    await refreshJobs();
    await activateJob(d.id);
  }catch(err){
    if(err.code==="REGION_JOB_ACTIVE"&&err.data?.existingJobId){
      await refreshJobs();
      await activateJob(err.data.existingJobId);
    }else{
      e.error.hidden=false;
      e.error.textContent=err.code==="SABY_CHECKPOINT_STALE"
        ?"Сохранён более новый checkpoint Saby. Выберите регион для продолжения."
        :err.message;
      void refreshRegionCheckpoint();
    }
  }finally{
    if(button)button.disabled=false;
  }
}

async function resumeFromCheckpoint(){
  if(!currentJobId)return;
  e.error.hidden=true;
  e.resume.disabled=true;
  e.checkpoint.disabled=true;
  setControlsRunning(true);

  try{
    const d=await api("/api/jobs/"+encodeURIComponent(currentJobId)+"/resume",{method:"POST"});
    e.resume.hidden=true;
    e.checkpoint.hidden=true;
    await refreshJobs();
    await activateJob(d.id);
  }catch(err){
    e.resume.disabled=false;
    e.checkpoint.disabled=false;
    setControlsRunning(false);
    e.error.hidden=false;
    e.error.textContent=err.message;
  }
}

async function downloadCheckpoint(){
  if(!currentJobId)return;
  try{
    const checkpoint=await api("/api/jobs/"+encodeURIComponent(currentJobId)+"/checkpoint");
    saveBrowserCheckpoint(checkpoint,currentJobId);
    const blob=new Blob([JSON.stringify(checkpoint,null,2)],{type:"application/json"});
    const u=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=u;
    a.download="regionalresearch-checkpoint-"+currentJobId+".json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(u),1000);
  }catch(err){
    e.error.hidden=false;
    e.error.textContent=err.message;
  }
}

async function cancel(){
  if(!currentJobId)return;
  e.cancel.disabled=true;
  try{
    await api("/api/jobs/"+encodeURIComponent(currentJobId)+"/cancel",{method:"POST"});
  }catch(err){
    e.error.hidden=false;
    e.error.textContent=err.message;
  }
}

async function download(format="xlsx"){
  if(!currentJobId)return;
  try{
    const endpoint=format==="json"?"/download-json":format==="audit"?"/download-audit":"/download";
    const r=await fetch(apiUrl("/api/jobs/"+encodeURIComponent(currentJobId)+endpoint),{
      headers:headers(false)
    });
    if(!r.ok){
      if(r.status===401 && r.headers.get("x-auth-mode")==="browser-session"){
        window.location.replace("/login");
        return;
      }
      const d=await r.json().catch(()=>({}));
      throw new Error(d.error||("HTTP "+r.status));
    }
    const b=await r.blob();
    const cd=r.headers.get("content-disposition")||"";
    const m=cd.match(/filename\*=UTF-8''([^;]+)/i);
    const filename=m?decodeURIComponent(m[1]):(format==="json"?"SAT_result.json":format==="audit"?"SAT_result_audit.xlsx":"SAT_result.xlsx");
    const u=URL.createObjectURL(b);
    const a=document.createElement("a");
    a.href=u;
    a.download=filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(u),1000);
  }catch(err){
    e.error.hidden=false;
    e.error.textContent=err.message;
  }
}

async function downloadSaved(format="xlsx"){
  const id=savedCheckpointDownloadId();
  if(!id)return;
  try{
    const endpoint=format==="json"?"/download-json":"/download";
    const r=await fetch(apiUrl("/api/checkpoints/"+encodeURIComponent(id)+endpoint),{
      headers:headers(false)
    });
    if(!r.ok){
      if(r.status===401&&r.headers.get("x-auth-mode")==="browser-session"){
        window.location.replace("/login");return;
      }
      const data=await r.json().catch(()=>({}));
      throw Error(data.error||("HTTP "+r.status));
    }
    const blob=await r.blob();
    const cd=r.headers.get("content-disposition")||"";
    const match=cd.match(/filename\*=UTF-8''([^;]+)/i);
    const fallback=format==="json"?"SAT_saved.json":"SAT_saved.xlsx";
    const filename=match?decodeURIComponent(match[1]):fallback;
    const url=URL.createObjectURL(blob);
    const anchor=document.createElement("a");
    anchor.href=url;anchor.download=filename;
    document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){
    e.error.hidden=false;
    e.error.textContent=String(error?.message||error);
  }
}

function setServiceStatus(text,state=""){
  if(!e.serviceStatus)return;
  e.serviceStatus.textContent=text;
  e.serviceStatus.dataset.state=state;
}

async function waitForBackend(){
  e.start.disabled=true;
  e.resume.disabled=true;
  e.checkpoint.disabled=true;
  setServiceStatus("Сервис запускается…","starting");

  while(!backendReady){
    try{
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),90000);
      const r=await fetch(apiUrl("/health"),{
        signal:controller.signal,
        cache:"no-store"
      });
      clearTimeout(timeout);

      if(r.ok){
        const health=await r.json().catch(()=>({}));
        backendReady=true;
        const runtime=health.runtime==="local"?"локально":"на сервере";
        setServiceStatus(
          "Сервис готов к работе ("+runtime+"). Checkpoint: SQLite, логи: отдельные файлы.",
          "ready"
        );
        if(!currentJobId)e.start.disabled=false;
        if(e.region.value.trim())await refreshRegionCheckpoint();
        return true;
      }
    }catch{}

    setServiceStatus("Сервис запускается…","starting");
    await new Promise(resolve=>setTimeout(resolve,3000));
  }
}

e.refreshJobs.onclick=()=>void refreshJobs();
e.region.oninput=scheduleRegionCheckpointRefresh;
e.region.onchange=()=>{
  localStorage.setItem(LAST_REGION_KEY,e.region.value.trim());
  void refreshRegionCheckpoint();
};
e.regionResume.onclick=startRegionResume;
e.regionSaby.onclick=()=>void startSabyOnly(regionSabyCheckpoint?.id,e.regionSaby);
e.savedXlsx.onclick=()=>void downloadSaved("xlsx");
e.savedJson.onclick=()=>void downloadSaved("json");
if(e.billingResume)e.billingResume.onclick=async()=>{
  if(!window.confirm("Баланс OpenAI API пополнен? Продолжить платные исследования?"))return;
  e.billingResume.disabled=true;
  try{await api("/api/billing/resume",{method:"POST"});await refreshJobs();}
  catch(error){e.error.hidden=false;e.error.textContent=String(error?.message||error);}
  finally{e.billingResume.disabled=false;}
};
e.start.onclick=start;
e.resume.onclick=resumeFromCheckpoint;
e.sabyResume.onclick=()=>void startSabyOnly(currentJobId,e.sabyResume);
e.checkpoint.onclick=downloadCheckpoint;
e.cancel.onclick=cancel;
e.download.onclick=()=>download("xlsx");
e.downloadJson.onclick=()=>download("json");
e.downloadAudit.onclick=()=>download("audit");
if(e.logout)e.logout.onclick=async()=>{
  await fetch("/api/auth/logout",{method:"POST",credentials:"same-origin"}).catch(()=>{});
  window.location.assign("/login");
};

timerTick=setInterval(()=>{
  if(lastProgress?.statuses)renderSteps(lastProgress.statuses);
  updateEtaDisplay();
  updateJobEtaLabels();
},1000);

(async()=>{
  await waitForBackend();
  try{
    config=await api("/api/config");
    if(e.logout)e.logout.hidden=!Boolean(config.webSessionAuth);
    if(config.webSessionAuth)sessionStorage.removeItem("regionalresearch_api_token");
    renderSteps((config.steps||[]).map((name,i)=>({
      step:i+1,
      name,
      status:"waiting",
      detail:"ожидает"
    })));

    await refreshJobs();
    if(!jobsTimer)jobsTimer=setInterval(refreshJobs,4000);
    if(currentJobId){
      try{
        const d=await api("/api/jobs/"+encodeURIComponent(currentJobId));
        e.progressCard.hidden=false;
        setProgress(d.progress||{});
        await poll(true);
        if(!["completed","failed","cancelled","interrupted"].includes(d.state)&&!pollTimer){
          pollTimer=setInterval(poll,2000);
        }
      }catch(err){
        if(err?.status===404){
          resetIdleState();
          if(e.region.value.trim())await refreshRegionCheckpoint();
        }else{
          throw err;
        }
      }
    }else if(e.region.value.trim()){
      await refreshRegionCheckpoint();
    }
  }catch(err){
    e.error.hidden=false;
    e.error.textContent="Не удалось загрузить конфигурацию: "+err.message;
  }
})();
