// Saby browser adapter. Ported from the supplied saby_agent.py, but with a
// single persistent Playwright session, bounded DOM polling, independent
// contacts/truck recovery, and no Google Sheets or paid OpenAI dependencies.
import path from "node:path";
import { chromium,errors as playwrightErrors } from "playwright";
import { extractSabyPhoneDetails } from "./phoneExport.js";
import { readSabyFinancials,validSabyFinancialEvidence } from "./sabyFinancials.js";
import {requireSabyExportOwnerProof,readSabyExportInitialOwner,matchSabyVerifiedExportAlias} from "./sabyExportOwnerRecovery.js";
import {readSabyExportFleetIndex} from "./sabyExportFleetIndex.js";
import {readSabyExportAtomicSnapshot,readSabyExportAtomicBundle} from "./sabyExportAtomicSnapshot.js";
import {storedSabyNavigationHint,safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {submitSabyCompanySearch,waitForSabySearchHydration}
  from "./sabySearch.js";
import {recoverSabyExactNameCandidate,eligibleSabyNameRecovery} from "./sabyNameSearchRecovery.js";
import {observeSabySearchTransport,shouldRecoverSilentSabySearch,
  trackSabySessionSockets,hasSabySessionSocketTracker}
  from "./sabySearchTransport.js";
import {SABY_CATALOG_URL,openSabyCatalog,rememberSabyCatalogOrigin,
  forgetSabyCatalogOrigin,rememberSabyEmptyCatalog,rememberSabySettledCatalog,
  rememberSabyResolvedCatalog,noteSabyCatalogColdFallback} from "./sabyCatalogNavigation.js";
import {scanSabySelectedResultAnchor,selectSabyStableObservedLink,resolveSabyDetailFromCatalog} from "./sabyCatalogLinkResolver.js";
import {readScopedSabyEmpty,scopedSabyEmptyConfirmed} from "./sabyScopedSearchEmpty.js";
import {prepareUnfilteredSabySearch,readDirectSabyCatalog,expandSabyAnyStatus} from "./sabyDirectSearchCatalog.js";
import {inspectCatalogSurfaces} from "./sabyBulkCatalogUi.js";
import {createSabyVisitPublicVerifier} from "./sabyPublicRegisteredIdentity.js";
import {readSabySearchState,classifySabySearchZeroState,
  isUnconfirmedSabyZeroResult,createSabySettledZeroWatch} from "./sabySearchState.js";
import {verifySabyCard,sabyCardRoute,safeCardDiagnostic,
  classifySabyCardReviewCode} from "./sabyCard.js";
import {createSabyInitialDetailGate,recoverSabyStalledInitialDetail} from "./sabyInitialDetailGate.js";
import { authenticateSaby, sabyCredentials,sabyProfileSessionReady } from "./sabyAuth.js";
import { recoverSabyMissingSections } from "./sabyRecovery.js";
import { sabyInn, sabyNameMatches, sabySearchResultMatches,
  isSabyProfileUrl,verifiedTrucks,sabyFinancialGaps,sabyStoredVehiclePartial } from "./sabyEnrichment.js";
import {selectSabyInnCandidate,sabySearchRowInnEvidence,verifySabyPublicNameFallback,
  safeSabyAliasDiagnostic,SABY_BRANCH_MARKER_SOURCE,recoverSabyDetailRequisitePair,scanSabyPrivateRegistryOwner} from "./sabyPublicIdentityFallback.js";
import {scanSabyResultDOM,scanSabyLegacyDOM,
  consolidateSabyResultRows} from "./sabySearchRows.js";
import {auditSearchName} from "./sabyIdentityAudit.js";
import {diagnoseSabyPrivateOwnerStructure} from "./sabyPrivateOwnerDiagnostic.js";
import {safeSabyFleetFailure,observeSabyFleetDOM}
  from "./sabyFleetDiagnostic.js";
import {collectSabyTruckWindows,appendSabyTruckWindow}
  from "./sabyFleetWindows.js";
import {openSabyFleetPanelWithHydration} from "./sabyFleetPanelOpening.js";
import {compareSabyVerifiedFleetDetail}
  from "./sabyFleetRouteContinuity.js";
import {observeSabyFleetPagination}
  from "./sabyFleetPaginationDiagnostic.js";
import {observeSabyFleetTail} from "./sabyFleetTailDiagnostic.js";
import {probeSabyFleetTailClick}
  from "./sabyFleetTailInteraction.js";
import {collectSabyFleetTailBatches}
  from "./sabyFleetTailBatches.js";
import {collectSabyFleetTree,readSabyFleetTree,recoverSabyFleetFromOpenDrawer}
  from "./sabyFleetTree.js";
import {openSabyVerifiedFleetTreePanel}
  from "./sabyFleetTreeOpening.js";
import {SABY_NON_VEHICLE_LABEL_PATTERN}
  from "./sabyVehicleLabels.js";
import {captureSabyFleetPanelScreenshot}
  from "./sabyFleetPanelSnapshot.js";
import {
  verifySabyPostRouteOwnerIdentity,safeSabyPostRouteDiagnostic,
  tryEarlySabyPostRouteProof
} from "./sabyPostRouteIdentity.js";
import {recoverSabyFleetHeading} from "./sabyFleetReadiness.js";
import {createSabyCardReadiness} from "./sabyCardReadiness.js";
import {collectSabyVehicleInventory,readSabyVehicleSummary} from "./sabyVehicleSummary.js";
import {readSabyMarkupSnapshot} from "./sabyMarkupSnapshot.js";
import {expandSabyOwnContacts,recoverSabyDisclosureCard} from "./sabyContactDisclosure.js";

// Typed review classification prevents a missing or ambiguous individual
// contractor from tripping the circuit breaker for a site-wide failure.
// Default is 'systemic' until the precise call site proves company-specific.
export class SabyReview extends Error {
  constructor(message,{scope="systemic",code="review",scopedEmptyVerified=false}={}) {
    super(message);
    this.name="SabyReview";
    this.scope=scope==="company"?"company":"systemic";
    // Machine-readable, privacy-safe reason for bounded Stage12 recovery.
    this.code=new Set(["review","search_scan_error","search_no_unique_result",
      "search_ambiguous","card_render_timeout","card_changed",
      "search_input_failed","search_confirmed_empty",
      "search_service_unavailable","search_loading_stalled",
      "search_zero_unconfirmed","card_legal_name_unverified"]).has(code)?code:"review";
    this.scopedEmptyVerified=this.code==="search_confirmed_empty"&&this.scope==="company"&&scopedEmptyVerified===true;
  }
}

const BASE = SABY_CATALOG_URL;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const bound = (v, min, max, fallback) => Number.isFinite(Number(v)) ?
  Math.max(min, Math.min(max, Math.floor(Number(v)))) : fallback;

// Live v27 proved the structured Wasaby tree on one company. Ordinary Stage12
// may process a bounded batch or all eligible companies only when its separate
// production opt-in, headed browser and strict registered identity are set.
// The smoke-only click remains isolated, and defaults never enable Stage12.
export function sabyFleetTreeProductionEnabled(env = process.env) {
  const enabled=value=>String(value||"false").toLowerCase()==="true";
  // 0 means all eligible companies within the Stage12 deadline; all nonzero
  // limits are explicit safe integers, matching sabyStage12Settings().
  // Reject missing, malformed and out-of-range limits instead of silently
  // switching mass runs to the old, incomplete truck collector.
  const rawLimit=String(env.SABY_MAX_COMPANIES??"");
  const allowedLimit=/^(?:0|[1-9][0-9]*)$/.test(rawLimit) &&
    Number(rawLimit)<=20000;
  return env.SABY_SMOKE_ONLY!=="true" &&
    enabled(env.SABY_STAGE12_ENABLED) &&
    enabled(env.SABY_FLEET_TREE_PRODUCTION_ENABLED) &&
    enabled(env.SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED) &&
    !enabled(env.SABY_HEADLESS) &&
    allowedLimit;
}

export function shouldUseSabyFleetTree(settings) {
  return settings?.publicIdentityFallback===true &&
    (settings.fleetTailClickOptIn===true ||
      settings.fleetTreeProductionOptIn===true);
}

export function sabyBrowserSettings(env = process.env) {
  const {login, password} = sabyCredentials(env);
  return {
    login, password,
    profileDir: path.resolve(String(env.SABY_PROFILE_DIR || "data/saby-profile")),
    headless: String(env.SABY_HEADLESS || "false").toLowerCase() === "true",
    channel: String(env.SABY_BROWSER_CHANNEL || "").trim(),
    timeoutMs: bound(env.SABY_COMPANY_TIMEOUT_MS, 15000, 90000, 45000),
    delayMs: bound(env.SABY_DELAY_MS, 250, 30000, 1500),
    // Full production pass can reuse the observed catalog history.
    // Explicit false opts out; diagnostics/smoke keep their old default.
    reuseCatalogHistory:String(env.SABY_REUSE_CATALOG_HISTORY_ENABLED??
      (env.SABY_SMOKE_ONLY!=="true"&&String(env.SABY_FULL_CARD_PASS_ENABLED||"").toLowerCase()==="true"?"true":"false")).toLowerCase()==="true",
    // A conservative early empty-result proof, only in full production.
    scopedSearchEmpty:env.SABY_SMOKE_ONLY!=="true"&&
      String(env.SABY_FULL_CARD_PASS_ENABLED||"").toLowerCase()==="true"&&
      String(env.SABY_SCOPED_EMPTY_ENABLED??"true").toLowerCase()!=="false",
    // Only the full-card strategy shares passive widget hydration time.
    // Explicit false restores independent legacy section waits.
    sharedCardReadiness:String(env.SABY_SHARED_CARD_READINESS_ENABLED??"true").toLowerCase()!=="false",
    sharedFleetHydration:String(env.SABY_SHARED_FLEET_HYDRATION_ENABLED??"true").toLowerCase()!=="false",
    // A single scoped DOM projection; disable for a matched fallback
    // comparison without changing the durable full-card cursor.
    markupFastPath:String(env.SABY_MARKUP_FAST_PATH_ENABLED??"true").toLowerCase()!=="false",
    // First enabled in explicitly selected smoke tests. Production still
    // rejects abbreviated aliases unless this opt-in is set.
    publicIdentityFallback: String(env.SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED||"false").toLowerCase()==="true",
    // The original smoke remains explicitly selected and cannot inherit
    // production rollouts. Both modes keep exact company/INN/KPP guards.
    fleetTailClickOptIn:
      env.SABY_SMOKE_ONLY==="true" &&
      env.SABY_MAX_COMPANIES==="1" &&
      String(env.SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED||"false").toLowerCase()==="true" &&
      env.SABY_FLEET_TAIL_CLICK_OPT_IN==="true",
    // Separately enabled production path: off by default, sequential across
    // eligible companies, headed Chromium, verified public/private identity.
    fleetTreeProductionOptIn:sabyFleetTreeProductionEnabled(env),
    // Never save browser images unless explicitly requested by the
    // dedicated Saby-only smoke option. Not enabled in production.
    fleetScreenshotPath:
      env.SABY_SMOKE_ONLY==="true" &&
      env.SABY_MAX_COMPANIES==="1" &&
      String(env.SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED||"false").toLowerCase()==="true" &&
      String(env.SABY_FLEET_SNAPSHOT_OPT_IN||"false").toLowerCase()==="true"?
        String(env.SABY_FLEET_SCREENSHOT_PATH||""):""
  };
}

let sessionQueue = Promise.resolve();
// A persistent Chrome/Chromium user data directory cannot be opened by two
// processes at once. This serializes overlapping regional studies in Node.
export async function withSabyBrowser(task, {env = process.env, autoLogin = true, acceptDownloads = false, downloadsPath = null} = {}) {
  let release;
  const predecessor = sessionQueue;
  sessionQueue = new Promise(resolve => { release = resolve; });
  await predecessor;
  let context,stopSocketTracker;
  try {
    const settings = sabyBrowserSettings(env);
    if(process.env.REGIONALRESEARCH_SHUTDOWN_REQUESTED==="true")throw Error("SERVICE_SHUTDOWN_BROWSER_BLOCKED");
    if(downloadsPath!==null&&(!path.isAbsolute(downloadsPath)||acceptDownloads!==true||env.SABY_SMOKE_ONLY!=="true"))
      throw Error("SABY_EXPORT_TRANSFER_DOWNLOAD_PATH_SCOPE");
    context = await chromium.launchPersistentContext(settings.profileDir, {
      ...(process.env.REGIONALRESEARCH_MANAGED_SHUTDOWN==="true"?{handleSIGTERM:false,handleSIGINT:false}:{}),
      ...(settings.channel ? {channel:settings.channel} : {}),
      headless:settings.headless, viewport:{width:1440,height:920},
      acceptDownloads:acceptDownloads===true,
      ...(downloadsPath!==null?{downloadsPath}:{}),
      timeout:30000
    });
    const page = context.pages()[0] || await context.newPage();
    if(settings.reuseCatalogHistory)stopSocketTracker=trackSabySessionSockets(page);
    page.setDefaultTimeout(6000);
    if (autoLogin && settings.login && settings.password) {
      await authenticateSaby(page, settings);
    }
    return await task({page, context, settings});
  } finally {
    try{stopSocketTracker?.();}catch{/* Diagnostics must not hold the browser lease. */}
    if (context) await context.close().catch(() => {});
    release();
  }
}

async function visibleLocator(locator) {
  const count = Math.min(20, await locator.count());
  for (let i = 0; i < count; i++) {
    if (await locator.nth(i).isVisible().catch(() => false)) return locator.nth(i);
  }
  return null;
}


/**
 * Identity can render before Saby asynchronously mounts contact and fleet
 * widgets. Wait only when neither requested widget is visible, so ordinary
 * cards are not slowed down and missing widgets never look like confirmed
 * absence of company data.
 */
async function detailSections(page) {
  return {
    contacts:Boolean(await visibleLocator(page.getByText("Контакты",{exact:true}))),
    trucks:Boolean(await visibleLocator(page.getByText("Автопарк компании",{exact:true})))
  };
}

// This is a readiness signal only, not a selector for data extraction.
// Playwright's own visible filter avoids count + nth + visibility RPCs for
// every hidden duplicate. Collection still performs all its original checks.
async function readFullCardWidgetVisible(page,kind){
  const locator=kind==="contacts"?page.getByText("Контакты",{exact:true}):
    kind==="fleet"?page.getByText("Автопарк компании",{exact:true}):
    page.locator('[data-qa="ContractorCard_Employees"],[data-qa="analytics-finanalysis"],[data-qa="contractorCard-CardRatingBanner__Revenue"]');
  if(typeof locator.filter==="function"){
    try{return await locator.filter({visible:true}).first().isVisible();}
    catch{/* Fall back to the existing bounded visibility lookup. */}
  }
  return Boolean(await visibleLocator(locator));
}
async function waitForDetailSections(page, timeoutMs=7000, requested=null) {
  const until=Date.now()+Math.max(0,Math.min(timeoutMs,10000));
  // The quick detail reads are opportunistic. They must not make the
  // contact pass wait for finance or open a slow fleet overlay.
  const read=async()=>{
    if(!requested)return detailSections(page);
    if(requested.contacts)
      return {contacts:Boolean(await visibleLocator(page.getByText("Контакты",{exact:true})))};
    if(requested.trucks)
      return {trucks:Boolean(await visibleLocator(page.getByText("Автопарк компании",{exact:true})))};
    // Finance-only task: do not wait for an unrelated contact/fleet widget.
    return {financials:Boolean(await visibleLocator(page.locator(
      '[data-qa="ContractorCard_Employees"],[data-qa="analytics-finanalysis"],[data-qa="contractorCard-CardRatingBanner__Revenue"]'
    )))};
  };
  let found=await read();
  while(!Object.values(found).some(Boolean)&&Date.now()<until) {
    await delay(450);
    found=await read();
  }
  return found;
}

/**
 * First-party-only, allowlisted booleans. No page text or URLs leave the
 * browser; never print cookies, contact numbers, emails or company details.
 */
export async function safeSabySectionDiagnostic(page) {
  const route=sabyCardRoute(page.url());
  if(route!=="detail") return {route};
  const out={route};
  try {
    const sections=await detailSections(page);
    out.exact_contacts_heading=sections.contacts;
    out.exact_fleet_heading=sections.trucks;
  } catch {
    out.heading_check_failed=true;
  }
  if(typeof page.evaluate!=="function") return out;
  try {
    const flags=await page.evaluate(()=>{
      const text=String(document.body?.innerText||"").slice(0,100000);
      return {
        mentions_contacts:/контакт/i.test(text),
        mentions_phones:/телефон/i.test(text),
        mentions_fleet:/автопарк/i.test(text),
        mentions_trucks:/грузовые/i.test(text),
        has_tel_link:Boolean(document.querySelector('a[href^="tel:"]')),
        has_mail_link:Boolean(document.querySelector('a[href^="mailto:"]')),
        substantive_page:text.trim().length>150
      };
    });
    for(const key of [
      "mentions_contacts","mentions_phones","mentions_fleet",
      "mentions_trucks","has_tel_link","has_mail_link","substantive_page"
    ]) out[key]=flags?.[key]===true;
  } catch {
    out.dom_check_failed=true;
  }
  return out;
}

export async function findResultRows(page, inn, {
  includeInnOnly=false,includeBranches=false
}={}) {
  // Keep the working production Stage12 search unchanged until opt-in
  // Saby-only smoke validates the new DOM scanner on real site pages.
  if(!includeInnOnly && !includeBranches)
    return page.evaluate(scanSabyLegacyDOM,{
      inn,branchSource:SABY_BRANCH_MARKER_SOURCE
    });
  // In experimental mode, DOM traversal happens inside the browser and
  // duplicate fragments are consolidated with pure offline-tested checks.
  const scanned=await page.evaluate(scanSabyResultDOM,{
    inn,includeInnOnly,includeBranches,
    branchSource:SABY_BRANCH_MARKER_SOURCE
  });
  return consolidateSabyResultRows(scanned,inn);
}

async function openCompany(page, row, settings, timing=null) {
  const searchStarted=performance.now();
  // Component measurements are nested inside search_card_ms. Log only
  // elapsed times/counts; never include page text, routes or credentials.
  const components={catalog_ms:0,hydration_ms:0,baseline_ms:0,submit_ms:0,
    candidate_scan_ms:0,candidate_scans:0,search_poll_wait_ms:0,
    card_scan_ms:0,card_scans:0,alias_ms:0,post_route_ms:0,
    card_poll_wait_ms:0,initial_field_ms:0,field_settle_ms:0,
    field_find_ms:0,field_fill_ms:0,field_press_ms:0,field_retry_wait_ms:0,
    catalog_history_attempted:0,catalog_history_hit:0,catalog_history_fallback:0,
    scoped_owner_hits:0,public_rejection_reused:0,scoped_empty_hits:0,
    catalog_history_unresolved:0,catalog_mounted_attempted:0,catalog_mounted_hit:0,
    catalog_mounted_remembered:0,mounted_field_proof_ms:0,
    detail_recovery_attempted:0,detail_recovery_committed:0,detail_recovery_ms:0};
  const verifyPublic=createSabyVisitPublicVerifier(undefined,()=>{
    components.public_rejection_reused=1;
  });
  const addTiming=(key,value)=>{
    if(Object.hasOwn(components,key)&&Number.isFinite(value)&&value>=0)
      components[key]+=value;
  };
  const measure=async(key,fn)=>{
    const started=performance.now();
    try{return await fn();}
    finally{components[key]+=Math.round(performance.now()-started);}
  };
  const inn=sabyInn(row?.["ИНН"]);
  const name=String(row?.["Организация"]||"").trim();
  if (!inn || !name) throw new SabyReview("Компания без пригодного ИНН/названия",{scope:"company"});
  // Install the observer before the navigation that may open a durable
  // WebSocket. Arm it only immediately before submitting this exact INN.
  const publicFallback=settings.publicIdentityFallback===true;
  const directSearch=publicFallback&&settings.exportFirstResult===true;
  let transport=publicFallback?observeSabySearchTransport(page,inn,{armed:false}):null;
  try{
  // Wait for navigation commit, NOT every subresource/SPA script. The
  // authenticated list's input is verified and polled below independently.
  // This avoids a 45s DOMContentLoaded timeout during slow Wasaby hydration.
  let catalog=await measure("catalog_ms",()=>openSabyCatalog(page,{
    reuse:publicFallback&&settings.reuseCatalogHistory===true&&hasSabySessionSocketTracker(page),
    timeoutMs:settings.timeoutMs,inn
  }));
  components.catalog_mounted_attempted=Number(catalog.mountedAttempted===true);
  components.catalog_mounted_hit=Number(catalog.mountedReuse===true);
  components.catalog_history_attempted=Number(catalog.historyAttempted);
  components.catalog_history_hit=Number(catalog.historyHit);
  if(catalog.historyAttempted&&!catalog.historyHit)components.catalog_history_fallback=1;
  if (!isSabyProfileUrl(page.url()) || sabyCardRoute(page.url())!=="list")
    throw new SabyReview("Saby: список организаций не подтверждён");
  const isListRoute=()=>sabyCardRoute(page.url())==="list";
  const searchOptions={
    timeoutMs:Math.min(15000,settings.timeoutMs),
    actionTimeoutMs:Math.min(8000,settings.timeoutMs),
    isListRoute,onTiming:addTiming,
    onRetry:({stage,attempt})=>console.warn(
      "[SABY_SEARCH_RETRY] "+JSON.stringify({stage,attempt,reason:"action_timeout"})
    )
  };
  // In the successful VPS probe Wasaby had 1200 ms to mount search handlers
  // AFTER navigation commit. Finance previously entered INN immediately
  // when it saw the first generic input. Require bounded hydration first;
  // look up the safe field again after the settle delay.
  const settleSearch=async()=>{
    if(!publicFallback)return;
    const probe=()=>waitForSabySearchHydration(page,{
      isListRoute,timeoutMs:Math.min(catalog.historyHit?2000:8000,settings.timeoutMs),
      deferReacquireToSubmission:true,onTiming:addTiming,
      mountedPreviousInn:catalog.mountedReuse===true?catalog.mountedPreviousInn:""
    });
    let state=await probe();
    if(!state.ok&&catalog.historyHit){
      // The warm route was not ready. No query was submitted, so it is
      // safe to fall back to the full cold navigation exactly once.
      transport?.stop();
      transport=observeSabySearchTransport(page,inn,{armed:false});
      components.catalog_history_fallback=1;
      components.catalog_history_hit=0;components.catalog_mounted_hit=0;
      noteSabyCatalogColdFallback(page,{mounted:catalog.mountedReuse===true});
      catalog={historyAttempted:true,historyHit:false};
      await measure("catalog_ms",()=>page.goto(BASE,{waitUntil:"commit",timeout:settings.timeoutMs}));
      if(!isListRoute()||!isSabyProfileUrl(page.url()))
        throw new SabyReview("Saby: каталог изменился",{code:"search_input_failed"});
      state=await probe();
    }
    if(!state.ok){
      console.warn("[SABY_SEARCH_HYDRATION_DIAG] "+JSON.stringify({
        status:"not_ready",
        reason:new Set(["route_changed","no_safe_visible_input",
          "ambiguous_visible_inputs","multiple_search_fields",
          "not_rendered","search_not_rendered","search_not_stable"])
          .has(state.reason)?state.reason:"other"
      }));
      throw new SabyReview("Saby: поле поиска ещё не готово",
        {code:"search_input_failed"});
    }
    if(directSearch){
      let cleared;
      try{cleared=await prepareUnfilteredSabySearch(page,{timeoutMs:8000});}
      catch(e){
        console.warn("[SABY_DIRECT_SEARCH_FILTER] "+JSON.stringify({
          status:"unavailable",reason:/^SABY_(?:DIRECT_SEARCH|CATALOG)_[A-Z_]+$/.test(e?.message||"")?e.message:"FILTER_ACTION_FAILED"}));
        if(settings.directSearchDiagnostics===true)
          await inspectCatalogSurfaces(page,"individual_filter_failed",x=>console.info("[SABY_DIRECT_SEARCH_SURFACE] "+JSON.stringify(x))).catch(()=>{});
        throw new SabyReview("Saby: фильтр индивидуального поиска не снят",{code:"search_input_failed"});
      }
      if(cleared.changed){
        console.info("[SABY_DIRECT_SEARCH_FILTER] cleared");
        if(catalog.historyHit){
          forgetSabyCatalogOrigin(page);
          components.catalog_history_hit=0;components.catalog_history_fallback=1;
          components.catalog_mounted_hit=0;
          catalog={historyAttempted:true,historyHit:false};
        }
        state=await probe();
        if(!state.ok)throw new SabyReview("Saby: поиск после сброса фильтра не готов",{code:"search_input_failed"});
      }
    }
    console.info("[SABY_SEARCH_HYDRATION_DIAG] initial_ready");
    return state;
  };
  let readiness=await measure("hydration_ms",settleSearch);
  const submitSearch=()=>submitSabyCompanySearch(page,inn,{
    ...searchOptions,
    ...(readiness?.reacquireTimeoutMs!==undefined?{firstFindTimeoutMs:readiness.reacquireTimeoutMs}:{})
  });
  // Some loading indicators persist even with a successful result list.
  // Sample AFTER hydration and BEFORE entering the exact INN.
  let beforeSearch=publicFallback?
    await measure("baseline_ms",()=>readSabySearchState(page,inn).catch(()=>null)):null;
  // Before submitting on a warm catalog, reject an already-entered INN
  // or pre-existing candidate for that INN. Cold fallback sends no
  // duplicate query and keeps all normal result/identity checks.
  if(catalog.historyHit){
    let stale=true;
    try{
      stale=!beforeSearch||beforeSearch.inputExact||
        (await findResultRows(page,inn,{includeInnOnly:true,includeBranches:true})).length>0;
    }catch{}
    if(stale){
      noteSabyCatalogColdFallback(page,{mounted:catalog.mountedReuse===true});
      components.catalog_history_fallback=1;components.catalog_history_hit=0;
      components.catalog_mounted_hit=0;
      transport?.stop();
      transport=observeSabySearchTransport(page,inn,{armed:false});
      catalog={historyAttempted:true,historyHit:false};
      await measure("catalog_ms",()=>page.goto(BASE,{waitUntil:"commit",timeout:settings.timeoutMs}));
      readiness=await measure("hydration_ms",()=>settleSearch());
      beforeSearch=await measure("baseline_ms",()=>readSabySearchState(page,inn).catch(()=>null));
    }
  }
  let beforeScoped=publicFallback&&!directSearch&&settings.scopedSearchEmpty===true?
    await readScopedSabyEmpty(page,inn):null;
  let nextScopedProbe=0;
  transport?.arm();
  const submitted=await measure("submit_ms",submitSearch);
  if(!submitted.ok){
    if(catalog.historyHit){
      noteSabyCatalogColdFallback(page,{mounted:catalog.mountedReuse===true});
      components.catalog_history_unresolved=1;
    }
    transport?.stop();
    // Strict, allowlisted statuses only. Never print INN, DOM, URL or
    // the raw Playwright exception, which can include private context.
    console.warn("[SABY_SEARCH_DIAG] "+JSON.stringify({
      code:submitted.reason,stage:submitted.stage||"find",
      attempts:submitted.attempts,
      ...(submitted.diagnostic||{})
    }));
    throw new SabyReview("Saby: безопасный ввод в поиск не завершён",
      {code:"search_input_failed"});
  }
  console.info("[SABY_SEARCH] "+submitted.method);
  let until=Date.now()+Math.min(18000,settings.timeoutMs);
  let submissionAt=Date.now(),transportRecoveryUsed=false,anyStatusExpanded=false,nextAnyStatusProbe=0;
  // Do not abbreviate a search for a company with a trusted saved-card
  // hint, or any production/legacy search. The experimental defer is a
  // review result and must still pass the independent matched quality gate.
  const zeroWatch=publicFallback&&settings.exportSettledZeroDefer===true&&
    !savedSabyFinanceCardUrl(row)?createSabySettledZeroWatch():null;
  let nextZeroProbe=0;
  let rows=[],selection="not_found",lastSelected=null,nameRecovered=false;
  async function candidates() {
    // For optional fallback retain branch rows for Node-side
    // classification, then exclude them BEFORE opening any candidate.
    // Strict production search still excludes branches.
    components.candidate_scans++;
    // The operator confirmed that the exact company is normally the
    // first INN result. On the native workbook path try that actual
    // catalog row first, while keeping the full card-owner proof.
    // A branch or nonmatching name immediately uses the old resolver.
    if(directSearch&&isListRoute()){
      const first=await measure("candidate_scan_ms",()=>page.evaluate(scanSabyResultDOM,{
        inn,includeInnOnly:true,includeBranches:false,branchSource:SABY_BRANCH_MARKER_SOURCE,firstOnly:true
      }));
      const candidate=first?.rows?.[0];
      // The visible list title includes geography (confirmed by the
      // operator screenshot). It must not be used as registered-name
      // proof. The first exclusive exact INN is for navigation ONLY;
      // existing strict card-name and KPP checks still bind the owner.
      if(candidate&&sabySearchRowInnEvidence(candidate.text,inn).exclusiveExpected)
        return {row:candidate,count:1,reason:"first_exact_inn",observed:1,primaryCandidates:1,firstResult:true};
    }
    const all=await measure("candidate_scan_ms",()=>findResultRows(page,inn,{
      includeInnOnly:publicFallback,includeBranches:publicFallback
    }));
    if(!publicFallback) {
      const strict=all.filter(item=>
        sabySearchResultMatches(name,item.text,inn));
      return {row:strict.length===1?strict[0]:null,
        count:strict.length,reason:strict.length>1?"ambiguous":
          strict.length===1?"strict_name":"not_found"};
    }
    return selectSabyInnCandidate(all,inn,name);
  }
  while(Date.now()<until) {
    let selected;
    try{
      selected=await candidates();
    }catch{
      // A transient Wasaby DOM rerender can invalidate a result-grid read.
      // Never print the raw Playwright exception, which may include a URL.
      console.warn("[SABY_SEARCH_CANDIDATE_DIAG] "+
        JSON.stringify({code:"scan_error"}));
      transport?.stop();
      throw new SabyReview("Saby: результаты поиска временно недоступны",
        {code:"search_scan_error"});
    }
    lastSelected=selected;
    selection=selected.reason;
    if(["ambiguous","ambiguous_exact","result_window_full",
        "primary_window_full"].includes(selected.reason)) {
      if(publicFallback)console.warn("[SABY_SEARCH_AMBIGUITY_DIAG] "+
        JSON.stringify({reason:selected.reason,observed:selected.observed||0,
          primary:selected.count||0,branches:selected.branches||0,
          raw_candidates:selected.rawCandidates||0,
          geometry_duplicates:selected.geometryDuplicates||0,
          fragments_rejected:selected.rejectedFragments||0,
          unique_titles:selected.uniqueTitles||0,
          raw_capped:selected.rawCapped===true,
          foreign_inn_rows:selected.foreignInnRows||0,
          primary_candidates:selected.primaryCandidates||0}));
      transport?.stop();
      throw new SabyReview("Saby: неоднозначный результат по ИНН",
        {scope:"company",code:"search_ambiguous"});
    }
    rows=selected.row?[selected.row]:[];
    // A warm list can contain a previous render after history restore.
    // Before clicking, require the exact newly submitted INN to still
    // be visibly entered. Normal full card verification remains mandatory.
    if(rows.length===1){
      if((!catalog.historyHit&&!directSearch)||await readSabySearchState(page,inn).then(x=>x.inputExact===true).catch(()=>false))break;
      rows=[];
    }
    // Actual provider empty-list HTML, not the generic loading wrapper.
    // The operator confirmed the active-only "любом" link reveals a
    // closed legal entity. Expand it once, and continue the SAME query.
    const statusActionAllowed=()=>Boolean(transport&&[401,403,429,500].every(code=>
      !transport.summary()["http_"+(code===500?"5xx":code)])&&!transport.summary().failed_requests);
    if(directSearch&&!anyStatusExpanded&&!selected.row&&Date.now()-submissionAt>=1200&&
      Date.now()>=nextAnyStatusProbe&&statusActionAllowed()){
      nextAnyStatusProbe=Date.now()+900;
      let expanded;
      try{expanded=await expandSabyAnyStatus(page,inn,{settled:statusActionAllowed,beforeClick:()=>transport.arm()});}
      catch{
        throw new SabyReview("Saby: не удалось открыть компании в любом статусе",{code:"search_input_failed"});
      }
      if(expanded){
        anyStatusExpanded=true;
        console.info("[SABY_DIRECT_SEARCH_STATUS] any_status_expanded");
        // New status scope must not inherit a prior scoped-empty proof.
        beforeScoped=null;zeroWatch?.reset();nextZeroProbe=0;
        until=Date.now()+Math.min(18000,settings.timeoutMs);
        submissionAt=Date.now();lastSelected=null;selection="not_found";
        continue;
      }
    }
    // A real empty after the status expansion is a company review, not
    // permanent proof that the entity or its fleet does not exist.
    if(directSearch&&anyStatusExpanded&&!selected.row&&
      Date.now()-submissionAt>=2500&&transport?.hasSettledExactInnResponse()){
      const a=await readDirectSabyCatalog(page,inn);
      if(a?.inputExact&&a.emptyOther&&!a.busy){
        await delay(650);
        const b=await readDirectSabyCatalog(page,inn);
        if(b?.inputExact&&b.emptyOther&&!b.busy&&JSON.stringify(a)===JSON.stringify(b)&&
          transport.hasSettledExactInnResponse())
          throw new SabyReview("Saby: нет записи после расширения статуса",{scope:"company",code:"search_confirmed_empty"});
      }
    }
    // Do not wait the entire 18s when a newly appeared, query-scoped
    // empty result is stable and all exact-INN HTTP requests finished.
    // On unrecognized layouts/global spinners retain the old behavior.
    if(publicFallback&&selected.reason==="not_found"&&selected.observed===0&&
       beforeScoped?.scope&&beforeScoped.inputExact===false&&beforeScoped.empty===false&&
       Date.now()-submissionAt>=3000&&Date.now()>=nextScopedProbe&&
       transport?.hasSettledExactInnResponse()&&isListRoute()){
      nextScopedProbe=Date.now()+1200;
      const first=await readScopedSabyEmpty(page,inn);
      if(first?.scope===beforeScoped.scope&&first.inputExact&&first.empty&&!first.busy){
        await delay(500);
        const second=await readScopedSabyEmpty(page,inn);
        let fresh=null;
        try{fresh=await candidates();}catch{/* No safe empty proof. */}
        if(fresh&&scopedSabyEmptyConfirmed(beforeScoped,first,second,{
          settled:transport.hasSettledExactInnResponse(),observed:fresh.observed,
          onListRoute:isListRoute()&&fresh.reason==="not_found"&&!fresh.row
        })){
          components.scoped_empty_hits=1;
          if(settings.reuseCatalogHistory===true)rememberSabyEmptyCatalog(page);
          console.info("[SABY_SCOPED_EMPTY] confirmed_exact_query");
          throw new SabyReview("Saby: подтверждено отсутствие результата текущего поиска",{
            scope:"company",code:"search_confirmed_empty",scopedEmptyVerified:true});
        }
      }
    }
    if(zeroWatch){
      const eligible=selected.reason==="not_found"&&selected.observed===0&&!selected.row&&
        beforeSearch?.spinnerVisible===true&&beforeSearch.inputExact===false&&
        transport?.hasIdleCompletedExactInnQuery()===true&&isListRoute();
      if(!eligible)zeroWatch.reset();
      else if(Date.now()-submissionAt>=7000&&Date.now()>=nextZeroProbe){
        nextZeroProbe=Date.now()+650;
        const state=await readSabySearchState(page,inn).catch(()=>null);
        const at=Date.now();
        if(zeroWatch.observe({at,elapsedMs:at-submissionAt,before:beforeSearch,state,
          selection:selected,settled:transport?.hasIdleCompletedExactInnQuery()===true,
          traffic:transport?.summary(),onListRoute:isListRoute()})){
          // Keep the existing final two DOM samples + exact-candidate
          // re-scan below. Do not mark the company empty or change the
          // legal identity checks, submit again, or suppress service errors.
          console.info("[SABY_SEARCH_SETTLED_ZERO] "+JSON.stringify({
            status:"early_review_only",elapsed_ms:at-submissionAt}));
          break;
        }
      }
    }
    if(publicFallback&&!anyStatusExpanded&&shouldRecoverSilentSabySearch({
      route:sabyCardRoute(page.url()),reason:selected.reason,
      observed:Number(selected.observed||0),
      elapsedMs:Date.now()-submissionAt,
      alreadyRecovered:transportRecoveryUsed,
      exactTransportEvidence:transport?.hasExactInnEvidence(),
      serviceBlocked:Boolean(transport&&[401,403,429].some(code=>
        transport.summary()["http_"+code]>0))
    })){
      // No exact-INN request was observed after 6.5s despite safe
      // fill/Enter and zero result cards. This is consistent with a
      // still-hydrating input that had no event handler. A SINGLE reload
      // and re-submit is permitted; never repeat a dispatched query.
      transportRecoveryUsed=true;
      if(catalog.historyHit){
        noteSabyCatalogColdFallback(page,{mounted:catalog.mountedReuse===true});
        components.catalog_history_hit=0;components.catalog_history_fallback=1;
        components.catalog_mounted_hit=0;
      }
      console.warn("[SABY_SEARCH_TRANSPORT_DIAG] "+JSON.stringify({
        state:"exact_inn_transport_not_observed",
        action:"reload_and_submit_once",
        ...(transport?.summary()||{})
      }));
      transport?.stop();
      transport=observeSabySearchTransport(page,inn,{armed:false});
      try{
        await measure("catalog_ms",()=>page.goto(BASE,{waitUntil:"commit",timeout:settings.timeoutMs}));
        if(!isListRoute()||!isSabyProfileUrl(page.url()))
          throw new SabyReview("Saby: каталог изменился при восстановлении поиска",
            {code:"search_input_failed"});
        catalog={historyAttempted:false,historyHit:false};
        readiness=await measure("hydration_ms",settleSearch);
        beforeSearch=await measure("baseline_ms",()=>readSabySearchState(page,inn).catch(()=>null));
        beforeScoped=!directSearch&&settings.scopedSearchEmpty===true?await readScopedSabyEmpty(page,inn):null;
        nextScopedProbe=0;
        transport.arm();
        const second=await measure("submit_ms",submitSearch);
        if(!second.ok)
          throw new SabyReview("Saby: повторный безопасный ввод не завершён",
            {code:"search_input_failed"});
        console.info("[SABY_SEARCH] "+second.method+"_after_hydration_recovery");
        submissionAt=Date.now();
        zeroWatch?.reset();nextZeroProbe=0;
        until=submissionAt+Math.min(18000,settings.timeoutMs);
        lastSelected=null;
        selection="not_found";
        continue;
      }catch(error){
        transport?.stop();
        if(error instanceof SabyReview)throw error;
        throw new SabyReview("Saby: восстановление поиска не завершилось",
          {code:"search_loading_stalled"});
      }
    }
    await measure("search_poll_wait_ms",()=>delay(450));
  }
  // The two final zero-state reads already allow another 500ms of
  // hydration. Re-scan the original exact-INN candidates after that
  // wait, so a late valid result is not discarded as an uncertain zero.
  let finalZero=null;
  if(publicFallback&&rows.length!==1&&selection==="not_found"&&
     Number(lastSelected?.observed)===0&&isListRoute()){
    let sampleA=null,sampleB=null,classification="probe_error";
    try{
      sampleA=await readSabySearchState(page,inn);
      await delay(500);
      if(isListRoute()){
        sampleB=await readSabySearchState(page,inn);
        const lastRead=await candidates();
        if(isListRoute()){
          lastSelected=lastRead;selection=lastRead.reason;
          rows=lastRead.row&&!["ambiguous","ambiguous_exact","result_window_full",
            "primary_window_full"].includes(lastRead.reason)&&
            ((!catalog.historyHit&&!directSearch)||sampleB?.inputExact===true)?[lastRead.row]:[];
          classification=classifySabySearchZeroState(sampleA,sampleB,{
            onListRoute:true,beforeSearch
          });
        }
      }
    }catch{/* Preserve the original fail-closed fallback. */}
    finalZero={sampleA,sampleB,classification};
    if(rows.length===1)
      console.info("[SABY_SEARCH_LATE_RESULT] "+JSON.stringify({status:"candidate_requires_card_verification"}));
  }
  // A settled foreign/related-only response cannot authorize a click.
  // Search the exact registered name once instead, and retain every
  // original card-owner check. No extra query for empty, ambiguous,
  // truncated, branch-only or service-error results.
  if(publicFallback&&rows.length!==1&&isListRoute()&&
     eligibleSabyNameRecovery(lastSelected,transport?.hasIdleCompletedExactInnQuery())){
    const alternate=await measure("candidate_scan_ms",()=>recoverSabyExactNameCandidate(page,{
      inn,name,selection:lastSelected,settled:true,
      readRows:()=>findResultRows(page,inn,{includeInnOnly:true,includeBranches:true})
    }));
    console.info("[SABY_SEARCH_NAME_RECOVERY] "+JSON.stringify({
      status:alternate.reason,candidate:!!alternate.row
    }));
    // A name query is NOT the old mounted-INN catalog proof. Do not
    // reuse any stale pre-name-query transport or catalog information.
    transport?.stop();
    transport=null;
    forgetSabyCatalogOrigin(page);
    if(alternate.row){
      rows=[alternate.row];selection=alternate.reason;nameRecovered=true;
      lastSelected={observed:1,primaryCandidates:1,branches:0,foreignInnRows:0};
    }else{
      throw new SabyReview("Saby: безопасный поиск по названию не подтвердил организацию",
        {scope:"company",code:"search_no_unique_result"});
    }
  }
  if(rows.length!==1){
    // A dispatched, fully settled but unresolved query can leave the
    // catalog ready for a DIFFERENT INN. Keep the existing review outcome
    // and full search window; this is only a one-use navigation hint.
    const remembered=publicFallback&&settings.reuseCatalogHistory===true&&
      hasSabySessionSocketTracker(page)&&
      await rememberSabySettledCatalog(page,{
        inn,selection,observed:lastSelected?.observed,beforeSearch,
        first:finalZero?.sampleA,last:finalZero?.sampleB,
        isSettled:()=>transport?.hasIdleCompletedExactInnQuery()===true
      });
    if(remembered)components.catalog_mounted_remembered=1;
    // Do not repeat a dispatched query. A proven idle mounted list is
    // not a navigation failure merely because the company is unresolved.
    if(catalog.historyHit){
      if(!remembered)noteSabyCatalogColdFallback(page,{mounted:catalog.mountedReuse===true});
      components.catalog_history_unresolved=1;
    }
    if(publicFallback){
      const observed=transport?.summary()||{};
      console.warn("[SABY_SEARCH_TRANSPORT_DIAG] "+JSON.stringify({
        state:"no_verified_candidate",
        recovered:transportRecoveryUsed,
        ...observed
      }));
    }
    transport?.stop();
    // "observed:0" means our scanner saw no result rows; it cannot
    // independently tell an explicit Saby zero-results message from an
    // unhydrated/blocked list. Check two bounded, visible DOM samples.
    if(publicFallback&&selection==="not_found"&&
       Number(lastSelected?.observed)===0){
      const {classification="probe_error",sampleA=null,sampleB=null}=finalZero||{};
      console.warn("[SABY_SEARCH_ZERO_DIAG] "+JSON.stringify({
        state:classification,
        input_exact:sampleB?.inputExact===true,
        empty_message:sampleB?.explicitEmpty===true,
        busy:sampleB?.spinnerVisible===true,
        busy_before_search:beforeSearch?.spinnerVisible===true,
        baseline_available:beforeSearch!==null,
        service_error:sampleB?.serviceError===true,
        route_list:sabyCardRoute(page.url())==="list"
      }));
      if(classification==="service_unavailable")
        throw new SabyReview("Saby: сервис поиска временно недоступен",
          {code:"search_service_unavailable"});
      if(classification==="loading_stalled")
        throw new SabyReview("Saby: поиск не завершил загрузку результатов",
          {code:"search_loading_stalled"});
      if(classification==="confirmed_empty"){
        // In the direct workflow an active-only empty prompt must
        // never be promoted into an all-status absence.
        if(directSearch)throw new SabyReview("Saby: область пустого результата не подтверждена",
          {scope:"company",code:"search_zero_unconfirmed"});
        throw new SabyReview("Saby: явное сообщение об отсутствии результатов",
          {scope:"company",code:"search_confirmed_empty"});
      }
      if(isUnconfirmedSabyZeroResult(sampleA,sampleB,{
        classification,onListRoute:sabyCardRoute(page.url())==="list"
      })){
        // The exact search was dispatched but neither result rows nor an
        // explicit empty banner were observed. Global spinner flags cannot
        // prove a stall here. Never consume identity review budget or
        // re-submit the same ambiguous search immediately.
        throw new SabyReview("Saby: отсутствие результатов не подтверждено",
          {scope:"company",code:"search_zero_unconfirmed"});
      }
    }
    // The previous backfill log showed only [SABY_SEARCH] before a generic
    // review. Distinguish a blank/late result grid from identity rejection.
    // No INN, names, URLs or page text are emitted.
    const observed=lastSelected||{};
    const reason=String(selection||"");
    const code=new Set(["not_found","strict_name","no_primary",
      "filtered","ambiguous","ambiguous_exact","no_valid_title",
      "not_found_after_filter","branch_only","no_unambiguous_head","result_window_full","primary_window_full"]).has(reason)?reason:"other";
    console.warn("[SABY_SEARCH_CANDIDATE_DIAG] "+JSON.stringify({
      code:"no_unique_result",reason:code,
      observed:Number(observed.observed||0),
      primary:Number(observed.primaryCandidates||0),
      branches:Number(observed.branches||0),foreign_inn_rows:Number(observed.foreignInnRows||0),
      not_exact:Number(observed.notExact||0)
    }));
    throw new SabyReview("Saby: однозначная организация по ИНН не найдена",
      {scope:"company",code:"search_no_unique_result"});
  }
  // Rebuild-only: extract a real, visible ordinary anchor from the
  // already selected exact result. Do not infer a UUID from INN or
  // click a second candidate. Keep the existing guarded click as the
  // fallback when the live page provides no such safe anchor.
  if(settings.exportResolveObservedLink===true&&publicFallback&&!nameRecovered&&
    ["exact_name","strict_name","unique_primary_excluding_branches","unique_primary_after_exclusions"].includes(selection)){
    const began=performance.now();
    let proof=null;
    try{
      const first=await page.evaluate(scanSabySelectedResultAnchor,rows[0]);
      if(first){
        const firstState=await readSabySearchState(page,inn);
        const selected=await candidates();
        const last=selected.row?await page.evaluate(scanSabySelectedResultAnchor,selected.row):null;
        const lastState=await readSabySearchState(page,inn);
        const settled=()=>isListRoute()&&transport?.hasIdleCompletedExactInnQuery()===true;
        if(selected.reason===selection){
          const observed=selectSabyStableObservedLink({inn,name,selection,original:rows[0],fresh:selected.row,
            first,last,firstState,lastState,settled:settled()});
          if(observed&&await rememberSabyResolvedCatalog(page,{inn,proof:observed,
            beforeSearch,first:firstState,last:lastState,isSettled:settled}))proof=observed;
        }
      }
    }catch{/* No safe new route; original card selection and verification remain. */}
    console.info("[SABY_CATALOG_LINK] "+JSON.stringify({status:proof?"stable_observed_link":"no_stable_link",
      elapsed_ms:Math.round(performance.now()-began)}));
    if(proof){
      components.catalog_mounted_remembered=1;
      return {observedCandidateRoute:proof.route};
    }
    // A read-only probe may have taken time while the grid was remounted.
    // Re-select the current unique candidate before the ordinary click.
    const current=await candidates();
    if(!current.row||current.reason!==selection||current.row.text!==rows[0].text||
       !isListRoute()||!await readSabySearchState(page,inn).then(x=>x.inputExact===true).catch(()=>false))
      throw new SabyReview("Saby: selected result changed",{code:"search_scan_error"});
    rows=[current.row];lastSelected=current;
  }
  transport?.stop();
  if(publicFallback){
    const final=lastSelected||{};
    console.info("[SABY_SEARCH_FILTER_DIAG] "+JSON.stringify({
      observed:final.observed||0,branches:final.branches||0,
      foreign_inn_rows:final.foreignInnRows||0,
      primary_candidates:final.primaryCandidates||0,
      reason:selection
    }));
    console.info("[SABY_SEARCH_RESULT] "+(nameRecovered?selection:selection+"_requires_card_verification"));
  }
  const r=rows[0].rect;
  const listingUrl=page.url();
  const initialGate=createSabyInitialDetailGate({
    readCard:verifySabyCard,onEvent:status=>console.info("[SABY_INITIAL_DETAIL] "+status)
  });
  const acceptIdentity=(identity,verifiedRoute=page.url())=>{
    if(page.url()!==verifiedRoute||sabyCardRoute(verifiedRoute)!=="detail"||
       new URL(verifiedRoute).searchParams.has("v"))
      throw new SabyReview("Saby: карточка изменилась после подтверждения",
        {scope:"company",code:"card_changed"});
    if(settings.reuseCatalogHistory===true&&publicFallback&&!nameRecovered)
      rememberSabyCatalogOrigin(page,listingUrl,verifiedRoute);
    // Keep the accepted route inside the browser adapter. Never rebind
    // ownership to an arbitrary page.url() after an awaited call.
    return {identity,verifiedRoute};
  };
  await page.mouse.click(r.x+Math.min(120,r.w*.25),r.y+Math.min(20,r.h*.25));
  if(timing)timing.search_ms=Math.round(performance.now()-searchStarted);
  const startCard=Date.now();
  let cardUntil=startCard+Math.min(18000,settings.timeoutMs);
  let detailRecoveryTried=false;
  let last={ok:false,reason:"not_detail_page",detail:{route:"list"}};
  let reClicked=false;
  let publicFallbackAttempted=false;
  let publicFallbackFailureReason="";
  let publicFallbackRejection=null;
  while(true) {
    if(Date.now()>=cardUntil){
      if(settings.exportDetailRecovery!==true||detailRecoveryTried||!initialGate.pending||initialGate.blocked)break;
      detailRecoveryTried=true;
      const recovered=await measure("detail_recovery_ms",()=>recoverSabyStalledInitialDetail(page,initialGate,{
        timeoutMs:Math.min(5000,settings.timeoutMs),
        onEvent:info=>{
          components.detail_recovery_attempted=1;
          console.info("[SABY_DETAIL_RECOVERY] "+JSON.stringify(info));
        }
      }));
      if(!recovered)break;
      components.detail_recovery_committed=1;
      // Preserve the original gate; a direct route is NOT owner proof.
      // No new search or click during this bounded recovery window.
      cardUntil=Date.now()+Math.min(12000,settings.timeoutMs);
    }
    try {
      components.card_scans++;
      const outcome=await measure("card_scan_ms",()=>initialGate.read(page,inn,name,{
        markupFirst:settings.markupFastPath!==false
      }));
      last=outcome;
      if(outcome.ok) {
        if(outcome.proof==="scoped_markup"){
          components.scoped_owner_hits++;
          if(timing)timing.markup_owner_hits=1;
        }
        console.info("[SABY_CARD] "+(outcome.proof==="scoped_markup"?"identity_verified_markup":"identity_verified"));
        return acceptIdentity({inn,name:outcome.verifiedName,verified:true},outcome.verifiedRoute);
      }
    } catch {
      // Rendering may be in progress during the route transition.
      last={ok:false,reason:"detail_loading",
        detail:{route:sabyCardRoute(page.url())}};
    }

    // Once per candidate, after the detail has hydrated enough to show
    // its own scoped INN. A mismatched title is allowed ONLY if registered
    // name, exact INN and KPP on the public profile are independently tied
    // to this authenticated private card. The fallback never accepts a
    // mere unique-INN search row, and is disabled by default.
    if(publicFallback && !initialGate.pending && !publicFallbackAttempted &&
       Date.now()-startCard>2800 &&
       last.reason==="legal_name_not_verified" &&
       last.detail?.hasScopedInn===true) {
      publicFallbackAttempted=true;
      const checked=await measure("alias_ms",()=>verifySabyPublicNameFallback(
        page,inn,name,last,{
          selectedSearchTitle:auditSearchName(rows[0]?.text,inn),verifyPublic
        }));
      publicFallbackFailureReason=String(checked?.reason||"");
      publicFallbackRejection=checked;
      console.info("[SABY_PUBLIC_ALIAS_DIAG] "+
        JSON.stringify(safeSabyAliasDiagnostic(checked)));
      if(checked.ok){
        console.info("[SABY_CARD] registered_alias_verified");
        return acceptIdentity(checked.identity);
      }
      // The old path waited out the entire card deadline even if the
      // new private route already had its stable independently verified
      // owner. Only the EXISTING strict proof can finish early.
      const early=await measure("post_route_ms",()=>tryEarlySabyPostRouteProof(page,inn,name,{
        priorFailure:checked,selectedSearchTitle:auditSearchName(rows[0]?.text,inn),
        verifyPostRoute:(p,i,n,a,opts)=>verifySabyPostRouteOwnerIdentity(p,i,n,a,{...opts,verifyPublic})
      }));
      if(early){
        console.info("[SABY_POST_ROUTE_EARLY_DIAG] "+
          JSON.stringify(safeSabyPostRouteDiagnostic(early)));
        if(early.ok){
          console.info("[SABY_CARD] post_route_registered_identity_verified_early");
          return acceptIdentity(early.identity);
        }
      }
    }

    // Some Saby layouts do not handle clicks near the row's top edge.
    // One bounded second click is permitted only if the SAME unique
    // company still appears in the search results on the original route.
    if(!nameRecovered && !initialGate.sawVersioned && !initialGate.blocked && !reClicked && Date.now()-startCard>4500 &&
       page.url()===listingUrl && sabyCardRoute(page.url())==="list") {
      reClicked=true;
      const again=await candidates();
      if(again.row && !["ambiguous","ambiguous_exact"].includes(again.reason)) {
        const box=again.row.rect;
        console.info("[SABY_CARD] retry_result_click");
        await page.mouse.click(
          box.x+Math.min(95,box.w*.20),
          box.y+Math.min(38,box.h*.5)
        );
      }
    }
    if(initialGate.blocked)break;
    await measure("card_poll_wait_ms",()=>delay(450));
  }
  // A genuinely missing private KPP must NOT trigger more speculative
  // parsing or guessed public URLs. Capture only structural counters to
  // distinguish an unhydrated/wrong owner panel from an unlicensed card.
  if(publicFallback && !initialGate.pending && ["no_scoped_inn_kpp","private_route_changed"].includes(publicFallbackFailureReason)){
    const selectedName=auditSearchName(rows[0]?.text,inn);
    const detailStructure=await diagnoseSabyPrivateOwnerStructure(
      page,inn,selectedName);
    console.warn("[SABY_PRIVATE_OWNER_DIAG] "+
      JSON.stringify(detailStructure));
  }
  // The ORIGINAL alias verifier remains fail-closed on a changed unknown
  // query key. Only after that rejection and the card's bounded wait may
  // an independent opt-in proof bind the CURRENT selected Saby H1 to one
  // strictly scoped, stable private INN/KPP and canonical public identity.
  // Route continuity itself NEVER authorizes data transfer.
  if(publicFallback && !initialGate.pending &&
     publicFallbackFailureReason==="private_route_changed" &&
     publicFallbackRejection) {
    const inspected=await measure("post_route_ms",()=>verifySabyPostRouteOwnerIdentity(
      page,inn,name,last,{
        priorFailure:publicFallbackRejection,
        selectedSearchTitle:auditSearchName(rows[0]?.text,inn),verifyPublic
      }));
    console.info("[SABY_POST_ROUTE_DIAG] "+
      JSON.stringify(safeSabyPostRouteDiagnostic(inspected)));
    if(inspected.ok) {
      console.info("[SABY_CARD] post_route_registered_identity_verified");
      return acceptIdentity(inspected.identity);
    }
  }
  console.warn("[SABY_CARD_DIAG] "+JSON.stringify(safeCardDiagnostic(last,{
    clicked:true,
    navigationObserved:page.url()!==listingUrl
  })));
  const reviewCode=classifySabyCardReviewCode(last,{
    publicIdentityAttempted:publicFallbackAttempted
  });
  // A repeatedly unhydrated versioned route is not an ordinary missing
  // widget. Let the existing bounded circuit/reconnect policy detect it.
  const hydrationUnresolved=initialGate.sawVersioned&&initialGate.pending&&!initialGate.blocked;
  throw new SabyReview("Saby: карточка не подтверждена: "+last.reason,
    {scope:hydrationUnresolved?"systemic":"company",code:reviewCode});
  }finally{
    transport?.stop();
    if(timing)for(const key of ["catalog_history_attempted","catalog_history_hit","catalog_history_fallback",
      "catalog_history_unresolved","public_rejection_reused","scoped_empty_hits"])timing[key]=components[key];
    console.info("[SABY_SEARCH_COMPONENT_TIMING] "+JSON.stringify({
      ...components,total_ms:Math.round(performance.now()-searchStarted)
    }));
  }
}

// Same bounded ancestor rule as the legacy locator loop, but one
// synchronous DOM read instead of up to six Playwright round trips.
// Explicitly experimental entry point, unused by collectSabyCompany and
// Stage12. Reuse the production resolver rather than a new search path.
// The export requires a stronger, independently observed KPP as well.
// Reset only the known first-party catalog, before any export reservation.
// A navigation/authorization failure cannot permit the next Save.
export async function resetSabyExportCardUi(page,settings=sabyBrowserSettings()){
  if(!isSabyProfileUrl(page.url())||page.isClosed())return false;
  forgetSabyCatalogOrigin(page);
  await page.goto(SABY_CATALOG_URL,{waitUntil:"commit",timeout:Math.min(15000,settings.timeoutMs)});
  const until=Date.now()+Math.min(8000,settings.timeoutMs);
  do{
    if(!isSabyProfileUrl(page.url())||sabyCardRoute(page.url())!=="list")return false;
    if(await sabyProfileSessionReady(page))return true;
    await delay(350);
  }while(Date.now()<until);
  return false;
}
export async function openSabyExportCard(page,row,settings=sabyBrowserSettings(),{sourceRow=null,onEvent=()=>{},catalogResolver=null}={}){
  const inn=sabyInn(row?.inn),name=String(row?.name||"").trim();
  if(inn.length!==10||!name)throw Error("SABY_EXPORT_OWNER_INPUT");
  const sourceMatches=sourceRow&&sabyInn(sourceRow["ИНН"])===inn&&sabyNameMatches(name,sourceRow["Организация"]);
  const source=sourceMatches?sourceRow:{"ИНН":inn,"Организация":name};
  let usedHint=false,opened=null;
  if(sourceMatches&&savedSabyFinanceCardUrl(source)){
    const start=performance.now();
    opened=await openSavedSabyFinanceCard(page,source,settings);
    usedHint=Boolean(opened);
    onEvent({stage:"export_saved_card",hit:usedHint,elapsed_ms:Math.round(performance.now()-start)});
  }
  if(!opened&&catalogResolver&&settings.publicIdentityFallback===true){
    const catalog=await catalogResolver.getPage();
    if(catalog){
      opened=await resolveSabyDetailFromCatalog({catalog,detail:page,inn,name,
        resolveCatalog:p=>openCompany(p,source,{...settings,exportResolveObservedLink:true,reuseCatalogHistory:true}),
        openDetail:url=>openSavedSabyFinanceCard(page,source,settings,url),
        retire:catalogResolver.retire,onEvent});
      if(opened)usedHint=true;
    }
  }
  if(!opened){
    const start=performance.now();
    opened=await openCompany(page,source,settings);
    onEvent({stage:"export_full_search",elapsed_ms:Math.round(performance.now()-start)});
  }
  const priorKpps=sourceMatches?[
    String(sourceRow["КПП"]??"").trim(),
    sourceRow.__evidence?.saby?.inn===inn?sourceRow.__evidence.saby.kpp:null,
    sourceRow.__evidence?.saby_navigation_hint?.inn===inn?sourceRow.__evidence.saby_navigation_hint.kpp:null
  ].filter(k=>/^\d{9}$/.test(k||"")):[];
  const bound=await bindSabyExportCard(page,opened,{inn,name,priorKpps,onEvent});
  if(bound)return bound;
  if(usedHint){
    await catalogResolver?.retire("destination_owner_binding_failed");
    // A cold search can resolve stale navigation, but must never erase
    // a known same-INN branch/KPP conflict from the original source row.
    const start=performance.now();
    const fresh=await openCompany(page,source,settings);
    onEvent({stage:"export_full_search",elapsed_ms:Math.round(performance.now()-start)});
    const checked=await bindSabyExportCard(page,fresh,{inn,name,priorKpps,onEvent});
    if(checked)return checked;
  }
  throw Error("SABY_EXPORT_KPP_OR_SCOPED_OWNER_UNVERIFIED");
}

// Strict positive owner binding of the already opened card. No second
// navigation, no copying a KPP from the checkpoint or expected ticket.
async function bindSabyExportCard(page,opened,{inn,name,priorKpps=[],onEvent=()=>{}}){
  const url=opened.verifiedRoute,safe=safeSabyNavigationUrl(url);
  const lost=reason=>{onEvent({stage:"export_owner_proof_missing",reason});return null;};
  if(!safe||opened.identity?.verified!==true||opened.identity.inn!==inn||
    !sabyNameMatches(name,opened.identity.name)||page.url()!==url){
    return lost("initial_owner_or_route_mismatch");
  }
  const root=page.locator('[data-qa="contractorCard-dialog-Stack"]').filter({visible:true});
  // The markup verifier binds the exact own INN/name and not a related
  // company. Extract only a bounded labelled requisite pair in this root.
  const read=async()=>{
    if(page.url()!==url)return lost("route_changed");
    // A single positively matched scoped snapshot replaces the separate
    // root lookup, broad identity read and innerText round trips.
    // Unknown layouts/absent KPP keep the existing strict fallback.
    const atomic=await readSabyExportAtomicSnapshot(page,{route:url,inn,name,identity:opened.identity});
    if(page.url()!==url)return lost("route_changed");
    if(atomic)return atomic.owner;
    if(await root.count()!==1)return lost("content_root_not_unique");
    const assessment=await verifySabyCard(page,inn,name,{markupFirst:true});
    if(page.url()!==url)return lost("route_changed");
    if(!assessment.ok||assessment.proof!=="scoped_markup"){
      // openCompany may already have established a strict independent
      // full/short-name bridge. Re-read the unique exact own markup row
      // and current private title, then demand the same labelled KPP.
      // No new public query, fuzzy matching, or historical KPP copy.
      const identity=opened.identity;
      if(!["registered_public_requisites","registered_independent_private_requisites"].includes(identity?.verification))
        return lost("scoped_identity_missing");
      const scoped=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
      if(page.url()!==url)return lost("route_changed");
      if(!scoped)return lost("registered_alias_scope_missing");
      const pair=recoverSabyDetailRequisitePair(scoped.text,inn);
      if(!matchSabyVerifiedExportAlias(identity,{inn,name,privateTitle:scoped.title,pair}))
        return lost("registered_alias_recheck_failed");
      return {inn,kpp:pair.kpp,name:identity.name,source_url:safe,verified:true,verified_at:new Date().toISOString()};
    }
    const text=await root.innerText({timeout:3000});
    if(text.length>135000)return lost("content_bound_exceeded");
    const pair=recoverSabyDetailRequisitePair(text,inn);
    // When the existing registered-identity path independently verified
    // KPP, allow it only if the current scoped markup still matches and
    // the local pair extractor did not report contradictory evidence.
    const accepted=String(opened.identity.kpp||"");
    const kpp=pair.kpp||(pair.reason==="no_scoped_inn_kpp"&&/^\d{9}$/.test(accepted)?accepted:"");
    if(page.url()!==url)return lost("route_changed");
    if(!/^\d{9}$/.test(kpp)){
      const reason=new Set(["inn_conflict","kpp_ambiguous","multiple_requisites","audit_inn_conflict",
        "audit_kpp_ambiguous","audit_section_ambiguous"]).has(pair.reason)?pair.reason:"scoped_kpp_missing";
      return lost(reason);
    }
    if(accepted&&kpp!==accepted)return lost("kpp_conflict");
    return {inn,kpp,name:assessment.verifiedName,source_url:safe,verified:true,verified_at:new Date().toISOString()};
  };
  // A scoped root can remount between count() and innerText(). Retry
  // only its initial read, never a click or an unverified card route.
  const owner=await readSabyExportInitialOwner({route:url,currentRoute:()=>page.url(),read,
    isTimeout:error=>error instanceof playwrightErrors.TimeoutError,wait:delay,onEvent});
  if(!owner)return null;
  if(priorKpps.some(k=>k!==owner.kpp))return lost("prior_kpp_conflict");
  return {owner,root,openedIdentity:structuredClone(opened.identity),
    readPassiveBundle:options=>readSabyExportAtomicBundle(page,{owner,identity:opened.identity,...options}),
    readVisibleFinance:()=>readSabyExportAtomicSnapshot(page,{route:url,inn,name,identity:opened.identity,
      expectedOwner:owner,finance:true}),
    verifyOwner:async()=>{
    const current=await read().catch(()=>null);
    return Boolean(current&&current.inn===owner.inn&&current.kpp===owner.kpp&&
      current.source_url===owner.source_url&&sabyNameMatches(owner.name,current.name));
  }};
}

// Pilot-only supplement on the SAME freshly verified card, before the
// export. An observed independent category total may reconcile the XLSX;
// the annual finance reader supplies a fiscal year and exact rubles.
// No old fleet drawer expansion, extra exported sections or new search.
export async function readSabyExportFirstEvidence(page,card,{onEvent=()=>{},
  readFleet=readSabyExportFleetIndex,readFinance=readSabyFinancials,wait=delay}={}){
  const route=page.url(),started=performance.now();
  const guard=phase=>requireSabyExportOwnerProof({card,currentRoute:()=>page.url(),route,phase,wait,onEvent});
  if(typeof card.readPassiveBundle==="function"){
    let atomic=null;
    try{atomic=await card.readPassiveBundle({onEvent});}catch{/* use original strict reads */}
    if(page.url()!==route)throw Error("SABY_EXPORT_OWNER_CHANGED");
    if(atomic){
      // The bundle has a fresh positive INN/name/KPP proof in each
      // DOM observation. Still re-verify the owner before preparation.
      await guard("export_first_before_save");
      onEvent({stage:"export_first_passive",index_count:atomic.index?.count??null,
        navigation_total:atomic.navigation_total,annual_revenue:atomic.financials?.revenue_rub!=null,
        employees:atomic.financials?.employees!=null,atomic:true,
        elapsed_ms:Math.round(performance.now()-started)});
      return {owner:structuredClone(card.owner),...atomic,
        observed_at:new Date().toISOString(),mode:"export_first_passive"};
    }
    onEvent({stage:"export_atomic_passive_fallback"});
  }
  await guard("export_first_before_passive");
  // Only passive reads. Do not mount finance, open fleet, scroll, or
  // repeat a full-card collector before the spreadsheet is obtained.
  let index=null,navigation_total=null,financials=null;
  try{
    const observed=await readFleet(page,{route,verifyOwner:card.verifyOwner,onEvent});
    index=observed.index;navigation_total=observed.navigation_total;
    financials=validSabyFinancialEvidence(await readFinance(page,{
      visibleOnly:true,sameCard:()=>page.url()===route
    }));
  }catch{
    // Optional evidence is expendable, never owner proof. The final
    // guard MUST still verify the exact same card before submission.
    index=null;navigation_total=null;financials=null;
  }
  await guard("export_first_before_save");
  onEvent({stage:"export_first_passive",index_count:index?.count??null,navigation_total,
    annual_revenue:financials?.revenue_rub!=null,employees:financials?.employees!=null,
    elapsed_ms:Math.round(performance.now()-started)});
  return {owner:structuredClone(card.owner),index,navigation_total,financials,
    observed_at:new Date().toISOString(),mode:"export_first_passive"};
}

export async function readSabyExportCardEvidence(page,card,{onEvent=()=>{},visibleOnly=false}={}){
  const route=page.url(),same=()=>page.url()===route;
  const guard=phase=>requireSabyExportOwnerProof({card,currentRoute:()=>page.url(),route,phase,wait:delay,onEvent});
  await guard("before_index");
  const start=performance.now();
  // One early passive scan, not three identical waits on an unmounted
  // widget. The existing summary validator independently reconciles
  // the exact visible navigation total and categories.
  const s=await readSabyVehicleSummary(page,route,{onDiagnostic:d=>onEvent({stage:"export_live_index_diagnostic",attempt:1,...d})});
  await guard("after_index");
  let index=s?{count:s.count,categories:s.groups.map(g=>({category:g.category,count:g.count}))}:null;
  let navigation_total=index?.count??null;
  onEvent({stage:"export_live_index",status:index?"observed":"unknown",
    count:index?.count??null,elapsed_ms:Math.round(performance.now()-start)});
  const financeStart=performance.now();
  let financials=null;
  try{financials=validSabyFinancialEvidence(await readSabyFinancials(page,{sameCard:same,visibleOnly}));}
  catch{/* Missing is not zero. Recheck ownership before export. */}
  await guard("after_finance");
  onEvent({stage:"export_live_finance",revenue_verified:financials?.revenue_rub!=null,
    employees_verified:financials?.employees!=null,mode:visibleOnly?"visible_only_recovery":"full",
    elapsed_ms:Math.round(performance.now()-financeStart)});
  if(!index){
    // Finance has completed and exact ownership is still positively
    // verified. The optional fleet supplement is now PASSIVE ONLY.
    // 087267e proved additional heading scrolling can change the route;
    // never trade a valid card/export for that optional UI operation.
    const passive=await readSabyExportFleetIndex(page,{route,
      verifyOwner:async()=>{await guard("fleet_index_passive");return true;},onEvent});
    index=passive.index;navigation_total=passive.navigation_total;
  }
  await guard("before_export_evidence");
  return {owner:structuredClone(card.owner),index,navigation_total,financials,observed_at:new Date().toISOString(),
    mode:visibleOnly?"visible_only_recovery":"full"};
}

export function readSabyContactAncestorText(heading){
  let node=heading,text="";
  for(let i=0;i<6;i++){
    node=node?.parentElement;
    if(!node)break;
    const value=String(node.innerText||"");
    if(value.length>1800)break;
    text=value;
    if(/\+7|(?:^|\s)8\s*\(|[\w.+-]+@[\w.-]+\.[a-zа-я]{2,}/i.test(text))break;
  }
  return text;
}
async function ownContacts(page) {
  const heading=await visibleLocator(page.getByText("Контакты",{exact:true}));
  if (!heading) return {phones:[],emails:[],status:"missing"};
  let text="";
  try{text=await heading.evaluate(readSabyContactAncestorText,undefined,{timeout:4000});}
  catch{
    // Wasaby can detach the heading between queries; preserve the
    // existing bounded locator fallback, never read the unscoped body.
    let node=heading;
    for(let i=0;i<6;i++){
      node=node.locator("xpath=..");
      const value=await node.innerText({timeout:4000}).catch(()=>"");
      if(value.length>1800)break;
      text=value;
      if(/\+7|(?:^|\s)8\s*\(|[\w.+-]+@[\w.-]+\.[a-zа-я]{2,}/i.test(text))break;
    }
  }
  text=text.split(/Контакты связанных компаний/i,1)[0];
  const phoneDetails=extractSabyPhoneDetails(text);
  const phones=phoneDetails.map(x=>x.phone);
  const emails=[...new Set((text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)||[])
    .map(x=>x.toLowerCase()))];
  return {phones,phone_details:phoneDetails,emails,status:"collected"};
}

async function closeContactOverlay(page) {
  await page.keyboard.press("Escape").catch(()=>{});
  const title=await visibleLocator(page.getByText("Контакты и телефоны",{exact:true}));
  if(!title) return;
  const pos=await page.evaluate(() => {
    const matches=[...document.querySelectorAll("body *")].filter(e=>
      e.children.length===0 &&
      (e.textContent||"").trim()==="Контакты и телефоны" &&
      e.getBoundingClientRect().width>0);
    const heading=matches.sort((a,b)=>b.getBoundingClientRect().x-a.getBoundingClientRect().x)[0];
    if(!heading) return null;
    const r=heading.getBoundingClientRect();
    for(const y of [innerHeight*.55,innerHeight*.67,innerHeight*.42]) {
      for(const x of [r.left-85,r.left-130,r.left-190]) {
        if(x<220||y<80||x>innerWidth-60) continue;
        const el=document.elementFromPoint(x,y);
        if(!el || el.closest("button,a,input,select,textarea,[role='button'],[onclick]")) continue;
        return {x:Math.round(x),y:Math.round(y)};
      }
    }
    return null;
  });
  if(!pos) throw new SabyReview("Нет безопасного способа закрыть панель контактов");
  await page.mouse.click(pos.x,pos.y);
  if(await visibleLocator(page.getByText("Контакты и телефоны",{exact:true}))) {
    throw new SabyReview("Панель контактов осталась открытой");
  }
}

export function scanSabyTruckPreview({nonVehiclePattern,allowCountOnly=false}) {
    const excluded=new RegExp(nonVehiclePattern,"iu");
    const clean=s=>String(s||"").replace(/\s+/g," ").trim();
    const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.display!=="none"&&s.visibility!=="hidden";};
    const isTruck=t=>/^Грузовые(?:\s+\d+)?$/i.test(clean(t));
    const leaves=[...document.querySelectorAll("body *")]
      .filter(e=>isTruck(e.textContent)&&
        ![...e.children].some(c=>isTruck(c.textContent))&&vis(e));
    const tiles=[];
    for(const head of leaves) {
      let node=head,tile=null,count=null;
      for(let depth=0;node&&depth<8;depth++,node=node.parentElement){
        const t=clean(node.innerText),r=node.getBoundingClientRect();
        if(t.length>650||r.height>470||r.width>420)break;
        const m=t.match(/(?:^|\s)Грузовые\s+(\d+)(?=\s|$)/i);
        if(m&&r.height>=85&&r.width>=110){tile=node;count=Number(m[1]);}
      }
      if(!tile||tile.getBoundingClientRect().left>innerWidth*.68)continue;
      const r=tile.getBoundingClientRect();
      const raw=[...tile.querySelectorAll("*")].filter(e=>e.children.length===0&&vis(e))
        .map(e=>clean(e.textContent)).filter(Boolean);
      const rows=[];
      for(let i=0;i<raw.length;i++) {
        const item=raw[i];
        if(/^(Грузовые|Легковые|Коммерческие|Автобусы|Спецтехника|Автопарк)/i.test(item) ||
            /^\d+$/.test(item))continue;
        let model=item,year=null;
        const pair=item.match(/^(.+?)[,;]\s*((?:19|20)\d{2})(?:\s*г\.?)?$/);
        if(pair){model=clean(pair[1]);year=Number(pair[2]);}
        else if(i+1<raw.length && /^(?:19|20)\d{2}(?:\s*г\.?)?$/.test(raw[i+1])) {
          year=Number(raw[++i].match(/\d{4}/)[0]);
        }
        // VIN/plate descriptions are attributes of a truck, never a
        // separate vehicle. A model with an unknown year is valid.
        if(/[a-zа-яё]/iu.test(model)&&model.length<=150 &&
           !excluded.test(model)) {
          rows.push({model,year});
        }
      }
      // A structurally unique positive truck-count tile can still open
      // the verified Wasaby tree even if its text leaves include extra
      // labels. Never treat those leaves as vehicles or assert zero.
      // The quick/legacy paths retain their previous rejection.
      if(rows.length>count&&(!allowCountOnly||count<=0))continue;
      tiles.push({count,rows:rows.length>count?[]:rows,
        rect:{x:r.x,y:r.y,w:r.width,h:r.height}});
    }
    const unique=tiles.filter((x,i)=>!tiles.some((y,j)=>j<i &&
      x.count===y.count && Math.abs(x.rect.x-y.rect.x)<3 && Math.abs(x.rect.y-y.rect.y)<3));
    return unique.length===1?{status:"found",...unique[0]}:
      {status:unique.length?"ambiguous":"missing"};
}

async function truckPreview(page,{allowCountOnly=false}={}) {
  return page.evaluate(scanSabyTruckPreview,{
    nonVehiclePattern:SABY_NON_VEHICLE_LABEL_PATTERN,allowCountOnly
  });
}

async function sidePanelTrucks(page,expected,action="read") {
  return page.evaluate(({expected,action,nonVehiclePattern})=>{
    const clean=s=>String(s||"").replace(/\s+/g," ").trim();
    const excluded=new RegExp(nonVehiclePattern,"iu");
    // Identical model labels in different rows remain different trucks.
    // The same rule is used by tail geometry and the row assembler.
    const vehicleLabel=t=>t.length>=3&&t.length<=150&&
      /[a-zа-яё]/iu.test(t)&&!excluded.test(t)&&
      !/(?:\.\.\.|…)\s*$/.test(t);
    const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    const cats=/^(Легковые|Коммерческие|Грузовые|Автобусы|Спецтехника|Прицепы|Мотоциклы)(?:\s+\d+)?$/i;
    const headings=[...document.querySelectorAll("body *")].filter(e=>
      vis(e)&&e.children.length===0&&clean(e.textContent)==="Автопарк");
    const panels=[];
    for(const heading of headings) {
      let node=heading;
      for(let depth=0;node&&depth<12;depth++,node=node.parentElement) {
        const r=node.getBoundingClientRect(),t=node.innerText||"";
        if(r.width<250||r.height<180||r.right<innerWidth*.60||t.length>26000)continue;
        if(!t.includes("Грузовые"))continue;
        panels.push(node);
      }
    }
    panels.sort((a,b)=>a.getBoundingClientRect().width*a.getBoundingClientRect().height-
      b.getBoundingClientRect().width*b.getBoundingClientRect().height);
    for(const panel of panels) {
      const leaf=[...panel.querySelectorAll("*")].filter(e=>vis(e)&&e.children.length===0);
      const heads=leaf.filter(e=>cats.test(clean(e.textContent)));
      const truck=heads.find(e=>/^Грузовые(?:\s+\d+)?$/i.test(clean(e.textContent)));
      if(!truck)continue;
      const match=(clean(truck.textContent)+" "+clean(truck.parentElement?.innerText))
        .match(/Грузовые\s*(\d+)/i);
      if(!match||Number(match[1])!==expected)continue;
      if(action==="expand") {
        // Like the original Saby UI: the category can be a collapsed
        // accordion within the open side panel. Click its short heading
        // row, not an arbitrary coordinate of the whole panel.
        let target=truck;
        for(let i=0;i<4 && target.parentElement;i++) {
          const parent=target.parentElement;
          const rect=parent.getBoundingClientRect();
          const label=clean(parent.innerText);
          if(label.length>140 || rect.height>100) break;
          target=parent;
        }
        target.click();
        return {opened:true,rows:[],expanded:true};
      }
      const next=heads.slice(heads.indexOf(truck)+1)[0]||null;
      const rawNodes=leaf.filter(e=>e!==truck &&
        Boolean(truck.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING) &&
        (!next||Boolean(e.compareDocumentPosition(next)&Node.DOCUMENT_POSITION_FOLLOWING)));
      const raw=rawNodes.map(e=>clean(e.textContent)).filter(Boolean);
      const rows=[];
      for(let i=0;i<raw.length;i++){
        const t=raw[i];
        if(cats.test(t))break;
        if(!vehicleLabel(t))continue;
        let model=t,year=null;
        const m=t.match(/^(.+?)[,;]\s*((?:19|20)\d{2})(?:\s*г\.?)?$/);
        if(m){model=clean(m[1]);year=Number(m[2]);}
        else if(i+1<raw.length&&/^(?:19|20)\d{2}(?:\s*г\.?)?$/.test(raw[i+1])){
          year=Number(raw[++i].match(/\d{4}/)[0]);
        }
        if(vehicleLabel(model))rows.push({model,year});
      }
      const scrolls=[panel,...panel.querySelectorAll("*")].filter(e=>{
        const s=getComputedStyle(e);
        return vis(e)&&e.scrollHeight>e.clientHeight+15&&/(auto|scroll)/.test(s.overflowY);
      });
      // For the experimental window reader, prefer the innermost
      // scrollable container covering MOST of the actual vehicle rows.
      // The original selector below often chose an ancestor containing
      // the truck HEADING but not the scrollable rows themselves.
      // Keep that existing selector unchanged for ordinary Stage12.
      const oldScroller=scrolls.findLast(e=>e.contains(truck))||
        scrolls[scrolls.length-1];
      const windowMode=["window","reset","advance"].includes(action);
      const sufficient=Math.max(1,Math.ceil(rawNodes.length*.75));
      const vehicleScrolls=windowMode?scrolls.map(e=>{
        const r=e.getBoundingClientRect();
        return {element:e,contained:rawNodes.filter(n=>e.contains(n)).length,
          area:Math.max(1,r.width*r.height)};
      }).filter(x=>x.contained>=sufficient &&
        x.element.clientHeight>=90).sort((a,b)=>a.area-b.area):[];
      const scroller=vehicleScrolls[0]?.element||oldScroller;
      let scroll={available:false,moved:false,candidates:scrolls.length,
        selected_from_vehicle_rows:vehicleScrolls.length>0};
      if(scroller) {
        const before=scroller.scrollTop;
        const max=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
        if(action==="reset")scroller.scrollTop=0;
        else if(action==="advance") {
          const step=Math.max(45,Math.floor(scroller.clientHeight*.60));
          scroller.scrollTop=Math.min(max,before+step);
        } else if(action==="read" && rows.length<expected) {
          // Preserve the original behavior for normal Stage12.
          scroller.scrollTop+=Math.max(200,scroller.clientHeight*.75);
        }
        scroll={available:true,moved:Math.abs(scroller.scrollTop-before)>1,
          candidates:scrolls.length,
          selected_from_vehicle_rows:vehicleScrolls.length>0,
          target_contains_truck:scroller.contains(truck),
          target_vehicle_leaves:rawNodes.filter(n=>scroller.contains(n)).length,
          target_is_panel:scroller===panel,
          at_end:max-scroller.scrollTop<=2,
          top:before,after:scroller.scrollTop,max,
          height:scroller.clientHeight};
      }
      return {opened:true,rows,scroll};
    }
    return {opened:false,rows:[]};
  },{expected,action,nonVehiclePattern:SABY_NON_VEHICLE_LABEL_PATTERN});
}

async function ownTrucks(page, settings,progress={},afterHeading=null) {
  progress.phase="heading";
  const verifiedRoute=settings.publicIdentityFallback===true?page.url():null;
  const sameCompany=()=>!verifiedRoute||
    compareSabyVerifiedFleetDetail(verifiedRoute,page.url()).ok;
  const assertCompany=()=>{
    if(!sameCompany())throw new SabyReview("Saby: карточка изменилась",
      {scope:"company",code:"card_changed"});
  };
  assertCompany();
  const readHeading=()=>visibleLocator(page.getByText("Автопарк компании",{exact:true}));
  let heading=await readHeading();
  if(!heading&&verifiedRoute){
    const recovery=await recoverSabyFleetHeading(page,{readHeading,sameCompany});
    console.info("[SABY_FLEET_HEADING_RECOVERY] "+JSON.stringify({
      status:recovery.status,scroll_steps:recovery.scrollSteps
    }));
    assertCompany();
    heading=recovery.heading;
  }
  if(!heading) {
    progress.reason="fleet_heading_missing";
    return {status:"missing"};
  }
  // All-category fallback gets a chance after the EXISTING single
  // bounded heading recovery, rather than scrolling the whole card twice.
  if(afterHeading){
    assertCompany();
    const collected=await afterHeading();
    assertCompany();
    if(collected)return collected;
  }
  progress.phase="preview";
  const readPreview=()=>truckPreview(page,{allowCountOnly:shouldUseSabyFleetTree(settings)});
  assertCompany();
  let preview=await readPreview();
  // Only an exact, already-open, same-company Wasaby drawer can
  // bypass the preview requirement. No new speculative heading/tile
  // click or absent-category-to-zero rule.
  const tryOpenDrawer=async()=>{
    if(!verifiedRoute||!shouldUseSabyFleetTree(settings))return null;
    assertCompany();
    const drawer=await recoverSabyFleetFromOpenDrawer(page,{
      originalUrl:verifiedRoute,wait:delay,maxClicks:20,maxMs:175000
    });
    assertCompany();
    if(drawer.reason!=="tree_missing"){
      const {vehicles,...safeTree}=drawer;
      progress.fleet_tree=safeTree;
      console.info("[SABY_FLEET_OPEN_DRAWER] "+JSON.stringify(safeTree));
      if(drawer.status==="complete"){
        const verified=verifiedTrucks({trucks:{
          status:"verified",count:drawer.expected,vehicles
        }});
        if(verified){
          progress.expected_trucks=verified.count;
          progress.parsed_vehicle_rows=verified.vehicles.length;
          progress.side_panel_observed=true;
          progress.stitch_reason="exact_count";
          return {status:"verified",...verified};
        }
      }
      // A positive-count tree was actually read but did not complete.
      // Do not expand it twice, reopen it, or substitute a subsequent
      // geometric preview for a contradictory/partial structural read.
      if(Number.isSafeInteger(drawer.expected)&&drawer.expected>0){
        progress.expected_trucks=drawer.expected;
        progress.parsed_vehicle_rows=drawer.rows??0;
        progress.side_panel_observed=true;
        progress.reason="vehicle_rows_incomplete";
        progress.phase="vehicles";
        throw new SabyReview("Неполный подтвержденный автопарк",
          {scope:"company"});
      }
    }
    return null;
  };
  if(preview.status==="missing") {
    // A newly mounted heading may precede the truck widget. Give it a
    // short passive chance before touching the existing heading control.
    if(verifiedRoute){
      for(let i=0;i<2&&preview.status==="missing";i++){
        await delay(350);assertCompany();preview=await readPreview();
      }
    }
    if(preview.status==="missing"){
      const existing=await tryOpenDrawer();
      if(existing)return existing;
      assertCompany();
      // A drawer that is visible but hydrating must not be toggled
      // shut by another heading click.
      const openTitle=verifiedRoute&&shouldUseSabyFleetTree(settings)?
        await visibleLocator(page.locator(
          '.controls-StackTemplate-content .controls-StackTemplate__caption [title="Автопарк"]'
        )):null;
      assertCompany();
      if(!openTitle&&!progress.category_navigation_attempted)
        await heading.click({timeout:4000}).catch(()=>{});
      const until=Date.now()+9000;
      // Poll within the ORIGINAL preview window. When the real drawer
      // mounts, try its structural count rather than wait exclusively
      // for the summary tile. An incomplete positive-count tree
      // terminates this visit as review; later normal retries remain.
      while(Date.now()<until) {
        assertCompany();
        preview=await readPreview();
        if(preview.status!=="missing") break;
        if(verifiedRoute&&shouldUseSabyFleetTree(settings)){
          const title=await visibleLocator(page.locator(
            '.controls-StackTemplate-content .controls-StackTemplate__caption [title="Автопарк"]'
          ));
          assertCompany();
          if(title){
            const recovered=await tryOpenDrawer();
            if(recovered)return recovered;
          }
        }
        await delay(350);
      }
    }
  }
  assertCompany();
  progress.preview_status=preview.status;
  if(preview.status!=="found"){
    progress.reason=preview.status==="ambiguous"?
      "truck_preview_ambiguous":"truck_preview_missing";
    throw new SabyReview("Грузовой автопарк не определён однозначно");
  }
  progress.expected_trucks=preview.count;
  progress.parsed_vehicle_rows=preview.rows.length;
  if(preview.count===0) return {status:"verified",count:0,vehicles:[]};
  if(preview.count<0 || preview.count>5000) {
    progress.reason="truck_count_invalid";
    throw new SabyReview("Некорректное число грузовых");
  }
  progress.phase="vehicles";
  let rows=preview.rows;
  // Record the independently verified contractor's route, before any
  // fleet UI clicks. Even UI-only route changes must preserve the same
  // opaque company ID and every non-UI query value.
  const fleetOriginalRoute=verifiedRoute;
  const stillSameFleetCompany=()=>{
    if(!fleetOriginalRoute)return true;
    const checked=compareSabyVerifiedFleetDetail(
      fleetOriginalRoute,page.url());
    if(!checked.ok){
      progress.route_guard_reason=checked.reason;
      progress.route_delta=checked.route_delta;
    } else if(checked.ui_navigation_only){
      progress.fleet_ui_route_updated=true;
      progress.route_guard_reason="ui_navigation_only";
    }
    return checked.ok;
  };
  if(rows.length!==preview.count && settings.publicIdentityFallback===true) {
    // Opt-in only: v14 observed a strict 220-truck count but only one
    // 40-row panel window. Keep duplicate models as separate records and
    // stitch ONLY uniquely overlapping windows. If continuity or scrolling
    // is uncertain, the whole fleet remains pending.
    const r=preview.rect;
    const panelUrl=page.url();
    let previewClicks=0;
    let categoryExpanded=false;
    const noteScroll=panel=>{
      const x=panel?.scroll;
      if(x?.available!==true)return;
      progress.scroll_candidates=x.candidates;
      progress.scroll_selected_from_vehicle_rows=
        x.selected_from_vehicle_rows===true;
      progress.scroll_target_contains_truck=x.target_contains_truck===true;
      progress.scroll_target_vehicle_leaves=x.target_vehicle_leaves;
      progress.scroll_target_is_panel=x.target_is_panel===true;
      progress.scroll_at_end=x.at_end===true;
      progress.scroll_top=x.after;
      progress.scroll_max=x.max;
    };
    const routeChanged=()=>({opened:false,routeChanged:true,rows:[]});
    const readWindow=async()=>{
      if(!stillSameFleetCompany())return routeChanged();
      let panel=await sidePanelTrucks(page,preview.count,"window");
      if(!stillSameFleetCompany())return routeChanged();
      if(panel.opened)progress.side_panel_observed=true;
      noteScroll(panel);
      if(panel.opened && panel.rows.length===0 && !categoryExpanded) {
        const attempt=await sidePanelTrucks(page,preview.count,"expand");
        if(!stillSameFleetCompany())return routeChanged();
        categoryExpanded=true;
        progress.expanded=attempt.expanded===true;
        await delay(350);
        if(!stillSameFleetCompany())return routeChanged();
        panel=await sidePanelTrucks(page,preview.count,"window");
        if(!stillSameFleetCompany())return routeChanged();
      }
      return panel;
    };
    // The v15 regression came from testing the DOM immediately after
    // one click. In v14 this panel required a bounded hydration wait and
    // sometimes a second click. Poll for genuine first-party panel
    // evidence; retry the preview click ONLY when no panel is visible,
    // otherwise a second click might close the correctly opened panel.
    // Experimental Saby-only tree reads need their own opener. The
    // old opener reuses initial mouse coordinates and rejects a safe
    // same-company SPA UI route update before retrying: real v26 on VPS
    // stopped at preview_click_unavailable with fleet_tree=null.
    // Instead probe the actual Wasaby tree and re-read the unique
    // live preview tile before EACH bounded click, even after a
    // known UI-only route change. Keep legacy behavior untouched.
    const opening=shouldUseSabyFleetTree(settings)?
      await openSabyVerifiedFleetTreePanel({
        expected:preview.count,
        readTree:async()=>{
          if(!stillSameFleetCompany())
            return {status:"invalid",reason:"detail_changed"};
          return readSabyFleetTree(page,{expected:preview.count});
        },
        readPreview:async()=>{
          if(!stillSameFleetCompany())return {status:"missing"};
          return readPreview();
        },
        clickPreview:async live=>{
          if(!stillSameFleetCompany())return false;
          const r=live.rect;
          const viewport=page.viewportSize()||{width:1440,height:920};
          // The target was freshly read from the left-side preview;
          // never click behind an overlay, outside the viewport or
          // inside the unrelated right-side details panel.
          if(r.x<0||r.y<0||r.x+r.w>viewport.width*.68||
             r.y+r.h>viewport.height)return false;
          await page.mouse.click(r.x+r.w*.5,r.y+r.h*.45);
          return stillSameFleetCompany();
        },
        panelVisible:async()=>{
          if(!stillSameFleetCompany())return false;
          const title=await visibleLocator(page.locator(
            '.controls-StackTemplate-content '+
            '.controls-StackTemplate__caption [title="Автопарк"]'
          ));
          return Boolean(title);
        },
        sameCompany:stillSameFleetCompany,
        wait:delay,maxClicks:2,pollsPerClick:20,pollMs:400
      })
      :await openSabyFleetPanelWithHydration({
      clickPreview:async()=>{
        if(!stillSameFleetCompany())return false;
        // Reusing old mouse coordinates after a UI route change could click
        // a different element. Accept the first same-card SPA update, but
        // never attempt another blind toggle on an updated layout.
        if(previewClicks>0&&page.url()!==panelUrl){
          progress.route_guard_reason="second_click_after_ui_change_blocked";
          return false;
        }
        previewClicks++;
        await page.mouse.click(r.x+r.w*.5,r.y+r.h*.45);
        return stillSameFleetCompany();
      },
      readPanel:readWindow,
      observePanel:()=>observeSabyFleetDOM(page),
      wait:delay,maxClicks:2,pollsPerClick:20,pollMs:400
    });
    progress.panel_open_attempts=opening.clicks;
    progress.panel_wait_polls=opening.polls;
    progress.panel_title_seen=opening.titleSeen;
    if(opening.opened) {
      if(shouldUseSabyFleetTree(settings)) {
        // Real user-provided Saby Wasaby DOM defines exact tree rows,
        // stable item keys and category-scoped node-footer controls.
        // Use semantic navigation, not geometrical 3-dot detection,
        // scroll heuristics or arbitrary model-text-leaf counts.
        const structured=await collectSabyFleetTree(page,{
          expected:preview.count,originalUrl:fleetOriginalRoute,
          wait:delay,maxClicks:20,maxMs:175000
        });
        const {vehicles:verifiedVehicles,...safeTree}=structured;
        progress.fleet_tree=safeTree;
        if(structured.status==="complete" &&
           Array.isArray(verifiedVehicles) &&
           verifiedVehicles.length===preview.count &&
           stillSameFleetCompany()){
          rows=verifiedVehicles;
          progress.parsed_vehicle_rows=rows.length;
          progress.stitch_reason="exact_count";
        } else {
          // Never promote old text-leaf estimates to a full fleet.
          rows=[];
          progress.parsed_vehicle_rows=safeTree.rows??0;
          progress.reason="vehicle_rows_incomplete";
          progress.stitch_reason="structured_incomplete";
        }
      } else {
      // A new side panel can preserve an old scroll position from the
      // browser profile. Always begin at top, or refuse to infer a
      // complete ordered sequence from an unknown middle window.
      const reset=await sidePanelTrucks(page,preview.count,"reset");
      noteScroll(reset);
      if(reset.opened && reset.scroll?.available &&
         stillSameFleetCompany()) {
        await delay(400);
        const stitched=await collectSabyTruckWindows({
          expected:preview.count,readWindow,
          advanceScroll:async()=>{
            if(!stillSameFleetCompany())
              return {opened:false,scroll:{moved:false}};
            const panel=await sidePanelTrucks(page,preview.count,"advance");
            noteScroll(panel);
            return stillSameFleetCompany()?
              panel:{opened:false,routeChanged:true,scroll:{moved:false}};
          },
          wait:delay,maxWindows:Math.min(80,Math.ceil(preview.count/5)+10),
          maxStaleScrolls:6,maxScrollMoves:96,
          maxMs:Math.min(70000,settings.timeoutMs*2)
        });
        progress.window_count=stitched.windows;
        progress.scroll_moves=stitched.scrollMoves;
        progress.stale_scroll_moves=stitched.totalStaleScrollMoves;
        progress.consecutive_stale_scroll_moves=stitched.staleScrollMoves;
        progress.stitch_reason=stitched.reason;
        if(stitched.rows.length>rows.length)rows=stitched.rows;
        progress.parsed_vehicle_rows=rows.length;
        if(stitched.status!=="complete"){
          progress.reason="vehicle_rows_incomplete";
          // v18 reached the end of the ONLY vehicle-row scroller after
          // 40 of 220 advertised trucks. Stop blind scroll retries.
          // This is a scoped READ-ONLY observation of potential paging
          // or load-more controls; do not infer that any control works.
          if(progress.scroll_at_end===true &&
             ["scroll_not_advanced","window_not_updated"].includes(
               stitched.reason) && stillSameFleetCompany()) {
            const pagination=await observeSabyFleetPagination(
              page,{expected:preview.count});
            if(stillSameFleetCompany()){
              progress.fleet_pagination=pagination;
              // v20 displayed three blue dots between the last truck
              // row and the next vehicle category, although the standard
              // pagination probe saw no recognized control. Inspect the
              // dot widget ONLY READ-ONLY, then compare row counts after
              // a single bounded passive wait (no clicks, no scrolling).
              if(pagination.status==="observed" &&
                 pagination.next_page_controls===0 &&
                 pagination.show_more_controls===0 &&
                 pagination.load_more_controls===0 &&
                 pagination.numbered_page_controls===0){
                const tail=await observeSabyFleetTail(page,{
                  expected:preview.count,waitMs:11000,wait:delay
                });
                if(stillSameFleetCompany()){
                  progress.fleet_tail=tail;
                  if(settings.fleetTailClickOptIn){
                    // Exactly ONE click of the geometrically validated
                    // nonanimated pointer-cursor three-dot capsule in the
                    // gap after 40 rows; no generic pagination clicks.
                    const clicked=await probeSabyFleetTailClick(page,{
                      originalUrl:fleetOriginalRoute,
                      expected:preview.count,
                      baselineRows:stitched.rows,
                      tail,readPanel:readWindow,wait:delay
                    });
                    if(stillSameFleetCompany())
                      progress.fleet_tail_click=clicked;
                    if(clicked.status==="rows_extended" &&
                       stillSameFleetCompany()){
                      const now=await readWindow();
                      if(now.opened&&stillSameFleetCompany()){
                        const merge=appendSabyTruckWindow(
                          stitched.rows,now.rows,preview.count);
                        if(merge.status==="advanced"){
                          // Partial newly visible rows remain unverified;
                          // only exactly all expected rows may complete.
                          rows=merge.rows;
                          progress.parsed_vehicle_rows=rows.length;
                          if(rows.length===preview.count){
                            progress.stitch_reason="exact_count";
                          } else {
                            // v22 real VPS: one validated click grew the
                            // list from 40 to 102 and pushed the scroller
                            // back before the new end (523 / 1893).
                            // Repeated clicks require fresh full-prefix,
                            // company ID, tail geometry and passive stability
                            // proofs for EACH next batch. Hard cap: 3 MORE.
                            const extra=await collectSabyFleetTailBatches({
                              expected:preview.count,initialRows:rows,
                              sameCompany:stillSameFleetCompany,
                              readWindow,
                              advanceScroll:async()=>{
                                if(!stillSameFleetCompany())
                                  return {routeChanged:true,opened:false};
                                const panel=await sidePanelTrucks(
                                  page,preview.count,"advance");
                                noteScroll(panel);
                                return stillSameFleetCompany()?panel:
                                  {routeChanged:true,opened:false};
                              },
                              observeTail:async()=>{
                                if(!stillSameFleetCompany())return null;
                                const fresh=await observeSabyFleetTail(page,{
                                  expected:preview.count,
                                  waitMs:11000,wait:delay
                                });
                                return stillSameFleetCompany()?fresh:null;
                              },
                              clickTail:async(baselineRows,freshTail)=>{
                                if(!stillSameFleetCompany())
                                  return {status:"company_changed"};
                                const response=await probeSabyFleetTailClick(
                                  page,{
                                    originalUrl:fleetOriginalRoute,
                                    expected:preview.count,
                                    baselineRows,freshTail,
                                    tail:freshTail,readPanel:readWindow,
                                    wait:delay
                                  });
                                if(stillSameFleetCompany())
                                  progress.fleet_tail_click=response;
                                return response;
                              },
                              wait:delay,maxExtraClicks:3,maxScrollMoves:48,
                              maxMovesPerRound:20,maxMs:85000
                            });
                            // Safe counters only. Raw vehicle models never
                            // enter the diagnostic progress/log object.
                            const {rows:nextRows,...batchDiag}=extra;
                            progress.fleet_tail_batches=batchDiag;
                            rows=nextRows;
                            progress.parsed_vehicle_rows=rows.length;
                            if(extra.status==="complete")
                              progress.stitch_reason="exact_count";
                          }
                        } else {
                          progress.tail_merge_reason=merge.reason||
                            "no_verified_extension";
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      } else {
        progress.stitch_reason="scroll_not_available";
      }
      }
    } else {
      progress.stitch_reason=opening.reason;
    }
  } else if(rows.length!==preview.count) {
    // Unchanged Stage12 behavior for nonexperimental runs.
    const r=preview.rect;
    let categoryExpanded=false;
    for(let attempt=0;attempt<2;attempt++){
      await page.mouse.click(r.x+r.w*.5,r.y+r.h*.45);
      const until=Date.now()+Math.min(12000,settings.timeoutMs);
      while(Date.now()<until) {
        const panel=await sidePanelTrucks(page,preview.count);
        if(panel.opened) progress.side_panel_observed=true;
        if(panel.opened&&panel.rows.length>rows.length)rows=panel.rows;
        progress.parsed_vehicle_rows=rows.length;
        if(rows.length===preview.count)break;
        if(panel.opened && panel.rows.length===0 && !categoryExpanded) {
          const opened=await sidePanelTrucks(page,preview.count,"expand");
          categoryExpanded=Boolean(opened.expanded);
          if(categoryExpanded)progress.expanded=true;
        }
        await delay(400);
      }
      if(rows.length===preview.count)break;
    }
  }
  // Never commit an otherwise full fleet if the selected first-party
  // contractor changed while the side panel was open.
  if(!stillSameFleetCompany()){
    progress.stitch_reason="detail_changed";
    progress.reason="vehicle_rows_incomplete";
    throw new SabyReview("Карточка Saby изменилась во время сбора автопарка");
  }
  if(rows.length!==preview.count ||
     rows.some(x=>!x.model||/(?:\.\.\.|…)\s*$/.test(x.model))) {
    progress.reason="vehicle_rows_incomplete";
    progress.parsed_vehicle_rows=rows.length;
    throw new SabyReview("Неполный автопарк: заявлено "+preview.count+
      ", подтверждено "+rows.length);
  }
  return {status:"verified",count:preview.count,vehicles:rows};
}

// A quick fleet can be accepted only on the exact same verified card,
// and only under the full collector's exact count/model requirements.
// No click, scroll, wait for more rows, or estimate from a partial tile.
export function quickSabyFleetFromPreview(preview,originalUrl,currentUrl){
  if(!compareSabyVerifiedFleetDetail(originalUrl,currentUrl).ok||
    preview?.status!=="found"||!Number.isSafeInteger(preview.count)||preview.count<0||preview.count>5000||
    !Array.isArray(preview.rows)||preview.rows.length!==preview.count||
    preview.rows.some(x=>!x?.model||/(?:\.\.\.|…)\s*$/.test(x.model)))
    return {status:"missing"};
  const verified=verifiedTrucks({trucks:{status:"verified",count:preview.count,vehicles:preview.rows}});
  return verified?{status:"verified",...verified}:{status:"missing"};
}
async function collectSabyCompanyAttempt(page, row, settings, sections=null,openedOverride=null) {
  const optimized=sections?.optimized===true,quick=optimized&&sections.quickDetails===true;
  const combined=optimized&&!quick&&sections.combinedDetails===true;
  const fullCard=combined&&sections.fullCard===true;
  const sharedReadiness=fullCard&&settings.sharedCardReadiness!==false;
  const allVehicles=sections?.allVehicleCategories===true&&shouldUseSabyFleetTree(settings);
  const detailAttempts={financials:false,trucks:false};
  const timing={},timed=async(key,fn)=>{
    const start=performance.now();
    try{return await fn();}finally{timing[key]=(timing[key]||0)+Math.round(performance.now()-start);}
  };
  let opened=openedOverride;
  try{
    if(!opened&&sections){
      const hint=savedSabyFinanceCardUrl(row);
      if(hint){
        opened=await timed("saved_card_ms",()=>openSavedSabyFinanceCard(page,row,settings));
        timing.saved_card=opened?"hit":"miss";
      }
    }
    if(!opened){
      timing.full_search=true;
      try{opened=await timed("search_card_ms",()=>openCompany(page,row,settings,timing));}
      finally{
        if(Number.isFinite(timing.search_ms))timing.identity_ms=Math.max(0,timing.search_card_ms-timing.search_ms);
        else timing.search_ms=timing.search_card_ms;
      }
    }
  }catch(error){
    // Expose only numeric allowlisted timing to the stage; a failed
    // search or identity verification must also contribute to diagnostics.
    if(error&&typeof error==="object")error.sabyTiming={...timing};
    throw error;
  }
  // Opt-in only for the experimental Excel/card handoff. 187's
  // production collector intentionally remains unchanged by default.
  let repairOwner=null;
  if(sections?.strictRepairOwner){
    const inn=sabyInn(row["ИНН"]),name=String(row["Организация"]||"").trim();
    const expected=sections.strictRepairOwner===true?null:sections.strictRepairOwner;
    const priorKpps=[
      row.__evidence?.saby?.inn===inn?row.__evidence.saby.kpp:null,
      row.__evidence?.saby_navigation_hint?.inn===inn?row.__evidence.saby_navigation_hint.kpp:null,
      expected?.kpp
    ].filter(k=>/^\d{9}$/.test(k||""));
    const bound=await timed("repair_owner_ms",()=>bindSabyExportCard(page,opened,{inn,name,priorKpps}));
    if(!bound||expected&&(expected.inn!==bound.owner.inn||
      !sabyNameMatches(expected.name,bound.owner.name)||expected.kpp!==bound.owner.kpp||
      !compareSabyVerifiedFleetDetail(expected.source_url,bound.owner.source_url).ok))
      throw new SabyReview("Saby: repair owner proof unavailable",{scope:"company",code:"card_changed"});
    repairOwner=bound.owner;
    opened={...opened,identity:{...opened.identity,kpp:repairOwner.kpp}};
    console.info("[SABY_GAP_OWNER_PROOF] "+JSON.stringify({verified:true,basis:"fresh_scoped_owner"}));
  }
  const {identity,verifiedRoute}=opened;
  const sameCard=()=>page.url()===verifiedRoute&&sabyCardRoute(verifiedRoute)==="detail"||
    compareSabyVerifiedFleetDetail(verifiedRoute,page.url()).ok;
  if(!sameCard())throw new SabyReview("Saby: карточка изменилась перед сбором",
    {code:"card_changed"});
  // One passive hydration window starts at the fresh ownership proof,
  // not again for each section. Contacts retain first priority. Full lazy
  // finance and fleet recovery below is NOT limited by this deadline.
  const newReadiness=()=>sharedReadiness?createSabyCardReadiness({
    timeoutMs:Math.min(7000,settings.timeoutMs||45000),
    sameCard,readVisible:kind=>readFullCardWidgetVisible(page,kind)
  }):null;
  let readiness=newReadiness();
  // Snapshot once before section interactions. The shared hydration
  // deadline includes this read; an incomplete snapshot never shortens
  // the original active section recovery or consumes another visit.
  let markup=null;
  if(fullCard&&settings.markupFastPath!==false&&sameCard()){
    timing.markup_scans=1;
    try{markup=await timed("markup_ms",()=>readSabyMarkupSnapshot(page,{
      row,identity,originalUrl:verifiedRoute,sections,allVehicles
    }));}catch{/* Unrecognized layout: run the unchanged collectors. */}
    if(markup){
      timing.markup_scope_hits=1;
      if(markup.moreContacts)timing.markup_contacts_more=1;
    }
  }
  const ready=async(requested)=>{
    if(sections?.visibleContactsOnly===true&&requested?.contacts&&!requested.financials&&!requested.trucks)return;
    if(markup&&sameCard()&&(
      requested?.contacts&&markup.contacts||
      requested?.financials&&markup.financials||
      requested?.trucks&&markup.fleet))return;
    if(readiness){
      if(!sameCard())return;
      const kind=requested.contacts?"contacts":requested.trucks?"fleet":"financials";
      const begin=performance.now();
      let outcome;
      try{outcome=await timed("ready_ms",()=>readiness.waitFor(kind));}
      catch{/* Still enter the full section collector if ownership holds. */}
      timing["ready_"+kind+"_ms"]=(timing["ready_"+kind+"_ms"]||0)+
        Math.round(performance.now()-begin);
      console.info("[SABY_FULL_CARD_READY] "+JSON.stringify({
        section:kind,status:outcome?.status||"unavailable",
        polls:outcome?.polls||0,remaining_ms:Math.round(readiness.remaining())
      }));
      return;
    }
    const wait=()=>timed("ready_ms",()=>waitForDetailSections(page,
      Math.min(7000,settings.timeoutMs||45000),requested));
    if(fullCard){if(sameCard())await wait().catch(()=>{});}
    else await wait();
  };
  const firstReady=fullCard?(sections.contacts?{contacts:true}:
    sections.financials?{financials:true}:{trucks:true}):optimized?sections:null;
  // A fleet-only full visit waits after closing any contact overlay.
  if(!sharedReadiness||sections.contacts||sections.financials)await ready(firstReady);
  const result={identity,source:"SABY",source_url:optimized?verifiedRoute:page.url(),
    ...(repairOwner?{repair_owner_proof:structuredClone(repairOwner)}:{}),
    // Navigation-only hint captured immediately after identity proof,
    // before any section/widget changes the route. Its strict URL
    // allowlist and fresh ownership verification remain mandatory.
    verified_navigation_url:safeSabyNavigationUrl(verifiedRoute),
    collected_at:new Date().toISOString(),
    contacts:{phones:[],emails:[],status:"missing"},trucks:{status:"missing"},
    financials:{status:"missing"},errors:[],timing};
  const read=async(key,fn)=>{
    try{
      if(optimized&&!sameCard()){result.errors.push(key+": card_changed");return;}
      if(combined&&key==="financials")detailAttempts.financials=true;
      const value=await timed(key==="trucks"||key==="vehicle_fleet"?"fleet_ms":key+"_ms",fn);
      if(optimized&&!sameCard()){result.errors.push(key+": card_changed");return;}
      result[key]=value;
    }catch{result.errors.push(key+": unavailable");}
  };
  let contactPanelRestored=true;
  const contactRead=()=>read("contacts",async()=>{
    // Preserve the original non-disclosure path, including the direct
    // ownContacts fallback. Only a source-proven "Еще" opts into recovery.
    if(sections?.visibleContactsOnly===true||!fullCard||!markup?.moreContacts||!sameCard()){
      if(markup?.contacts){
        timing.markup_contacts_hits=1;
        return markup.contacts;
      }
      return ownContacts(page);
    }
    let base;
    if(markup?.contacts){
      timing.markup_contacts_hits=1;
      base=markup.contacts;
    }else base=await ownContacts(page);
    // Unexpected disclosure errors are also a failed restoration, not
    // permission to read the other sections through an unknown overlay.
    let expanded;
    try{
      expanded=await expandSabyOwnContacts(page,{
        row,identity,originalUrl:verifiedRoute,base
      });
    }catch{
      expanded={contacts:base,restored:false,status:"disclosure_failed",closure:"unknown"};
    }
    contactPanelRestored=expanded.restored;
    console.info("[SABY_CONTACT_MORE] "+JSON.stringify({
      status:expanded.status,restored:expanded.restored,closure:expanded.closure,
      phones_before:base?.phones?.length||0,emails_before:base?.emails?.length||0,
      phones_after:expanded.contacts?.phones?.length||0,
      emails_after:expanded.contacts?.emails?.length||0
    }));
    return expanded.contacts;
  });
  const financeRead=()=>read("financials",()=>{
    if(markup?.financials){
      timing.markup_financial_hits=1;
      return markup.financials;
    }
    return readSabyFinancials(page,{
      visibleOnly:quick,sameCard,
      needsRevenue:sections?.freshFinancialFields?
        sections.freshFinancialFields.revenue:!optimized||sabyFinancialGaps(row).revenue
    });
  });
  // New production contact visits read contacts FIRST, then only visible
  // finance/fleet. The old collector still uses its original full order.
  const finish=()=>{
    if(combined&&sameCard()&&!result.errors.some(x=>/card_changed/.test(x)))
      result.full_detail_attempts={...detailAttempts};
    return result;
  };
  // A contact widget can appear during the shared hydration window.
  // Refresh only an initially missing/partial contact snapshot, never
  // use a stale or unverified disclosure control.
  if(fullCard&&sections.contacts&&settings.markupFastPath!==false&&sameCard()&&!markup?.contacts){
    try{
      const refreshed=await timed("markup_ms",()=>readSabyMarkupSnapshot(page,{
        row,identity,originalUrl:verifiedRoute,sections:{contacts:true,freshContactFields:sections.freshContactFields},allVehicles:false
      }));
      timing.markup_scans=(timing.markup_scans||0)+1;
      if(refreshed){
        markup={...(markup||{}),contacts:refreshed.contacts,moreContacts:refreshed.moreContacts};
        timing.markup_scope_hits=1;
        if(refreshed.moreContacts)timing.markup_contacts_more=1;
      }
    }catch{/* Preserve the existing fallback read. */}
  }
  if(optimized&&sections.contacts)await contactRead();
  if(repairOwner&&sections?.freshContactFields&&contactPanelRestored&&sameCard()){
    const needs=sections.freshContactFields;
    const missing=()=>needs.phones&&!result.contacts?.phones?.length||needs.emails&&!result.contacts?.emails?.length;
    if(missing()){
      const before=result.contacts;
      const began=performance.now();
      let extra=null,attempts=0;
      // Do not change the route or repeat an overlay disclosure. Wait
      // for at most two scoped reads of the ordinary own-contact widget.
      for(const ms of [350,500]){
        if(!sameCard())break;
        await delay(ms);attempts++;
        if(!sameCard())break;
        const next=await readSabyMarkupSnapshot(page,{row,identity,originalUrl:verifiedRoute,
          sections:{contacts:true,freshContactFields:needs},allVehicles:false}).catch(()=>null);
        if(next?.contacts?.status==="collected"&&sameCard()){extra=next.contacts;break;}
      }
      if(extra&&sameCard()){
        const phones=[...new Set([...(before?.phones||[]),...extra.phones])],
          emails=[...new Set([...(before?.emails||[]),...extra.emails])];
        result.contacts={status:"collected",phones,emails,
          phone_details:[...(before?.phone_details||[]),...(extra.phone_details||[])]};
      }
      timing.contacts_ms=(timing.contacts_ms||0)+Math.round(performance.now()-began);
      console.info("[SABY_EXPORT_CONTACT_RECHECK] "+JSON.stringify({
        inn:identity.inn,attempts,found:!!extra,phones:result.contacts?.phones?.length||0,
        emails:result.contacts?.emails?.length||0
      }));
    }
  }
  if(!contactPanelRestored){
    // Nov 30 regression: 110 vehicles and revenue were skipped when
    // Escape did not restore the owned card. Keep only the pre-disclosure
    // contacts and attempt ONE re-open of the freshly verified route.
    // No new search, no second disclosure, no stale widget snapshots.
    if(sameCard()&&(sections.financials||sections.trucks)){
      const recovered=await timed("contacts_ms",()=>recoverSabyDisclosureCard(page,{
        row,identity,originalUrl:verifiedRoute,
        reopen:url=>openSavedSabyFinanceCard(page,row,{
          ...settings,timeoutMs:Math.min(15000,settings.timeoutMs||45000)
        },url)
      }));
      console.info("[SABY_CONTACT_REOPEN] "+JSON.stringify({
        status:recovered.status,restored:recovered.restored
      }));
      if(recovered.restored){
        contactPanelRestored=true;
        markup=null;
        readiness=newReadiness();
      }
    }
    if(!contactPanelRestored){
      // A failed fresh proof cannot authorize other sections. Persist
      // independent base facts and leave unattempted sections as gaps.
      if(!sameCard())result.errors.push("contacts: card_changed");
      if(sections.financials)result.errors.push("financials: unavailable");
      if(sections.trucks)result.errors.push("trucks: unavailable");
      return finish();
    }
  }
  // The full collectors keep their own active recovery. The earlier
  // combined-retry and legacy strategies retain their independent waits.
  if(fullCard){
    if(sections.contacts&&sections.financials)await ready({financials:true});
  }else if(combined&&(sections.trucks||sections.financials)&&sameCard())
    await ready({contacts:false,trucks:sections.trucks,financials:sections.financials});
  if(!sections||sections.financials)await financeRead();
  if(!optimized&&(!sections||sections.contacts))await contactRead();
  if(sections&&!sections.trucks)return finish();
  if(fullCard&&allVehicles&&markup?.fleet&&sameCard()&&
     compareSabyVerifiedFleetDetail(verifiedRoute,page.url()).ok){
    // All rows and the independent total already reconciled. No Escape,
    // heading wait, scroll, or drawer is needed for this complete fleet.
    detailAttempts.trucks=true;
    timing.markup_fleet_hits=1;
    result.vehicle_fleet=markup.fleet;
    if(markup.trucks)result.trucks=markup.trucks;
    console.info("[SABY_ALL_VEHICLE_OUTCOME] "+JSON.stringify({
      status:"verified",count:markup.fleet.count,groups:markup.fleet.groups.length,
      announced_count:null,partial_groups:0,partial_vehicles:0,markup:true
    }));
    return finish();
  }
  if(fullCard&&!sharedReadiness&&(sections.contacts||sections.financials))await ready({trucks:true});
  if(quick){
    if(allVehicles){
      await read("vehicle_fleet",async()=>{
        const found=await collectSabyVehicleInventory(page,{originalUrl:verifiedRoute,quick:true});
        if(sameCard()){
          if(found.trucks)result.trucks=found.trucks;
          if(found.partial)result.vehicle_fleet_partial=found.partial;
        }
        return found.fleet||{status:"missing"};
      });
      if(result.vehicle_fleet?.status==="verified"||result.trucks.status==="verified"||
         result.vehicle_fleet_partial)return result;
    }
    await read("trucks",async()=>{
      const heading=await visibleLocator(page.getByText("Автопарк компании",{exact:true}));
      if(!heading)return {status:"missing"};
      const preview=await truckPreview(page);
      return quickSabyFleetFromPreview(preview,verifiedRoute,page.url());
    });
    return result;
  }
  if(optimized&&!sameCard()){result.errors.push("trucks: card_changed");return result;}
  const fleetProgress={phase:"overlay"};
  try {
    if(sharedReadiness){
      // Avoid waiting on an obstructed fleet widget while a contact
      // overlay is still open. Keep readiness time separate from fleet_ms.
      await timed("fleet_ms",()=>closeContactOverlay(page));
      if(!sameCard())throw new SabyReview("Saby card changed",{scope:"company",code:"card_changed"});
      fleetProgress.phase="heading";
      await ready({trucks:true});
    }
    await timed("fleet_ms",async()=>{
      if(!sharedReadiness)await closeContactOverlay(page);
      fleetProgress.phase="heading";
      // A full fleet read must remain tied to the card verified before
      // finance/contact scrolling, including old in-progress cursors.
      if((optimized||settings.publicIdentityFallback===true)&&!sameCard())
        throw new SabyReview("Saby card changed",{scope:"company",code:"card_changed"});
      if(combined)detailAttempts.trucks=true;
      // Existing partial evidence is a scheduling hint only, and only
      // for the freshly confirmed same private card. Its actual models
      // must still pass the normal current tree validation.
      const priorPartial=fullCard&&compareSabyVerifiedFleetDetail(
        row?.__evidence?.saby?.source_url,verifiedRoute).ok?sabyStoredVehiclePartial(row):null;
      const verifiedCategories=new Set(priorPartial?.groups.map(g=>g.category)||[]);
      const retryPriorityCategories=priorPartial?.categories
        .filter(g=>!verifiedCategories.has(g.category)).map(g=>g.category)||[];
      const readScopedFleetOwner=async()=>{
        const current=page.url();
        if(!repairOwner||!sameCard()||!safeSabyNavigationUrl(current))return null;
        const checked=await bindSabyExportCard(page,{identity,verifiedRoute:current},{
          inn:identity.inn,name:identity.name,priorKpps:[repairOwner.kpp],
          onEvent:d=>console.info("[SABY_FLEET_EXPORT_OWNER] "+JSON.stringify({inn:identity.inn,...d}))});
        return checked&&sameCard()&&page.url()===current?checked.owner:null;
      };
      const collectAll=async(pollAfterHeading=false)=>{
        const all=await collectSabyVehicleInventory(page,{originalUrl:verifiedRoute,wait:delay,pollAfterHeading,
          openNavigation:pollAfterHeading,retryPriorityCategories,
          // Both experimental paths rebind the actual current same-card
          // owner. No navigation or inferred KPP is introduced here.
          ...(repairOwner&&typeof sections?.reconcileExportSummary==="function"?{
            reconcileExportSummary:summary=>sections.reconcileExportSummary(summary,readScopedFleetOwner)
          }:{}),
          ...(repairOwner&&typeof sections?.reconcileExportCategories==="function"?{
            reconcileExportCategories:summary=>sections.reconcileExportCategories(summary,readScopedFleetOwner)
          }:{}),
          ...(repairOwner&&typeof sections?.reconcileOperatorCategories==="function"?{
            reconcileOperatorCategories:summary=>sections.reconcileOperatorCategories(summary,readScopedFleetOwner),
            operatorProofRequired:sections.operatorProofRequired===true
          }:{}),
          headerNavigationRecovery:fullCard&&settings.sharedFleetHydration!==false,
          // Opt out without changing any cursor or verified data.
          sharedCategoryHydration:fullCard&&settings.sharedFleetHydration!==false,
          preferNavigation:fullCard&&settings.sharedFleetHydration!==false,
          onDiagnostic:diagnostic=>console.info("["+
            (diagnostic.reason==="category_collection"?"SABY_FLEET_CATEGORY_TIMING":"SABY_VEHICLE_SUMMARY_DIAG")+"] "+JSON.stringify({
            inn:identity.inn,phase:pollAfterHeading?"after_heading":"initial",...diagnostic
          }))
        });
        if(!sameCard())throw new SabyReview("Saby card changed",{scope:"company",code:"card_changed"});
        if(all.navigationAttempted)fleetProgress.category_navigation_attempted=true;
        if(all.exportIndexProof)result.export_index_proof=all.exportIndexProof;
        if(all.exportCategoryProof)result.export_category_proof=all.exportCategoryProof;
        if(all.operatorCategoryProof)result.operator_category_proof=all.operatorCategoryProof;
        if(all.fleet)delete result.export_category_proof;
        if(all.fleet)result.vehicle_fleet=all.fleet;
        if(all.partial)result.vehicle_fleet_partial=all.partial;
        if(all.trucks)result.trucks=all.trucks;
        console.info("[SABY_ALL_VEHICLE_OUTCOME] "+JSON.stringify({
          status:all.status,count:all.fleet?.count??null,groups:all.fleet?.groups.length??0,
          announced_count:all.partial?.announced_count??null,
          partial_groups:all.partial?.groups.length??0,
          partial_vehicles:all.partial?.groups.reduce((n,g)=>n+g.count,0)??0
        }));
        return all;
      };
      // If all categories are accounted for, there is no truck-only
      // fallback to perform. A partial nontruck-only summary is still
      // useful but is not a verified complete fleet or a verified zero.
      // An already attempted/encountered all-category drawer must not
      // trigger another independent truck-only opener in the same visit.
      const handled=all=>all.exportIndexProof||all.fleet||all.drawerOpened||all.drawerAttempted||all.drawerEncountered||all.trucks||
        all.exportCategoryProof?.selected_categories.includes("Грузовые")||
        all.operatorCategoryProof?.selected_categories.includes("Грузовые")||all.operatorProofUnavailable||
        all.partial&&!all.partial.categories.some(g=>g.category==="Грузовые");
      let afterHeading=null;
      if(allVehicles){
        const all=await collectAll();
        if(handled(all))return;
        if(all.status==="missing")afterHeading=async()=>{
          const recovered=await collectAll(true);
          return handled(recovered)?(recovered.trucks||{status:"missing"}):
            sections?.operatorProofRequired===true?{status:"review"}:null;
        };
      }
      const trucks=afterHeading?
        await ownTrucks(page,settings,fleetProgress,afterHeading):
        await ownTrucks(page,settings,fleetProgress);
      if((optimized||settings.publicIdentityFallback===true)&&!sameCard())
        throw new SabyReview("Saby card changed",{scope:"company",code:"card_changed"});
      result.trucks=trucks;
      if(trucks.status==="missing"&&fleetProgress.reason==="fleet_heading_missing")
        result.errors.push("trucks: fleet_heading_missing");
    });
  } catch(error) {
    // Raw Playwright errors may contain URLs or private DOM; diagnostics
    // always use the fixed allowlisted code and never print the exception.
    if(error instanceof SabyReview&&error.code==="card_changed")
      fleetProgress.reason="card_changed";
    fleetProgress.reason ||=fleetProgress.phase==="overlay"?
      "contact_overlay_not_closed":"fleet_interaction_failed";
    result.errors.push("trucks: "+fleetProgress.reason);
    result.trucks={status:"review"};
  }
  // Only an explicitly opted-in, authenticated one-company smoke may
  // take a cropped image after an incomplete, fully scrolled fleet.
  // The image never enters evidence, output JSON, logs, or GitHub.
  if(settings.publicIdentityFallback===true &&
     settings.fleetScreenshotPath &&
     result.contacts.status==="collected" &&
     result.trucks.status==="review" &&
     fleetProgress.side_panel_observed===true &&
     fleetProgress.scroll_at_end===true &&
     Number.isSafeInteger(fleetProgress.expected_trucks)) {
    const snapshot=await captureSabyFleetPanelScreenshot(page,{
      originalUrl:result.source_url,
      expected:fleetProgress.expected_trucks,
      targetPath:settings.fleetScreenshotPath
    });
    console.warn("[SABY_FLEET_SNAPSHOT] "+JSON.stringify(snapshot));
  }
  // The private DOM diagnostic is intentionally still smoke-only; the
  // production rollout records review/deferred statuses but no raw DOM.
  if(settings.publicIdentityFallback===true &&!result.export_index_proof&&
     result.trucks.status!=="verified"&&result.vehicle_fleet?.status!=="verified") {
    const evidence=await observeSabyFleetDOM(page);
    console.warn("[SABY_FLEET_DIAG] "+JSON.stringify(
      safeSabyFleetFailure(fleetProgress,evidence)));
  }
  if(!result.export_index_proof&&result.contacts.status==="missing" && result.trucks.status==="missing"&&result.vehicle_fleet?.status!=="verified") {
    console.warn("[SABY_SECTION_DIAG] "+JSON.stringify(
      await safeSabySectionDiagnostic(page)));
  }
  return finish();
}

// Finance scroll can remount DOM or move non-UI query parameters.
// The exact private card ID must remain the same throughout the read.
export function sameSabyDetailId(before,after){
  try{
    const a=new URL(String(before||""));
    const b=new URL(String(after||""));
    return a.protocol==="https:"&&b.protocol==="https:"&&
      a.hostname==="profile.saby.ru"&&b.hostname==="profile.saby.ru"&&
      a.pathname==="/page/contractor-info"&&
      b.pathname==="/page/contractor-info"&&
      Boolean(a.searchParams.get("id"))&&
      a.searchParams.get("id")===b.searchParams.get("id");
  }catch{return false;}
}

// The source checkpoint may already contain a first-party card URL that was
// verified by the earlier Stage12 run. It is a navigation hint only; never
// accept its ownership without fresh, on-page strict INN/name verification.
export function savedSabyFinanceCardUrl(row){
  const hinted=storedSabyNavigationHint(row);
  if(hinted)return hinted;
  const saved=row?.__evidence?.saby;
  const inn=sabyInn(row?.["ИНН"]);
  if(!inn||sabyInn(saved?.inn)!==inn||
     !String(row?.["Организация"]||"").trim()||
     !String(saved?.verified_at||"").trim())return null;
  return safeSabyNavigationUrl(saved.source_url);
}

async function openSavedSabyFinanceCard(page,row,settings,freshVerifiedUrl=null){
  const url=freshVerifiedUrl===null?savedSabyFinanceCardUrl(row):
    safeSabyNavigationUrl(freshVerifiedUrl);
  if(!url)return null;
  const inn=sabyInn(row?.["ИНН"]);
  const name=String(row?.["Организация"]||"").trim();
  let reason="not_verified";
  try{
    forgetSabyCatalogOrigin(page);
    await page.goto(url,{waitUntil:"commit",timeout:settings.timeoutMs});
    // Private details and their scoped requisites may mount slowly as
    // Wasaby replaces the card. Wait boundedly, without trusting a URL.
    const limit=Date.now()+Math.min(8500,settings.timeoutMs);
    const initialGate=createSabyInitialDetailGate({
      readCard:verifySabyCard,onEvent:status=>console.info("[SABY_INITIAL_DETAIL] "+status)
    });
    do{
      if(!sameSabyDetailId(url,page.url())){
        reason="route_changed";
        break;
      }
      try{
        const assessment=await initialGate.read(page,inn,name,{markupFirst:settings.markupFastPath!==false});
        if(assessment.ok&&assessment.detail?.hasScopedInn&&page.url()===assessment.verifiedRoute&&
           sameSabyDetailId(url,assessment.verifiedRoute)){
          console.info("[SABY_FINANCE_SAVED_CARD] "+(assessment.proof==="scoped_markup"?"verified_markup":"verified"));
          return {identity:{inn,name:assessment.verifiedName,verified:true},verifiedRoute:assessment.verifiedRoute};
        }
        // Only allowlisted classification; never emit raw names or page DOM.
        const candidate=String(assessment.reason||"");
        reason=new Set(["no_scoped_inn","no_scoped_inn_kpp",
          "legal_name_not_verified","not_detail_page",
          "detail_loading","inn_not_verified","title_missing",
          "detail_hydration_wait","detail_hydration_blocked"]).has(candidate)?
          candidate:"not_verified";
      }catch{
        reason="verify_unavailable";
      }
      if(initialGate.blocked)break;
      await delay(400);
    }while(Date.now()<limit);
  }catch{
    reason="navigation_unavailable";
  }
  console.info("[SABY_FINANCE_SAVED_CARD] not_verified_fallback_search");
  console.info("[SABY_FINANCE_SAVED_CARD_DIAG] "+JSON.stringify({reason}));
  return null;
}

// Financial-only collector: accept only a freshly verified legal card,
// whether opened from its previously verified same-card URL or exact-INN
// search. It never opens fleet/contacts or calls paid language models.
export async function collectSabyFinancialsOnly(page, row, settings = sabyBrowserSettings()) {
  const {identity,verifiedRoute}=await openSavedSabyFinanceCard(page,row,settings)||
    await openCompany(page,row,settings);
  const same=()=>page.url()===verifiedRoute||compareSabyVerifiedFleetDetail(verifiedRoute,page.url()).ok;
  if(!same())throw new SabyReview("Saby: карточка изменилась перед финансовой проверкой",
    {scope:"company",code:"card_changed"});
  await waitForDetailSections(page,Math.min(7000,settings.timeoutMs||45000));
  if(!same())throw new SabyReview("Saby: карточка изменилась перед финансовой проверкой",
    {scope:"company",code:"card_changed"});
  const source_url=verifiedRoute;
  const financials=await readSabyFinancials(page,{sameCard:same});
  if(!same())
    throw new SabyReview("Saby: карточка изменилась во время финансовой проверки",
      {scope:"company",code:"card_changed"});
  return {
    identity,source:"SABY",source_url,
    collected_at:new Date().toISOString(),
    contacts:{phones:[],emails:[],status:"missing"},
    trucks:{status:"missing"},financials,errors:[]
  };
}

// Section-scoped production collector. Re-verify the saved card or search
// by exact INN/name. A section omitted on purpose is not a missing widget
// warranting a second full visit. The stage owns bounded gap recovery.
export async function collectSabySections(page,row,settings,sections){
  return collectSabyCompanyAttempt(page,row,settings,sections);
}

// Experimental single-visit handoff. No new search or navigation is
// permitted to get to the initial card. The normal collector may still
// perform its original guarded disclosure/fleet restoration if needed.
export async function collectSabySectionsOnExportCard(page,row,settings,sections,card){
  const owner=card?.owner,inn=sabyInn(row?.["ИНН"]),name=String(row?.["Организация"]||"").trim();
  if(owner?.verified!==true||owner.inn!==inn||!sabyNameMatches(name,owner.name)||
    !/^\d{9}$/.test(owner.kpp||"")||!safeSabyNavigationUrl(owner.source_url)||
    page.url()!==owner.source_url||typeof card.verifyOwner!=="function"||
    await card.verifyOwner()!==true||page.url()!==owner.source_url)
    throw new SabyReview("Saby: same visit proof unavailable",{scope:"company",code:"card_changed"});
  return collectSabyCompanyAttempt(page,row,settings,{...sections,strictRepairOwner:owner},{
    identity:{...(card.openedIdentity||{}),inn,name:owner.name,kpp:owner.kpp,verified:true},verifiedRoute:owner.source_url
  });
}

export async function collectSabyCompany(page, row, settings = sabyBrowserSettings()) {
  return recoverSabyMissingSections(
    ()=>collectSabyCompanyAttempt(page,row,settings), {
      wait:()=>delay(650),
      onRetry:()=>console.warn("[SABY_RETRY] both_detail_sections_missing_reopen_once"),
      onRetryError:()=>console.warn("[SABY_RETRY] reopen_failed_deferred")
    });
}

export async function collectSabyOnce(row,{env=process.env}={}) {
  return withSabyBrowser(({page,settings})=>
    collectSabyCompany(page,row,settings),{env});
}
