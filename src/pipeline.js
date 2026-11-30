import fs from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import {createDiscoveryCallLedger,fatalDiscoveryError} from "./discoveryCallLedger.js";
import {isOpenAIBillingStop,guardOpenAIResponses} from "./openaiBillingGuard.js";
import {runRegionalStatistics,regionalStatisticsPrompt,regionalStatisticsCoverage} from "./regionalStatistics.js";
import {phoneConflictKey,assessPhoneConflictProof,restorePhoneConflictProof} from "./phoneConflictProof.js";
import { confirmedInnAliasDecision, identityOgrns, legalEvidenceConflict, unresolvedNameCompatible, legalNameKey, numberedLegalNameConflict } from "./legalIdentity.js";
import { loadRecentCompletedResearch } from "./checkpointStore.js";
import { preserveCitedDiscoveryBasis, normalizeDiscoverySourceUrls } from "./discoveryEvidence.js";
import { planAutonomousDiscoveryCoverage, autonomousDiscoveryPrompt, filterAutonomousDiscoveryFindings } from "./autonomousDiscoveryCoverage.js";
import { contactOmissionRecheckLimits, planContactOmissionRechecks } from "./contactOmissionRecovery.js";
import {needsAnyContact,knownContactLeader,publicContactEnabled,publicContactSettings,runPublicContactEnrichment,contactPhoneCoverage} from "./publicContactEnrichment.js";
import {fnsContactEnabled,runFnsContactEnrichment} from "./publicContactFns.js";
import {rememberPublicContactSourceHints} from "./publicContactParser.js";
import { buildHistoricalRecallPlan, historicalRecallPrompt, filterHistoricalRecallFindings, auditHistoricalRecallOutcome, buildHistoricalCoverageLedger } from "./historicalRecall.js";
import { independentBSignals, attributedCarrierTrailerB, namedCargoHaulageCustomerC, verifiedInnFromEvidence, populateCommercialActions, populateKnownEvidenceFields, safeSearchPriority, distinctSourceFacts } from "./researchQuality.js";
import { attachInlineNoteProvenance } from "./evidenceProvenance.js";
import { decideEnrichmentAction } from "./enrichmentPolicy.js";
import { applyPreSabyFinancialFacts, preSabyFinancialCoverage } from "./preSabyFinancials.js";
import { priorityRecoveryGaps, eligiblePriorityRecoveryRows, applyPriorityRecoveryItem } from "./priorityGapRecovery.js";
import { restoredDeferredContactIds, pendingContactRows, recordContactAttempt, contactResumeCandidates } from "./checkpointContinuation.js";
import { commercialEligibility, classifyCommercialEntity, statusProofFromFinalInn, rejectUnsafeAEvidence, rankSafeAEvidence } from "./qualificationSafety.js";
import { stagedRetentionReview } from "./stagedRetention.js";
import { finalizeProductionResearch, selectedADirectBuyerIsOnlyInference, disclaimsSelectedTrailerEvidence } from "./productionFinalQuality.js";
import { reuseIdentityObservedFacts } from "./identityFactReuse.js";
import { fullWebLimits, researchWebScope, costEnvLimitUsd, contactLimits, validBatchContactItem, contactResearchPriority, planPriorityContactGroups, isPriorityPhoneGap, contactStageReserve, contactRequestReserve, planPhoneGapRecovery, mergeRecoveredPhoneResult, protectedContactAllowance, previousContactCacheEnabled } from "./researchCostPolicy.js";
import { COLS, STAT_COLS, MODEL, STEPS } from "./constants.js";
import { companyEmailCell, mergeCompanyEmail, formatEmailCell } from "./emailContact.js";
import { runCheckpointedSabyStage12 } from "./sabyCheckpointIntegration.js";
import { applyPriorityStage13 } from "./priorityStage13.js";
import {finalizeStage13CommercialOutput} from "./priorityStage13Finalize.js";
import {classifyStage13UnknownModels} from "./priorityStage13AI.js";
import {canResumeFromCompletedContacts,runLateCheckpointResume} from "./lateCheckpointResume.js";
import { courtArchiveCandidates, courtArchiveStats } from "./courtArchive.js";
import {
  closeResearchSession,
  createResearchSession,
  enrichCompanyWithGoogleAI,
  launchResearchBrowser
} from "./googleAiAgent.js";

const OPENAI_MAX_OUTPUT_TOKENS = Math.max(
  1000,
  Number(process.env.OPENAI_MAX_OUTPUT_TOKENS || 128000)
);
const RESEARCH_MAX_OUTPUT_TOKENS = Math.min(50000, OPENAI_MAX_OUTPUT_TOKENS);
const FINAL_BATCH_MAX_OUTPUT_TOKENS = Math.min(24000, OPENAI_MAX_OUTPUT_TOKENS);
const FINAL_QA_MAX_OUTPUT_TOKENS = Math.min(30000, OPENAI_MAX_OUTPUT_TOKENS);
const TARGETED_SEARCH_MAX_OUTPUT_TOKENS = Math.min(
  Math.max(1200, Number(process.env.OPENAI_TARGETED_SEARCH_MAX_OUTPUT_TOKENS || 3000)),
  OPENAI_MAX_OUTPUT_TOKENS
);
const CONTACT_SEARCH_MAX_OUTPUT_TOKENS = Math.min(
  Math.max(800, Number(process.env.OPENAI_CONTACT_MAX_OUTPUT_TOKENS || 1800)),
  OPENAI_MAX_OUTPUT_TOKENS
);
const STATISTICS_MAX_OUTPUT_TOKENS = Math.min(12000, OPENAI_MAX_OUTPUT_TOKENS);
const OPENAI_WEB_SEARCH_COST_PER_CALL = Math.max(
  0,
  Number(process.env.OPENAI_WEB_SEARCH_COST_PER_CALL || 0.01)
);
const FINAL_BATCH_MODEL = process.env.FINAL_BATCH_MODEL || "gpt-5.6-luna";
const TARGETED_SEARCH_MODEL = process.env.TARGETED_SEARCH_MODEL || "gpt-5.6-luna";
const FINAL_QA_MODEL = process.env.FINAL_QA_MODEL || "gpt-5.6-luna";
const CONFLICT_MODEL = process.env.CONFLICT_MODEL || "gpt-5.6-sol";
const COURT_ARCHIVE_MODEL = process.env.COURT_ARCHIVE_MODEL || "gpt-5.6-luna";
const COURT_VECTOR_STORE_ID = String(process.env.COURT_VECTOR_STORE_ID || "").trim();
const COURT_FILE_SEARCH_MAX_RESULTS = Math.max(
  5,
  Math.min(50, Number(process.env.COURT_FILE_SEARCH_MAX_RESULTS || 40))
);
const GOOGLE_AI_SOL_RETRY_PRIORITY_AB =
  String(process.env.GOOGLE_AI_SOL_RETRY_PRIORITY_AB || "false").toLowerCase() === "true";
const RESEARCH_MAX_RECOVERY_BRANCHES = Math.max(
  0,
  Math.min(5, Number(process.env.OPENAI_RESEARCH_MAX_RECOVERY_BRANCHES || 1))
);
const RESEARCH_MICRO_MAX_OUTPUT_TOKENS = Math.min(
  16000,
  OPENAI_MAX_OUTPUT_TOKENS
);
const RESEARCH_GEO_GROUPS = Math.max(
  2,
  Math.min(5, Number(process.env.OPENAI_RESEARCH_GEO_GROUPS || 3))
);
const AUTONOMOUS_DISCOVERY_ENABLED = String(
  process.env.OPENAI_AUTONOMOUS_DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false";
const AUTONOMOUS_DISCOVERY_MAX_PASSES = Math.max(0, Math.min(4, Math.floor(
  Number(process.env.OPENAI_AUTONOMOUS_DISCOVERY_MAX_PASSES ?? 2))));
const AUTONOMOUS_DISCOVERY_MAX_TOOL_CALLS = Math.max(1, Math.min(3, Math.floor(
  Number(process.env.OPENAI_AUTONOMOUS_DISCOVERY_MAX_TOOL_CALLS ?? 2))));
const HISTORICAL_RECALL_ENABLED = !AUTONOMOUS_DISCOVERY_ENABLED &&
  String(process.env.OPENAI_HISTORICAL_RECALL_ENABLED ?? "false").toLowerCase() === "true";
// Read completed local snapshots beyond the latest three so verified leads
// from earlier studies remain visible. Only 3x8 are offered new paid searches.
const HISTORICAL_RECALL_HISTORY_RUNS = Math.max(3, Math.min(20,
  Math.floor(Number(process.env.OPENAI_HISTORICAL_RECALL_HISTORY_RUNS) || 12)));
const HISTORICAL_RECALL_MAX_BATCHES = Math.max(0,
  Math.min(5, Math.floor(Number(process.env.OPENAI_HISTORICAL_RECALL_MAX_BATCHES ?? 3))));
const HISTORICAL_RECALL_BATCH_SIZE = Math.max(2,
  Math.min(12, Math.floor(Number(process.env.OPENAI_HISTORICAL_RECALL_BATCH_SIZE ?? 8))));
const HISTORICAL_RECALL_MAX_CALLS_PER_BATCH = 2;
const FINAL_INN_CONCURRENCY = Math.max(
  1,
  Math.min(8, Number(process.env.OPENAI_FINAL_INN_CONCURRENCY || 4))
);
const ENRICHMENT_CONCURRENCY = Math.max(
  1,
  Math.min(12, Number(process.env.OPENAI_ENRICHMENT_CONCURRENCY || 8))
);
const CONTACT_CONCURRENCY = Math.max(
  1,
  Math.min(12, Number(process.env.OPENAI_CONTACT_CONCURRENCY || 8))
);
const GOOGLE_FALLBACK_CONCURRENCY = Math.max(
  1,
  Math.min(3, Number(process.env.OPENAI_GOOGLE_FALLBACK_CONCURRENCY || 2))
);
const ENRICHMENT_SEARCH_TIMEOUT_MS = Math.max(
  5000,
  Number(process.env.OPENAI_ENRICHMENT_SEARCH_TIMEOUT_MS || 20000)
);
const CONTACT_SEARCH_TIMEOUT_MS = Math.max(
  5000,
  Number(process.env.OPENAI_CONTACT_SEARCH_TIMEOUT_MS || 18000)
);
const GOOGLE_AI_COMPANY_TIMEOUT_MS = Math.max(
  10000,
  Number(process.env.GOOGLE_AI_COMPANY_TIMEOUT_MS || 30000)
);
const STAGE10_MAX_MS = Math.max(
  5 * 60 * 1000,
  Number(process.env.STAGE10_MAX_MS || 28 * 60 * 1000)
);
const STAGE11_MAX_MS = Math.max(
  5 * 60 * 1000,
  Number(process.env.STAGE11_MAX_MS || 28 * 60 * 1000)
);
const CHECKPOINT_FLUSH_EVERY = Math.max(
  1,
  Number(process.env.CHECKPOINT_FLUSH_EVERY || 10)
);
const CHECKPOINT_FLUSH_INTERVAL_MS = Math.max(
  1000,
  Number(process.env.CHECKPOINT_FLUSH_INTERVAL_MS || 10000)
);
const CENSUS_ENABLED =
  String(process.env.OPENAI_CENSUS_ENABLED || "true").toLowerCase() !== "false";
const CENSUS_BUCKET_MIN = Math.max(
  3,
  Number(process.env.OPENAI_CENSUS_BUCKET_MIN || 12)
);
const COVERAGE_GAP_MAX = Math.max(
  0,
  Math.min(7, Number(process.env.OPENAI_COVERAGE_GAP_MAX || 4))
);
const INCLUDE_PUBLIC_OPERATORS =
  String(process.env.INCLUDE_PUBLIC_OPERATORS || "true").toLowerCase() !== "false";

const DEDUPE_CHECKPOINT_VERSION = 13;

const DISCOVERY_ALREADY_FOUND_LIMIT = Math.max(
  20,
  Math.min(240, Number(process.env.OPENAI_DISCOVERY_ALREADY_FOUND_LIMIT || 180))
);

function discoveryScopesForBranch(_stageIndex, _branchIndex, scopes) {
  const source = Array.isArray(scopes) ? scopes.filter(Boolean) : [];
  if (source.length <= 2) return source;

  const regionScope = source[0];
  const firstLocal = source[1];
  const remainingLocal = source.slice(2)
    .map((scope) =>
      String(scope || "")
        .replace(/^география:\s*/i, "")
        .trim()
    )
    .filter(Boolean);

  const result = [regionScope, firstLocal];
  if (remainingLocal.length) {
    result.push(
      `углублённые географические пробелы: ${remainingLocal.join("; ")}. Выполняй этот проход только как продолжение продуктивного локального поиска: пройди ВСЕ перечисленные территории пакетно, не повторяй уже найденные организации и не заменяй предмет ветки общим поиском.`
    );
  }
  return result;
}

function discoveryGeoExpansionWorthwhile(stats) {
  const value = stats || {};
  return (
    // Discovering several real companies is useful even if all are still C.
    // Do not abort deeper geography because deterministic A/B proof is scarce.
    Number(value.newOrganizations || 0) >= 3 ||
    Number(value.a || 0) >= 1 ||
    Number(value.strongNew || 0) >= 2 ||
    (
      Number(value.qualityScore || 0) >= 5 &&
      Number(value.sourceFamilyNovelty || 0) >= 1
    )
  );
}

function discoverySourceFamilyNovelty(current, previous = {}) {
  return Object.keys(current || {}).filter(
    (family) =>
      Number(current?.[family] || 0) > 0 &&
      Number(previous?.[family] || 0) === 0
  ).length;
}

function adaptiveDiscoveryLowYieldThreshold(knownCount) {
  // Scale the saturation threshold with the amount already discovered.
  // Around 100 known organizations this is ~2, preserving current behavior,
  // while larger markets need a larger marginal gain to justify more scopes.
  return Math.max(1, Math.min(6, Math.ceil(Math.max(1, Number(knownCount || 0)) * 0.015)));
}

function adaptiveDiscoveryLowYieldStreak(scopeCount) {
  const count = Math.max(1, Number(scopeCount || 0));
  // With the normal 3-scope layout there is only one local result available
  // before deciding whether to spend on the third/deep scope. One weak local
  // scope is therefore enough to stop deeper geographic probing.
  if (count <= 3) return 1;
  return Math.max(2, Math.min(3, Math.ceil(count / 3)));
}

function discoveryKnownNames(result, limit = DISCOVERY_ALREADY_FOUND_LIMIT) {
  return foundOrganizationNames(result, limit);
}

function mergeKnownOrganizationNames(target, result) {
  const seen = new Set(target.map((name) => normalizeOrgKey(name)).filter(Boolean));
  for (const row of allResearchRows(result)) {
    const name = String(row?.["Организация"] || "").trim();
    const key = normalizeOrgKey(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    target.push(name);
  }
  if (target.length > DISCOVERY_ALREADY_FOUND_LIMIT) {
    target.splice(0, target.length - DISCOVERY_ALREADY_FOUND_LIMIT);
  }
}

function preliminaryDiscoveryGrade(row) {
  const values = [
    String(row?.["Основание"] || "").trim(),
    String(row?.["Техника/сегмент"] || "").trim()
  ];
  for (const value of values) {
    const match = value.match(/^\s*([ABC])(?:\s|[-—:])/i);
    if (match) return match[1].toUpperCase();
  }
  return "";
}

function discoveryYieldStats(result, knownNames = []) {
  const known = new Set((knownNames || []).map((x) => normalizeOrgKey(x)).filter(Boolean));
  const byOrg = new Map();
  const modelPreliminary = { A: 0, B: 0, C: 0, ungraded: 0 };

  for (const [sheet, rows] of [
    ["direct_buyers", result?.direct_buyers || []],
    ["intermediaries", result?.intermediaries || []],
    ["leasing", result?.leasing || []]
  ]) {
    for (const row of rows) {
      const key = normalizeOrgKey(row?.["Организация"]);
      if (!key || known.has(key)) continue;

      const modelGrade = preliminaryDiscoveryGrade(row);
      if (modelGrade) modelPreliminary[modelGrade]++;
      else modelPreliminary.ungraded++;

      // Do not let the discovery model's self-assigned A/B drive more paid
      // geography/recovery searches. Reuse the same deterministic evidence
      // policy that will be applied later in qualification.
      const decision = deterministicQualificationDecision({
        id: key,
        sheet,
        row
      });
      const grade = decision?.grade || "";
      const weight = grade === "A" ? 4 : grade === "B" ? 2 : grade === "C" ? 0.35 : 0.5;
      const previous = byOrg.get(key);
      if (!previous || weight > previous.weight) {
        byOrg.set(key, { grade, weight });
      }
    }
  }

  let a = 0, b = 0, c = 0, ungraded = 0, qualityScore = 0;
  for (const item of byOrg.values()) {
    qualityScore += item.weight;
    if (item.grade === "A") a++;
    else if (item.grade === "B") b++;
    else if (item.grade === "C") c++;
    else ungraded++;
  }

  return {
    newOrganizations: byOrg.size,
    a, b, c, ungraded,
    strongNew: a + b,
    qualityScore: Number(qualityScore.toFixed(2)),
    gradingBasis: "deterministic_evidence",
    modelPreliminary
  };
}

function discoveryQualityIsLow(stats) {
  if (Number(stats?.strongNew || 0) > 0) return false;
  return Number(stats?.qualityScore || 0) < 2;
}

function countNewOrganizationsAgainstKnown(result, knownNames) {
  return discoveryYieldStats(result, knownNames).newOrganizations;
}

const DISCOVERY_STAGE_HINTS = [
  "Объявления, б/у техника и вакансии. Источники: Avito, Drom, Auto.ru, Autoline, Truck1, Machineryline, Perevozka24, HH, SuperJob, сайты компаний. По объявлению/вакансии выходи на организацию и проверяй связь с тяжёлой логистикой/целевым грузом.",
  "Лизинг, залоги и цикл замены. Источники: Федресурс, лизинговые компании, банки, торги, реестры залогов, официальные документы. Различай лизингодателя и фактического эксплуатанта.",
  "Сервисы, гидравлика, запчасти и посредники. Ищи публичных клиентов/кейсы сервисов, ремонтов, гидравлики, шин, телематики, дилеров и поставщиков; отделяй посредника от конечного эксплуатанта.",
  "Перевозчики и автопарк. Ищи фактических перевозчиков целевых грузов, собственный/лизинговый тяжёлый парк, тягачи, прицепную технику, CE-вакансии, ремонт, продажу и расширение парка.",
  "Тендеры, закупки и контракты. Ищи заказчиков и победителей закупок техники, ремонта и перевозок; от контракта/проекта переходи к фактическому эксплуатанту и новому грузопотоку.",
  "Грузовладельцы и отраслевые предприятия. Ищи предприятия с регулярным физическим потоком целевых грузов и параллельно их фактических перевозчиков; не включай по одному ОКВЭД без реального процесса.",
  "Суды и весогабаритный контроль. Ищи конкретные организации, технику, VIN/госномера, собственника/лизингополучателя/арендатора/эксплуатанта; судебное упоминание без транспортной связи недостаточно.",
  "Выставки, союзы и профессиональные сообщества. Используй списки участников только как discovery-источник; затем подтверждай конкретную компанию, её грузопоток/тяжёлую логистику.",
  "Инвестиции, господдержка и расширение. Ищи новые/расширяемые мощности и проекты, создающие дополнительный целевой грузопоток и потенциальную потребность в расширении или замене парка."
];

const DISCOVERY_STAGE_GUARDRAILS = [
  "ЭТАП 1: объявление или вакансия — только вход в цепочку. Карточка продажи не доказывает собственную эксплуатацию продавца; площадка не кандидат. Вакансия CE/Е даёт A только если в том же evidence есть водитель/вакансия + категория CE/Е + прицеп/полуприцеп. Продажа дилером/посредником остаётся intermediaries, если собственный парк не доказан.",
  "ЭТАП 2: жёстко разделяй лизингодателя, продавца возвратной техники и лизингополучателя-эксплуатанта. A требует конкретного предмета лизинга/договора/модели/VIN и явной роли стороны. Сам факт предложения лизинга, возврата или продажи не делает организацию конечным эксплуатантом.",
  "ЭТАП 3: сервис, дилер, поставщик, шинный/телематический центр или экспедитор не становится direct buyer без собственного подтверждённого парка/эксплуатации. Для A посредника нужен конкретный выполненный сервис/сделка с фактической стороной либо устойчивый подтверждённый дилерско-арендный канал; каталог услуг сам по себе недостаточен.",
  "ЭТАП 4: перевозчиком считай фактического исполнителя рейсов, а не экспедитора/площадку. Собственный или лизинговый парк должен быть подтверждён. CE-вакансия без явной прицепной техники — максимум B. Общая фраза «собственный автопарк» без прицепов не даёт A.",
  "ЭТАП 5: закупка услуги перевозки/ремонта не является закупкой или владением полуприцепом. Разделяй заказчика, получателя техники, победителя, подрядчика и фактического перевозчика. A у direct buyer — только за конкретную технику/владение/эксплуатацию; у посредника — за реальную завершённую сделку/работу, а не участие в процедуре.",
  "ЭТАП 6: отраслевой профиль, ОКВЭД, грузопоток или экономическая рациональность прицепа сами по себе не дают A. Это B/C-сигналы. A требует отдельного положительного evidence-note о конкретной прицепной технике, владении, закупке, лизинге или эксплуатации.",
  "ЭТАП 7: судебное/регуляторное упоминание не равно владению. Устанавливай, кто собственник, перевозчик, арендатор, лизингополучатель, должник и фактический эксплуатант. Историческое имущество, банкротство и чужая техника требуют явной роли; подтверждённый другой регион исключает кандидата.",
  "ЭТАП 8: участие в выставке, союзе, ассоциации или профессиональном сообществе — только discovery-сигнал и само по себе максимум C. Для A/B нужны независимые доказательства реального грузопотока, тяжёлой логистики и/или конкретной прицепной техники.",
  "ЭТАП 9: инвестиционный проект, господдержка, планы расширения и будущая мощность не доказывают текущий парк. Потенциальная потребность — B/C. A только при уже заключённой закупке/лизинге, введённой технике, подтверждённом парке или эксплуатации. Проверяй конкретное юрлицо и регион, а не только группу/проект."
];

const DISCOVERY_CORE_PROMPT = `ЦЕЛЬ: найти максимум реальных организаций региона, которым потенциально нужна прицепная техника САТ из-за регулярной тяжёлой автологистики или целевого грузопотока.

ПРИОРИТЕТНЫЕ ЦЕЛЕВЫЕ ГРУЗЫ И ПРОЦЕССЫ:
зерно/масличные/корма; щебень/песок/ПГС/грунт/торф; строительные и промышленные сыпучие; щепа/опилки/кора/биомасса/пеллетное сырьё; отходы/вторсырьё/лом.
Это ПРИОРИТЕТНЫЙ, но НЕ ЗАКРЫТЫЙ список. Также ищи другие сыпучие, навалочные, гранулированные, порошкообразные, лёгкие объёмные и иные грузы, если для них подтверждена регулярная тяжёлая автомобильная перевозка и прицепная техника экономически рациональна. Оценивай физический процесс и логистику, а не только совпадение со словарём.

ПРИОРИТЕТНЫЕ ПРИЗНАКИ ТЕХНИКИ:
ТОНАР, KOGEL, KRONE, SCHMITZ, GRUNWALD, WIELTON и уже встречавшиеся типы/модели проверяй в первую очередь, потому что они дают высокий yield на текущих данных. Но любая другая марка, модель или тип прицепа/полуприцепа равноправно подтверждает релевантность, если конкретная техника надёжно привязана к организации.

КЛАССИФИКАЦИЯ:
A — только ПОЛОЖИТЕЛЬНЫЙ evidence-note, который сам по себе подтверждает роль организации и конкретную прицепную технику/событие: владение/эксплуатацию, конкретную закупку или лизинг, реальную завершённую сделку/ремонт в допустимой роли. Марка/модель, карточка товара, каталог услуги или слово «полуприцеп» без такого события не дают A.
B — конкретной прицепной техники или A-события нет, но есть минимум 2 независимых сильных сигнала: целевой или аналогичный физически релевантный груз/процесс + тяжёлая логистика/тягачи/парк/лизинг/контракт/CE-вакансии/обновление.
C — подтверждён релевантный груз/процесс/перевозка, но доказательств для A/B недостаточно.
Если evidence одновременно содержит отрицательную оговорку («не подтверждено», «не найдено», «нет оснований утверждать», «уровень B/C», «не собственник», «потенциально/экономически рационально»), такой note НЕ может быть основанием A.
Уровень укажи в начале "Основания".

ЛИСТЫ:
direct_buyers — конечные грузовладельцы, перевозчики и эксплуатанты;
intermediaries — сервисы/дилеры/экспедиторы и иные каналы без подтверждённой собственной эксплуатации;
leasing — лизинговые/финансовые организации.
Лизингополучатель-эксплуатант остаётся direct_buyers.

DISCOVERY-ПРАВИЛА:
- web_search обязателен; используй несколько формулировок и синонимов.
- Приоритетно используй проверенные высокоурожайные источники и формулировки текущей методики, но НЕ считай их обязательным закрытым чеклистом.
- Если приоритетные площадки/запросы дают мало новых организаций, переходи к региональным площадкам, официальным сайтам, отраслевым каталогам, торгам, закупкам, вакансиям, дилерам, сервисам, профессиональным публикациям и другим первичным/надёжным источникам.
- ГРАНИЦА ВЕТКИ ОБЯЗАТЕЛЬНА: расширяй источники, формулировки, синонимы и географию, но НЕ расширяй предмет текущей ветки до общего поиска по этапу или региону.
- Организацию возвращай из конкретной ветки только если есть явная причинная цепочка от темы ветки к этой организации. Если компания в целом релевантна САТ, но найдена лишь через общий поиск и не связана с текущей веткой, НЕ возвращай её в этом вызове — её должен найти профильный branch/этап.
- Не подменяй слабую выдачу ветки поиском карьеров, зерна, лизинга, перевозчиков, вакансий или иных общих категорий, если они не следуют непосредственно из темы ветки.
- Возвращай ВСЕ подтверждённые релевантные организации, а не top-N, но только внутри предметной границы текущего вызова.
- Ищи конкретные организации; от объявления, вакансии, тендера, проекта или сервиса переходи к фактической компании.
- ПАТТЕРН QUALITY SAMPLE ДЛЯ ВСЕХ ЭТАПОВ: начинай с уже известных высокоурожайных типов источников текущей ветки, но не считай их закрытым списком; если они насыщены, переходи к другим релевантным источникам той же темы.
- Всегда извлекай фактическую сторону события: владельца/продавца/работодателя/лизингополучателя/клиента сервиса/перевозчика/заказчика/победителя/оператора проекта/участника мероприятия — а не площадку, агрегатор, организатора или посредника.
- Если один источник открыл конкретную организацию, пакетно проверь соседние записи этого же владельца/клиента/проекта/договора и связанные публичные кейсы; не делай отдельный web_search на каждую мелкую деталь.
- Явно разделяй роли, если в источнике несколько сторон: собственник ≠ эксплуатант; лизингодатель ≠ лизингополучатель; заказчик ≠ перевозчик; сервис ≠ клиент; холдинг/УК ≠ конкретное юрлицо; организатор ≠ участник.
- Не останавливайся на крупнейших известных компаниях: ищи локальные ООО, ИП, КФХ/СПК и другие самостоятельные организации, если они соответствуют теме ветки. ИП считаются полноценными кандидатами.
- Не делай отдельные поиски ради ИНН, телефона, директора, email, сайта, холдинга, выручки или численности.
- Для каждой организации сохрани 1–3 уже найденных сильных URL и короткие evidence notes.
- КРИТИЧНО ДЛЯ A: каждая заметка, утверждающая конкретную сделку, владение, эксплуатацию, лизинг или ремонт прицепной техники, должна содержать ровно один URL конкретной страницы источника В ЭТОЙ ЖЕ ЗАМЕТКЕ. Пример: "ООО «Перевозчик» эксплуатирует собственные полуприцепы Schmitz. ([Источник](https://example.org/fleet))". Ссылку бери исключительно из реально найденного материала; не придумывай и не подставляй ссылку на общий каталог или карточку другой компании.
- Если у конкретного факта нет собственного URL, сохрани утверждение как неподтверждённую заметку БЕЗ привязки чужого URL. Общий __evidence.source_urls не доказывает каждую заметку; не запускай дополнительный поиск только для оформления ссылки.
- ЭФФЕКТИВНОСТЬ WEB_SEARCH: сначала объединяй несколько близких формулировок/сущностей в широкие поисковые запросы и используй найденную выдачу пакетно. Не запускай отдельный web_search для каждой компании, если её идентичность и связь с веткой уже подтверждаются текущей выдачей.
- Для одного branch×scope используй НЕ БОЛЕЕ 4 содержательных web-search проходов. Пятый проход допустим только если предыдущий реально открыл минимум несколько новых организаций И новое семейство источников; иначе остановись. Не делай перефразированные повторы ради полноты.
- После получения 1–3 сильных URL на кандидата не трать дополнительные web_search на его enrichment: следующий поиск должен быть направлен на НОВЫЕ организации.
- Не выдумывай компании и факты.`;

function compactDiscoveryPrompt({
  region,
  stageIndex,
  branch,
  branchIndex,
  totalBranches,
  scope,
  extraContext = ""
}) {
  return `${DISCOVERY_CORE_PROMPT}

ЭТАП ${stageIndex + 1}: ${DISCOVERY_STAGE_HINTS[stageIndex] || ""}
ОГРАНИЧЕНИЯ ЭТАПА: ${DISCOVERY_STAGE_GUARDRAILS[stageIndex] || ""}
ВЕТКА ${branchIndex + 1}/${totalBranches}: ${branch}
РЕГИОН: ${region}
ГЕОГРАФИЯ: ${scope}
${extraContext ? `ДОПОЛНИТЕЛЬНЫЙ КОНТЕКСТ: ${extraContext}` : ""}

Проведи самостоятельный discovery-поиск именно по этой ветке и географии.
ТЕМА ВЕТКИ — ЖЁСТКАЯ ПРЕДМЕТНАЯ ГРАНИЦА. Можно свободно менять запросы, площадки, синонимы и локальную географию, но нельзя переходить к общему поиску релевантных компаний региона.
Каждый возвращённый кандидат должен иметь в evidence notes явную связь именно с темой этой ветки: источник/событие/услуга/документ → организация. Общая релевантность САТ без этой связи недостаточна.
Если первые формулировки дают мало результатов — расширяй МЕТОД поиска, а не ПРЕДМЕТ поиска. После нахождения кандидата продолжай искать следующие организации, а не обогащай уже найденную.`;
}

function compactRecoveryPrompt({
  region,
  stageIndex,
  theme,
  scope,
  alreadyFound,
  uniqueCount,
  anchorBranch,
  sourceFamilyGaps = [],
  saturatedSourceFamilies = []
}) {
  const known = alreadyFound.length
    ? `УЖЕ НАЙДЕННЫЕ — не трать поиск на повторное обнаружение: ${alreadyFound.join("; ")}`
    : "";
  return `${DISCOVERY_CORE_PROMPT}

ЭТАП ${stageIndex + 1}: ${DISCOVERY_STAGE_HINTS[stageIndex] || ""}
ОГРАНИЧЕНИЯ ЭТАПА: ${DISCOVERY_STAGE_GUARDRAILS[stageIndex] || ""}
ЯКОРНАЯ ВЕТКА ДОБОРА: ${anchorBranch || "тема этапа"}
РЕГИОН: ${region}
ДОБОР ДЛЯ ПОЛНОТЫ: ${theme}
ГЕОГРАФИЯ: ${scope}
НЕДОПОКРЫТЫЕ СЕМЕЙСТВА ИСТОЧНИКОВ: ${sourceFamilyGaps.length ? sourceFamilyGaps.join(", ") : "не выявлены; выбери новое релевантное семейство источников сам"}.
НАСЫЩЕННЫЕ СЕМЕЙСТВА — не трать повторные поиски на них без нового конкретного зацепа: ${saturatedSourceFamilies.length ? saturatedSourceFamilies.join(", ") : "нет"}.
Сейчас найдено ${uniqueCount} уникальных организаций. Это наблюдение, а не квота: продолжай, пока новые формулировки/география дают содержательный прирост.
${known}

Ищи прежде всего НОВЫЕ организации и long tail ВНУТРИ ЯКОРНОЙ ВЕТКИ.
Recovery не является разрешением на общий поиск по этапу: меняй географию, источники, синонимы и цепочки второго порядка, но сохраняй прямую доказуемую связь каждого кандидата с якорной веткой.
ОБЯЗАТЕЛЬНО СМЕНИ СЕМЕЙСТВО ИСТОЧНИКОВ относительно основного прохода: если основной поиск опирался на каталоги/карты — переходи к официальным сайтам, тендерам, вакансиям, судебным/регуляторным документам, кейсам производителей/сервисов; если основной проход был по официальным сайтам — проверь локальные каталоги, отраслевые списки, закупки, вакансии, отзывы/кейсы. Выбирай только источники, естественно подходящие теме ветки.
Не повторяй уже использованный источник только другой формулировкой запроса. Цель recovery — открыть НОВОЕ семейство evidence и новых организаций, а не углублять уже найденных.
Если новых кандидатов внутри якорной ветки мало — верни мало результатов; НЕ компенсируй низкий yield компаниями из соседних веток.
Не выполняй enrichment найденных компаний. Не выдумывай записи ради количества.`;
}

const STAGE_SEARCH_BRANCHES = [
  [
    "Объявления о продаже/покупке прицепной техники. ПРИОРИТЕТНО начни с Drom, Avito, Auto.ru, Autoline, Truck1 и Machineryline, потому что они уже дают хороший yield, и используй формулировки: от собственника, продаём парк, несколько единиц, б/у, с НДС, обновление парка. Но это НЕ обязательный закрытый список: если выдача повторяется или бедна, переходи к другим региональным доскам, дилерам, торгам, лизинговым распродажам, официальным сайтам, каталогам и индексируемым объявлениям. КРИТИЧНО: извлекай именно продавца/владельца из карточки, группируй его другие объявления и возвращай организацию, а не площадку. Не останавливайся на крупных дилерах; ищи локальные ООО/ИП и лизинговые компании, продающие технику из собственного/возвратного парка.",
    "Зерно, зерновозы, агроперевозки и объявления/вакансии компаний, работающих с зерновыми и масличными",
    "Щебень, песок, ПГС, карьеры, самосвальные перевозки и владельцы/эксплуатанты соответствующего парка",
    "Щепа, опилки, кора, биомасса, пеллетное сырьё: перевозки, объявления и вакансии",
    "Отходы, вторсырьё, металлолом и вторчермет: перевозки, объявления и вакансии",
    "Вакансии водителей категории CE/Е у компаний региона с тяжёлой логистикой",
    "Вакансии главных механиков, начальников АТП/гаража/автоколонны, механиков и транспортных специалистов",
    "Вакансии логистов/диспетчеров плюс цепочки работодателей, продавцов техники и связанных перевозчиков"
  ],
  [
    "Лизинг прицепной техники и полуприцепов: ищи не только лизинговые компании, но прежде всего конкретных лизингополучателей региона, включая ООО и ИП. Используй формулировки «полуприцеп в лизинге», «финансовая аренда полуприцепа», «лизингополучатель», «предмет лизинга», бренд/модель + регион. Для каждого найденного договора/кейса разделяй лизингодателя и фактического пользователя и возвращай обе релевантные стороны на правильные листы.",
    "Лизинговые сообщения одновременно по тягачам и прицепному парку; идентификация лизингополучателей",
    "Конкретные модели, VIN, госномера и предметы финансовой аренды. В ПЕРВУЮ ОЧЕРЕДЬ проверь сочетания регион + ТОНАР/KOGEL/KRONE/SCHMITZ/GRUNWALD/WIELTON + «лизинг»/«финансовая аренда»/«VIN»/«госномер»/«договор», потому что эти бренды уже показали высокий yield. Затем ОБЯЗАТЕЛЬНО расширь поиск на любые другие бренды/модели прицепов и полуприцепов, которые встречаются в регионе, документах, торгах, объявлениях и лизинговых кейсах. Бренд из приоритетного списка не является условием включения. Проверяй судебные документы, торги, карточки продаж и публичные документы. По каждому найденному объекту устанавливай владельца/лизингодателя и лизингополучателя/эксплуатанта; ИП являются полноценными кандидатами.",
    "Сроки окончания финансовой аренды, завершение договоров и цикл замены техники",
    "Возврат, изъятие, реализация и торги по лизинговой грузовой/прицепной технике",
    "Повторные сделки, расширение и обновление грузового парка",
    "Залоги конкретной техники после идентификации VIN/модели; банки, Федресурс, реестры и официальные документы"
  ],
  [
    "Сервисы грузовой прицепной техники и их публичные клиенты/кейсы. Приоритетно начни с официальных сайтов сервисов, карт, профильных каталогов и тендеров, затем расширяй источники. Из каждого кейса/отзыва/фото/новости извлекай именно клиента и конкретную технику; сервис оставляй посредником, если он сам не эксплуатирует релевантный парк. Группируй несколько работ одного клиента и ищи локальные ООО/ИП, а не только крупные сервисные сети.",
    "Гидравлика, гидроцилиндры, системы разгрузки и клиенты ремонтов. Ищи не только поставщика гидравлики, но фактического заказчика ремонта/комплектующих, модель техники и повторные работы. Переходи от РВД/цилиндра/системы разгрузки к конкретной организации-эксплуатанту; не подменяй клиента сервисом.",
    "Ремонт кузовов, рам, осей, тормозов и подвески; повторные дорогие ремонты. Системно извлекай владельца/эксплуатанта из заказ-нарядов, кейсов, тендеров, отзывов и публикаций; группируй повторные ремонты одной организации как единый сигнал замены парка.",
    "Поставщики запчастей и дилеры прицепной техники с кейсами конкретных клиентов. От карточки продажи/поставки переходи к покупателю/владельцу, а не возвращай дилера вместо клиента. Проверяй соседние поставки того же покупателя и другие модели/бренды; ИП и локальные перевозчики полноценны.",
    "Грузовые шинные центры и телематика как точки выхода на эксплуатантов тяжёлого транспорта. Используй публичные кейсы, отзывы, внедрения, фото парка и тендеры, чтобы установить конкретного клиента и его тяжёлый транспорт; сам шинный/телематический сервис без эксплуатации относится к посредникам.",
    "Экспедиторы и логистические посредники; отделять посредников от собственных эксплуатантов. Для каждой найденной перевозки устанавливай, есть ли собственный/лизинговый парк у экспедитора или кто фактически выполняет рейсы; площадку/экспедитора не выдавай за перевозчика без подтверждения.",
    "Карты, каталоги, тендеры, портфолио, отзывы, фото и новости сервисов для поиска новых клиентов. Используй агрегаторы только как индекс: из карточки переходи к реальной организации и первичному evidence; не останавливайся на названии сервиса или каталога."
  ],
  [
    "Перевозчики зерна, масличных, комбикорма и других агрогрузов. Приоритетно начни с ATI.SU, сайтов перевозчиков/грузовладельцев, вакансий и транспортных тендеров, затем расширяй источники. Из карточки/заявки извлекай фактического перевозчика, а не площадку или диспетчера; ищи локальные ООО/ИП и подтверждай регулярный груз.",
    "Перевозчики щебня, песка, ПГС, грунта, торфа и строительных сыпучих грузов. От рейса, заявки, карьера или стройпроекта переходи к фактическому перевозчику и его парку; группируй несколько маршрутов/заявок одной компании вместо повторного обнаружения.",
    "Перевозчики щепы, опилок, древесных отходов, биомассы. Ищи фактических исполнителей перевозок у лесопилок/пеллетных производств и по вакансиям/маршрутам; отделяй экспедитора от владельца тягачей/полуприцепов.",
    "Перевозчики отходов, вторсырья, металлолома и вторчермета. Используй лицензии, контракты, тендеры, вакансии и сайты операторов как вход, но устанавливай конкретного перевозчика и форму владения транспортом.",
    "Перевозчики крупных грузовладельцев региона: искать цепочку грузовладелец → договор/маршрут → фактический перевозчик. Не приписывай транспорт грузовладельцу по одному факту закупки перевозки; возвращай обе стороны только в их реальных ролях.",
    "Автопарки, тягачи, прицепная техника, вакансии CE/Е, ремонт, продажа и расширение парка у найденных перевозчиков. После идентификации перевозчика пакетно проверяй его вакансии, объявления, лизинг, ремонт и фото парка; конкретные модели/VIN/госномера ищи как сильные подтверждения, а не как обязательный закрытый список."
  ],
  [
    "Закупки прицепной техники, полуприцепов, тягачей и комплектов автопоезда. Системно начни с ЕИС и крупных ЭТП, затем корпоративные площадки/официальные документы. Из процедуры извлекай заказчика, получателя/эксплуатанта, победителя и конкретный предмет; площадка не является организацией-кандидатом. Группируй повторные закупки одного заказчика.",
    "Закупки ремонта прицепной техники, рам, кузовов, гидравлики, осей, тормозов и подвески. По ремонту устанавливай, чья техника ремонтируется и кто фактически эксплуатирует её; подрядчик ремонта и владелец техники — разные роли.",
    "Закупки систем разгрузки и запасных частей с идентификацией заказчика/эксплуатанта. Используй артикулы, модели, VIN/госномера и технические задания как сильные идентификаторы, затем связывай их с конкретным юрлицом/ИП.",
    "Закупки перевозки зерна, щебня, песка, отходов, древесных грузов и других целевых грузов. Всегда разделяй заказчика-грузовладельца, победителя, субподрядчика и фактического перевозчика; не приписывай парк заказчику по факту закупки услуги.",
    "Новые крупные транспортные контракты и победители, которые могут фактически выполнять перевозку. От результата закупки переходи к победителю и проверяй его собственный/лизинговый парк, вакансии и аналогичные контракты; проигравших не считай эксплуатационным доказательством.",
    "Контракты и проекты, создающие дополнительный грузопоток и потребность в расширении/замене парка. Из документа выделяй конкретного оператора проекта, грузовладельца и перевозчика; повторные контракты одной стороны объединяй в единый коммерческий сигнал."
  ],
  [
    "Агрохолдинги, растениеводческие хозяйства, КФХ/СПК с товарным потоком и физической логистикой. Начни с региональных сельхозреестров, официальных списков производителей, сайтов хозяйств и отраслевых публикаций, затем расширяй источники. Из холдинга выделяй конкретное юрлицо/КФХ/СПК и площадку, где реально возникает грузопоток; ИП/КФХ полноценны.",
    "Элеваторы, ХПП, зернохранилища, зернотрейдеры с физической логистикой. От объекта/мощности переходи к оператору и фактическим перевозчикам; общий бренд или холдинг не заменяет конкретного эксплуатанта.",
    "Комбикормовые, мукомольные предприятия, переработчики масличных и производители масел. Сначала докажи физический входящий/исходящий поток, затем устанавливай транспортную схему, перевозчика и технику; не включай компанию только по ОКВЭД.",
    "Карьеры, щебзаводы, нерудные материалы, песок, ПГС и добывающие предприятия. Используй лицензии, реестры недропользования, сайты карьеров, прайсы и тендеры как вход; извлекай фактического оператора карьера и отдельно перевозчика. Проверяй локальные ООО/ИП, а не только крупнейшие карьеры.",
    "Дорожные ремонтно-строительные компании, АБЗ и крупные стройкомпании с потоком сыпучих материалов. От объекта/контракта переходи к фактическому подрядчику, АБЗ, поставщику материалов и перевозчику; роли заказчика и эксплуатанта транспорта не смешивай.",
    "Торфодобывающие предприятия. От лицензии/месторождения/производственной площадки переходи к конкретному оператору и его транспортной схеме; группируй связанные участки одной организации.",
    "Лесные хозяйства, лесозаготовители, лесопилки и деревообработка. Из реестров, аукционов, вакансий и сайтов извлекай конкретное юрлицо/ИП, физический поток древесины/щепы/опилок и фактического перевозчика.",
    "Фанерные/плитные производства, ДСП/ЛДСП, ЦБК. Разделяй группу компаний, производственную площадку и юридического оператора; подтверждай грузопоток и перевозку, а не только отраслевой профиль.",
    "Пеллетные производства, биомасса, щепа, опилки и древесные отходы. От производителя переходи к поставщикам сырья и фактическим перевозчикам, если они публично идентифицируются; не считай общий каталог доказательством эксплуатации.",
    "Переработчики отходов, вторсырья, мусоросортировка и мусоропереработка. Используй лицензии и региональные схемы как discovery-источник, затем устанавливай конкретного оператора площадки, перевозчика и собственника техники.",
    "Перевозчики промышленных/бытовых отходов, металлолом и вторчермет. Разделяй лицензиата, владельца пункта, регионального оператора и фактического перевозчика; возвращай каждую сторону только в её роли.",
    "Промышленные предприятия с крупными регулярными потоками сыпучих/объёмных грузов; параллельно искать их постоянных перевозчиков. От производственного процесса переходи к конкретной площадке/юрлицу и договорной или фактической транспортной цепочке."
  ],
  [
    "Превышение массы и осевой нагрузки, автоматический весогабаритный контроль, ущерб дорогам. Из каждого дела извлекай не просто сторону спора, а конкретную роль: собственник ТС, перевозчик, арендатор, грузовладелец, водитель/ИП, фактический эксплуатант. Номер дела и повторные акты по одному событию группируй, чтобы не создавать дубли.",
    "Тяжёлые автопоезда: тягач + полуприцеп, марки/модели, VIN и госномера. Используй конкретные идентификаторы техники как якорь: по ним устанавливай юрлицо/ИП и роль в эксплуатации; не переноси собственность с тягача на полуприцеп без доказательства.",
    "Собственник, лизингополучатель, арендатор и фактический эксплуатант в судебных/административных материалах. Разделяй все роли явно; истец/ответчик сам по себе не означает владельца или перевозчика.",
    "Споры по лизингу, возврату и изъятию грузовой/прицепной техники. От договора/предмета лизинга переходи к лизингодателю, лизингополучателю и фактическому пользователю; конкретные модели/VIN/госномера — сильные идентификаторы.",
    "Споры по ремонту прицепной техники, рам, кузовов, гидравлики, осей и подвески. Устанавливай, чья техника ремонтировалась и кто её эксплуатировал; сервис и клиент — разные организации.",
    "ДТП и страховые споры, где идентифицируются техника, маршрут, груз и эксплуатант. Группируй материалы одного ДТП/страхового события и извлекай фактического владельца/перевозчика, не принимая страховщика или представителя за эксплуатанта."
  ],
  [
    "Выставки коммерческого транспорта и списки участников. Системно проходи официальные списки участников/экспонентов/партнёров, но возвращай не организатора и не мероприятие, а конкретную компанию. После обнаружения участника подтверждай его собственный парк, прицепную технику или тяжёлую логистику независимым источником; группируй повторное участие одной компании.",
    "Аграрные мероприятия, зерновые и элеваторные конференции. Из программ, списков участников и спикеров извлекай конкретные хозяйства, элеваторы, трейдеров и перевозчиков; затем проверяй физический грузопоток и транспорт, а не считать участие доказательством.",
    "Лесные и деревообрабатывающие выставки/конференции. Ищи локальные лесопилки, переработчиков, производителей биомассы и перевозчиков среди участников; организатор/ассоциация остаётся посредником, если сам не является эксплуатантом.",
    "Мероприятия по отходам, переработке, вторсырью и металлолому. Из участников выделяй операторов площадок, переработчиков и перевозчиков, затем подтверждай лицензии/процессы/транспорт вне мероприятия.",
    "Союзы перевозчиков и транспортные профессиональные сообщества. Используй членские списки как индекс; переходи к конкретному члену, его автопарку и грузам. Не добавляй союз как прямого покупателя только по факту объединения.",
    "Отраслевые объединения грузовладельцев; из участников извлекать конкретные компании и затем проверять логистику. Не останавливайся на крупнейших членах: системно ищи локальные ООО/ИП/КФХ/СПК из списка и подтверждай их независимо."
  ],
  [
    "Расширение агрохолдингов, новые элеваторы/зернохранилища, рост производства зерна и масличных. Начни с региональных инвестпорталов, господдержки и официальных новостей, затем расширяй источники. Из проекта извлекай конкретное юрлицо/оператора площадки, стадию проекта и будущий грузопоток; холдинг/УК не заменяет операционную компанию.",
    "Новые комбикормовые, мукомольные и маслоперерабатывающие мощности. От проекта/субсидии переходи к фактическому получателю, производственной площадке и схеме входящей/исходящей логистики; повторные меры поддержки одной компании объединяй.",
    "Новые/расширяющиеся карьеры и рост добычи нерудных материалов. Из лицензии, инвестпроекта или разрешения извлекай фактического недропользователя/оператора, затем проверяй перевозчика и парк; не путай владельца участка, инвестора и подрядчика.",
    "Дорожные и инфраструктурные проекты, создающие потоки сыпучих материалов. Разделяй заказчика, генподрядчика, субподрядчиков, поставщиков материалов и фактических перевозчиков; проект сам по себе не доказывает парк.",
    "Расширение торфодобычи. От господдержки/лицензии/проекта переходи к конкретному оператору и стадии ввода мощности, затем к фактической транспортной схеме.",
    "Рост лесопиления/деревообработки, новые плитные, ДСП/ЛДСП и пеллетные мощности. Из инвестиционного сообщения выделяй операционное юрлицо и площадку, поставщиков сырья и перевозчиков, если они публично указаны.",
    "Новые мощности по отходам, вторсырью, металлолому и вторчермету. Разделяй инвестора, регионального оператора, владельца площадки, технологического оператора и перевозчика; возвращай только подтверждённые роли и стадию проекта."
  ]
];

const RESEARCH_RECOVERY_THEMES = [
  "Географические пробелы: отдельно пройди областной центр, малые города, районы, промзоны и локальные кластеры, которые были слабо представлены.",
  "Источник и синонимы: смени поисковые формулировки, площадки, должности, названия грузов/процессов и ищи long tail, которого нет в уже найденном списке.",
  "Цепочки второго порядка: от найденных грузовладельцев иди к перевозчикам; от сервисов к клиентам; от проектов к подрядчикам/эксплуатантам; от лизинга/тендеров к фактическим пользователям."
];
const FINAL_BATCH_SIZE = Math.max(
  10,
  Math.min(60, Number(process.env.OPENAI_FINAL_BATCH_SIZE || 30))
);
const FINAL_BATCH_MIN_SPLIT_SIZE = Math.max(
  1,
  Math.min(10, Number(process.env.OPENAI_FINAL_BATCH_MIN_SPLIT_SIZE || 5))
);
const FINAL_CONFLICT_GROUP_BATCH_SIZE = Math.max(
  5,
  Math.min(30, Number(process.env.OPENAI_FINAL_CONFLICT_GROUP_BATCH_SIZE || 12))
);
const IDENTITY_CONCURRENCY = Math.max(
  1,
  Math.min(8, Number(process.env.OPENAI_IDENTITY_CONCURRENCY || 4))
);
const IDENTITY_MAX_OUTPUT_TOKENS = Math.min(
  Math.max(800, Number(process.env.OPENAI_IDENTITY_MAX_OUTPUT_TOKENS || 1800)),
  OPENAI_MAX_OUTPUT_TOKENS
);
const FINAL_INN_BATCH_SIZE = Math.max(
  2,
  Math.min(8, Number(process.env.OPENAI_FINAL_INN_BATCH_SIZE || 5))
);
const FINAL_INN_MAX_OUTPUT_TOKENS = Math.min(
  Math.max(1200, Number(process.env.OPENAI_FINAL_INN_MAX_OUTPUT_TOKENS || 2500)),
  OPENAI_MAX_OUTPUT_TOKENS
);
const FINAL_INN_REDUNDANT_RETRY =
  String(process.env.OPENAI_FINAL_INN_RETRY_WITHOUT_NEW_SOURCE || "false")
    .toLowerCase() === "true";

const DISCOVERY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    direct_buyers: { type: "array", items: { "$ref": "#/$defs/company" } },
    intermediaries: { type: "array", items: { "$ref": "#/$defs/company" } },
    leasing: { type: "array", items: { "$ref": "#/$defs/company" } }
  },
  required: ["direct_buyers", "intermediaries", "leasing"],
  "$defs": {
    company: {
      type: "object",
      additionalProperties: false,
      properties: {
        "Организация": { type: "string" },
        "ИНН": { type: "string" },
        "Город/район": { type: "string" },
        "Техника/сегмент": { type: "string" },
        "Основание": { type: "string" },
        "Электронная почта": { type: "string" },
        "__evidence": {
          type: "object",
          additionalProperties: false,
          properties: {
            source_urls: { type: "array", items: { type: "string" } },
            notes: { type: "array", items: { type: "string" } }
          },
          required: ["source_urls", "notes"]
        }
      },
      required: [
        "Организация",
        "ИНН",
        "Город/район",
        "Техника/сегмент",
        "Основание",
        "Электронная почта",
        "__evidence"
      ]
    }
  }
};

const IDENTITY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    entities: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          candidate_ids: { type: "array", items: { type: "string" } },
          confirmed_inn: { type: "string" },
          legal_name: { type: "string" },
          city: { type: "string" },
          source_urls: { type: "array", items: { type: "string" } },
          note: { type: "string" }
        },
        required: [
          "candidate_ids",
          "confirmed_inn",
          "legal_name",
          "city",
          "source_urls",
          "note"
        ]
      }
    }
  },
  required: ["entities"]
};

const FINAL_INN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          confirmed_inn: { type: "string" },
          source_urls: { type: "array", items: { type: "string" } },
          note: { type: "string" },
          legal_status: { type: "string", enum: ["active", "liquidated", "ceased", "unknown"] },
          legal_status_ogrn: { type: "string" },
          legal_status_source_url: { type: "string" },
          legal_status_evidence: { type: "string" },
          observed_facts: {
            type: "array",
            items: {
              type: "object", additionalProperties: false,
              properties: {
                field: { type: "string", enum: ["Телефон", "Руководитель / ЛПР", "Управляющая компания", "Выручка последнего подтвержденного года", "Численность", "Email"] },
                value: { type: "string" },
                source_url: { type: "string" },
                evidence_excerpt: { type: "string" }
              }, required: ["field", "value", "source_url", "evidence_excerpt"]
            }
          }
        },
        required: ["id", "confirmed_inn", "source_urls", "note", "legal_status", "legal_status_ogrn", "legal_status_source_url", "legal_status_evidence", "observed_facts"]
      }
    }
  },
  required: ["items"]
};

const ENRICHMENT_BATCH_SIZE = Math.max(1, Math.min(5, Number(process.env.OPENAI_ENRICHMENT_BATCH_SIZE || 4)));
const ENRICHMENT_BATCH_MAX_TOOL_CALLS = Math.max(1, Math.min(3, Number(process.env.OPENAI_ENRICHMENT_BATCH_MAX_TOOL_CALLS || 1)));
const ENRICHMENT_MAX_FALLBACKS_TOTAL = Math.max(0, Math.min(200, Number(process.env.OPENAI_ENRICHMENT_MAX_FALLBACKS_TOTAL ?? 20)));
const ENRICHMENT_MAX_FALLBACKS_PER_BATCH = Math.max(0, Math.min(3, Number(process.env.OPENAI_ENRICHMENT_MAX_FALLBACKS_PER_BATCH ?? 1)));
const ENRICHMENT_BATCH_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: { items: { type: "array", items: {
    type: "object", additionalProperties: false,
    properties: {
      id: { type: "string" },
      fields: { type: "object", additionalProperties: false, properties: {
        "Управляющая компания": { type: "string" },
        "Выручка последнего подтвержденного года": { type: "string" },
        "Численность": { type: "string" }
      }, required: ["Управляющая компания", "Выручка последнего подтвержденного года", "Численность"] },
      financial_facts: { type: "array", items: {
        type: "object", additionalProperties: false, properties: {
          field: { type: "string", enum: [
            "Выручка последнего подтвержденного года", "Численность"
          ] },
          value: { type: "string" }, year: { type: "string" },
          source_url: { type: "string" }, evidence_excerpt: { type: "string" }
        }, required: ["field", "value", "year", "source_url", "evidence_excerpt"]
      } },
      __comment: { type: "string" }
    }, required: ["id", "fields", "financial_facts", "__comment"]
  } } }, required: ["items"]
};


// Bounded cited A/B fact recovery. Every call consumes normal global/phase
// web calls and the same estimated USD cost limit.
const AB_RECOVERY_ENABLED =
  String(process.env.OPENAI_AB_RECOVERY_ENABLED ?? "true").toLowerCase() === "true";
const AB_RECOVERY_BATCH_SIZE = Math.max(
  1, Math.min(4, Number(process.env.OPENAI_AB_RECOVERY_BATCH_SIZE || 3))
);
const AB_RECOVERY_MAX_BATCHES = Math.max(
  0, Math.min(60, Number(process.env.OPENAI_AB_RECOVERY_MAX_BATCHES ?? 20))
);
const AB_RECOVERY_MAX_TOOL_CALLS = Math.max(
  1, Math.min(3, Number(process.env.OPENAI_AB_RECOVERY_BATCH_MAX_TOOL_CALLS || 2))
);

const CONTACT_BATCH_SETTINGS = contactLimits();

const AB_RECOVERY_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: { items: {
    type: "array", items: {
      type: "object", additionalProperties: false,
      properties: {
        id: { type: "string" },
        organization: { type: "string" },
        inn: { type: "string" },
        facts: { type: "array", items: {
          type: "object", additionalProperties: false,
          properties: {
            field: { type: "string", enum: [
              "Руководитель / ЛПР",
              "Выручка последнего подтвержденного года",
              "Численность"
            ] },
            value: { type: "string" },
            year: { type: "string" },
            source_url: { type: "string" },
            evidence_excerpt: { type: "string" }
          }, required: ["field", "value", "year", "source_url", "evidence_excerpt"]
        } }
      }, required: ["id", "organization", "inn", "facts"]
    }
  } }, required: ["items"]
};

const CONTACT_BATCH_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: {
    items: {
      type: "array", items: {
        type: "object", additionalProperties: false,
        properties: {
          id: { type: "string" },
          organization: { type: "string" },
          inn: { type: "string" },
          status: { type: "string", enum: ["ok", "not_found"] },
          phones: { type: "array", items: { type: "string" } },
          emails: { type: "array", items: { type: "string" } },
          leader: { type: "string" },
          official_site: { type: "string" },
          source_urls: { type: "array", items: { type: "string" } },
          note: { type: "string" }
        },
        required: ["id", "organization", "inn", "status", "phones", "emails", "leader", "official_site", "source_urls", "note"]
      }
    }
  }, required: ["items"]
};

const CONTACT_SEARCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    organization: {type:"string"},
    inn: {type:"string"},
    status: { type: "string", enum: ["ok", "not_found"] },
    phones: { type: "array", items: { type: "string" } },
    emails: { type: "array", items: { type: "string" } },
    leader: { type: "string" },
    official_site: { type: "string" },
    source_urls: { type: "array", items: { type: "string" } },
    note: { type: "string" }
  },
  required: ["organization", "inn", "status", "phones", "emails", "leader", "official_site", "source_urls", "note"]
};

const PHONE_VERIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    confirmed: { type: "boolean" },
    phone: { type: "string" },
    inn: { type: "string" },
    source_url: { type: "string" },
    evidence_excerpt: { type: "string" },
    note: { type: "string" }
  },
  required: ["confirmed", "phone", "inn", "source_url", "evidence_excerpt", "note"]
};

const FINAL_BATCH_DELTA_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          canonical_id: { type: "string" },
          sheet: { type: "string", enum: ["direct_buyers", "intermediaries", "leasing"] },
          decision: { type: "string", enum: ["keep", "review"] },
          decision_reason: { type: "string" },
          changes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                field: { type: "string", enum: [...COLS, "__comment"] },
                value: { type: "string" }
              },
              required: ["field", "value"]
            }
          }
        },
        required: ["canonical_id", "sheet", "decision", "decision_reason", "changes"]
      }
    }
  },
  required: ["items"]
};

const FINAL_QA_DELTA_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    remove_ids: { type: "array", items: { type: "string" } },
    moves: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          sheet: { type: "string", enum: ["direct_buyers", "intermediaries", "leasing"] }
        },
        required: ["id", "sheet"]
      }
    },
    patches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          changes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                field: { type: "string", enum: [...COLS, "__comment", "__decision", "__decision_reason"] },
                value: { type: "string" }
              },
              required: ["field", "value"]
            }
          }
        },
        required: ["id", "changes"]
      }
    }
  },
  required: ["remove_ids", "moves", "patches"]
};

const GEO_SCOPE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    places: { type: "array", items: { type: "string" } },
    clusters: { type: "array", items: { type: "string" } }
  },
  required: ["places", "clusters"]
};

const TEST_QUALIFICATION_BATCH_SIZE = 50;
const TEST_QUALIFICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          decision: { type: "string", enum: ["include", "exclude"] },
          grade: { type: "string", enum: ["A", "B", ""] },
          reason: { type: "string" }
        },
        required: ["id", "decision", "grade", "reason"]
      }
    }
  },
  required: ["decisions"]
};

const FINAL_QUALIFICATION_BATCH_SIZE = Math.max(
  20,
  Math.min(80, Number(process.env.OPENAI_FINAL_QUALIFICATION_BATCH_SIZE || 50))
);

const FINAL_QUALIFICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          decision: { type: "string", enum: ["include", "exclude"] },
          grade: { type: "string", enum: ["A", "B", "C", ""] },
          reason: { type: "string" }
        },
        required: ["id", "decision", "grade", "reason"]
      }
    }
  },
  required: ["decisions"]
};

function parseJson(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^\`\`\`(?:json)?\s*/i, "")
    .replace(/\s*\`\`\`$/i, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("Ответ модели не удалось разобрать как JSON");
  }
}

function contract(final = false) {
  if (final) {
    return `\n\nТЕХНИЧЕСКИЙ ФОРМАТ: верни ТОЛЬКО валидный JSON без markdown:
{"direct_buyers":[],"intermediaries":[],"leasing":[],"statistics":[]}.
Коммерческие объекты содержат ключи: ${COLS.map((x) => `"${x}"`).join(", ")}, а также служебный ключ "__comment".
"__comment" — текст Excel-примечания для ячейки столбца "Организация". Он обязателен для каждой коммерческой организации и должен содержать отдельными строками: "Сайт/источник:", "ИНН:", "Деятельность:", "Холдинг/УК/группа:", "Email:". Этот служебный ключ не является колонкой XLSX.
Статистика содержит ровно ключи: ${STAT_COLS.map((x) => `"${x}"`).join(", ")}.
На коммерческие объекты не добавляй поле "Источник"; в объектах statistics поле "Источник" обязательно, если оно входит в STAT_COLS. Если значения нет — пустая строка; в "__comment" для неподтвержденных сведений явно укажи "не подтверждено" или "не найден".`;
  }

  return `\n\nDISCOVERY-ФОРМАТ — ЭТАПЫ 1–9. Верни ТОЛЬКО валидный JSON без markdown:
{"direct_buyers":[],"intermediaries":[],"leasing":[]}.

ЦЕЛЬ ЭТОГО ВЫЗОВА — МАКСИМАЛЬНЫЙ RECALL КАНДИДАТОВ, А НЕ ОБОГАЩЕНИЕ.
Каждый объект должен содержать ТОЛЬКО:
{
  "Организация":"",
  "ИНН":"",
  "Город/район":"",
  "Техника/сегмент":"",
  "Основание":"",
  "Электронная почта":"",
  "__evidence":{"source_urls":[],"notes":[]}
}

ОБЯЗАТЕЛЬНЫЕ ПРАВИЛА:
- Сначала находи как можно больше разных релевантных организаций по текущей теме и географии.
- НЕ трать отдельные web_search на телефон, директора/ЛПР, выручку, численность, email, холдинг/УК, официальный сайт или другие реквизиты.
- ИНН является обязательным реквизитом итоговой базы. Во время discovery НЕ запускай отдельный поиск только ради ИНН, но если ИНН встретился в любом уже открытом источнике, ОБЯЗАТЕЛЬНО заполни поле "ИНН" (10 или 12 цифр) и сохрани подтверждающий источник/примечание. Отдельный жёсткий проход по отсутствующим ИНН выполняется позже.
- ИНН относится ТОЛЬКО к указанному юридическому лицу, а не к другому участнику договора: не переноси ИНН лизингодателя лизингополучателю, клиента перевозчику, продавца покупателю, холдинга дочернему обществу, владельца сайта одноимённой фирме. При конфликте оставляй ИНН пустым и сохраняй сведения в notes с именами обеих сторон.
- Для одного URL явно укажи, кто собственник, кто фактический эксплуатант, кто лизингодатель и кто лизингополучатель; не присваивай роль по расположению в поисковой выдаче.
- Проверяй, что населённый пункт относится именно к указанному субъекту РФ: одинаковые названия районов в других регионах не являются подтверждением деятельности здесь.
- Телефон, сайт и иные реквизиты, случайно встретившиеся в основном источнике, можешь упомянуть в "__evidence.notes", но НЕ запускай для них дополнительный поиск.
- Не заполняй поля полной финальной таблицы на этом этапе. Они будут обогащены позже отдельным проходом.
- Для каждой организации сохрани 1–3 наиболее сильных URL, которые уже встретились в discovery, и коротко укажи, что именно они подтверждают.
- Каждая __evidence.notes, претендующая на подтверждение A (прицеп, полуприцеп, VIN, конкретный лизинг/ремонт/закупка/эксплуатация), должна включать соответствующий URL В ТОЙ ЖЕ СТРОКЕ заметки, например "Собственный полуприцеп ([Источник](https://example.org/fleet))". URL из общего списка source_urls нельзя автоматически приписывать отдельной заметке. Не выдумывай отсутствующий адрес и не ищи его специально ради форматирования.
- Возвращай ВСЕ подтверждённые релевантные организации текущей микро-задачи, а не выборку лучших.
- Не выдумывай организации, URL и факты.`;
}

function identityResolutionContract() {
  return `\n\nIDENTITY RESOLUTION — верни ТОЛЬКО валидный JSON без markdown:
{
  "entities":[
    {
      "candidate_ids":[],
      "confirmed_inn":"",
      "legal_name":"",
      "city":"",
      "source_urls":[],
      "note":""
    }
  ]
}

На входе один вероятный кластер упоминаний, а НЕ доказанный дубль.
Твоя задача — установить юридическую идентичность каждого упоминания.
Используй web_search только для идентификации юридического лица и подтверждения ИНН.

ЖЁСТКИЙ ПОИСК ИНН:
- Для КАЖДОЙ сущности без уже подтверждённого 10- или 12-значного ИНН обязательно выполни поиск ИНН.
- Сначала ищи точное название + регион/город + "ИНН". Если надёжного совпадения нет, сделай минимум одну альтернативную формулировку: точное название + адрес/вид деятельности/домен/контрагент + "ИНН".
- Приоритет доказательств: официальный сайт/документ организации, ФНС/госреестр/госзакупки/судебный или регуляторный документ, затем устойчивые бизнес-реестры. Один слабый каталог без совпадения названия/географии недостаточен.
- Если встречаются разные ИНН, не угадывай: раздели сущности или оставь confirmed_inn пустым и объясни конфликт в note.
- confirmed_inn оставляй пустым только после реальной попытки найти и проверить ИНН. В note кратко укажи, что именно проверено и почему ИНН не подтверждён.

ПРАВИЛА:
- Каждый входной candidate_id должен встретиться ровно в одном объекте entities.
- Если несколько candidate_id относятся к одному и тому же юрлицу и подтверждён один и тот же ИНН — помести их вместе.
- Если это разные юрлица — раздели их по разным entities.
- confirmed_inn заполняй только подтверждённым 10- или 12-значным ИНН.
- Если ИНН надёжно подтвердить не удалось — оставь confirmed_inn пустым и НЕ объединяй сомнительные упоминания: верни их отдельными entities.
- Если confirmed_inn заполнен, ОБЯЗАТЕЛЬНО укажи полное legal_name именно владельца этого ИНН и его собственный URL-источник. Без однозначного совпадения названия/ОПФ с упоминанием не подставляй номер. Названия других сторон сделки не подменяют проверяемую компанию.
- Не ищи телефон, директора, email, выручку, численность, холдинг или другие сведения.
- legal_name и city заполняй только если удалось подтвердить.
- Если web-проверка показывает, что найденное юридическое лицо относится к ДРУГОМУ региону и исходная региональная привязка ошибочна, ОБЯЗАТЕЛЬНО прямо напиши это в note: "региональный конфликт: юридическое лицо относится к <регион>, исходная привязка к запрошенному региону ошибочна".
- source_urls — 1–3 URL, подтверждающих идентичность/ИНН.
- Не выдумывай связи между компаниями.`;
}

function finalBatchContract() {
  return `\n\nПАКЕТНЫЙ ТЕХНИЧЕСКИЙ ФОРМАТ: верни ТОЛЬКО JSON по схеме items.
На входе CANONICAL-компании. Для каждого входного "__canonical_id" верни ровно один item.
НЕ переписывай исходный "__evidence": он сохраняется программно и не должен возвращаться моделью.
НЕ удаляй компании и НЕ назначай окончательный A/B/C — финальная qualification детерминированная и выполняется позже.
sheet — только фактическая роль: direct_buyers, intermediaries или leasing.
changes — только реально нужные изменения видимых полей или "__comment"; неизменённые поля не возвращай.
"Основание" на этом шаге — краткая сводка переданного evidence без A/B/C-префикса.
"__comment", если меняется, должен содержать пять строк: "Сайт/источник:", "ИНН:", "Деятельность:", "Холдинг/УК/группа:", "Email:".
ИНН не выдумывай и не стирай уже подтверждённый. Новый web_search запрещён.
Главная цель — нормализовать роль/описание с минимальным JSON-output, сохранив исходные доказательства программно.`;
}

function finalQaContract() {
  return `\n\nГЛОБАЛЬНЫЙ DEDUPE/QA — верни только delta JSON по заданной схеме.
Не возвращай полный список компаний и не выполняй web_search.
На этом шаге решай только неоднозначные дубли, целевой лист и фактические противоречия. НЕ назначай окончательный A/B/C.
remove_ids — только реальные дубли/ошибочные сущности.
moves — только необходимые переносы листа.
patches[].changes — только минимальные изменения полей. Evidence не переписывай: при удалении дубля исходный evidence объединяется программно.
Разные подтверждённые ИНН никогда не объединяй.`;
}

function conflictContract() {
  return `\n\nРАЗРЕШЕНИЕ КОНФЛИКТОВ — верни ТОЛЬКО JSON:
{"remove_ids":[],"moves":[],"patches":[]}.
patches использует changes:[{"field":"","value":""}].
На входе ТОЛЬКО конфликтные группы. Не анализируй остальные компании.
Разные подтверждённые ИНН — разные юридические лица и никогда не должны объединяться.
Если совпадает телефон/название, но ИНН разные, сохрани обе строки и исправь ошибочную привязку через patch только при явном основании из переданных данных.
Если один объект действительно дубль другого и ИНН не противоречат, можно удалить дубль, сохранив полезные сведения patch-ом в оставшейся строке.
Не выполняй web_search и не придумывай факты.`;
}

function statisticsContract() {
  return `\n\nВерни ТОЛЬКО JSON:
{"statistics":[]}.
statistics — ровно 8 показателей: население региона; количество лесных хозяйств; перевозчиков промышленных и бытовых отходов; дорожных ремонтно-строительных компаний; агро-хозяйств; деревообрабатывающих компаний; производителей ДСП; компаний по вывозу металлического лома/вторчермета.
Каждый объект содержит ровно ключи: ${STAT_COLS.map((x) => `"${x}"`).join(", ")}.
Используй web_search. Для населения предпочитай официальный свежий показатель; для количества компаний — официальный источник или воспроизводимую методику. Если точное число нельзя получить воспроизводимо — "н/д" с причиной.`;
}

function targetedSearchContract() {
  return `\n\nТОЧЕЧНОЕ ОБОГАЩЕНИЕ ОДНОЙ КОМПАНИИ — верни ТОЛЬКО JSON:
{"fields":{},"financial_facts":[],"__comment":""}.
Ищи ТОЛЬКО указанную компанию и ТОЛЬКО перечисленные недостающие сведения.
На этапе 10 ОБЯЗАТЕЛЬНО проверь выручку и численность до Saby: сначала официальный отчет/ГИР БО/ФНС, затем подтвержденную публичную карточку ТОГО ЖЕ ИНН.
fields может содержать только: "Управляющая компания", "Выручка последнего подтвержденного года", "Численность".
Каждую найденную выручку/численность ВСЕГДА продублируй отдельным элементом financial_facts: {"field":"...","value":"только целое число","year":"год для выручки, иначе пусто","source_url":"прямая HTTPS-ссылка","evidence_excerpt":"дословная выдержка источника с ИНН, названием показателя, числом и годом для выручки"}.
Если не можешь привести такую выдержку именно об этом юридическом лице, не заполняй число ни в fields, ни в financial_facts. Не переносить показатели группы на дочернюю компанию. Ссылка без подтвержденной выдержки не является доказательством.
ИНН на этом этапе НЕ ИЩИ и НЕ ИЗМЕНЯЙ: им владеет отдельный final-INN pass.
Телефон и Руководитель / ЛПР на этом этапе НЕ ИЩИ: это отдельный этап 11.
"__comment" должен содержать пять строк: Сайт/источник; ИНН; Деятельность; Холдинг/УК/группа; Email.
Строку ИНН в "__comment" копируй только из переданного подтверждённого ИНН, не заменяй её результатом поиска.
Выручку возвращай только полным числом рублей, численность — только целым числом сотрудников; без года, единиц, слов, сокращений и диапазонов. Не заменяй уже подтверждённые сведения более слабыми. Не выдумывай данные.`;
}

async function loadPrompt(n) {
  const commonPath = path.resolve("prompts/common.txt");
  const promptPath = path.resolve("prompts", String(n).padStart(2, "0") + ".txt");
  const [common, specific] = await Promise.all([
    fs.readFile(commonPath, "utf8"),
    fs.readFile(promptPath, "utf8")
  ]);
  return specific + "\n\n" + common;
}

function normalize(data, withStats = false) {
  const result = {
    direct_buyers: Array.isArray(data?.direct_buyers) ? data.direct_buyers : [],
    intermediaries: Array.isArray(data?.intermediaries) ? data.intermediaries : [],
    leasing: Array.isArray(data?.leasing) ? data.leasing : []
  };
  if (withStats) {
    result.statistics = Array.isArray(data?.statistics) ? data.statistics : [];
  }
  return result;
}

function rowCount(result) {
  return (
    (result.direct_buyers?.length || 0) +
    (result.intermediaries?.length || 0) +
    (result.leasing?.length || 0)
  );
}

function emptyResearchResult() {
  return { direct_buyers: [], intermediaries: [], leasing: [] };
}

export async function mapWithConcurrency(items, concurrency, worker, shouldDrain=()=>false) {
  const source=Array.isArray(items)?items:[];
  if(!source.length)return [];
  const limit=Math.max(1,Math.min(Number(concurrency||1),source.length));
  const results=new Array(source.length);
  let cursor=0,failed=false,firstError;
  async function run(workerIndex){
    try{
      while(!failed&&!shouldDrain()){
        const index=cursor++;
        if(index>=source.length)return;
        results[index]=await worker(source[index],index,workerIndex);
      }
    }catch(error){if(!failed){failed=true;firstError=error;}}
  }
  // Never free a job's slot while other workers still mutate its snapshot.
  await Promise.all(Array.from({length:limit},(_,i)=>run(i)));
  if(failed)throw firstError;
  return results;
}

function deadlineRemaining(deadlineAt) {
  return Math.max(0, Number(deadlineAt || 0) - Date.now());
}

function createCheckpointBatcher(flush) {
  let pending = 0;
  let lastFlushAt = Date.now();
  let chain = Promise.resolve();

  const request = async ({ force = false } = {}) => {
    pending++;
    const due = force ||
      pending >= CHECKPOINT_FLUSH_EVERY ||
      Date.now() - lastFlushAt >= CHECKPOINT_FLUSH_INTERVAL_MS;
    if (!due) return;

    pending = 0;
    lastFlushAt = Date.now();
    chain = chain.then(() => flush()).catch((error) => {
      console.error("[CHECKPOINT_BATCH_FLUSH_ERROR] " + JSON.stringify({
        error: error?.message || String(error)
      }));
      throw error;
    });
    await chain;
  };

  return {
    request,
    flush: async () => {
      if (pending > 0) await request({ force: true });
      else await chain;
    }
  };
}

function appendResearchResult(target, source, passNumber) {
  for (const sheet of ["direct_buyers", "intermediaries", "leasing"]) {
    for (const row of source?.[sheet] || []) {
      const normalizedRow = preserveCitedDiscoveryBasis(
        normalizeDiscoverySourceUrls(row)
      );
      target[sheet].push({
        ...normalizedRow,
        __research_pass: passNumber
      });
    }
  }
}

function allResearchRows(result) {
  return [
    ...(result?.direct_buyers || []),
    ...(result?.intermediaries || []),
    ...(result?.leasing || [])
  ];
}

const DISCOVERY_SOURCE_FAMILIES = [
  "official",
  "procurement",
  "vacancy",
  "court_regulatory",
  "catalog_map",
  "marketplace_listing",
  "industry_media"
];

function discoverySourceFamily(url) {
  const value = String(url || "").trim().toLowerCase();
  if (!value) return "unknown";
  let host = "";
  try {
    host = new URL(value).hostname.replace(/^www\./, "");
  } catch {
    host = value;
  }

  if (/(zakup|tender|b2b|bidzaar|synapsenet|komtender|rostender|poisktender|tenderguru|etp|goszakup)/.test(host + value)) return "procurement";
  if (/(hh\.ru|superjob|dreamjob|rabota|vacan|job|zarplata)/.test(host + value)) return "vacancy";
  if (/(sudact|kad\.arbitr|actofact|garant\.ru|consultant|rostransnadzor|fedresurs|reestr|registry|nalog)/.test(host + value)) return "court_regulatory";
  if (/(2gis|yandex\.|sprav|jsprav|cataloxy|orgpage|ds67|mestas|yaspravka|nashaspravka)/.test(host + value)) return "catalog_map";
  if (/(avito|drom|auto\.ru|autoline|truck1|machineryline|gruzovik\.com|heveya|auction|torg)/.test(host + value)) return "marketplace_listing";
  if (/(news|press|journal|media|vesti|rg\.ru|kommersant|rbc|invest|promportal|industry)/.test(host + value)) return "industry_media";
  return "official";
}

function discoverySourceFamilyStats(result) {
  const counts = Object.fromEntries(DISCOVERY_SOURCE_FAMILIES.map((family) => [family, 0]));
  for (const row of allResearchRows(result)) {
    for (const url of row?.__evidence?.source_urls || []) {
      const family = discoverySourceFamily(url);
      if (family in counts) counts[family]++;
    }
  }
  return counts;
}

function discoverySourceFamilyGaps(stats, limit = 3) {
  const counts = stats || {};
  return [...DISCOVERY_SOURCE_FAMILIES]
    .sort((a, b) => Number(counts[a] || 0) - Number(counts[b] || 0))
    .filter((family) => Number(counts[family] || 0) <= 1)
    .slice(0, limit);
}

function discoverySaturatedSourceFamilies(stats, limit = 4) {
  const counts = stats || {};
  return [...DISCOVERY_SOURCE_FAMILIES]
    .sort((a, b) => Number(counts[b] || 0) - Number(counts[a] || 0))
    .filter((family) => Number(counts[family] || 0) >= 3)
    .slice(0, limit);
}

const ENTITY_CENSUS_BUCKETS = [
  {
    key: "transport",
    label: "автомобильные грузоперевозчики, АТП и транспортные операторы",
    pattern: /(грузоперевоз|перевозчик|автотранспорт|атп\b|транспортн.{0,20}(компан|оператор)|экспедитор)/
  },
  {
    key: "agro",
    label: "агро, зерно, элеваторы, комбикорм и масличные",
    pattern: /(зерн|элеватор|комбикорм|агро|сельск.{0,20}хозяйств|кфх\b|спк\b|рапс|пшениц|масличн)/
  },
  {
    key: "quarries",
    label: "карьеры, щебень, песок, ПГС и нерудные материалы",
    pattern: /(карьер|щеб|песок|пгс|неруд|грави|добыч.{0,30}(камн|пес|грав|щеб))/
  },
  {
    key: "construction",
    label: "бетон, ЖБИ, цемент, асфальт и строительные материалы",
    pattern: /(бетон|жби|цемент|асфальт|стройматериал|дорожн.{0,20}(строит|ремонт))/
  },
  {
    key: "wood",
    label: "лес, деревообработка, лесопиление, щепа и пеллеты",
    pattern: /(лесозаготов|лесопил|деревообработ|пиломатериал|щеп|опил|пеллет|древес)/
  },
  {
    key: "waste",
    label: "отходы, вторсырьё, металлолом и вторчермет",
    pattern: /(отход|тко\b|вторсыр|металлолом|вторчермет|лом.{0,20}металл)/
  },
  {
    key: "industrial",
    label: "крупные промышленные грузовладельцы с регулярными сыпучими/навалочными потоками",
    pattern: /(промышлен|производств|завод|фабрик|комбинат|сырь|сыпуч|навалоч|грузопоток)/
  }
];

function rowCoverageText(row) {
  const evidence = row?.__evidence || {};
  return [
    row?.["Организация"],
    row?.["Город/район"],
    row?.["Техника/сегмент"],
    row?.["Основание"],
    ...(Array.isArray(evidence.notes) ? evidence.notes : [])
  ]
    .map((value) => String(value || "").toLowerCase().replace(/ё/g, "е"))
    .join("\n");
}

function coverageSnapshot(result, scopes = []) {
  const rows = allResearchRows(result);
  const sectors = Object.fromEntries(ENTITY_CENSUS_BUCKETS.map((bucket) => [bucket.key, 0]));
  for (const row of rows) {
    const text = rowCoverageText(row);
    for (const bucket of ENTITY_CENSUS_BUCKETS) {
      if (bucket.pattern.test(text)) sectors[bucket.key]++;
    }
  }

  const geography = [];
  for (const scope of (Array.isArray(scopes) ? scopes.slice(1) : [])) {
    const places = String(scope || "")
      .replace(/^география:\s*/i, "")
      .replace(/^углублённые географические пробелы:\s*/i, "")
      .split(/[;,]/)
      .map((value) => value.replace(/\..*$/, "").trim().toLowerCase())
      .filter((value) => value.length >= 3);
    if (!places.length) continue;
    const count = rows.filter((row) => {
      const place = String(row?.["Город/район"] || "").toLowerCase();
      return places.some((token) => place.includes(token));
    }).length;
    geography.push({ scope: String(scope), count });
  }

  geography.sort((a, b) => a.count - b.count);
  return {
    total: uniqueResearchCount(result),
    sectors,
    undercovered_geography: geography.slice(0, 3)
  };
}

function entityCensusPrompt({ region, bucket, alreadyFound, geography = "" }) {
  const known = (alreadyFound || []).slice(-DISCOVERY_ALREADY_FOUND_LIMIT);
  return `${DISCOVERY_CORE_PROMPT}

ENTITY CENSUS / COVERAGE PASS.
РЕГИОН: ${region}
СЕКТОР: ${bucket.label}
${geography ? `ГЕОГРАФИЧЕСКИЙ ПРОБЕЛ: ${geography}` : "ГЕОГРАФИЯ: весь регион, включая малые города и районы."}

Цель этого вызова — найти СОСТАВ ДЕЙСТВУЮЩИХ ОРГАНИЗАЦИЙ сектора, а не только свежие события.
Свежая закупка, вакансия, тендер или новость НЕ обязательны.
Используй официальные отраслевые списки, реестры, каталоги организаций, карты, ассоциации, сайты районов/промзон и обычный web-поиск как discovery-источники.
Для direct buyer достаточно доказать действующий целевой производственный/грузовой процесс; если собственная техника пока не найдена, это допустимый C-кандидат.
Органы власти и бюджетные учреждения не возвращай. ГУП/МУП/ФГУП оценивай по фактической хозяйственной роли.
Не возвращай организации только по одному ОКВЭД без подтверждения реальной деятельности.
Не обогащай телефон/директора/выручку. Сохраняй 1–3 сильных URL и короткие evidence notes.
УЖЕ НАЙДЕНО — ищи прежде всего новые организации: ${known.length ? known.join("; ") : "нет"}.
Верни все подтверждённые новые организации этого сектора, которые удалось найти без выдумывания.`;
}

async function runEntityCensusAndGapSearch({
  client,
  region,
  parts,
  researchScopes,
  assertNotCancelled,
  query = (_key, request) => request()
}) {
  const existing = emptyResearchResult();
  for (const part of parts) appendResearchResult(existing, part, "pre-census");

  const additions = emptyResearchResult();
  const known = foundOrganizationNames(existing, DISCOVERY_ALREADY_FOUND_LIMIT);

  for (let index = 0; index < ENTITY_CENSUS_BUCKETS.length; index++) {
    await assertNotCancelled();
    const bucket = ENTITY_CENSUS_BUCKETS[index];
    const result = normalize(await query("census:" + bucket.key, () => askResearch(
      client,
      entityCensusPrompt({ region, bucket, alreadyFound: known }),
      RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
      `entity census | ${bucket.key} | ${index + 1}/${ENTITY_CENSUS_BUCKETS.length}`,
      3
    )));
    appendResearchResult(additions, result, `census-${bucket.key}`);
    mergeKnownOrganizationNames(known, result);
    console.log("[ENTITY_CENSUS_RESULT] " + JSON.stringify({
      bucket: bucket.key,
      rows: rowCount(result),
      unique: uniqueResearchCount(result)
    }));
  }

  const combined = emptyResearchResult();
  appendResearchResult(combined, existing, "existing");
  appendResearchResult(combined, additions, "census");
  let coverage = coverageSnapshot(combined, researchScopes);

  const gapBuckets = ENTITY_CENSUS_BUCKETS
    .map((bucket) => ({
      ...bucket,
      count: Number(coverage.sectors[bucket.key] || 0)
    }))
    .filter((bucket) => bucket.count < CENSUS_BUCKET_MIN)
    .sort((a, b) => a.count - b.count)
    .slice(0, COVERAGE_GAP_MAX);

  for (let index = 0; index < gapBuckets.length; index++) {
    await assertNotCancelled();
    const bucket = gapBuckets[index];
    const geo = coverage.undercovered_geography[index % Math.max(1, coverage.undercovered_geography.length)]?.scope || "";
    const result = normalize(await query("gap:" + bucket.key, () => askResearch(
      client,
      entityCensusPrompt({
        region,
        bucket,
        alreadyFound: known,
        geography: geo
      }),
      RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
      `coverage gap | ${bucket.key} | ${index + 1}/${gapBuckets.length}`,
      3
    )));
    appendResearchResult(additions, result, `coverage-gap-${bucket.key}`);
    appendResearchResult(combined, result, `coverage-gap-${bucket.key}`);
    mergeKnownOrganizationNames(known, result);
  }

  coverage = coverageSnapshot(combined, researchScopes);
  console.log("[ENTITY_CENSUS_SUMMARY] " + JSON.stringify({
    added_rows: rowCount(additions),
    added_unique: uniqueResearchCount(additions),
    coverage,
    gap_buckets: gapBuckets.map((bucket) => bucket.key)
  }));

  return { additions, coverage, gapBuckets: gapBuckets.map((bucket) => bucket.key) };
}

function researchRowKey(row) {
  const inn = normalizeInn(row?.["ИНН"]);
  if (inn) return `inn:${inn}`;
  const org = normalizeOrgKey(row?.["Организация"]);
  const place = normalizePlaceKey(row?.["Город/район"]);
  return org ? `org:${org}|${place}` : "";
}

function uniqueResearchCount(result) {
  const keys = new Set();
  let anonymous = 0;
  for (const row of allResearchRows(result)) {
    const key = researchRowKey(row);
    if (key) keys.add(key);
    else anonymous++;
  }
  return keys.size + anonymous;
}

function foundOrganizationNames(result, limit = 180) {
  const names = [];
  const seen = new Set();
  for (const row of allResearchRows(result)) {
    const name = String(row?.["Организация"] || "").trim();
    const key = normalizeOrgKey(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

function normalizeSearchScope(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") {
    return String(value).replace(/\s+/g, " ").trim();
  }
  if (Array.isArray(value)) {
    return value.map(normalizeSearchScope).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    const preferredKeys = [
      "name",
      "title",
      "label",
      "place",
      "city",
      "district",
      "municipality",
      "cluster",
      "territory",
      "area"
    ];
    for (const key of preferredKeys) {
      const normalized = normalizeSearchScope(value?.[key]);
      if (normalized) return normalized;
    }
    const pieces = Object.values(value)
      .map(normalizeSearchScope)
      .filter(Boolean);
    return [...new Set(pieces)].join(" — ");
  }
  return "";
}

async function discoverRegionSearchScopes(client, region) {
  const result = await askJson(client, {
    input: `Верни ТОЛЬКО JSON без markdown:
{"places":["строка"],"clusters":["строка"]}.
Для региона "${region}" перечисли 12–18 наиболее полезных географических точек для B2B-поиска тяжёлой логистики: областной центр, крупные и средние города, значимые районные центры. В clusters дай до 6 известных промышленных/аграрных/лесных/карьерных территорий или муниципальных кластеров.
ВАЖНО: каждый элемент places и clusters должен быть ПРОСТОЙ СТРОКОЙ с названием, не объектом и не структурой JSON.
Не включай населённые пункты вне региона. Используй web_search для проверки принадлежности к региону.`,
    model: MODEL,
    maxOutputTokens: 5000,
    webSearch: true,
    responseSchema: GEO_SCOPE_SCHEMA,
    schemaName: "region_search_scopes",
    diagnosticLabel: `география региона | ${region}`
  });

  const values = [
    ...(Array.isArray(result?.places) ? result.places : []),
    ...(Array.isArray(result?.clusters) ? result.clusters : [])
  ]
    .map(normalizeSearchScope)
    .filter(Boolean);

  const unique = [...new Set(values.map((x) => x.toLowerCase()))]
    .map((lower) => values.find((x) => x.toLowerCase() === lower))
    .filter(Boolean)
    .slice(0, 20);

  if (!unique.length) return [`весь регион: ${region}`];

  const groupCount = Math.min(RESEARCH_GEO_GROUPS, unique.length);
  const groups = Array.from({ length: groupCount }, () => []);
  unique.forEach((value, index) => groups[index % groupCount].push(value));

  return [
    `весь регион: ${region}`,
    ...groups
      .filter((group) => group.length)
      .map((group) => `география: ${group.join(", ")}`)
  ];
}

async function runResearchMicroBatch({
  client,
  region,
  stageIndex,
  branch,
  branchIndex,
  branches,
  scopes,
  extraContext = "",
  alreadyFound = [],
  queryScope = (_scopeIndex, request) => request()
}) {
  const selectedScopes = discoveryScopesForBranch(stageIndex, branchIndex, scopes);
  const merged = emptyResearchResult();
  const knownNames = [...alreadyFound];
  let successCount = 0;
  let firstError = null;
  let lowYieldStreak = 0;
  let regionalYield = null;
  let firstLocalYield = null;
  let regionalFamilies = {};
  let previousScopeFamilies = {};

  for (let scopeIndex = 0; scopeIndex < selectedScopes.length; scopeIndex++) {
    if (
      scopeIndex >= 2 &&
      firstLocalYield &&
      !discoveryGeoExpansionWorthwhile(firstLocalYield) &&
      !discoveryGeoExpansionWorthwhile(regionalYield)
    ) {
      console.log("[DISCOVERY_GEO_EXPANSION_SKIP] " + JSON.stringify({
        stage: stageIndex + 1,
        branch: branchIndex + 1,
        reason: "regional_and_first_local_scope_not_productive_enough",
        regional_quality_yield: regionalYield,
        first_local_quality_yield: firstLocalYield,
        skipped_scopes: selectedScopes.length - scopeIndex
      }));
      break;
    }

    const scope = selectedScopes[scopeIndex];
    const beforeKnown = [...knownNames];
    const knownContext = knownNames.length
      ? `УЖЕ НАЙДЕННЫЕ В ЭТОМ РЕГИОНЕ — не трать web_search на повторное обнаружение этих организаций; ищи новые: ${knownNames.join("; ")}`
      : "";

    try {
      const value = await queryScope(scopeIndex, () => askResearch(
        client,
        compactDiscoveryPrompt({
          region,
          stageIndex,
          branch,
          branchIndex,
          totalBranches: branches.length,
          scope,
          extraContext: [extraContext, knownContext].filter(Boolean).join("\n")
        }),
        RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
        `этап ${stageIndex + 1} | ветка ${branchIndex + 1}/${branches.length} | ${branch} | ${scope}`
      ));

      const normalized = normalize(value);
      const yieldStats = discoveryYieldStats(normalized, beforeKnown);
      const familyStats = discoverySourceFamilyStats(normalized);
      yieldStats.sourceFamilyNovelty = discoverySourceFamilyNovelty(
        familyStats,
        scopeIndex === 0 ? {} : previousScopeFamilies
      );
      const added = yieldStats.newOrganizations;
      if (scopeIndex === 0) {
        regionalYield = yieldStats;
        regionalFamilies = familyStats;
      }
      if (scopeIndex === 1) {
        yieldStats.sourceFamilyNovelty = discoverySourceFamilyNovelty(
          familyStats,
          regionalFamilies
        );
        firstLocalYield = yieldStats;
      }
      previousScopeFamilies = familyStats;
      console.log("[DISCOVERY_SCOPE_RESULT] " + JSON.stringify({
        stage: stageIndex + 1,
        branch: branchIndex + 1,
        branch_name: branch,
        scope_index: scopeIndex + 1,
        scope,
        rows: diagnosticRowCount(normalized),
        new_organizations: added,
        quality_yield: yieldStats,
        source_families: familyStats,
        source_family_novelty: yieldStats.sourceFamilyNovelty,
        token_usage_cumulative: tokenUsageSnapshot(client)
      }));
      console.log("[DISCOVERY_SCOPE_COMPANIES_SAMPLE] " + JSON.stringify({
        stage: stageIndex + 1,
        branch: branchIndex + 1,
        scope_index: scopeIndex + 1,
        sample: diagnosticDiscoveryRows(normalized).slice(0, 10)
      }));
      appendResearchResult(
        merged,
        normalized,
        `branch-${branchIndex + 1}-scope-${scopeIndex + 1}`
      );
      mergeKnownOrganizationNames(knownNames, normalized);
      successCount++;

      // Первый scope всегда региональный. Низкий yield локальных scope подряд означает,
      // что дальнейшее географическое дробление в этой ветке даёт в основном повторы.
      if (scopeIndex > 0) {
        const threshold = adaptiveDiscoveryLowYieldThreshold(knownNames.length);
        const streakLimit = adaptiveDiscoveryLowYieldStreak(selectedScopes.length);
        lowYieldStreak =
          added <= threshold && discoveryQualityIsLow(yieldStats)
            ? lowYieldStreak + 1
            : 0;
        if (
          lowYieldStreak >= streakLimit &&
          scopeIndex + 1 < selectedScopes.length
        ) {
          console.log("[DISCOVERY_SCOPE_STOP] " + JSON.stringify({
            stage: stageIndex + 1,
            branch: branchIndex + 1,
            processed_scopes: scopeIndex + 1,
            total_scopes: selectedScopes.length,
            last_added: added,
            threshold,
            streak_limit: streakLimit
          }));
          break;
        }
      }
    } catch (error) {
      if (isWebBudgetStop(error) || isOpenAIBillingStop(error) || fatalDiscoveryError(error)) throw error;
      if (!firstError) firstError = error;
    }
  }

  if (!successCount && firstError) throw firstError;
  return merged;
}

function flattenCandidates(parts) {
  const rows = [];
  const groups = [
    ["direct_buyers", "Прямые покупатели"],
    ["intermediaries", "Посредники"],
    ["leasing", "Лизинг"]
  ];

  for (let stepIndex = 0; stepIndex < parts.length; stepIndex++) {
    const part = parts[stepIndex] || {};
    for (const [key, sourceSheet] of groups) {
      for (const row of part[key] || []) {
        rows.push({
          candidate_id: `c${String(rows.length + 1).padStart(6, "0")}`,
          source_step: stepIndex + 1,
          source_sheet: sourceSheet,
          data: row
        });
      }
    }
  }
  return rows;
}

function innChecksumValid(digits) {
  const sum = (weights) => weights.reduce((total, weight, index) => total + weight * Number(digits[index]), 0) % 11 % 10;
  if (digits.length === 10) return sum([2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(digits[9]);
  if (digits.length === 12) {
    return sum([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(digits[10]) &&
      sum([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(digits[11]);
  }
  return false;
}

function normalizeInn(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return (digits.length === 10 || digits.length === 12) && innChecksumValid(digits) ? digits : "";
}

function normalizeOrgKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b(общество с ограниченной ответственностью|публичное акционерное общество|открытое акционерное общество|закрытое акционерное общество|акционерное общество|индивидуальный предприниматель)\b/g, " ")
    .replace(/[«»"'.,()]/g, " ")
    .replace(/\b(ооо|ао|пао|зао|оао|ип)\b/g, " ")
    .replace(/[^a-zа-яё0-9]+/gi, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizePlaceKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function evidenceDomains(row) {
  const urls = Array.isArray(row?.__evidence?.source_urls)
    ? row.__evidence.source_urls
    : [];
  const domains = new Set();
  for (const raw of urls) {
    try {
      const host = new URL(String(raw)).hostname
        .toLowerCase()
        .replace(/^www\./, "");
      if (host) domains.add(host);
    } catch {}
  }
  return domains;
}

function buildIdentityClusters(candidates) {
  const parent = candidates.map((_, i) => i);

  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const byExactName = new Map();
  const byNamePlace = new Map();
  const byDomain = new Map();

  for (let i = 0; i < candidates.length; i++) {
    const row = candidates[i]?.data || {};
    const org = normalizeOrgKey(row["Организация"]);
    const place = normalizePlaceKey(row["Город/район"]);

    if (org) {
      const exact = byExactName.get(org);
      if (exact !== undefined) union(i, exact);
      else byExactName.set(org, i);

      if (place) {
        const key = `${org}|${place}`;
        const known = byNamePlace.get(key);
        if (known !== undefined) union(i, known);
        else byNamePlace.set(key, i);
      }
    }

    for (const domain of evidenceDomains(row)) {
      // Один домен сам по себе не доказывает дубль. Объединяем по домену
      // только если нормализованное название также совпадает.
      if (!org) continue;
      const key = `${domain}|${org}`;
      const known = byDomain.get(key);
      if (known !== undefined) union(i, known);
      else byDomain.set(key, i);
    }
  }

  const groups = new Map();
  for (let i = 0; i < candidates.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(candidates[i]);
  }

  return [...groups.values()].map((items, index) => ({
    cluster_id: `i${String(index + 1).padStart(6, "0")}`,
    items
  }));
}

// A note about a contractor's INN must never be imported as this company's
// INN. Only accept a single syntactically valid number explicitly attached
// to the candidate's own legal name in the SAME source note.
function extractInnFromEvidenceNotes(row) {
  const ownName = normalizeOrgKey(row?.["Организация"]);
  if (!ownName || ownName.length < 4) return "";
  const notes = Array.isArray(row?.__evidence?.notes) ? row.__evidence.notes : [];
  const candidates = new Set();
  for (const note of notes) {
    const raw = String(note || "");
    const matches = [...raw.matchAll(/ИНН\s*[:№-]?\s*(\d{10}|\d{12})/gi)];
    if (!matches.length) continue;
    // A note mentioning two different INNs is disputed evidence, not a
    // source for either of them.
    const values = [...new Set(matches.map(m => normalizeInn(m[1])).filter(Boolean))];
    if (values.length !== 1) continue;
    for (const match of matches) {
      const before = normalizeOrgKey(raw.slice(0, match.index));
      const ownPosition = before.lastIndexOf(ownName);
      if (ownPosition < 0) continue;
      const between = before.slice(ownPosition + ownName.length);
      // An intervening ООО/АО/ИП may be the actual named owner of the INN.
      if (/(?:^|\s)(?:ооо|ао|зао|пао|оао|ип)(?:\s|$)/.test(between)) continue;
      if (between.length > 130) continue;
      candidates.add(values[0]);
    }
  }
  return candidates.size === 1 ? [...candidates][0] : "";
}

function extractInnFromEvidenceUrls(row) {
  const urls = Array.isArray(row?.__evidence?.source_urls) ? row.__evidence.source_urls : [];
  const candidates = new Set();

  for (const raw of urls) {
    const text = String(raw || "");
    const decoded = (() => {
      try { return decodeURIComponent(text); } catch { return text; }
    })();

    const patterns = [
      /(?:^|[^a-z])inn[-_/:= ]*(\d{10}|\d{12})(?:\D|$)/gi,
      /(?:^|[^a-zа-я])инн[-_/:= ]*(\d{10}|\d{12})(?:\D|$)/gi
    ];
    for (const pattern of patterns) {
      for (const match of decoded.matchAll(pattern)) {
        const inn = normalizeInn(match[1]);
        if (inn) candidates.add(inn);
      }
    }
  }

  return candidates.size === 1 ? [...candidates][0] : "";
}

function clusterEvidenceIdentity(cluster) {
  const items = cluster?.items || [];
  const inns = new Set();
  const names = new Set();
  const places = new Set();
  const domains = new Set();

  for (const item of items) {
    const row = item?.data || {};
    const directInn = normalizeInn(row["ИНН"]);
    const evidenceInn = extractInnFromEvidenceNotes(row);
    const urlInn = extractInnFromEvidenceUrls(row);
    if (directInn) inns.add(directInn);
    if (evidenceInn) inns.add(evidenceInn);
    if (urlInn) inns.add(urlInn);

    const name = normalizeOrgKey(row["Организация"]);
    if (name) names.add(name);

    const place = normalizePlaceKey(row["Город/район"]);
    if (place) places.add(place);

    for (const domain of evidenceDomains(row)) domains.add(domain);
  }

  return {
    inns: [...inns],
    names: [...names],
    places: [...places],
    domains: [...domains]
  };
}

function looksAmbiguousOrganizationName(value) {
  const raw = String(value || "").trim().toLowerCase();
  const normalized = normalizeOrgKey(value);
  if (!normalized) return true;

  const genericTokens = new Set([
    "тандем","транзит","ресурс","ресурсы","агро","карьер","сервис","логистика",
    "транспорт","строй","групп","группа","центр","торг","торговый","компания",
    "поставка","снабжение","экспресс","авто","спецтехника","техно","альянс"
  ]);
  const tokens = normalized.split(/\s+/).filter(Boolean);

  if (tokens.length === 1 && genericTokens.has(tokens[0])) return true;
  if (/^(сервис|центр|площадка|направление|филиал)\b/.test(raw)) return true;
  if (/основани[ея]\s+[abc]/i.test(raw)) return true;

  return false;
}

function clusterNeedsIdentityWebSearch(cluster) {
  const items = cluster?.items || [];
  if (!items.length) return false;

  const row = items[0]?.data || {};
  const identity = clusterEvidenceIdentity(cluster);

  // Конфликтующие ИНН требуют внешней проверки при любом размере кластера.
  if (identity.inns.length > 1) return true;

  // Один подтверждённый ИНН уже достаточен и для singleton, и для повторных
  // упоминаний: повторно искать тот же ИНН через web не нужно.
  if (identity.inns.length === 1) return false;

  const org = String(row["Организация"] || "").trim();
  if (looksAmbiguousOrganizationName(org)) return true;

  if (items.length > 1) {
    const normalizedNames = new Set(
      items.map((item) => normalizeOrgKey(item?.data?.["Организация"])).filter(Boolean)
    );
    const places = items
      .map((item) => normalizePlaceKey(item?.data?.["Город/район"]))
      .filter(Boolean);
    const sameNonEmptyPlace =
      places.length === items.length && new Set(places).size === 1;

    const domainSets = items.map((item) => evidenceDomains(item?.data || {}));
    let sharedDomain = false;
    if (domainSets.length && domainSets.every((set) => set.size)) {
      sharedDomain = [...domainSets[0]].some((domain) =>
        domainSets.slice(1).every((set) => set.has(domain))
      );
    }

    // Повторные упоминания одного и того же недвусмысленного названия уже
    // достаточно связаны, если совпадает география либо есть общий evidence-domain.
    // Dedupe ниже объединит их детерминированно; web-search здесь не добавляет
    // достаточной ценности, чтобы оправдать отдельный identity-вызов.
    if (normalizedNames.size === 1 && (sameNonEmptyPlace || sharedDomain)) {
      return false;
    }

    return true;
  }

  // Несколько разных доменов при singleton часто означают агрегаторы/посредников
  // или неочевидную юридическую идентичность.
  if (identity.domains.length > 2) return true;

  return false;
}

// Zero-cost identity pass is strictly ROW-LOCAL. A cluster is a search
// batch, NOT a legal entity. Do not copy an INN into a neighbour merely
// because the name/region or a marketplace domain appears to match.
function resolveClusterWithoutWeb(cluster) {
  return cluster.items.map(item => {
    const data = { ...(item?.data || {}) };
    const existing = normalizeInn(data["ИНН"]);
    const ownNoteInn = extractInnFromEvidenceNotes(data);
    const oldEvidence = data.__evidence || {};
    const notes = Array.isArray(oldEvidence.notes) ? [...oldEvidence.notes] : [];
    const conflicts = Array.isArray(oldEvidence.legal_identity_conflicts)
      ? [...oldEvidence.legal_identity_conflicts] : [];
    if (existing && ownNoteInn && existing !== ownNoteInn) {
      conflicts.push({
        status:"manual_review_required",
        reason:"discovery_own_note_inn_disagrees_with_field",
        existing_inn:existing,proposed_inn:ownNoteInn,
        recorded_at_stage:"identity_without_web"
      });
    } else if (!existing && ownNoteInn) {
      data["ИНН"] = ownNoteInn;
      notes.push("Identity без нового web-search: ИНН " + ownNoteInn +
        " извлечён из заметки с собственным названием компании; первичный источник не перепроверен.");
    }
    if (conflicts.length || notes.length !== (oldEvidence.notes || []).length) {
      data.__evidence = {
        ...oldEvidence,
        ...(conflicts.length ? {legal_identity_conflicts:conflicts}:{}),
        notes:[...new Set(notes)]
      };
    }
    return {...item,data};
  });
}

function compactIdentityCluster(cluster) {
  return {
    cluster_id: cluster.cluster_id,
    mentions: cluster.items.map((item) => ({
      candidate_id: item.candidate_id,
      source_step: item.source_step,
      source_sheet: item.source_sheet,
      organization: item?.data?.["Организация"] || "",
      city: item?.data?.["Город/район"] || "",
      segment: item?.data?.["Техника/сегмент"] || "",
      basis: item?.data?.["Основание"] || "",
      evidence: item?.data?.__evidence || {}
    }))
  };
}

// Model groups are hypotheses. A sourced INN may be attached only to the
// candidate whose original legal name actually matches the returned entity.
// Never rewrite a separate firm, branch or holding into that legal person.
function applyIdentityResult(cluster, result, region = "") {
  const byId = new Map(cluster.items.map(item => [item.candidate_id, item]));
  const assigned = new Set();
  const resolved = [];

  for (const entity of Array.isArray(result?.entities) ? result.entities : []) {
    const ids = [...new Set(
      (Array.isArray(entity?.candidate_ids) ? entity.candidate_ids : [])
        .map(String).filter(id => byId.has(id) && !assigned.has(id))
    )];
    if (!ids.length) continue;
    const incomingInn = normalizeInn(entity?.confirmed_inn);
    const legalName = String(entity?.legal_name || "").trim();
    const urls = [...new Set(
      (Array.isArray(entity?.source_urls) ? entity.source_urls : [])
        .map(String).filter(url => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url))
    )];
    const identityNote = String(entity?.note || "").trim();

    for (const id of ids) {
      assigned.add(id);
      const original = byId.get(id);
      const data = { ...(original?.data || {}) };
      const oldName = String(data["Организация"] || "").trim();
      const oldInn = normalizeInn(data["ИНН"]);
      const oldEvidence = data.__evidence || {};
      const notes = Array.isArray(oldEvidence.notes) ? [...oldEvidence.notes] : [];
      const oldUrls = Array.isArray(oldEvidence.source_urls)
        ? [...oldEvidence.source_urls] : [];
      // The same trademark or partly matching company name is NOT legal
      // proof. Keep abbreviations/renames for an OGRN-backed alias pass.
      const nameMatch = Boolean(
        legalNameKey(oldName) &&
        legalNameKey(oldName) === legalNameKey(legalName) &&
        !legalEvidenceConflict(data, {"Организация":legalName,"ИНН":incomingInn})
      );
      const conflictingInn = Boolean(incomingInn && oldInn && incomingInn !== oldInn);
      // Multi-mention answers must corroborate each candidate separately.
      // A model grouping two identical names cannot transfer one firm's
      // INN to an unrelated row lacking its own source.
      const ownSources = new Set(oldUrls.map(url =>
        String(url).toLowerCase().replace(/\/+$/, "")));
      const sourceOverlap = urls.some(url =>
        ownSources.has(String(url).toLowerCase().replace(/\/+$/, "")));
      const independentLink = ids.length === 1 || sourceOverlap ||
        Boolean(oldInn && oldInn === incomingInn);
      const accept = Boolean(incomingInn && urls.length && nameMatch &&
        independentLink && !conflictingInn);

      if (accept) {
        data["ИНН"] = incomingInn;
        // Preserve the discovery name in the CRM. A name variant is recorded
        // as a sourced alias, not silently substituted as a new legal entity.
        if (!oldInn || !oldEvidence.identity_verification) {
          notes.push("Подтверждённый ИНН: " + incomingInn);
        }
        if (identityNote) notes.push(
          (identityRegionMismatchFromNotes(["Identity: " + identityNote])
            ? "[IDENTITY_REGION_MISMATCH] " : "") + "Identity: " + identityNote);
        if (!String(data["Город/район"] || "").trim() &&
            String(entity?.city || "").trim()) {
          data["Город/район"] = String(entity.city).trim();
        }
        data.__evidence = {
          ...oldEvidence,
          source_urls:[...new Set([...oldUrls,...urls])],
          notes:[...new Set(notes)],
          identity_verification:{
            inn:incomingInn,method:"identity_web",
            source_urls:urls,legal_name:legalName
          }
        };
      } else {
        const reasons = [];
        if (!incomingInn) reasons.push("unverified_inn");
        if (!urls.length) reasons.push("no_entity_specific_url");
        if (!nameMatch) reasons.push("legal_name_or_legal_form_mismatch");
        if (!independentLink) reasons.push("cluster_mentions_lack_independent_source_link");
        if (conflictingInn) reasons.push("conflicts_with_existing_inn");
        const rejected = {
          candidate_id:id,reported_legal_name:legalName,proposed_inn:incomingInn,
          source_urls:urls,reason:reasons.join(","),note:identityNote
        };
        const pending = Array.isArray(oldEvidence.unmatched_identity_candidates)
          ? [...oldEvidence.unmatched_identity_candidates] : [];
        pending.push(rejected);
        const conflicts = Array.isArray(oldEvidence.legal_identity_conflicts)
          ? [...oldEvidence.legal_identity_conflicts] : [];
        if (conflictingInn) conflicts.push({
          status:"manual_review_required",reason:"identity_web_inn_conflict",
          existing_inn:oldInn,proposed_inn:incomingInn,
          source_urls:urls,recorded_at_stage:"identity_resolution"
        });
        data.__evidence = {
          ...oldEvidence,
          unmatched_identity_candidates:pending,
          ...(conflicts.length ? {legal_identity_conflicts:conflicts}: {})
        };
        // Do NOT add foreign evidence URLs or replace company name.
      }
      resolved.push({...original,data});
    }
  }
  for (const item of cluster.items) {
    if (!assigned.has(item.candidate_id)) resolved.push(item);
  }
  return resolved;
}

async function resolveCandidateIdentities({
  client,
  candidates,
  region,
  prompt,
  onProgress,
  assertNotCancelled,
  allowWebSearch = true
}) {
  const clusters = buildIdentityClusters(candidates);
  const resolved = [];
  let completed = 0;
  let confirmedInnMentions = 0;
  let failedClusters = 0;
  let skippedWebClusters = 0;
  let searchedWebClusters = 0;

  const directClusters = [];
  const webClusters = [];

  for (const cluster of clusters) {
    const needsIdentityLookup = clusterNeedsIdentityWebSearch(cluster);
    if (allowWebSearch && needsIdentityLookup) webClusters.push(cluster);
    else directClusters.push(cluster);
  }

  console.log("[IDENTITY_SEARCH_PLAN] " + JSON.stringify({
    total_clusters: clusters.length,
    identity_web_clusters: webClusters.length,
    direct_clusters: directClusters.length,
    missing_inn_deferred_to_final: true,
    allow_web_search: allowWebSearch
  }));

  for (const cluster of directClusters) {
    await assertNotCancelled();
    const rows = resolveClusterWithoutWeb(cluster);
    confirmedInnMentions += rows.filter((x) => normalizeInn(x?.data?.["ИНН"])).length;
    resolved.push(...rows);
    completed++;

    if (completed % 25 === 0 || completed === clusters.length) {
      await onProgress({
        completed,
        total: clusters.length,
        confirmedInnMentions,
        failedClusters,
        skippedWebClusters,
        searchedWebClusters
      });
    }
  }

  const identityConcurrency = client?.__webBudget?.kind !== "full" && client?.__webBudget ? 1 : IDENTITY_CONCURRENCY;
  let identityBudgetStopped = false;
  for (let offset = 0; offset < webClusters.length; offset += identityConcurrency) {
    await assertNotCancelled();
    const batch = webClusters.slice(offset, offset + identityConcurrency);
    const settled = await Promise.allSettled(
      batch.map((cluster) =>
        askJson(client, {
          input:
            identityResolutionContract() +
            `\n\nРЕГИОН: ${region}
ВЕРОЯТНЫЙ КЛАСТЕР:
${JSON.stringify(compactIdentityCluster(cluster))}`,
          model: TARGETED_SEARCH_MODEL,
          maxOutputTokens: IDENTITY_MAX_OUTPUT_TOKENS,
          webSearch: true,
          responseSchema: IDENTITY_SCHEMA,
          schemaName: "identity_resolution",
          diagnosticLabel:
            `identity | ${cluster.cluster_id} | ${cluster.items.map((x) => x?.data?.["Организация"] || "").join(" / ")}`,
          maxToolCalls: 2
        })
      )
    );

    for (let i = 0; i < settled.length; i++) {
      const cluster = batch[i];
      const item = settled[i];

      if (item.status === "fulfilled") {
        searchedWebClusters++;
        const rows = applyIdentityResult(cluster, item.value, region);
        confirmedInnMentions += rows.filter((x) => normalizeInn(x?.data?.["ИНН"])).length;
        resolved.push(...rows);
      } else {
        if (isOpenAIBillingStop(item.reason)) throw item.reason;
        if (isWebBudgetStop(item.reason)) {
          identityBudgetStopped = true;
          resolved.push(...cluster.items);
          skippedWebClusters++;
        } else {
          searchedWebClusters++;
          failedClusters++;
          resolved.push(...cluster.items);
        }
      }
      completed++;
    }

    if (identityBudgetStopped) {
      const remainingStart = offset + batch.length;
      const remaining = webClusters.slice(remainingStart);
      for (const cluster of remaining) {
        resolved.push(...cluster.items);
        skippedWebClusters++;
        completed++;
      }
      console.log("[QUALITY_IDENTITY_BUDGET_STOP] " + JSON.stringify({
        searched_web_clusters: searchedWebClusters,
        skipped_after_budget: remaining.length + 1,
        budget: publicWebBudgetState(client.__webBudget)
      }));
    }

    await onProgress({
      completed,
      total: clusters.length,
      confirmedInnMentions,
      failedClusters,
      skippedWebClusters,
      searchedWebClusters
    });
    if (identityBudgetStopped) break;
  }

  const missingAfterIdentity = resolved.filter(
    (item) => !normalizeInn(item?.data?.["ИНН"])
  ).length;
  console.log("[INN_DEFERRED_TO_FINAL] " + JSON.stringify({
    region,
    mentions: resolved.length,
    inn_present: resolved.length - missingAfterIdentity,
    inn_missing: missingAfterIdentity,
    reason: "mandatory INN lookup now runs only after final qualification"
  }));

  console.log("[IDENTITY_WEB_SAVINGS] " + JSON.stringify({
    total_clusters: clusters.length,
    skipped_web_clusters: clusters.length - searchedWebClusters,
    searched_web_clusters: searchedWebClusters,
    skip_share: clusters.length
      ? Number(((clusters.length - searchedWebClusters) / clusters.length).toFixed(4))
      : 0
  }));

  return {
    candidates: resolved,
    clusters: clusters.length,
    confirmedInnMentions,
    failedClusters,
    skippedWebClusters: clusters.length - searchedWebClusters,
    searchedWebClusters
  };
}


function finalInnLookupContract() {
  return `\n\nФИНАЛЬНАЯ ПОВТОРНАЯ ПРОВЕРКА ИНН — верни ТОЛЬКО JSON по заданной схеме.
На входе только компании, уже прошедшие dedupe и финальную A/B/C qualification.
Для КАЖДОГО id обязательно заново проверь ИНН 10 или 12 цифр, даже если existing_inn уже заполнен.
Ищи только ИНН и юридическую идентичность, необходимую для его проверки. НЕ делай дополнительных web_search ради телефона, директора, email, выручки, холдинга и прочих полей.
Если эти сведения УЖЕ непосредственно видны в источнике, открытом для проверки ИНН, запиши их в observed_facts; иначе верни [].
Каждый observed_fact: field, value, source_url (ОБЯЗАТЕЛЬНО один из source_urls ответа), evidence_excerpt (дословная выдержка с ЭТИМ ИНН и данным значением).
Не приписывай сведения холдинга дочернему юрлицу, не переноси телефоны подрядчика, не угадывай и не интерпретируй единицы выручки; выручка строго целое число рублей.
Сначала используй точное название + город/регион + existing_inn; при необходимости используй один дополнительный сильный идентификатор из переданных evidence: домен, адрес, закупку, судебный/официальный документ. Если переданы retry_urls, при повторной проверке используй новые источники вместо повторения прежнего безрезультатного запроса.
Если ИНН надёжно не подтверждается — confirmed_inn оставь пустым. Не угадывай. Если надёжно подтверждён другой ИНН того же юрлица, верни подтверждённый корректный ИНН.
source_urls — максимум 2 наиболее сильных URL. note — одно короткое предложение.
legal_status: active/liquidated/ceased/unknown; при отсутствии однозначного источника unknown.
Для liquidated/ceased укажи legal_status_ogrn, legal_status_source_url (официальная ФНС) и legal_status_evidence (точная выдержка с ИНН и прекращением деятельности). Если первичный источник недоступен, статус unknown.
Каждый входной id должен встретиться ровно один раз.`;
}

function compactFinalInnTarget(row) {
  const evidence = row?.__evidence || {};
  return {
    id: checkpointRowId(row),
    organization: String(row?.["Организация"] || "").slice(0, 180),
    city: String(row?.["Город/район"] || "").slice(0, 120),
    existing_inn: normalizeInn(row?.["ИНН"]),
    evidence_urls: (Array.isArray(evidence.source_urls) ? evidence.source_urls : [])
      .map(String).filter(Boolean).slice(0, 3),
    // Newly discovered legal-identity hints must not disappear behind the
    // first three older discovery URLs on an already budgeted retry.
    retry_urls: (Array.isArray(evidence.final_inn_retry_urls)?evidence.final_inn_retry_urls:[])
      .filter(url=>/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(String(url))).slice(0,3),
    legal_ogrns: identityOgrns(row).slice(0, 2),
    evidence_notes: (Array.isArray(evidence.notes) ? evidence.notes : [])
      .map(String).filter(Boolean)
      .filter((note) => /адрес|огрн|суд|закуп|договор|официал|сайт|домен|реестр|инн/i.test(note))
      .slice(0, 2)
      .map((note) => note.slice(0, 350))
  };
}

// A late no-result is NOT a revocation of an earlier valid INN.
// A new, different INN is a legal-identity conflict, never an implicit rename.
function applyFinalInnItems(rowsById, result) {
  let recovered = 0;
  for (const item of Array.isArray(result?.items) ? result.items : []) {
    const row = rowsById.get(String(item?.id || ""));
    if (!row) continue;
    const previousRaw = String(row["ИНН"] || "").trim();
    const previousInn = normalizeInn(previousRaw);
    const proposedInn = normalizeInn(item?.confirmed_inn);
    const newSources = [...new Set(
      (Array.isArray(item?.source_urls) ? item.source_urls : [])
        .map(String).filter(url => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url))
    )];
    // A checksum is a syntactic check, not legal identity evidence.
    const confirmedInn = proposedInn && newSources.length ? proposedInn : "";
    const conflict = Boolean(previousInn && confirmedInn && previousInn !== confirmedInn);
    const existing = row.__evidence || {};
    const notes = [...(Array.isArray(existing.notes) ? existing.notes : [])];
    const conflicts = Array.isArray(existing.legal_identity_conflicts)
      ? [...existing.legal_identity_conflicts] : [];

    if (conflict) {
      conflicts.push({
        status: "manual_review_required",
        reason: "final_inn_lookup_disagrees_with_existing_inn",
        existing_inn: previousInn, proposed_inn: confirmedInn,
        source_urls: newSources,
        recorded_at_stage: "final_inn"
      });
      notes.push("Final INN conflict: ранее " + previousInn + ", новый источник " +
        confirmedInn + "; требуется проверка, старый ИНН сохранён.");
    } else if (confirmedInn) {
      if (!previousInn && previousRaw) {
        notes.push('Final INN: прежнее неподтверждённое значение "' +
          previousRaw + '" заменено после проверки источника.');
      }
      row["ИНН"] = confirmedInn;
      if (!previousInn) recovered++;
      notes.push("Подтверждённый ИНН: " + confirmedInn);
    } else if (proposedInn && !newSources.length) {
      notes.push("Final INN: кандидат " + proposedInn +
        " не принят: отсутствует URL подтверждения.");
    } else if (previousInn) {
      notes.push("Final INN: повторный поиск не подтвердил новый ИНН; ранее найденный " +
        previousInn + " сохранён без изменения.");
    }

    const legalStatus = !conflict && confirmedInn
      ? statusProofFromFinalInn(item, confirmedInn) : null;
    const sourceUrls = [
      ...(Array.isArray(existing.source_urls) ? existing.source_urls : []),
      ...newSources
    ].map(String).filter(Boolean);
    const oldSourceSet = new Set((Array.isArray(existing.source_urls)
      ? existing.source_urls : []).map(String));
    const newlyDiscoveredUrls = newSources.filter(url => !oldSourceSet.has(url));
    const note = String(item?.note || "").trim();
    if (note) notes.push("Final INN search: " + note);
    row.__evidence = {
      ...existing,
      ...(legalStatus ? { legal_status_verification: legalStatus } : {}),
      ...(confirmedInn && !conflict
        ? { identity_verification: {
            inn: confirmedInn, method: "final_inn_web", source_urls: newSources
          } }
        : {}),
      ...(conflicts.length ? { legal_identity_conflicts: conflicts } : {}),
      source_urls: [...new Set(sourceUrls)],
      ...(!confirmedInn && newlyDiscoveredUrls.length ? {
        final_inn_retry_urls: [...new Set([
          ...(Array.isArray(existing.final_inn_retry_urls) ?
            existing.final_inn_retry_urls : []),
          ...newlyDiscoveredUrls
        ])]
      } : {}),
      notes: [...new Set(notes)]
    };
    if (!conflict && confirmedInn) {
      const reused = reuseIdentityObservedFacts(row, item);
      if (reused.length) console.log("[FINAL_INN_REUSED_SOURCE_FACTS] " + JSON.stringify({
        canonical_id: checkpointRowId(row), inn: confirmedInn,
        fields: reused.map((fact) => fact.field)
      }));
    }
  }
  return recovered;
}

function isFinalInnOutputExhausted(error) {
  return !error?.status && /^OpenAI response status: incomplete; reason: max_output_tokens$/i.test(
    String(error?.message || error || "")
  );
}

function mergeFinalInnLookupParts(...parts) {
  return {
    items: parts.flatMap(part => part?.items || []),
    tokenDeferredIds: [...new Set(parts.flatMap(part => part?.tokenDeferredIds || []))]
  };
}

async function lookupFinalInnBatch({
  client,
  rows,
  region,
  assertNotCancelled,
  label,
  ask = askJson,
  maxOutputTokens = FINAL_INN_MAX_OUTPUT_TOKENS,
  retryOutputTokens = Math.min(OPENAI_MAX_OUTPUT_TOKENS, Math.max(5000, maxOutputTokens)),
  singleRetry = false
}) {
  await assertNotCancelled();
  const targets = rows.map(compactFinalInnTarget);
  const part = (subset, suffix, retry = false) => lookupFinalInnBatch({
    client, rows: subset, region, assertNotCancelled, label: label + suffix,
    ask, maxOutputTokens, retryOutputTokens, singleRetry: retry
  });
  const split = async subset => {
    const middle = Math.ceil(subset.length / 2);
    const left = await part(subset.slice(0, middle), ".1");
    const right = await part(subset.slice(middle), ".2");
    return mergeFinalInnLookupParts(left, right);
  };
  try {
    const result = await ask(client, {
      input:
        finalInnLookupContract() +
        (singleRetry ? "\nТЕХНИЧЕСКИЙ ПОВТОР ОДНОЙ КОМПАНИИ: сначала ИНН, точная юридическая идентичность и статус. Компактный JSON, observed_facts максимум два наиболее полезных прямо подтверждённых факта, приоритет телефону. Не сокращай обязательные доказательства ИНН или прекращения деятельности. Не угадывай." : "") +
        `\n\nРЕГИОН: ${region}
КОМПАНИИ:
${JSON.stringify(targets)}`,
      model: TARGETED_SEARCH_MODEL,
      maxOutputTokens: singleRetry ? retryOutputTokens : maxOutputTokens,
      webSearch: true,
      responseSchema: FINAL_INN_SCHEMA,
      schemaName: "final_inn_lookup",
      diagnosticLabel: `final inn | ${label} | size ${rows.length}`,
      maxToolCalls: singleRetry ? 1 : 2,
      allowJsonRepair: false
    });

    const expected = new Set(rows.map(checkpointRowId));
    const items = (Array.isArray(result?.items) ? result.items : [])
      .filter(item => expected.has(String(item?.id || "")));
    const returned = new Set(items.map(item => String(item.id)));
    const omittedRows = rows.filter((row) => !returned.has(checkpointRowId(row)));
    if (!omittedRows.length) return {items, tokenDeferredIds: []};

    console.log("[FINAL_INN_RESPONSE_GAP] " + JSON.stringify({
      label,
      requested: rows.length,
      returned: returned.size,
      omitted: omittedRows.map((row) => checkpointRowId(row))
    }));

    if (rows.length <= 1) {
      return {
        items: [
          ...items,
          {
            id: checkpointRowId(rows[0]),
            confirmed_inn: "",
            source_urls: [],
            note: "ИНН не подтверждён: ответ поиска не содержал результата по этой компании."
          }
        ]
      };
    }

    // Entirely omitted batches must shrink rather than recurse at the same size.
    const recovered = omittedRows.length === rows.length
      ? await split(omittedRows)
      : await part(omittedRows, ".gap");
    return mergeFinalInnLookupParts({items}, recovered);
  } catch (error) {
    if (isOpenAIBillingStop(error) || !isFinalInnOutputExhausted(error)) throw error;
    if (rows.length > 1) return split(rows);
    await assertNotCancelled();
    if (!singleRetry) {
      console.warn("[FINAL_INN_TOKEN_RETRY] " + JSON.stringify({
        label, id: checkpointRowId(rows[0]), max_output_tokens: retryOutputTokens
      }));
      return part(rows, ".token_retry", true);
    }
    const id = checkpointRowId(rows[0]);
    console.warn("[FINAL_INN_TOKEN_DEFERRED] " + JSON.stringify({
      label, id, reason: "max_output_tokens", max_output_tokens: retryOutputTokens
    }));
    // An incomplete answer is not a completed identity check or a not-found.
    return {items: [], tokenDeferredIds: [id]};
  }
}

function recordFinalInnTechnicalDeferrals(ledger, rows, result, pass) {
  const requested = new Map(rows.map(row => [checkpointRowId(row), row]));
  const deferred = new Set();
  for (const raw of result?.tokenDeferredIds || []) {
    const id = String(raw);
    const row = requested.get(id);
    if (!row || !id) continue;
    deferred.add(id);
    ledger.set(pass + ":" + id, {
      id, pass, reason: "max_output_tokens",
      organization: String(row["Организация"] || ""),
      city: String(row["Город/район"] || "")
    });
  }
  return deferred;
}

async function withFinalInnCheckpointFlush(run, flush) {
  // Concurrent workers drain before failure propagates. Save their committed
  // successes and actual paid usage even when a later request fails.
  try { return await run(); }
  finally { await flush(); }
}

// A second identical paid search without any newly obtained source usually
// repeats the first miss. Retain breadth in the first pass; retry only when
// the first pass produced another evidence URL, unless explicitly opted in.
function shouldRetryFinalInn(row, allowRedundant = FINAL_INN_REDUNDANT_RETRY) {
  if (normalizeInn(row?.["ИНН"])) return false;
  const hints = row?.__evidence?.final_inn_retry_urls;
  return Boolean(allowRedundant ||
    (Array.isArray(hints) && hints.some(url =>
      /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(String(url)))));
}

async function resolveFinalMissingInns({
  client,
  finalResult,
  region,
  assertNotCancelled,
  completedIds = new Set(),
  technicalDeferred = new Map(),
  onBatch = async () => {},
  lookupBatch = lookupFinalInnBatch,
  previousStats = {},
  shouldPause=()=>false,onPause=async()=>{}
}) {
  const companies = [
    ...(finalResult?.direct_buyers || []),
    ...(finalResult?.intermediaries || []),
    ...(finalResult?.leasing || [])
  ];
  const rowsById = new Map(
    companies.map((row) => [checkpointRowId(row), row]).filter(([id]) => id)
  );

  let evidenceVerified = 0;
  for (const row of companies) {
    const id = checkpointRowId(row);
    if (!id || completedIds.has(id) || technicalDeferred.has("primary:" + id)) continue;
    if (verifiedInnFromEvidence(row, normalizeInn)) {
      completedIds.add(id);
      evidenceVerified++;
    }
  }
  console.log("[FINAL_INN_EVIDENCE_RECHECK] " + JSON.stringify({ evidence_verified: evidenceVerified }));

  const pending = companies.filter((row) => {
    const id = checkpointRowId(row);
    return id && !completedIds.has(id) && !technicalDeferred.has("primary:" + id);
  }).sort((a,b)=>Number(!normalizeInn(b?.["ИНН"]))-Number(!normalizeInn(a?.["ИНН"]))||
    contactResearchPriority(b)-contactResearchPriority(a));
  const batches = [];
  for (let offset = 0; offset < pending.length; offset += FINAL_INN_BATCH_SIZE) {
    batches.push(pending.slice(offset, offset + FINAL_INN_BATCH_SIZE));
  }

  // Counters in a checkpoint describe the ENTIRE study, not just this
  // process. A resume that skips 680 already paid searches must not replace
  // their "found" and "retry" metrics with zero.
  let attempted = Math.max(0, Number(previousStats.attempted || 0));
  let recovered = Math.max(0, Number(previousStats.recovered || 0));
  let retried = Math.max(0, Number(previousStats.retried || 0));
  let retryBudgetDeferred = 0;
  let retryBudgetDeferredIds = [];
  let completedBatches = 0;
  const concurrency = client?.__webBudget?.kind !== "full" && client?.__webBudget ? 1 : FINAL_INN_CONCURRENCY;

  console.log("[FINAL_INN_PLAN] " + JSON.stringify({
    region,
    final_companies: companies.length,
    already_completed: completedIds.size,
    companies_to_recheck: pending.length,
    batch_size: FINAL_INN_BATCH_SIZE,
    concurrency,
    batches: batches.length
  }));

  // Stage10's PRIMARY INN search is also bounded by the independent
  // identity budget (600 calls by default). Reaching that phase cap is NOT a
  // fatal research error: the discovery dataset and confirmed INNs survive,
  // and contacts/Saby/priority have their own budgets. Never raise that cap,
  // reset its checkpoint counters or invent INNs for the skipped companies.
  //
  // Keep the existing bounded workers; unlike Promise.all rejecting early,
  // catching this ONE expected condition inside every worker waits for all
  // already-reserved calls to settle before persisting final progress.
  let primaryIdentityBudgetStop = null;
  await mapWithConcurrency(batches, concurrency, async (batch, batchIndex) => {
    if (primaryIdentityBudgetStop) return;
    await assertNotCancelled();
    let result;
    try {
      result = await lookupBatch({
        client,
        rows: batch,
        region,
        assertNotCancelled,
        label: `${batchIndex + 1}/${batches.length}`
      });
    } catch (error) {
      // Global web, dollar and unrelated phase limits still fail closed.
      // Billing failures, cancellation and unexpected API errors must not
      // become a misleading "completed" identity check.
      if (!isWebBudgetStop(error) || error.scope !== "identity") throw error;
      primaryIdentityBudgetStop ||= error;
      return;
    }
    attempted += batch.length;
    const deferred = recordFinalInnTechnicalDeferrals(technicalDeferred, batch, result, "primary");
    recovered += applyFinalInnItems(rowsById, result);

    for (const row of batch) {
      const id = checkpointRowId(row);
      if (id && !deferred.has(id)) completedIds.add(id);
    }

    completedBatches++;
    const missingProcessed = companies.filter(
      (row) => completedIds.has(checkpointRowId(row)) && !normalizeInn(row?.["ИНН"])
    ).length;
    console.log("[FINAL_INN_BATCH] " + JSON.stringify({
      completed_batches: completedBatches,
      total_batches: batches.length,
      completed_companies: completedIds.size,
      total_companies: companies.length,
      recovered,
      still_missing_in_processed: missingProcessed
    }));
    await onBatch({
      completedIds,
      attempted,
      recovered,
      retried,
      pendingTotal: pending.length
    });
  },shouldPause);
  if(shouldPause()){
    await onPause({completedIds,attempted,recovered,retried,pendingTotal:pending.length});
    throw Error("MEMORY_PAUSE_NOT_COMMITTED");
  }

  const primaryBudgetDeferredIds = primaryIdentityBudgetStop
    ? [...new Set(pending
      .filter((row) => !completedIds.has(checkpointRowId(row)) &&
        !technicalDeferred.has("primary:" + checkpointRowId(row)))
      .map(checkpointRowId).filter(Boolean))]
    : [];
  const primaryBudgetDeferred = primaryBudgetDeferredIds.length;
  if (primaryBudgetDeferred) {
    console.warn("[FINAL_INN_PRIMARY_DEFERRED_BUDGET] " + JSON.stringify({
      reason: "identity_phase_budget",
      scope: primaryIdentityBudgetStop.scope,
      deferred_rows: primaryBudgetDeferred,
      completed_first_pass: completedIds.size,
      recovered,
      web_budget: publicWebBudgetState(client?.__webBudget),
      next: "continue_with_existing_evidence_no_fabricated_inn"
    }));
    // Force a durable checkpoint even if no successful primary lookup was
    // performed in this resume. Deferred IDs are NOT completed IDs.
    await onBatch({
      completedIds, attempted, recovered, retried,
      pendingTotal: pending.length,
      primaryBudgetDeferred, primaryBudgetDeferredIds
    });
  }

  const remainingMissing = companies.filter(row => !normalizeInn(row?.["ИНН"]));
  // Optional retries are only valid AFTER that row's PRIMARY lookup. A
  // deferred primary must never be silently relabelled as a retry or billed.
  const retryRows = remainingMissing.filter(row =>
    completedIds.has(checkpointRowId(row)) &&
    !completedIds.has("retry:" + checkpointRowId(row)) &&
    !technicalDeferred.has("retry:" + checkpointRowId(row)) &&
    shouldRetryFinalInn(row)).sort((a,b)=>contactResearchPriority(b)-contactResearchPriority(a));
  if (retryRows.length && primaryIdentityBudgetStop) {
    retryBudgetDeferred = retryRows.length;
    retryBudgetDeferredIds = retryRows.map(checkpointRowId).filter(Boolean);
    console.log("[FINAL_INN_RETRY_SKIPPED_PHASE_BUDGET] " + JSON.stringify({
      deferred_rows: retryBudgetDeferred,
      reason: "identity_phase_budget"
    }));
  } else if (retryRows.length) {
    const retryBatches = [];
    for (let offset = 0; offset < retryRows.length; offset += FINAL_INN_BATCH_SIZE) {
      retryBatches.push(retryRows.slice(offset, offset + FINAL_INN_BATCH_SIZE));
    }
    console.log("[FINAL_INN_RETRY_PLAN] " + JSON.stringify({
      missing_after_first_pass: remainingMissing.length,
      retry_candidates_with_new_source: retryRows.length,
      skipped_repeated_search_without_new_source:
        remainingMissing.length - retryRows.length,
      allow_redundant_retry: FINAL_INN_REDUNDANT_RETRY,
      batches: retryBatches.length,
      concurrency
    }));

    // These searches are OPTIONAL, and can be repeated only when the first
    // pass yielded a new credible source. Exhausting their per-phase web
    // budget must not discard 680/680 already completed primary INN checks,
    // nor prevent contacts/Saby/priority (independent budgets) from running.
    // Run optional retries sequentially so no other retry is left in flight
    // after the budget rejects a new request.
    for (const [batchIndex, batch] of retryBatches.entries()) {
      await assertNotCancelled();
      let result;
      try {
        result = await lookupBatch({
          client,
          rows: batch,
          region,
          assertNotCancelled,
          label: `retry-${batchIndex + 1}/${retryBatches.length}`
        });
      } catch (error) {
        if (!isWebBudgetStop(error)) throw error;
        const remaining = retryBatches.slice(batchIndex).flat();
        retryBudgetDeferred = remaining.length;
        retryBudgetDeferredIds = remaining.map(checkpointRowId).filter(Boolean);
        console.warn("[FINAL_INN_RETRY_DEFERRED_BUDGET] " + JSON.stringify({
          reason: error.scope || "web_budget_stop",
          error: error.message,
          deferred_rows: retryBudgetDeferred,
          completed_first_pass: completedIds.size,
          retried,
          web_budget: publicWebBudgetState(client?.__webBudget)
        }));
        break;
      }
      retried += batch.length;
      const deferred = recordFinalInnTechnicalDeferrals(technicalDeferred, batch, result, "retry");
      recovered += applyFinalInnItems(rowsById, result);
      for (const row of batch) if (!deferred.has(checkpointRowId(row)))
        completedIds.add(`retry:${checkpointRowId(row)}`);
      await onBatch({
        completedIds,
        attempted,
        recovered,
        retried,
        pendingTotal: pending.length
      });
      if(shouldPause()){
        await onPause({completedIds,attempted,recovered,retried,pendingTotal:pending.length});
        throw Error("MEMORY_PAUSE_NOT_COMMITTED");
      }
    }
  }

  for (const row of companies) mergeResearchComment(row);
  const finalMissing = companies.filter((row) => !normalizeInn(row?.["ИНН"])).length;
  console.log("[FINAL_INN_SUMMARY] " + JSON.stringify({
    region,
    final_companies: companies.length,
    attempted,
    retried,
    primary_budget_deferred: primaryBudgetDeferred,
    retry_budget_deferred: retryBudgetDeferred,
    token_deferred: technicalDeferred.size,
    recovered,
    inn_present: companies.length - finalMissing,
    inn_missing: finalMissing
  }));

  return {
    completedIds, attempted, retried, recovered, missing: finalMissing,
    technicalDeferred: [...technicalDeferred.values()],
    primaryBudgetDeferred, primaryBudgetDeferredIds,
    retryBudgetDeferred, retryBudgetDeferredIds
  };
}

function duplicateInnConflictGroups(finalResult) {
  const groups = new Map();
  for (const row of allResearchRows(finalResult)) {
    const inn = normalizeInn(row?.["ИНН"]);
    if (!inn) continue;
    if (!groups.has(inn)) groups.set(inn, []);
    groups.get(inn).push(row);
  }
  return [...groups.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([inn, rows]) => ({ inn, rows }));
}

// Legacy name retained for API compatibility. Do not blank every claimant:
// keep a uniquely sourced legal person active; quarantine unresolved claimants
// with their disputed INNs and original source material intact.
function clearUnresolvedInnConflicts(finalResult) {
  const groups = duplicateInnConflictGroups(finalResult);
  let quarantinedRows = 0;
  let preservedVerifiedRows = 0;
  const quarantine = new Set();

  for (const group of groups) {
    const organizations = [...new Set(group.rows.map(row =>
      String(row["Организация"] || "").trim()).filter(Boolean))];
    const competingOgrns = [...new Set(group.rows.flatMap(row => identityOgrns(row)))];
    const proved = group.rows.filter(row =>
      verifiedInnFromEvidence(row, normalizeInn) === group.inn);
    // Multiple verified-looking claimants may still have sources belonging
    // to different parties. Do not automatically choose a winner.
    const retained = proved.length === 1 ? proved[0] : null;

    for (const row of group.rows) {
      if (row === retained) {
        preservedVerifiedRows++;
        continue;
      }
      const evidence = row.__evidence || {};
      const conflicts = Array.isArray(evidence.legal_identity_conflicts)
        ? [...evidence.legal_identity_conflicts] : [];
      row.__evidence = {
        ...evidence,
        legal_identity_conflicts: [
          ...conflicts,
          {
            contested_inn: group.inn,
            status: "manual_review_required",
            conflicting_organizations: organizations,
            competing_ogrns: competingOgrns,
            own_ogrns: identityOgrns(row),
            retained_verified_id: retained ? checkpointRowId(retained) : "",
            recorded_at_stage: "final_inn_conflict"
          }
        ],
        notes: [...new Set([
          ...(Array.isArray(evidence.notes) ? evidence.notes : []),
          "Final INN conflict: ИНН " + group.inn +
            " оставлен как СПОРНЫЙ; компания направлена в REVIEW, не подтверждена для продаж."
        ])]
      };
      row.__grade_before_conflict = row.__final_grade || "";
      row.__final_grade = "";
      row.__a_evidence = "";
      row.__a_rule = "";
      row.__decision = "manual_review";
      row.__decision_reason = "Конфликт юридической идентификации по ИНН " +
        group.inn + "; исходный реквизит сохранён для сверки с ЕГРЮЛ.";
      row.__qualification_origin_sheet ||= ["direct_buyers","intermediaries","leasing"]
        .find(sheet => finalResult[sheet]?.includes(row)) || "";
      quarantine.add(row);
      quarantinedRows++;
    }
  }

  if (quarantine.size) {
    for (const sheet of ["direct_buyers","intermediaries","leasing"]) {
      finalResult[sheet] = (finalResult[sheet] || [])
        .filter(row => !quarantine.has(row));
    }
    finalResult.qualification_review ||= [];
    finalResult.qualification_review.push(...quarantine);
  }
  console.log("[POST_INN_CONFLICT_QUARANTINE] " + JSON.stringify({
    groups: groups.length, quarantined_rows: quarantinedRows,
    retained_verified_rows: preservedVerifiedRows,
    inn_fields_cleared: 0
  }));
  return { groups: groups.length, clearedRows: 0,
    quarantinedRows, preservedVerifiedRows };
}

function deterministicRequalification(records) {
  const decisions = new Map();
  for (const record of records) {
    const decision = deterministicQualificationDecision(record);
    decisions.set(record.id, {
      decision: decision.decision,
      grade: decision.grade,
      reason: decision.reason,
      aEvidence: decision.aEvidence || "",
      aRule: decision.aRule || ""
    });
  }
  return applyFinalQualification(records, decisions);
}

function postInnDedupe(finalResult, region, diagnostics = null) {
  const records = deterministicGlobalDedupe(
    makeQaRecords(finalResult),
    diagnostics,
    region
  );
  const qualified = deterministicRequalification(records);
  qualified.result.qualification_review = mergedQualificationReviews(
    Array.isArray(finalResult?.qualification_review) ? finalResult.qualification_review : [],
    qualified.result.qualification_review
  );
  qualified.result.qualification_excluded = [
    ...(Array.isArray(finalResult?.qualification_excluded) ? finalResult.qualification_excluded : []),
    ...(Array.isArray(qualified.result.qualification_excluded)
      ? qualified.result.qualification_excluded : [])
  ];
  return { records, qualified };
}

function enforceFinalInnRequirement(finalResult) {
  const missing = [];
  for (const sheet of ["direct_buyers", "intermediaries", "leasing"]) {
    for (const row of finalResult?.[sheet] || []) {
      if (!normalizeInn(row?.["ИНН"])) {
        missing.push({
          sheet,
          id: checkpointRowId(row),
          organization: String(row?.["Организация"] || ""),
          city: String(row?.["Город/район"] || "")
        });
      }
    }
  }
  console.log("[FINAL_INN_ENFORCEMENT] " + JSON.stringify({
    kept_without_confirmed_inn: missing.length,
    companies: missing
  }));
  // По синхронизированным инструкциям отсутствие подтверждённого ИНН
  // не является причиной удалять релевантную компанию.
  return [];
}
export function canonicalizeCandidates(candidates, region = "") {
  const parent = candidates.map((_, i) => i);
  const rank = candidates.map(() => 0);

  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const union = (a, b) => {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) [ra, rb] = [rb, ra];
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra]++;
  };

  const innOwners = new Map();
  const ownerMembers = new Map();

  for (let i = 0; i < candidates.length; i++) {
    const row = candidates[i]?.data || {};
    const inn = normalizeInn(row["ИНН"]);
    if (inn) {
      const owners = innOwners.get(inn) || [];
      const name = String(row["Организация"] || "").trim();
      let compatibleOwner = null;

      for (const ownerIndex of owners) {
        // Require compatibility with EVERY member, including explicit
        // numbered-name discriminators and legal evidence conflicts. An
        // unnumbered representative may not bridge two distinct companies.
        if ((ownerMembers.get(ownerIndex)||[ownerIndex]).every(member=>{
          const ownerRow=candidates[member]?.data||{};
          return organizationNamesCompatible(name,ownerRow["Организация"],region)&&
            !legalEvidenceConflict(row,ownerRow);
        })) {
          compatibleOwner = ownerIndex;
          break;
        }
      }

      if (compatibleOwner !== null) {
        union(i, compatibleOwner);
        ownerMembers.get(compatibleOwner).push(i);
      } else {
        if (owners.length) {
          console.log("[CANONICAL_INN_CONFLICT] " + JSON.stringify({
            inn,
            organization: name,
            existing_organizations: owners.map((ownerIndex) =>
              String(candidates[ownerIndex]?.data?.["Организация"] || "").trim()
            )
          }));
        }
        owners.push(i);
        ownerMembers.set(i,[i]);
        innOwners.set(inn, owners);
      }
    }

    // Без подтвержденного ИНН строки не объединяем программно только по названию/городу.
    // Одинаковый ИНН тоже не схлопывает явно несовместимые названия на этом раннем слое.
  }

  const groups = new Map();
  for (let i = 0; i < candidates.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(candidates[i]);
  }

  return [...groups.values()].map((evidence, index) => ({
    canonical_id: `k${String(index + 1).padStart(6, "0")}`,
    candidate_ids: evidence.map((x) => x.candidate_id),
    source_steps: [...new Set(evidence.map((x) => x.source_step))],
    source_sheets: [...new Set(evidence.map((x) => x.source_sheet))],
    evidence
  }));
}

function mergedEvidenceFromCanonical(canonical) {
  const sourceUrls = [];
  const notes = [];
  const facts = [];
  let identityVerification = null;
  for (const evidenceItem of canonical?.evidence || []) {
    const ev = evidenceItem?.data?.__evidence || {};
    for (const fact of Array.isArray(ev.facts) ? ev.facts : []) facts.push(fact);
    if (!identityVerification && ev.identity_verification?.inn) identityVerification = ev.identity_verification;
    for (const url of Array.isArray(ev.source_urls) ? ev.source_urls : []) {
      if (url) sourceUrls.push(String(url));
    }
    for (const note of Array.isArray(ev.notes) ? ev.notes : []) {
      if (note) notes.push(String(note));
    }
  }
  return {
    source_urls: [...new Set(sourceUrls)],
    notes: [...new Set(notes)],
    facts: distinctSourceFacts({ __evidence: { facts } }),
    ...(identityVerification ? { identity_verification: identityVerification } : {})
  };
}

function preferredSheetForCanonical(canonical) {
  const sourceSheets = new Set(
    (Array.isArray(canonical?.source_sheets) ? canonical.source_sheets : [])
      .map((value) => String(value || ""))
  );
  const evidenceRows = canonical?.evidence?.map((item) => item?.data || {}) || [];
  const text = evidenceRows
    .flatMap((row) => [
      row?.["Организация"],
      row?.["Техника/сегмент"],
      row?.["Основание"],
      ...(Array.isArray(row?.__evidence?.notes) ? row.__evidence.notes : [])
    ])
    .map((value) => String(value || "").toLowerCase().replace(/ё/g, "е"))
    .join("\n");

  const lessee =
    /лизингополучател|получател.{0,20}лизинг|предмет.{0,30}лизинг.{0,80}(эксплуат|использ|парк)|эксплуат.{0,80}лизинг/.test(text);
  const financier =
    /лизингодател|лизингов.{0,25}(компан|организац|финанс|услуг)|финанс.{0,25}лизинг|предоставл.{0,30}лизинг/.test(text);
  const intermediary =
    /(дилер|сервис|ремонт|шиномонтаж|телематик|гидравлик|запчаст|торгов.{0,20}(дом|центр)|продаж.{0,30}(прицеп|полуприцеп))/.test(text);
  const directOperation =
    /(перевозчик|грузоперевоз|собственн.{0,30}парк|эксплуат.{0,50}(тягач|прицеп|полуприцеп|самосвал)|производств|добыч|выращив|элеватор|карьер|лесозаготов|деревообработ|отход|металлолом|зерн|щеб|песок|пгс)/.test(text);

  if (financier && !lessee) return "leasing";
  if (
    sourceSheets.has("Прямые покупатели") ||
    sourceSheets.has("direct_buyers") ||
    lessee ||
    (directOperation && !intermediary)
  ) {
    return "direct_buyers";
  }
  if (
    sourceSheets.has("Посредники") ||
    sourceSheets.has("intermediaries") ||
    intermediary
  ) {
    return "intermediaries";
  }
  if (sourceSheets.has("Лизинг") || sourceSheets.has("leasing")) return "leasing";
  return "direct_buyers";
}

function baselineRowFromCanonical(canonical) {
  const row = {};
  const evidenceRows = canonical?.evidence?.map((x) => x.data || {}) || [];

  for (const col of COLS) {
    const values = [...new Set(
      evidenceRows
        .map((item) => String(item?.[col] ?? "").trim())
        .filter(Boolean)
    )];

    if (col === "Телефон" || col === "Электронная почта")
      row[col] = col === "Телефон" ? values.join("; ") : formatEmailCell(...values);
    else if (col === "Основание" || col === "Техника/сегмент") row[col] = values.join(" | ");
    else row[col] = values[0] || "";
  }

  row.__evidence = mergedEvidenceFromCanonical(canonical);
  row.__canonical_id = canonical.canonical_id;
  row.__decision = "review";
  row.__decision_reason = "Восстановлено из исходных свидетельств: пакетный ответ пропустил canonical-компанию.";
  row.__comment = [
    "Сайт/источник: не подтверждено",
    `ИНН: ${row["ИНН"] || "не подтверждено"}`,
    "Деятельность: требуется финальная проверка",
    `Холдинг/УК/группа: ${row["Управляющая компания"] || "не подтверждено"}`,
    `Email: ${companyEmailCell(row)||"не найден"}`
  ].join("\n");
  return row;
}

function ensureBatchCoverage(batch, batchResult) {
  const output = {
    direct_buyers: [],
    intermediaries: [],
    leasing: []
  };
  const seen = new Set();
  const byCanonicalId = new Map(batch.map((item) => [item.canonical_id, item]));

  for (const sheet of ["direct_buyers", "intermediaries", "leasing"]) {
    for (const row of batchResult?.[sheet] || []) {
      const id = String(row?.__canonical_id || "");
      if (!id || !byCanonicalId.has(id) || seen.has(id)) continue;
      seen.add(id);
      const canonical = byCanonicalId.get(id);
      output[sheet].push({
        ...row,
        __evidence: mergedEvidenceFromCanonical(canonical)
      });
    }
  }

  for (const canonical of batch) {
    if (seen.has(canonical.canonical_id)) continue;

    const fallback = baselineRowFromCanonical(canonical);
    const preferred = preferredSheetForCanonical(canonical);
    output[preferred].push(fallback);
  }

  return output;
}

export function applyFinalBatchDelta(batch, delta) {
  const byId = new Map((delta?.items || []).map((item) => [String(item?.canonical_id || ""), item]));
  const output = { direct_buyers: [], intermediaries: [], leasing: [] };
  const allowedFields = new Set([...COLS, "__comment"]);

  for (const canonical of batch) {
    const item = byId.get(String(canonical.canonical_id || "")) || null;
    const row = baselineRowFromCanonical(canonical);
    if (item) {
      for (const change of Array.isArray(item.changes) ? item.changes : []) {
        const field = String(change?.field || "");
        if (!allowedFields.has(field)) continue;
        if (field === "Электронная почта") {
          // Never erase an evidence-backed discovery address when the model
          // returns an empty normalisation delta.
          mergeCompanyEmail(row,change?.value);
        } else row[field] = String(change?.value ?? "");
      }
      row.__decision = item.decision === "keep" ? "keep" : "review";
      row.__decision_reason = String(item.decision_reason || "");
    }
    row.__evidence = mergedEvidenceFromCanonical(canonical);
    const requestedSheet = String(item?.sheet || "");
    const preferred = ["direct_buyers", "intermediaries", "leasing"].includes(requestedSheet)
      ? requestedSheet
      : preferredSheetForCanonical(canonical);
    output[preferred].push(row);
  }
  return output;
}

function isMaxOutputTokensError(error) {
  return /max_output_tokens|incomplete; reason: max_output_tokens/i.test(
    String(error?.message || error || "")
  );
}

async function processFinalBatchResilient({
  client,
  prompt,
  region,
  batch,
  assertNotCancelled,
  label,
  depth = 0
}) {
  await assertNotCancelled();
  try {
    const delta = await askJson(client, {
      input:
        prompt +
        finalBatchContract() +
        `\n\nРЕГИОН: ${region}
Это пакет CANONICAL-компаний после discovery 1–9 и identity-resolution.
Все подтверждённые ИНН уже перенесены в записи. Не ищи новые данные и не переписывай evidence.
Верни компактный delta для каждого canonical_id.

ПАКЕТ CANONICAL-КОМПАНИЙ JSON:
${JSON.stringify(batch)}`,
      model: FINAL_BATCH_MODEL,
      maxOutputTokens: FINAL_BATCH_MAX_OUTPUT_TOKENS,
      webSearch: false,
      responseSchema: FINAL_BATCH_DELTA_SCHEMA,
      schemaName: "final_batch_delta",
      diagnosticLabel: `final batch | ${label} | size ${batch.length}`
    });
    return applyFinalBatchDelta(batch, delta);
  } catch (error) {
    if (!isMaxOutputTokensError(error)) throw error;
    if (batch.length <= FINAL_BATCH_MIN_SPLIT_SIZE) {
      console.error("[FINAL_BATCH_FALLBACK] " + JSON.stringify({
        label,
        size: batch.length,
        depth,
        reason: "max_output_tokens",
        action: "deterministic_baseline"
      }));
      return applyFinalBatchDelta(batch, { items: [] });
    }

    const middle = Math.ceil(batch.length / 2);
    const left = batch.slice(0, middle);
    const right = batch.slice(middle);
    console.log("[FINAL_BATCH_SPLIT] " + JSON.stringify({
      label,
      size: batch.length,
      depth,
      reason: "max_output_tokens",
      split: [left.length, right.length]
    }));
    const leftResult = await processFinalBatchResilient({
      client, prompt, region, batch: left, assertNotCancelled,
      label: `${label}.1`, depth: depth + 1
    });
    const rightResult = await processFinalBatchResilient({
      client, prompt, region, batch: right, assertNotCancelled,
      label: `${label}.2`, depth: depth + 1
    });
    return {
      direct_buyers: [...leftResult.direct_buyers, ...rightResult.direct_buyers],
      intermediaries: [...leftResult.intermediaries, ...rightResult.intermediaries],
      leasing: [...leftResult.leasing, ...rightResult.leasing]
    };
  }
}

function prefilterCandidatesForIdentity(candidates, region = "") {
  const canonicalPool = canonicalizeCandidates(candidates, region);
  const staged = { direct_buyers: [], intermediaries: [], leasing: [] };

  for (const canonical of canonicalPool) {
    const row = baselineRowFromCanonical(canonical);
    const sheet = preferredSheetForCanonical(canonical);
    staged[sheet].push(row);
  }

  const deduped = deterministicGlobalDedupe(makeQaRecords(staged), null, region);
  const keepNames = new Set();
  const keepInns = new Set();
  const reviewNames = new Set();
  const reviewInns = new Set();
  const decisions = [];
  let included = 0;
  let excluded = 0;
  let reviewing = 0;

  for (const record of deduped) {
    const decision = deterministicQualificationDecision(record);
    const row = record.row || {};
    const name = normalizeOrgKey(row["Организация"]);
    const inn = normalizeInn(row["ИНН"]);
    const notes = Array.isArray(row.__evidence?.notes) ? row.__evidence.notes : [];
    const allText = [row["Техника/сегмент"], row["Основание"], ...notes].join(" ").toLowerCase().replace(/ё/g, "е");
    const commercialSignal = /(полуприцеп|прицеп|тонар|schmitz|kogel|krone|wielton|grunwald|седельн.{0,20}тягач|автопоезд|зерновоз|ломовоз|щеповоз|лесовоз|самосвал|пгс|щебен|песок|перевозк.{0,40}(зерн|лес|лом|отход)|ремонт.{0,60}(грузов|прицеп)|грузов.{0,40}перевоз)/i.test(allText);
    const discoveryStrong = /^\\s*[ab]\\s*[—–-]/i.test(String(row["Основание"] || "")) ||
      /^\\s*[ab]\\s*[—–-]/i.test(String(row["Техника/сегмент"] || ""));
    const concreteReviewEvent =
      /(закупк|тендер|контракт|договор|приобрет|купил|куплен|лизинг|на балансе|в собственности|собственн.{0,30}парк|автопарк|эксплуат|водител.{0,40}(прицеп|полуприцеп)|заказчик.{0,80}(прицеп|полуприцеп)|клиент.{0,80}(прицеп|полуприцеп)|выполн.{0,40}ремонт|акт выполненн|заказ.наряд)/i.test(allText);
    const negativeOnly = /(ликвидирован|прекратил деятельность|не относится к региону)/.test(allText) &&
      !concreteReviewEvent;
    // REVIEW is deliberately narrower than a generic trailer/service mention:
    // retain discovery A/B or a concrete commercial/operational event, but do
    // not send every directory/service listing through the expensive final batch.
    const reviewSignal = commercialSignal && (discoveryStrong || concreteReviewEvent);
    const status = decision.grade ? "KEEP" : reviewSignal && !negativeOnly ? "REVIEW" : "EXCLUDE";
    if (status === "KEEP") {
      included++;
      if (name) keepNames.add(name);
      if (inn) keepInns.add(inn);
    } else if (status === "REVIEW") {
      reviewing++;
      if (name) reviewNames.add(name);
      if (inn) reviewInns.add(inn);
    } else excluded++;

    decisions.push({
      canonical_id: record.canonical_id || "",
      organization: String(row["Организация"] || ""),
      city: String(row["Город/район"] || ""),
      status,
      reason: decision.reason,
      signals: decision.signals,
      source_urls: (row.__evidence?.source_urls || []).slice(0, 8),
      evidence_notes: notes.slice(0, 8),
      initial_inn: String(row["ИНН"] || "")
    });
  }

  const matches = (candidate, names, inns) => {
    const row = candidate?.data || {};
    const name = normalizeOrgKey(row["Организация"]);
    const inn = normalizeInn(row["ИНН"]);
    return (name && names.has(name)) || (inn && inns.has(inn));
  };
  const filtered = candidates.filter((candidate) => matches(candidate, keepNames, keepInns));
  const reviewCandidates = candidates.filter((candidate) =>
    !matches(candidate, keepNames, keepInns) && matches(candidate, reviewNames, reviewInns)
  );
  const excludedCandidates = candidates.filter((candidate) =>
    !matches(candidate, keepNames, keepInns) && !matches(candidate, reviewNames, reviewInns)
  );

  const summary = {
    input_mentions: candidates.length,
    local_canonical: canonicalPool.length,
    local_after_dedupe: deduped.length,
    qualified_before_identity: included,
    review_before_identity: reviewing,
    excluded_before_identity: excluded,
    identity_mentions: filtered.length,
    review_mentions: reviewCandidates.length,
    excluded_mentions: excludedCandidates.length,
    saved_mentions: candidates.length - filtered.length
  };
  console.log("[PRE_IDENTITY_FILTER] " + JSON.stringify(summary));
  console.log("[PRE_IDENTITY_AUDIT] " + JSON.stringify({
    region, summary, decisions,
    review_candidates: reviewCandidates.map((c) => ({
      candidate_id: c.candidate_id, source_step: c.source_step,
      source_sheet: c.source_sheet, data: c.data
    }))
  }));

  return {
    candidates: filtered,
    reviewCandidates,
    excludedCandidates,
    decisions,
    inputMentions: candidates.length,
    localCanonical: canonicalPool.length,
    localAfterDedupe: deduped.length,
    qualified: included,
    review: reviewing,
    excluded,
    savedMentions: candidates.length - filtered.length
  };
}

// REVIEW remains in the evidence stream and is evaluated by the same final QA.
// Its provisional status never counts as a confirmed A/B/C grade.
function appendReviewCandidates(resolved, reviewCandidates, region, label) {
  if (!reviewCandidates?.length) return resolved;
  const existing = new Set(resolved.map((c) => c.candidate_id));
  const added = reviewCandidates.filter((c) => !existing.has(c.candidate_id));
  for (const item of added) {
    const evidence = item.data?.__evidence || {};
    item.data.__evidence = {
      ...evidence,
      source_urls: Array.isArray(evidence.source_urls) ? evidence.source_urls : [],
      notes: Array.isArray(evidence.notes) ? evidence.notes : []
    };
    item.data.__pre_identity_status = "REVIEW";
  }
  console.log("[PRE_IDENTITY_REVIEW_RETAINED] " + JSON.stringify({
    label, region, added_mentions: added.length,
    no_extra_identity_web_search: true
  }));
  return [...resolved, ...added];
}

function makeQaRecords(result) {
  const records = [];
  const groups = ["direct_buyers", "intermediaries", "leasing"];
  for (const sheet of groups) {
    for (const row of result[sheet] || []) {
      records.push({
        id: `q${String(records.length + 1).padStart(6, "0")}`,
        canonical_id: row?.__canonical_id || "",
        sheet,
        row
      });
    }
  }
  return records;
}

export function applyFinalQa(records, qa) {
  const allowedSheets = new Set(["direct_buyers", "intermediaries", "leasing"]);
  const allowedFields = new Set([...COLS, "__comment", "__decision", "__decision_reason", "__evidence", "__final_grade"]);
  const removeIds = new Set(Array.isArray(qa?.remove_ids) ? qa.remove_ids.map(String) : []);
  const moves = new Map();

  for (const item of Array.isArray(qa?.moves) ? qa.moves : []) {
    const id = String(item?.id || "");
    const sheet = String(item?.sheet || "");
    if (id && allowedSheets.has(sheet)) moves.set(id, sheet);
  }

  const patches = new Map();
  for (const item of Array.isArray(qa?.patches) ? qa.patches : []) {
    const id = String(item?.id || "");
    if (!id) continue;
    const filtered = {};
    if (item?.fields && typeof item.fields === "object") {
      for (const [key, value] of Object.entries(item.fields)) {
        if (allowedFields.has(key)) filtered[key] = value ?? "";
      }
    }
    for (const change of Array.isArray(item?.changes) ? item.changes : []) {
      const key = String(change?.field || "");
      if (allowedFields.has(key)) filtered[key] = change?.value ?? "";
    }
    if (Object.keys(filtered).length) patches.set(id, filtered);
  }

  const byId = new Map(records.map((record) => [record.id, record]));
  for (const removedId of removeIds) {
    const removed = byId.get(removedId);
    if (!removed) continue;
    const removedInn = normalizeInn(removed?.row?.["ИНН"]);
    const removedName = String(removed?.row?.["Организация"] || "");
    const target = records.find((record) => {
      if (removeIds.has(record.id) || record.id === removedId) return false;
      const targetInn = normalizeInn(record?.row?.["ИНН"]);
      if (removedInn && targetInn) return removedInn === targetInn;
      return organizationNamesCompatible(
        removedName,
        String(record?.row?.["Организация"] || "")
      );
    });
    if (!target) continue;
    const merged = mergeQaRecordRows([target, removed]);
    target.row = merged.row;
  }

  const result = {
    direct_buyers: [],
    intermediaries: [],
    leasing: [],
    statistics: []
  };

  for (const record of records) {
    if (removeIds.has(record.id)) continue;
    const patch=patches.get(record.id)||{};
    const row={...record.row,...patch};
    if(Object.hasOwn(patch,"Электронная почта"))
      mergeCompanyEmail(row,record.row["Электронная почта"],patch["Электронная почта"]);
    const sheet = moves.get(record.id) || record.sheet;
    if (allowedSheets.has(sheet)) result[sheet].push(row);
  }

  return result;
}

export function mergeQaRecordRows(records) {
  const first = records[0];
  const mergedRow = { ...(first?.row || {}) };
  const urls = [];
  const notes = [];
  const facts = [];
  const legalIdentityConflicts = [];
  const legalIdentityMerges = [];
  let identityVerification = null;
  // Track ALL original canonical IDs and complete absorbed record snapshots;
  // a successful identity merge may not silently erase the other source ID.
  const sourceIds = new Set();
  const originalRecords = new Map();
  const keepOriginal = (raw) => {
    const id = String(raw?.__canonical_id || "").trim();
    if (!id || originalRecords.has(id)) return;
    const copy = cloneJson(raw);
    delete copy.__merged_original_records;
    originalRecords.set(id, copy);
  };
  for (const [position, record] of records.entries()) {
    const row = record?.row || {};
    for (const id of [
      row.__canonical_id,
      ...(Array.isArray(row.__merged_canonical_ids) ? row.__merged_canonical_ids : [])
    ]) if (String(id || "").trim()) sourceIds.add(String(id).trim());
    for (const previous of (Array.isArray(row.__merged_original_records)
      ? row.__merged_original_records : [])) keepOriginal(previous);
    if (position) keepOriginal(row);
  }

  for (const record of records) {
    const row = record?.row || {};
    for (const col of COLS) {
      const current = String(mergedRow[col] || "").trim();
      const incoming = String(row[col] || "").trim();
      if (col === "Электронная почта")
        mergeCompanyEmail(mergedRow,companyEmailCell(row));
      else if (!current && incoming) mergedRow[col] = incoming;
    }

    const segments = [mergedRow["Техника/сегмент"], row["Техника/сегмент"]]
      .flatMap((value) => String(value || "").split("|"))
      .map((value) => value.trim())
      .filter(Boolean);
    if (segments.length) mergedRow["Техника/сегмент"] = [...new Set(segments)].join(" | ");

    const evidence = row.__evidence || {};
    for (const fact of Array.isArray(evidence.facts) ? evidence.facts : []) facts.push(fact);
    for (const conflict of Array.isArray(evidence.legal_identity_conflicts) ? evidence.legal_identity_conflicts : []) legalIdentityConflicts.push(conflict);
    for (const merge of Array.isArray(evidence.legal_identity_merges) ? evidence.legal_identity_merges : []) legalIdentityMerges.push(merge);
    if (!identityVerification && evidence.identity_verification?.inn) identityVerification = evidence.identity_verification;
    for (const url of Array.isArray(evidence.source_urls) ? evidence.source_urls : []) {
      if (url) urls.push(String(url));
    }
    for (const note of Array.isArray(evidence.notes) ? evidence.notes : []) {
      if (note) notes.push(String(note));
    }
  }

  const mergedInns = [...new Set(records.map((record) =>
    normalizeInn(record?.row?.["ИНН"])).filter(Boolean))];
  if (mergedInns.length === 1 && records.length > 1) {
    const anchor = records[0];
    for (const record of records.slice(1)) {
      const decision = confirmedInnAliasDecision(anchor, record, mergedInns[0],
        (a, b) => organizationNamesCompatible(a, b));
      if (!decision.merge) continue;
      legalIdentityMerges.push({
        confirmed_inn: mergedInns[0],
        survivor_name: String(anchor?.row?.["Организация"] || ""),
        merged_name: String(record?.row?.["Организация"] || ""),
        decision: decision.reason,
        ogrns: [...new Set([...decision.ogrnsA, ...decision.ogrnsB])],
        identity_source_urls: [...new Set([
          ...(anchor?.row?.__evidence?.identity_verification?.source_urls || []),
          ...(record?.row?.__evidence?.identity_verification?.source_urls || [])
        ])].slice(0, 4)
      });
    }
  }
  mergedRow.__merged_canonical_ids = [...sourceIds];
  if (originalRecords.size) {
    mergedRow.__merged_original_records = [...originalRecords.values()];
  }
  mergedRow.__evidence = {
    source_urls: [...new Set(urls)],
    notes: [...new Set(notes)],
    facts: distinctSourceFacts({ __evidence: { facts } }),
    ...(legalIdentityConflicts.length ? { legal_identity_conflicts: legalIdentityConflicts } : {}),
    ...(legalIdentityMerges.length ? { legal_identity_merges: legalIdentityMerges } : {}),
    ...(identityVerification ? { identity_verification: identityVerification } : {})
  };

  return {
    ...first,
    row: mergedRow
  };
}

const ORG_IDENTITY_STOP_TOKENS = new Set([
  // Universal legal forms.
  "ооо", "ао", "пао", "оао", "зао", "ип", "спк", "схпк", "согбу",
  "фгуп", "муп", "гуп", "нко",
  // Universal structural / geographic descriptors.
  "группа", "групп", "компания", "компаний", "филиал", "проект",
  "область", "области", "край", "республика", "район", "округ",
  "автономная", "автономный", "региональный", "город"
]);

function regionIdentityTokens(region) {
  return normalizePlaceKey(region)
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !ORG_IDENTITY_STOP_TOKENS.has(token));
}

function isRegionIdentityToken(token, region) {
  const value = String(token || "").toLowerCase();
  for (const regional of regionIdentityTokens(region)) {
    if (value === regional) return true;
    if (regional.length >= 6) {
      const prefix = regional.slice(0, Math.min(7, regional.length));
      if (value.length >= prefix.length && value.startsWith(prefix)) return true;
    }
  }
  return false;
}

function organizationIdentityTokens(value, region = "") {
  return normalizeOrgKey(value)
    .split(/\s+/)
    .filter((token) =>
      token.length >= 2 &&
      !ORG_IDENTITY_STOP_TOKENS.has(token) &&
      !isRegionIdentityToken(token, region)
    );
}

function organizationNamesCompatible(a, b, region = "") {
  if(numberedLegalNameConflict(a,b))return false;
  const left = normalizeOrgKey(a);
  const right = normalizeOrgKey(b);
  if (!left || !right) return false;
  if (left === right) return true;

  const lt = organizationIdentityTokens(a, region);
  const rt = organizationIdentityTokens(b, region);
  if (!lt.length || !rt.length) return false;

  const ls = new Set(lt);
  const rs = new Set(rt);
  const shared = [...ls].filter((token) => rs.has(token));
  const minSize = Math.min(ls.size, rs.size);

  // Alias matching must never be decided by one shared token.
  // Exact normalized names were handled above; all fuzzy name matches now
  // require at least two shared non-structural tokens with strong overlap.
  // Industry vocabulary is intentionally not hard-coded here.
  if (
    shared.length >= 2 &&
    minSize >= 2 &&
    shared.length / minSize >= 0.67
  ) return true;

  return false;
}

function organizationAcronymCandidates(value, region = "") {
  const normalized = normalizeOrgKey(value);
  const geoStop = new Set([
    "ооо", "ао", "пао", "оао", "зао", "ип", "спк", "схпк", "согбу",
    "область", "области", "край", "республика", "район", "района", "округ", "город"
  ]);
  const tokens = normalized
    .split(/\s+/)
    .filter((token) =>
      token.length >= 2 &&
      !geoStop.has(token) &&
      !isRegionIdentityToken(token, region)
    );

  const acronyms = new Set();

  // Only derive a real initials-based acronym from a multi-word name.
  // Treating every short token ("агро", "транс", "центр", "строй", etc.)
  // as an acronym caused unrelated companies to collapse into one group.
  if (tokens.length >= 2 && tokens.length <= 5) {
    const initials = tokens.map((token) => token[0]).join("");
    if (initials.length >= 2 && initials.length <= 5) acronyms.add(initials);
  }

  return acronyms;
}

function recordsShareEvidenceDomain(a, b) {
  const left = evidenceDomains(a?.row || {});
  const right = evidenceDomains(b?.row || {});
  for (const domain of left) {
    if (right.has(domain)) return true;
  }
  return false;
}

function organizationRoleSignature(value) {
  const normalized = normalizeOrgKey(value);
  return {
    management:
      /(^|\s)ук(\s|$)/.test(normalized) ||
      normalized.includes("управляющая компания"),
    project: /(^|\s)проект(\s|$)/.test(normalized),
    group:
      /(^|\s)гк(\s|$)/.test(normalized) ||
      /(^|\s)группа(\s|$)/.test(normalized) ||
      /(^|\s)холдинг(\s|$)/.test(normalized),
    branch:
      /(^|\s)филиал(\s|$)/.test(normalized) ||
      /(^|\s)подразделени/.test(normalized),
    brand:
      /(^|\s)бренд(\s|$)/.test(normalized) ||
      normalized.includes("торговая марка")
  };
}

function materiallyDifferentRoleSignatures(a, b) {
  const left = organizationRoleSignature(a);
  const right = organizationRoleSignature(b);
  return Object.keys(left).some((key) => Boolean(left[key]) !== Boolean(right[key]));
}

function compoundOrganizationSegments(value) {
  return String(value || "")
    .split(/[\/|;]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function safeAliasIdentityCompatible(a, b, region = "") {
  const aInn = normalizeInn(a?.row?.["ИНН"]);
  const bInn = normalizeInn(b?.row?.["ИНН"]);

  // Alias pass must never override the stricter INN pass.
  // If both records already have confirmed INNs, they were either merged safely
  // in splitInnGroupByCompatibleIdentity or intentionally kept apart.
  if (aInn && bInn) return false;

  const aName = String(a?.row?.["Организация"] || "").trim();
  const bName = String(b?.row?.["Организация"] || "").trim();
  if (!aName || !bName) return false;
  if (legalEvidenceConflict(a, b)) return false;
  if (legalNameKey(aName) === legalNameKey(bName)) return true;

  // Compound fields are handled structurally rather than by a blanket slash rule.
  // If a row names several materially different variants, every non-trivial
  // segment must independently agree with the other organization's name.
  if (!aInn || !bInn) {
    for (const [compound, other] of [[aName, bName], [bName, aName]]) {
      const segments = compoundOrganizationSegments(compound);
      if (segments.length > 1) {
        const allCompatible = segments.every((segment) =>
          organizationNamesCompatible(segment, other, region) ||
          normalizeOrgKey(segment) === normalizeOrgKey(other)
        );
        if (!allCompatible) return false;
      }
    }
  }

  // Structural role changes (management company, project, group, branch, brand)
  // are evidence of a relationship, not proof of one legal entity.
  if (!aInn && !bInn && materiallyDifferentRoleSignatures(aName, bName)) {
    return false;
  }

  if (organizationNamesCompatible(aName, bName, region)) return true;

  // Long official name vs stable acronym, e.g. Regional Leasing Center / RLC.
  const aTokens = new Set(normalizeOrgKey(aName).split(/\s+/).filter(Boolean));
  const bTokens = new Set(normalizeOrgKey(bName).split(/\s+/).filter(Boolean));
  const aAcronyms = organizationAcronymCandidates(aName, region);
  const bAcronyms = organizationAcronymCandidates(bName, region);
  for (const acronym of aAcronyms) {
    if (bTokens.has(acronym) && acronym.length >= 3) return true;
  }
  for (const acronym of bAcronyms) {
    if (aTokens.has(acronym) && acronym.length >= 3) return true;
  }

  // Evidence-domain overlap is intentionally NOT enough to merge legal entities.
  // Many unrelated companies share marketplace, registry or industry domains.
  // If names are not compatible above, keep the records separate.

  return false;
}

function conservativeAliasDedupe(records, diagnostics = null, region = "") {
  const consumed = new Set();
  const merged = [];
  let aliasMerged = 0;

  // Greedy representative matching avoids transitive bridge merges:
  // A~B and B~C no longer implies A~C.
  for (let i = 0; i < records.length; i++) {
    if (consumed.has(i)) continue;

    const group = [records[i]];
    consumed.add(i);

    for (let j = i + 1; j < records.length; j++) {
      if (consumed.has(j)) continue;

      // Every candidate must be compatible with ALL prior members.
      // Otherwise a generic/unnumbered representative bridges distinct
      // numbered legal names or different OGRNs even without two saved INNs.
      if (!group.every(prior=>safeAliasIdentityCompatible(prior,records[j],region))) continue;
      group.push(records[j]);
      consumed.add(j);
    }

    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }

    const inns = [...new Set(
      group.map((record) => normalizeInn(record?.row?.["ИНН"])).filter(Boolean)
    )];

    if (inns.length > 1) {
      console.log("[DEDUPE_ALIAS_CONFLICT] " + JSON.stringify({
        inns,
        organizations: group.map((record) =>
          String(record?.row?.["Организация"] || "").trim()
        )
      }));
      merged.push(...group);
      continue;
    }

    aliasMerged += group.length - 1;
    recordDedupeMerge(diagnostics, "alias", group, inns[0] || "");
    console.log("[DEDUPE_ALIAS_MERGE] " + JSON.stringify({
      inn: inns[0] || "",
      organizations: group.map((record) =>
        String(record?.row?.["Организация"] || "").trim()
      )
    }));
    merged.push(mergeQaRecordRows(group));
  }

  return { records: merged, aliasMerged };
}

function splitInnGroupByCompatibleIdentity(records, inn, region = "") {
  const groups = [];
  const aliasReasons = new Map();
  const conflictReasons = new Map();

  for (const record of records) {
    let target = null;

    for (const group of groups) {
      // Pairwise compatibility avoids a transitive "bridge" merge of
      // unrelated companies with one repeated or hallucinated INN.
      const decisions = group.map((existing) =>
        confirmedInnAliasDecision(record, existing, inn,
          (a, b) => organizationNamesCompatible(a, b, region))
      );
      if (decisions.every((item) => item.merge)) {
        target = group;
        for (const item of decisions) {
          aliasReasons.set(item.reason, (aliasReasons.get(item.reason) || 0) + 1);
        }
        break;
      }
      for (const item of decisions.filter((decision) => !decision.merge)) {
        conflictReasons.set(item.reason, (conflictReasons.get(item.reason) || 0) + 1);
      }
    }
    if (target) target.push(record);
    else groups.push([record]);
  }

  if (records.length > 1 && (groups.length > 1 || groups.some((g) => g.length > 1))) {
    console.log("[DEDUPE_INN_ALIAS_DECISIONS] " + JSON.stringify({
      inn,
      before: records.length,
      after: groups.length,
      accepted: Object.fromEntries(aliasReasons),
      rejected: Object.fromEntries(conflictReasons),
      groups: groups.map((group) => group.map((record) =>
        String(record?.row?.["Организация"] || "").trim()))
    }));
  }

  if (groups.length > 1) {
    console.log("[DEDUPE_INN_CONFLICT] " + JSON.stringify({
      inn,
      organizations: groups.map((group) =>
        [...new Set(group.map((record) => String(record?.row?.["Организация"] || "").trim()).filter(Boolean))]
      )
    }));
  }

  return groups;
}

function recordDedupeMerge(diagnostics, type, records, key = "") {
  if (!diagnostics || !Array.isArray(records) || records.length < 2) return;
  if (!Array.isArray(diagnostics.merges)) diagnostics.merges = [];
  diagnostics.merges.push({
    type,
    key,
    organizations: records.map((record) =>
      String(record?.row?.["Организация"] || "").trim()
    ).filter(Boolean),
    inns: [...new Set(
      records.map((record) => normalizeInn(record?.row?.["ИНН"])).filter(Boolean)
    )]
  });
}

function deterministicGlobalDedupe(records, diagnostics = null, region = "") {
  const output = [];
  const unresolved = [];
  const byInn = new Map();

  // Confirmed INN is the strongest deterministic identity key and must work
  // across legal-name variants and source sheets.
  for (const record of records) {
    const inn = normalizeInn(record?.row?.["ИНН"]);
    if (!inn) {
      unresolved.push(record);
      continue;
    }
    if (!byInn.has(inn)) byInn.set(inn, []);
    byInn.get(inn).push(record);
  }

  for (const [inn, innGroup] of byInn.entries()) {
    const compatibleGroups = splitInnGroupByCompatibleIdentity(innGroup, inn, region);
    for (const compatibleGroup of compatibleGroups) {
      if (compatibleGroup.length > 1) {
        recordDedupeMerge(diagnostics, "confirmed_inn", compatibleGroup, inn);
      }
      output.push(
        compatibleGroup.length === 1
          ? compatibleGroup[0]
          : mergeQaRecordRows(compatibleGroup)
      );
    }
  }

  // Rows without confirmed INN are deduplicated conservatively by normalized
  // organization name. Ambiguous generic names also require matching place.
  const grouped = new Map();
  const singles = [];

  for (const record of unresolved) {
    const row = record?.row || {};
    const org = normalizeOrgKey(row["Организация"]);
    if (!org) {
      singles.push(record);
      continue;
    }

    const ambiguous = looksAmbiguousOrganizationName(row["Организация"]);
    const place = ambiguous ? normalizePlaceKey(row["Город/район"]) : "";
    const key = ambiguous ? `org:${org}|place:${place}` : `org:${org}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(record);
  }

  output.push(...singles);
  for (const [key, group] of grouped.entries()) {
    // A cleared or missing INN is not permission to merge distinct legal
    // entities. Partition same-name candidates by OGRN and branch/group role.
    const compatible = [];
    for (const record of group) {
      const target = compatible.find((partition) =>
        partition.every((prior) => unresolvedNameCompatible(prior, record))
      );
      if (target) target.push(record);
      else compatible.push([record]);
    }
    if (compatible.length > 1) {
      console.log("[DEDUPE_NAME_LEGAL_CONFLICT] " + JSON.stringify({
        key, organizations: group.map((record) =>
          String(record?.row?.["Организация"] || "")),
        ogrns: group.map((record) => identityOgrns(record?.row || {}))
      }));
    }
    for (const partition of compatible) {
      if (partition.length > 1) recordDedupeMerge(diagnostics, "normalized_name", partition, key);
      output.push(partition.length === 1 ? partition[0] : mergeQaRecordRows(partition));
    }
  }

  const aliasPass = conservativeAliasDedupe(output, diagnostics, region);
  output.length = 0;
  output.push(...aliasPass.records);
  if (aliasPass.aliasMerged) {
    console.log("[DEDUPE_ALIAS_SUMMARY] " + JSON.stringify({
      merged: aliasPass.aliasMerged,
      after: output.length
    }));
  }

  // Stable ordering makes repeated qualification byte-for-byte reproducible.
  output.sort((a, b) => {
    const ao = normalizeOrgKey(a?.row?.["Организация"]);
    const bo = normalizeOrgKey(b?.row?.["Организация"]);
    return ao.localeCompare(bo, "ru") ||
      normalizePlaceKey(a?.row?.["Город/район"]).localeCompare(
        normalizePlaceKey(b?.row?.["Город/район"]),
        "ru"
      ) ||
      String(a?.canonical_id || "").localeCompare(String(b?.canonical_id || ""));
  });

  return output.map((record, index) => ({
    ...record,
    id: `q${String(index + 1).padStart(6, "0")}`
  }));
}

function finalQualificationInput(records) {
  return records.map((record) => ({
    id: record.id,
    sheet: record.sheet,
    canonical_id: record.canonical_id,
    organization: record?.row?.["Организация"] || "",
    city: record?.row?.["Город/район"] || "",
    segment: record?.row?.["Техника/сегмент"] || "",
    basis_summary: record?.row?.["Основание"] || "",
    inn: record?.row?.["ИНН"] || "",
    evidence: record?.row?.__evidence || { source_urls: [], notes: [] }
  }));
}

function qualificationText(record) {
  const row = record?.row || {};
  const evidence = row.__evidence || {};
  return [
    row["Организация"],
    row["Город/район"],
    row["Техника/сегмент"],
    row["Основание"],
    ...(Array.isArray(evidence.notes) ? evidence.notes : [])
  ]
    .map((value) => String(value || "").toLowerCase())
    .join("\n")
    .replace(/ё/g, "е");
}

function qualificationEvidenceNotes(record) {
  const notes = record?.row?.__evidence?.notes;
  return (Array.isArray(notes) ? notes : [])
    .map((value) => String(value || "").toLowerCase().replace(/ё/g, "е").trim())
    .filter(Boolean);
}

function hasAnyPattern(text, patterns) {
  return patterns.some((pattern) => pattern.test(text));
}

const QUAL_PRIORITY_TARGET_PATTERNS = [
  /зерн/, /рапс/, /пшениц/, /ячмен/, /кукуруз/, /масличн/, /комбикорм/, /корм/,
  /щебен/, /щебн/, /песок/, /пгс/, /пгм/, /грави/, /карьер/, /неруд/,
  /торф/, /древес/, /лесоматериал/, /пиломатериал/, /щеп/, /опил/, /пеллет/,
  /лом/, /металлолом/, /вторсыр/, /отход/, /тко/, /контейнер/,
  /цемент/, /бетон/, /жби/, /асфальт/, /стройматериал/
];

const QUAL_GENERAL_TARGET_PATTERNS = [
  /сыпуч/, /навалоч/, /насыпн/, /объемн.{0,20}груз/, /объёмн.{0,20}груз/,
  /гранулирован/, /порошкообразн/, /инертн.{0,20}материал/, /минеральн.{0,20}сыр/,
  /руда/, /угол/, /кокс/, /соль/, /удобрен/, /сырь[ея]/, /bulk/
];

const QUAL_GENERAL_FLOW_PATTERNS = [
  /регулярн.{0,30}(перевоз|достав|вывоз|отгруз)/,
  /грузопоток/, /массов.{0,20}перевоз/, /автомобильн.{0,25}отгруз/,
  /добыч/, /перераб(?:от|ат)/, /производств/, /погруз/, /разгруз/,
  /перевозк/, /доставк/, /вывоз/
];

const QUAL_TRAILER_PATTERNS = [
  /полуприцеп/, /прицеп[- ]?зерновоз/, /прицеп[- ]?самосвал/, /самосвальн.{0,20}прицеп/,
  /зерновоз.{0,30}прицеп/, /щеповоз.{0,30}прицеп/, /ломовоз.{0,30}прицеп/,
  /тонар/, /grunwald/, /kogel/, /schmitz/, /wielton/, /krone/,
  /vin.{0,40}(полуприцеп|прицеп)/, /(полуприцеп|прицеп).{0,40}vin/
];

const QUAL_TRAILER_ACTION_PATTERNS = [
  /купил/, /куплен/, /приобрел/, /приобретен/, /закуп/, /лизинг/,
  /аренд/, /эксплуат/, /использ/, /парк/, /продаж/, /продает/, /продаем/,
  /ремонт/, /восстанов/, /владельц/, /собственник/, /госномер/, /гос номер/
];

const QUAL_HEAVY_PATTERNS = [
  /седельн.{0,20}тягач/, /тягач/, /категори.{0,8}(е|ce|cе)/, /водител.{0,30}(е|ce|cе)/,
  /самосвал/, /грузов.{0,20}автомоб/, /грузовик/, /автопарк/, /парк.{0,20}(камаз|маз|shacman|howo|sitrak|тягач|самосвал)/,
  /автотранспорт/, /атп\b/, /гараж/, /механик.{0,30}(груз|тягач|прицеп)/,
  /транспортн.{0,20}контракт/, /автомобильн.{0,20}перевоз/, /грузоперевоз/,
  /перевозчик/, /экспедитор/
];

const QUAL_TRANSPORT_PATTERNS = [
  ...QUAL_HEAVY_PATTERNS,
  /собственн.{0,20}достав/, /собственн.{0,20}вывоз/, /вывоз.{0,25}(отход|лом|щеб|пес|зерн|груз)/,
  /доставк.{0,25}(автотранспорт|самосвал|грузов|машин)/,
  /перевозк.{0,35}(зерн|щеб|пес|пгс|торф|щеп|лес|лом|отход|стройматериал)/
];

const QUAL_OPERATING_PROCESS_PATTERNS = [
  /производств/, /добыч/, /перераб(?:от|ат)/, /выращив/, /сельск.{0,20}хозяйств/,
  /фермер/, /кфх\b/, /спк\b/, /элеватор/, /комбикорм/, /карьер/,
  /лесозаготов/, /деревообработ/, /лесопил/, /заготовк.{0,30}(лом|вторсыр)/,
  /прием.{0,30}(лом|вторсыр|отход)/, /приём.{0,30}(лом|вторсыр|отход)/,
  /отгруз/, /погруз/, /разгруз/, /грузопоток/, /регулярн.{0,30}(перевоз|достав|вывоз)/
];

const GOVERNMENT_ENTITY_PATTERNS = [
  /(^|\s)администраци/,
  /(^|\s)министерств/,
  /(^|\s)департамент/,
  /(^|\s)комитет(\s|$)/,
  /(^|\s)правительств/,
  /совет.{0,20}депутат/,
  /городск.{0,20}дума/,
  /муниципальн.{0,30}(совет|собрани)/
];
const BUDGET_ENTITY_PATTERN =
  /(^|\s)(фку|фгбу|гбу|гку|мбу|мку|гау|мау|согбу|огбу|огку|мбоу|гбоу)(\s|$)/;
const PUBLIC_OPERATOR_PATTERN =
  /(^|\s)(фгуп|гуп|муп)(\s|$)/;

function classifyEntityType(row) {
  const documented = classifyCommercialEntity(row);
  if (documented !== "commercial") return documented;
  const name = normalizeOrgKey(row?.["Организация"] || "");
  if (!name) return "commercial";
  if (GOVERNMENT_ENTITY_PATTERNS.some((pattern) => pattern.test(name))) {
    return "government_body";
  }
  if (BUDGET_ENTITY_PATTERN.test(name)) return "budget_institution";
  if (PUBLIC_OPERATOR_PATTERN.test(name)) return "public_operator";
  return "commercial";
}

function entityTypeExcluded(entityType) {
  return entityType === "government_body" ||
    entityType === "budget_institution" ||
    (!INCLUDE_PUBLIC_OPERATORS && entityType === "public_operator");
}

function identityRegionMismatchFromNotes(notes = []) {
  return notes.some((raw) => {
    const note = String(raw || "").toLowerCase().replace(/ё/g, "е");
    if (!note.includes("identity:")) return false;
    return /региональн.{0,30}конфликт.{0,160}ошибочн|исходн.{0,40}(регион|указан).{0,80}ошибочн|не относится.{0,100}(регион|област|край|республик)|юридическ.{0,80}(?:адрес|лиц).{0,120}(?:друг|ином|не.{0,20}регион)|организац.{0,80}(?:из|зарегистрирован).{0,80}(?:друг|ином).{0,30}регион|упоминан.{0,80}относится.{0,80}(?:друг|ином).{0,30}регион/.test(note);
  });
}

function deterministicQualificationDecision(record) {
  const text = qualificationText(record);
  const role = String(record?.sheet || "");
  const directRole = role === "direct_buyers";
  const intermediaryRole = role === "intermediaries";
  const leasingRole = role === "leasing";
  const notes = qualificationEvidenceNotes(record);
  const rawEvidenceNotes = (Array.isArray(record?.row?.__evidence?.notes)
    ? record.row.__evidence.notes : [])
    .map((value) => String(value || "").trim()).filter(Boolean);
  const identityRegionMismatch = identityRegionMismatchFromNotes(notes);
  const priorityTarget = hasAnyPattern(text, QUAL_PRIORITY_TARGET_PATTERNS);
  const generalTarget =
    hasAnyPattern(text, QUAL_GENERAL_TARGET_PATTERNS) &&
    hasAnyPattern(text, QUAL_GENERAL_FLOW_PATTERNS);
  const target = priorityTarget || generalTarget;
  const heavy = hasAnyPattern(text, QUAL_HEAVY_PATTERNS);
  const transport = hasAnyPattern(text, QUAL_TRANSPORT_PATTERNS);
  const operatingProcess = hasAnyPattern(text, QUAL_OPERATING_PROCESS_PATTERNS);
  const entityType = classifyEntityType(record?.row || {});
  const eligibility = commercialEligibility(record?.row || {});

  const speculative = /потенциал|потенциальн|перспектив|возможн|может использ|может эксплуат|вероятн|предполож|оценк.{0,30}уровн[ея]\s*b|целевой сегмент|подходит для|экономическ.{0,30}рациональн|наиболее близок|профиль.{0,30}близок/;
  const negativeAEvidence =
    /не подтвержд(ен|ена|ено|ены|ает|ают|ается|аются)|не обнаружен|не обнаружено|не обнаружены|нет подтвержден|нет достаточн|недостаточн.{0,80}(доказательств|данн|сведен)|(доказательств|данн|сведен).{0,180}недостаточн|нет\s+(?:достаточн|достоверн|прямых)[а-я]*.{0,60}(идентификац|клиент|модел|данн|сведен|подтверж)|нет данных|данн.{0,100}нет|не найден|не указа[нн]|не раскрыва|не раскрыт|не раскрыты|не идентифицир|клиент.{0,80}не (?:идентифицир|раскрыт|указан)|не дает.{0,40}подтверж|нет основан.{0,80}(утвержд|считать|полагать)|не дает.{0,40}основан.{0,80}(утвержд|считать|полагать)|не является|а не.{0,80}(владел|собственник|эксплуат|перевозчик)|не собственник|не доказательств.{0,30}собственн|не доказательство.{0,50}собственн|роль.{0,30}(оператор|посредник).{0,80}(?:а не|не явля)|только.{0,30}(канал|каталог|карточк)|без.{0,50}(конкретн.{0,20}(клиент|ремонт|сделк)|подтвержден)|требует дополнительн|требуется дополнительн|уровень b|уровень c|а не a|собственн.{0,40}(парк|эксплуатац).{0,40}не подтвержд|доказательств.{0,80}нет|прямых сведений.{0,80}не найден/;
  const farmImplementOnly =
    /(прицепн.{0,20}агрегат|плуг|сеялк|опрыскивател|разбрасывател).{0,120}/;
  const priorityTrailerModel =
    /(тонар\s*\d{3,5}|grunwald\s*[a-zа-я0-9-]+|kogel\s*[a-zа-я0-9-]+|schmitz\s*[a-zа-я0-9-]+|wielton\s*[a-zа-я0-9-]+|krone\s*[a-zа-я0-9-]+|пс[- ]?\d{1,3}[а-яa-z-]*|пст[- ]?\d{1,3}[а-яa-z-]*|ts\s*\d{2,3})/i;
  const genericTrailerIdentification =
    /((полуприцеп|прицеп).{0,50}(марка|модель|тип|серия|идентификатор).{0,50}[a-zа-я0-9-]{2,})|((марка|модель|тип|серия).{0,50}[a-zа-я0-9-]{2,}.{0,50}(полуприцеп|прицеп))/i;
  // A driver-operation signal is valid only when the SAME evidence note
  // contains all three elements: driver/vacancy + CE/E category + trailer.
  // Order is irrelevant, but none of the three may be omitted.
  const ceTrailerJob =
    /(?=[\s\S]*(?:водител|ваканси))(?=[\s\S]*категори.{0,12}(?:е|e|ce|cе))(?=[\s\S]*(?:полуприцеп|прицеп|тонар))/i;
  const trailerFleet =
    /(парк|автопарк|наличие|на балансе|в собственности|имеет|эксплуатирует|эксплуатаци).{0,100}(полуприцеп|прицеп|тонар)|((полуприцеп|прицеп|тонар).{0,100}(парк|автопарк|наличие|на балансе|в собственности|эксплуатирует|эксплуатаци))/;
  // Объявление об услуге ремонта/обслуживания не подтверждает выполненный
  // ремонт конкретной техники. Не приравниваем каталог сервиса к сделке.
  const trailerCommerce =
    /(продает|продаем|продаж[а-я]*|лизинг|лизингует|сдает в аренду|аренда).{0,100}(полуприцеп|прицеп|тонар)|((полуприцеп|прицеп|тонар).{0,100}(продает|продаем|продаж[а-я]*|лизинг|лизингует|сдает в аренду|аренда))/;
  const serviceOffering =
    /(сервис|сто|автосервис|ремонт|обслужив|диагностик|услуг|каталог|карточк|специализац)/;
  const specificServiceEvent =
    /(выполн(ен|ены|ила|или)|отремонтирован|проведен.{0,25}ремонт|заказ.наряд|акт выполненн|договор.{0,40}ремонт|контракт.{0,40}ремонт|закупк.{0,40}ремонт|тендер.{0,40}ремонт|клиент.{0,70}(полуприцеп|прицеп)|заказчик.{0,70}(полуприцеп|прицеп))/;
  const serviceMarketingOnly =
    /(оказыва.{0,30}услуг|предлага.{0,30}(ремонт|услуг)|перечень услуг|указан.{0,40}(ремонт|услуг)|заявлен.{0,40}(ремонт|услуг)|карточк.{0,70}ремонт|специализиру.{0,50}ремонт)/;

  let aEvidence = "";
  let aRule = "";
  const aCandidates = [];

  for (const [noteIndex, note] of notes.entries()) {
    if (speculative.test(note) || negativeAEvidence.test(note)) continue;
    // Ownership/lease/procurement of someone else's trailer is not direct A.
    if (/(?:сторонн|треть[еёи]го|чуж|подрядчик).{0,80}(?:прицеп|полуприцеп)|(?:прицеп|полуприцеп).{0,80}(?:сторонн|треть[еёи]го|чуж|подрядчик)/.test(note) &&
        !/(?:собственн.{0,30}(?:прицеп|полуприцеп)|(?:прицеп|полуприцеп).{0,30}в собственности|на балансе|собственн.{0,20}парк)/.test(note)) continue;

    const cargoTrailerMention =
      /(полуприцеп|прицеп[- ]?(зерновоз|самосвал)|самосвальн.{0,20}прицеп|тонар|kogel|krone|schmitz|wielton|grunwald|пс[- ]?\d|пст[- ]?\d|пптс[- ]?\d)/i.test(note);
    if (farmImplementOnly.test(note) && !cargoTrailerMention) continue;

    const trailer = hasAnyPattern(note, QUAL_TRAILER_PATTERNS);
    const trailerAction = hasAnyPattern(note, QUAL_TRAILER_ACTION_PATTERNS);
    const explicitVinOrPlate =
      /(vin|госномер|гос номер).{0,60}(полуприцеп|прицеп)|(полуприцеп|прицеп).{0,60}(vin|госномер|гос номер)/.test(note);
    const tractorTrailerOperation =
      /(тягач|седельн).{0,100}(полуприцеп|прицеп|тонар)|(полуприцеп|прицеп|тонар).{0,100}(тягач|седельн)/.test(note) &&
      /(эксплуат|работа|рейс|перевоз|парк|водител|автопоезд)/.test(note);
    const freightTrailerContext =
      /(полуприцеп|тонар|kogel|krone|schmitz|wielton|grunwald|пс[- ]?\d|пст[- ]?\d|низкорамн.{0,30}(прицеп|полуприцеп)|тяжеловозн.{0,30}(прицеп|полуприцеп)|грузов.{0,35}(прицеп|полуприцеп)|(прицеп|полуприцеп).{0,35}грузов)/i.test(note);
    const explicitTrailerProcurement =
      freightTrailerContext &&
      (
        /(закупк|тендер|поставк|приобрет|приобрел|приобрела|приобрели|купил|куплен|контракт|договор).{0,140}(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald)/i.test(note) ||
        /(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald).{0,140}(закупк|тендер|поставк|приобрет|приобрел|приобрела|приобрели|купил|куплен|контракт|договор)/i.test(note)
      );
    const explicitTrailerOwnership =
      freightTrailerContext &&
      (
        /(в собственности|на балансе|собственник|собственником|владелец|владельцем|принадлежит|собственн.{0,30}парк|имеет|эксплуатирует|эксплуатаци).{0,120}(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald)/i.test(note) ||
        /(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald).{0,120}(в собственности|на балансе|собственник|собственником|владелец|владельцем|принадлежит|собственн.{0,30}парк|имеет|эксплуатирует|эксплуатаци)/i.test(note)
      );
    // Если запись сообщает лишь об услуге/возможности ремонта, нельзя
    // выдавать её за конкретный заказ, эксплуатацию или выполненную работу.
    const genericServiceOnly =
      serviceOffering.test(note) &&
      !specificServiceEvent.test(note) &&
      (serviceMarketingOnly.test(note) || /ремонт|обслужив|сервис/.test(note)) &&
      !/(приобрел|приобретен|купил|куплен|лизинг|на балансе|эксплуатирует|собственн.{0,30}парк|вин|vin|госномер)/.test(note);
    if (genericServiceOnly) continue;

    const serviceProcurementOnly =
      /(закупк|тендер|контракт|договор).{0,80}услуг.{0,120}(полуприцеп|прицеп)|услуг.{0,120}(закупк|тендер|контракт|договор).{0,120}(полуприцеп|прицеп)/i.test(note);
    const partsOnly =
      /(запчаст|комплектующ|оси|подвеск|тормозн|пневматич).{0,100}(полуприцеп|прицеп)|(полуприцеп|прицеп).{0,100}(запчаст|комплектующ|оси|подвеск|тормозн|пневматич)/i.test(note);
    const sellerOnly =
      /(продает|продаж[а-я]*|продавец|продавцом|предлагает)/i.test(note) &&
      !/(закупк|приобрет|приобрел|купил|в собственности|на балансе|собственн.{0,30}парк|эксплуат)/i.test(note);
    const actualTrailerProcurement = explicitTrailerProcurement && !serviceProcurementOnly && !partsOnly;
    // Some direct buyers appear as a clearly identified lessee of a specific
    // road trailer, even when the separate subject note says "финансовая аренда"
    // rather than repeating "лизингополучатель". Both parts must be in evidence.
    const knownLessee = notes.some((other) =>
      /(?:лизингополучател|арендатор)/.test(other) &&
      /(?:организац|предприяти|компани|ооо|ао|ип|фирм|является|выступа|в роли|роль)/.test(other));
    const specificTrailerLease = directRole && freightTrailerContext &&
      /(?:предмет.{0,35}(?:финансов.{0,20}аренды|лизинг)|договор.{0,55}лизинг|лизингополучател.{0,95}(?:полуприцеп|прицеп|тонар)|лизинг.{0,80}(?:полуприцеп|прицеп|тонар))/i.test(note) &&
      (/(?:лизингополучател)/.test(note) || knownLessee);
    const actualServiceEvent =
      intermediaryRole && trailer && specificServiceEvent.test(note);
    const ongoingTrailerSeller =
      intermediaryRole &&
      /(компания|дилер|центр).{0,80}(продает|продаж[а-я]*).{0,100}(прицепн.{0,20}техник|полуприцеп|прицеп)/i.test(note) &&
      !/(объявлен|карточк|предложени|площадк)/i.test(note);
    const establishedCommercialChannel =
      intermediaryRole &&
      freightTrailerContext &&
      (
        trailerCommerce.test(note) &&
        /(официальн.{0,40}дилер|дилерск.{0,30}центр|trade[- ]?in|аренд.{0,30}выкуп|продаж[а-я]*.{0,40}и аренд|сервисн.{0,30}(центр|дилер))/i.test(note) ||
        ongoingTrailerSeller
      );
    // An advertised item or a price calculator is NOT an executed lease.
    // For A there must be a contract, named customer, or actual handover in
    // the SAME note as the relevant truck trailer. A broader leasing offer
    // still belongs in B/C/review when commercial relevance is established.
    const actualLeaseContract =
      leasingRole &&
      freightTrailerContext &&
      /(договор.{0,50}лизинг|лизингов.{0,50}договор|клиент.{0,100}лизинг|лизингополучател|переда.{0,80}лизинг|лизинг.{0,80}переда)/i.test(note) &&
      !/(?:только|лишь|общ[а-я]*|рекламн[а-я]*).{0,65}(предложени|каталог|описани|карточк)|(?:предложени|каталог|прайс|акци[яию]|спецпредложени).{0,100}(?:не подтвержд|без.{0,30}договор|вместо.{0,30}сделк)/i.test(note);
    const directVinOwnership =
      directRole &&
      explicitVinOrPlate &&
      /(собствен|принадлеж|владел|эксплуат|перевозчик)/i.test(note);

    let matchedRule = "";
    if (directRole) {
      if (specificTrailerLease) matchedRule = "direct_financial_lease";
      else if (actualTrailerProcurement) matchedRule = "direct_procurement";
      else if (explicitTrailerOwnership || trailerFleet.test(note)) matchedRule = "direct_ownership_or_fleet";
      else if (ceTrailerJob.test(note) && !serviceProcurementOnly && !sellerOnly) matchedRule = "direct_driver_operation";
      else if (tractorTrailerOperation && !serviceProcurementOnly && !sellerOnly) matchedRule = "direct_operation";
      else if (directVinOwnership) matchedRule = "direct_vin_ownership";
    } else if (intermediaryRole) {
      const explicitIntermediaryOwnOperation =
        freightTrailerContext &&
        (
          /(в собственности|на балансе|собственник|собственником|собственн.{0,30}парк|имеет собственн|эксплуатирует).{0,120}(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald)/i.test(note) ||
          /(полуприцеп|прицеп|тонар|kogel|krone|schmitz|wielton|grunwald).{0,120}(в собственности|на балансе|собственник|собственником|собственн.{0,30}парк|имеет собственн|эксплуатирует)/i.test(note)
        );
      if (actualTrailerProcurement) matchedRule = "intermediary_completed_transaction";
      else if (actualServiceEvent) matchedRule = "intermediary_completed_service";
      else if (establishedCommercialChannel) matchedRule = "intermediary_established_channel";
      else if (explicitIntermediaryOwnOperation) matchedRule = "intermediary_own_operation";
    } else if (leasingRole) {
      if (actualLeaseContract) matchedRule = "leasing_concrete_contract";
      else if (actualTrailerProcurement) matchedRule = "leasing_concrete_transaction";
    }

    // Selection must enforce the same safety policy as the final quality
    // gate. Otherwise a speculative/negative note can win A ranking, and
    // post-contact QA unnecessarily quarantines a confirmed C cargo owner.
    // Source-bound evidence for a different positive A note is still eligible.
    if (matchedRule) {
      const selectedClaim = rawEvidenceNotes[noteIndex] || note;
      const aExclusion = rejectUnsafeAEvidence(record, note);
      const unsupportedDirectA = directRole && (
        selectedADirectBuyerIsOnlyInference(selectedClaim) ||
        disclaimsSelectedTrailerEvidence(selectedClaim)
      );
      if (aExclusion || unsupportedDirectA) continue;
      aCandidates.push({
        note: selectedClaim,
        rule: matchedRule, index: noteIndex,
        score: rankSafeAEvidence(record, selectedClaim, matchedRule)
      });
    }
  }
  // The first mention is not necessarily the strongest evidence. A court
  // contract naming a legal entity should beat an earlier inference from a
  // vacancy, and the selected quotation retains its original URL case.
  aCandidates.sort((left, right) => right.score - left.score || left.index - right.index);
  if (aCandidates.length) {
    aEvidence = aCandidates[0].note;
    aRule = aCandidates[0].rule;
  }

  // A is evidence-note only. Segment/basis text may support B/C context but
  // must never promote a company to A by itself.

  let grade = "";
  let reason = "";

  if (eligibility.blocked) {
    reason = eligibility.reason;
  } else if (entityTypeExcluded(entityType)) {
    reason = entityType === "government_body"
      ? "Орган власти исключён из коммерческого списка независимо от факта закупки техники."
      : entityType === "budget_institution"
        ? "Бюджетное/казённое учреждение исключено из коммерческого списка."
        : "Публичный оператор исключён настройкой INCLUDE_PUBLIC_OPERATORS.";
  } else if (identityRegionMismatch) {
    reason = "Identity-resolution подтвердил, что организация относится к другому региону; кандидат исключён до A/B/C.";
  } else if (aEvidence) {
    grade = "A";
    reason = "Конкретный evidence-note одновременно подтверждает прицепную/полуприцепную технику и факт сделки, владения, эксплуатации, ремонта или лизинга.";
  } else if (directRole && attributedCarrierTrailerB(record.row).valid) {
    grade = "B";
    reason = "Отдельные evidence-note связывают то же юридическое лицо с выполненной перевозкой и конкретным полуприцепом; владение или лизинг именно этой техникой для A не доказаны.";
  } else if (target && independentBSignals(record.row).valid) {
    grade = "B";
    reason = "В evidence одновременно подтверждены целевой груз/процесс и тяжелая автологистика или эксплуатационный сигнал.";
  } else if (directRole && target && operatingProcess) {
    grade = "C";
    reason = "Подтверждён действующий целевой производственный/грузовой процесс коммерческого грузовладельца; собственная техника или перевозчик пока не установлены.";
  } else if (directRole && namedCargoHaulageCustomerC(record.row)) {
    grade = "C";
    reason = "Подтверждена закупка транспортных услуг для конкретного целевого груза: компания — грузовладелец/заказчик перевозки, а не доказанный владелец полуприцепа.";
  } else if (target && transport) {
    grade = "C";
    reason = "В evidence подтверждены целевой груз/процесс и конкретный транспортно-логистический сигнал, но недостаточно данных для A/B.";
  } else {
    reason = target
      ? "Целевой груз упомянут, но evidence не подтверждает действующий коммерческий процесс или достаточный транспортный сигнал."
      : "Evidence не подтверждает достаточную коммерческую релевантность для A/B/C.";
  }

  return {
    decision: grade ? "include" : "exclude",
    grade,
    reason,
    aEvidence,
    aRule,
    signals: {
      target,
      priorityTarget,
      generalTarget,
      heavy,
      transport,
      operatingProcess,
      entityType,
      legalEligibility: eligibility.method,
      aEvidence: Boolean(aEvidence),
      identityRegionMismatch
    }
  };
}

async function runFinalQualification({
  client,
  records,
  region,
  assertNotCancelled,
  diagnosticPrefix = "final qualification"
}) {
  const decisions = new Map();
  const counts = { A: 0, B: 0, C: 0, excluded: 0 };

  for (let index = 0; index < records.length; index++) {
    if (index % 50 === 0) await assertNotCancelled();
    const record = records[index];
    const decision = deterministicQualificationDecision(record);
    decisions.set(record.id, {
      decision: decision.decision,
      grade: decision.grade,
      reason: decision.reason,
      aEvidence: decision.aEvidence || "",
      aRule: decision.aRule || ""
    });

    if (decision.grade) counts[decision.grade]++;
    else counts.excluded++;
  }

  console.log("[DETERMINISTIC_FINAL_QUALIFICATION] " + JSON.stringify({
    prefix: diagnosticPrefix,
    region,
    total: records.length,
    A: counts.A,
    B: counts.B,
    C: counts.C,
    excluded: counts.excluded
  }));

  return decisions;
}

// Candidate inventory is intentionally NOT a CRM sheet. Strong transport
// candidates with insufficient A/B/C evidence stay recoverable in checkpoint.
function actionableUnqualifiedLead(record) {
  const row = record?.row || {};
  const eligibility = commercialEligibility(row);
  if (eligibility.blocked || identityRegionMismatchFromNotes(qualificationEvidenceNotes(record))) return false;
  const ev = row.__evidence || {};
  const notes = (Array.isArray(ev.notes) ? ev.notes : [])
    .filter((note) => !/^(?:final inn:|identity:|подтвержденный инн:)/i.test(String(note).trim()));
  const urls = Array.isArray(ev.source_urls) ? ev.source_urls : [];
  if (!notes.length || !urls.some((url) => /^https?:\/\//i.test(String(url)))) return false;
  const claim = [row["Техника/сегмент"], ...notes].join(" ").toLowerCase().replace(/ё/g, "е");
  // Evidence of a real carrier, fleet, freight process or operations department.
  return /(грузоперевоз|грузов.{0,25}транспорт|транспортн.{0,20}компани|седельн.{0,20}тягач|полуприцеп|автопарк|автологистик|категори.{0,10}(?:ce|cе|е|e)|водител.{0,35}рейс|фулфилмент|механик.{0,25}транспорт|лизинг.{0,25}тягач|тентованн.{0,25}транспорт|междугородн.{0,30}перевоз|международн.{0,30}перевоз)/i.test(claim);
}

function reviewQueueKey(row) {
  return String(row?.__canonical_id || "") ||
    [normalizeOrgKey(row?.["Организация"]), normalizeInn(row?.["ИНН"])].join("|");
}

function mergedQualificationReviews(existing = [], newly = []) {
  const merged = new Map();
  for (const row of [...existing, ...newly]) {
    if (!row || !String(row["Организация"] || "").trim()) continue;
    if (commercialEligibility(row).blocked) continue;
    const key = reviewQueueKey(row);
    if (!merged.has(key)) merged.set(key, row);
  }
  return [...merged.values()];
}

function applyFinalQualification(records, decisions) {
  const result = {
    direct_buyers: [],
    intermediaries: [],
    leasing: [],
    statistics: [],
    qualification_review: [],
    qualification_excluded: []
  };
  const counts = { A: 0, B: 0, C: 0, excluded: 0 };

  for (const record of records) {
    const decision = decisions.get(record.id);
    if (!decision || decision.decision !== "include" || !decision.grade) {
      counts.excluded++;
      // Preserve every rejected source record in REVIEW or EXCLUDED rather
      // than discarding it before the user can download the final audit.
      const row = { ...record.row };
      row.__decision = actionableUnqualifiedLead(record) ? "manual_review" : "exclude";
      row.__final_grade = "";
      row.__a_evidence = "";
      row.__a_rule = "";
      row.__qualification_origin_sheet = record.sheet;
      row.__decision_reason = String(decision?.reason || "Недостаточно подтверждённой квалификации.");
      row.__evidence = {
        ...(row.__evidence || {}),
        commercial_eligibility: commercialEligibility(row)
      };
      if (row.__decision === "manual_review") result.qualification_review.push(row);
      else result.qualification_excluded.push(row);
      continue;
    }

    const row = { ...record.row };
    row.__final_grade = decision.grade;
    row.__decision = "include";
    row.__decision_reason = decision.reason;
    row.__a_evidence = decision.grade === "A" ? String(decision.aEvidence || "") : "";
    row.__a_rule = decision.grade === "A" ? String(decision.aRule || "") : "";
    row["Основание"] = `${decision.grade} — ${decision.reason}`;
    row.__evidence = { ...(row.__evidence || {}), commercial_eligibility: commercialEligibility(row) };
    populateCommercialActions(row, record.sheet, decision.grade);
    counts[decision.grade]++;

    result[record.sheet].push(row);
  }

  return { result, counts };
}

function buildQualificationCheckpoint(records, decisions) {
  return {
    version: 1,
    records: records.map((record) => {
      const decision = decisions.get(record.id) || {};
      return {
        id: String(record.id || ""),
        canonical_id: String(record.canonical_id || ""),
        organization: String(record?.row?.["Организация"] || ""),
        grade: String(decision.grade || ""),
        decision: String(decision.decision || "exclude"),
        reason: String(decision.reason || ""),
        a_evidence: String(decision.aEvidence || ""),
        a_rule: String(decision.aRule || "")
      };
    })
  };
}

function compareQualificationCheckpoints(previousCheckpoint, currentCheckpoint) {
  const previous = Array.isArray(previousCheckpoint?.records)
    ? previousCheckpoint.records
    : [];
  const current = Array.isArray(currentCheckpoint?.records)
    ? currentCheckpoint.records
    : [];

  const keyFor = (item) =>
    String(item?.id || "").trim() ||
    String(item?.canonical_id || "").trim() ||
    normalizeOrgKey(item?.organization || "");

  const previousByKey = new Map(
    previous.map((item) => [keyFor(item), item]).filter(([key]) => key)
  );
  const currentByKey = new Map(
    current.map((item) => [keyFor(item), item]).filter(([key]) => key)
  );
  const transitions = {};
  const changed = [];
  let unchanged = 0;
  let added = 0;
  let removed = 0;

  for (const [key, now] of currentByKey.entries()) {
    const before = previousByKey.get(key);
    if (!before) {
      added++;
      continue;
    }

    const from = String(before.grade || "EXCLUDE").toUpperCase() || "EXCLUDE";
    const to = String(now.grade || "EXCLUDE").toUpperCase() || "EXCLUDE";

    if (from === to) {
      unchanged++;
      continue;
    }

    const transition = `${from}->${to}`;
    transitions[transition] = (transitions[transition] || 0) + 1;
    changed.push({
      id: String(now.id || before.id || ""),
      canonical_id: String(now.canonical_id || before.canonical_id || ""),
      organization: String(now.organization || before.organization || ""),
      from,
      to,
      previous_reason: String(before.reason || ""),
      current_reason: String(now.reason || "")
    });
  }

  for (const key of previousByKey.keys()) {
    if (!currentByKey.has(key)) removed++;
  }

  return {
    previous_total: previousByKey.size,
    current_total: currentByKey.size,
    unchanged,
    changed_count: changed.length,
    added,
    removed,
    transitions,
    changed
  };
}

class WebBudgetStopError extends Error {
  constructor(scope, used, limit, totalUsed, totalLimit) {
    super(`WEB_BUDGET_STOP:${scope}:${used}/${limit}:total=${totalUsed}/${totalLimit}`);
    this.name = "WebBudgetStopError";
    this.code = "WEB_BUDGET_STOP";
    this.scope = scope;
    this.used = used;
    this.limit = limit;
    this.totalUsed = totalUsed;
    this.totalLimit = totalLimit;
  }
}

function webBudgetScope(label = "", client = null) {
  return researchWebScope(label, client?.__webBudget?.kind || "quality");
}
function createFullWebBudget() {
  const limits = fullWebLimits();
  const used = Object.fromEntries(Object.keys(limits).map((key) => [key, 0]));
  return {
    limits, used, reserved: { ...used },
    warned: new Set(), stopped: new Set(), kind: "full"
  };
}

function createQualityWebBudget() {
  return {
    limits: {
      stage1: 50,
      stage2: 40,
      identity: 30,
      total: 120
    },
    used: {
      stage1: 0,
      stage2: 0,
      identity: 0,
      geography: 0,
      other: 0,
      total: 0
    },
    warned: new Set(),
    stopped: new Set(),
    reserved: { stage1: 0, stage2: 0, identity: 0, geography: 0, other: 0, total: 0 },
    kind: "quality"
  };
}

function publicWebBudgetState(budget) {
  if (!budget) return null;
  return {
    limits: { ...budget.limits },
    used: { ...budget.used },
    reserved: { ...(budget.reserved || {}) }
  };
}

function budgetLimitForScope(budget, scope) {
  return Number(budget?.limits?.[scope] || 0);
}

function estimatedApiCostUsd(client) {
  const usage = tokenUsageSnapshot(client);
  const input = Math.max(0, usage.input_tokens - usage.cached_input_tokens);
  const cached = usage.cached_input_tokens;
  const output = usage.output_tokens;
  return Number(((input * Number(process.env.OPENAI_ESTIMATE_INPUT_USD_PER_M || 0.2)
    + cached * Number(process.env.OPENAI_ESTIMATE_CACHED_USD_PER_M || 0.02)
    + output * Number(process.env.OPENAI_ESTIMATE_OUTPUT_USD_PER_M || 1.2)) / 1000000
    + webUsageSnapshot(client) * OPENAI_WEB_SEARCH_COST_PER_CALL).toFixed(4));
}

// Reservations happen synchronously BEFORE each concurrent API request.
// Actual tool calls are still taken from the Responses API usage diagnostics.
function reserveWebBudgetBeforeCall(client, diagnosticLabel, requestedTools = 2) {
  const limitUsd = costEnvLimitUsd();
  const price = OPENAI_WEB_SEARCH_COST_PER_CALL || 0.01;
  const spent = estimatedApiCostUsd(client);
  const budget = client?.__webBudget;
  const scope = webBudgetScope(diagnosticLabel, client);
  const requested = Math.max(1, Math.min(8, Math.floor(Number(requestedTools || 2))));
  const reservedTotal = Number(budget?.reserved?.total || 0);
  // A small concurrency margin prevents concurrent requests exhausting token
  // budget just before their outputs are returned; it is not a price guarantee.
  const cashAvailable = Math.floor(Math.max(0,
    limitUsd - spent - reservedTotal * price - 0.15) / price);
  const limitAvailable = (key) => {
    if (!budget || !Object.prototype.hasOwnProperty.call(budget.limits, key)) {
      return Infinity;
    }
    return Number(budget.limits[key]) -
      Number(budget.used[key] || 0) - Number(budget.reserved?.[key] || 0);
  };
  // Responses may contain one more web_search_call than max_tool_calls.
  // Reserve that empirically observed overcall BEFORE concurrent requests,
  // rather than discovering an overrun after the global cap is exhausted.
  const overcallBuffer = budget ? 1 : 0;
  // A recent paid run reached the shared cap before contacts were complete.
  // Keep a small reserve from OPTIONAL enrichment only; mandatory identity
  // and broad discovery are unaffected. This reserve is within existing caps.
  const optionalEnrichment = budget?.kind === "full" && scope === "enrichment";
  const contactHold = optionalEnrichment ? protectedContactAllowance() :
    { webCalls: 0, estimatedUsd: 0 };
  const remainingContactPhase = Math.max(0, limitAvailable("contacts"));
  const protectedWebCalls = Math.min(contactHold.webCalls, remainingContactPhase);
  const protectedCashSlots = Math.max(protectedWebCalls,Math.ceil(contactHold.estimatedUsd / price));
  const contactStageHold=budget?.kind==="full"?
    contactRequestReserve(budget.contactStageHold,diagnosticLabel,scope):0;
  const hardCashAfterBuffer = cashAvailable - overcallBuffer;
  const hardTotalAfterBuffer = limitAvailable("total") - overcallBuffer;
  const hardScopeAfterBuffer = limitAvailable(scope) - overcallBuffer;
  const scopeAfterBuffer = hardScopeAfterBuffer - contactStageHold;
  const cashAfterBuffer = hardCashAfterBuffer - protectedCashSlots - contactStageHold;
  const totalAfterBuffer = hardTotalAfterBuffer - protectedWebCalls - contactStageHold;
  const free = Math.min(requested, cashAfterBuffer,
    totalAfterBuffer, scopeAfterBuffer);
  if (free < 1) {
    const exhausted = hardCashAfterBuffer < 1 ? "estimated_cost_usd" :
      hardTotalAfterBuffer < 1 ? "total" :
      hardScopeAfterBuffer < 1 ? scope :
      contactStageHold>0 ? "contact_recovery_reservation" : "contact_reservation";
    console.error("[RESEARCH_WEB_BUDGET_DEFER] " + JSON.stringify({
      scope, reason: exhausted, cost_usd: spent, cost_cap_usd: limitUsd,
      contact_reserved_web: protectedWebCalls,
      contact_reserved_estimated_usd: Math.max(contactHold.estimatedUsd,protectedWebCalls*price),
      contact_stage_reserved_web:contactStageHold,
      used: budget?.used || {}, reserved: budget?.reserved || {}
    }));
    throw new WebBudgetStopError(
      exhausted, exhausted === "estimated_cost_usd" ? spent :
        Number(budget?.used?.[exhausted] || 0),
      exhausted === "estimated_cost_usd" ? limitUsd :
        Number(budget?.limits?.[exhausted] || 0),
      Number(budget?.used?.total || 0),
      Number(budget?.limits?.total || 0)
    );
  }
  const calls = Math.floor(free);
  const reservedCalls = calls + overcallBuffer;
  if (budget) {
    if (!budget.reserved) budget.reserved = {};
    budget.reserved[scope] = Number(budget.reserved[scope] || 0) + reservedCalls;
    budget.reserved.total = Number(budget.reserved.total || 0) + reservedCalls;
  }
  return { scope, calls, reservedCalls, budget };
}

function releaseWebBudgetReservation(reservation) {
  if (!reservation?.budget) return;
  const { budget, scope, calls, reservedCalls = calls } = reservation;
  budget.reserved[scope] = Math.max(0, Number(budget.reserved[scope] || 0) - reservedCalls);
  budget.reserved.total = Math.max(0, Number(budget.reserved.total || 0) - reservedCalls);
}

function recordWebUsage(client, diagnosticLabel, calls) {
  const amount = Math.max(0, Number(calls || 0));
  if (!amount) return;
  if (!client.__webUsage) {
    client.__webUsage = { total: 0, by_scope: {} };
  }
  const scope = webBudgetScope(diagnosticLabel, client);
  client.__webUsage.total = Number(client.__webUsage.total || 0) + amount;
  client.__webUsage.by_scope[scope] =
    Number(client.__webUsage.by_scope[scope] || 0) + amount;
}

function webUsageSnapshot(client) {
  return Number(client?.__webUsage?.total || 0);
}

function webYieldMetrics(webCalls, unique, strong) {
  const calls = Math.max(0, Number(webCalls || 0));
  return {
    web_calls: calls,
    estimated_web_cost_usd: Number((calls * OPENAI_WEB_SEARCH_COST_PER_CALL).toFixed(4)),
    unique_per_web: calls ? Number((Number(unique || 0) / calls).toFixed(3)) : null,
    strong_per_web: calls ? Number((Number(strong || 0) / calls).toFixed(3)) : null
  };
}

function stageRecoveryEvidenceOriented(stageIndex) {
  return stageIndex === 1 || stageIndex === 6;
}

function recoveryBranchIsSaturated(stageIndex, item) {
  if (!stageRecoveryEvidenceOriented(stageIndex)) return false;
  const familyCount = Object.values(item?.sourceFamilies || {})
    .filter((value) => Number(value || 0) > 0).length;
  return (
    (Number(item?.preliminaryA || 0) >= 2 || Number(item?.qualityScore || 0) >= 8) &&
    familyCount >= 2
  );
}

function recordWebBudgetUsage(client, diagnosticLabel, calls) {
  const budget = client?.__webBudget;
  const amount = Math.max(0, Number(calls || 0));
  if (!budget || !amount) return;

  const scope = webBudgetScope(diagnosticLabel, client);
  budget.used[scope] = Number(budget.used[scope] || 0) + amount;
  budget.used.total = Number(budget.used.total || 0) + amount;

  const checks = [
    { key: scope, used: budget.used[scope], limit: budgetLimitForScope(budget, scope) },
    { key: "total", used: budget.used.total, limit: Number(budget.limits.total || 0) }
  ];

  for (const check of checks) {
    if (!check.limit) continue;
    const ratio = check.used / check.limit;
    if (ratio >= 0.8 && !budget.warned.has(check.key)) {
      budget.warned.add(check.key);
      console.log("[WEB_BUDGET_WARNING] " + JSON.stringify({
        scope: check.key,
        used: check.used,
        limit: check.limit,
        total_used: budget.used.total,
        total_limit: budget.limits.total
      }));
    }
    if (check.used >= check.limit && !budget.stopped.has(check.key)) {
      budget.stopped.add(check.key);
      console.log("[WEB_BUDGET_STOP] " + JSON.stringify({
        scope: check.key,
        used: check.used,
        limit: check.limit,
        total_used: budget.used.total,
        total_limit: budget.limits.total
      }));
    }
  }
}

function isWebBudgetStop(error) {
  return error?.code === "WEB_BUDGET_STOP" || error?.name === "WebBudgetStopError";
}

function diagnosticRowCount(data) {
  return (
    (Array.isArray(data?.direct_buyers) ? data.direct_buyers.length : 0) +
    (Array.isArray(data?.intermediaries) ? data.intermediaries.length : 0) +
    (Array.isArray(data?.leasing) ? data.leasing.length : 0)
  );
}

function diagnosticEvidenceUrlCount(data) {
  let count = 0;
  for (const row of [
    ...(data?.direct_buyers || []),
    ...(data?.intermediaries || []),
    ...(data?.leasing || [])
  ]) {
    count += Array.isArray(row?.__evidence?.source_urls)
      ? row.__evidence.source_urls.length
      : 0;
  }
  return count;
}

function diagnosticDiscoveryRows(data) {
  const rows = [];
  for (const [sheet, values] of [
    ["direct_buyers", data?.direct_buyers || []],
    ["intermediaries", data?.intermediaries || []],
    ["leasing", data?.leasing || []]
  ]) {
    for (const row of values) {
      rows.push({
        sheet,
        organization: String(row?.["Организация"] || "").trim(),
        city: String(row?.["Город/район"] || "").trim(),
        segment: String(row?.["Техника/сегмент"] || "").trim(),
        basis: String(row?.["Основание"] || "").trim(),
        evidence: {
          source_urls: Array.isArray(row?.__evidence?.source_urls)
            ? row.__evidence.source_urls.map(String)
            : [],
          notes: Array.isArray(row?.__evidence?.notes)
            ? row.__evidence.notes.map(String)
            : []
        }
      });
    }
  }
  return rows;
}

function emptyTokenUsage() {
  return {
    input_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    cached_input_tokens: 0,
    total_tokens: 0
  };
}

function tokenUsageSnapshot(client) {
  return { ...emptyTokenUsage(), ...(client?.__tokenUsage || {}) };
}

function recordTokenUsage(client, usage) {
  if (!client || !usage) return;
  if (!client.__tokenUsage) client.__tokenUsage = emptyTokenUsage();
  const input = Number(usage?.input_tokens || 0);
  const output = Number(usage?.output_tokens || 0);
  const total = Number(usage?.total_tokens || input + output);
  client.__tokenUsage.input_tokens += input;
  client.__tokenUsage.output_tokens += output;
  client.__tokenUsage.reasoning_tokens += Number(
    usage?.output_tokens_details?.reasoning_tokens || 0
  );
  client.__tokenUsage.cached_input_tokens += Number(
    usage?.input_tokens_details?.cached_tokens || 0
  );
  client.__tokenUsage.total_tokens += total;
}

function tokenUsageDelta(after, before) {
  const result = {};
  for (const key of Object.keys(emptyTokenUsage())) {
    result[key] = Math.max(0, Number(after?.[key] || 0) - Number(before?.[key] || 0));
  }
  return result;
}

function diagnosticToolCounts(response) {
  const counts = {};
  for (const item of response?.output || []) {
    const type = String(item?.type || "unknown");
    if (!type.endsWith("_call")) continue;
    counts[type] = (counts[type] || 0) + 1;
  }
  return counts;
}

function diagnosticWebQueries(response) {
  const queries = [];
  for (const item of response?.output || []) {
    if (item?.type !== "web_search_call") continue;
    const action = item?.action || {};
    if (typeof action.query === "string" && action.query.trim()) {
      queries.push(action.query.trim());
    }
    if (Array.isArray(action.queries)) {
      for (const query of action.queries) {
        if (typeof query === "string" && query.trim()) queries.push(query.trim());
      }
    }
  }
  return [...new Set(queries)];
}

function compactDiagnosticQuery(input, explicitLabel = "") {
  if (explicitLabel) return explicitLabel;
  return String(input || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

async function askJson(client, {
  input,
  model = MODEL,
  maxOutputTokens = RESEARCH_MAX_OUTPUT_TOKENS,
  webSearch = false,
  fileSearchVectorStoreId = "",
  diagnosticLabel = "",
  responseSchema = null,
  schemaName = "structured_output",
  allowJsonRepair = true,
  maxToolCalls = null,
  timeoutMs = null
}) {
  const request = {
    model,
    input,
    max_output_tokens: maxOutputTokens
  };
  if (responseSchema) {
    request.text = {
      format: {
        type: "json_schema",
        name: schemaName,
        strict: true,
        schema: responseSchema
      }
    };
  }
  const tools = [];
  if (webSearch) tools.push({ type: "web_search" });
  if (fileSearchVectorStoreId) {
    tools.push({
      type: "file_search",
      vector_store_ids: [fileSearchVectorStoreId],
      max_num_results: COURT_FILE_SEARCH_MAX_RESULTS
    });
  }
  if (tools.length) {
    request.tools = tools;
    request.tool_choice = "required";
    if (Number.isFinite(Number(maxToolCalls)) && Number(maxToolCalls) > 0) {
      request.max_tool_calls = Math.floor(Number(maxToolCalls));
    }
  }

  let requestSignal = client.__jobSignal || null;
  if (Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0) {
    const timeoutSignal = AbortSignal.timeout(Math.floor(Number(timeoutMs)));
    requestSignal = requestSignal
      ? AbortSignal.any([requestSignal, timeoutSignal])
      : timeoutSignal;
  }
  const requestOptions = requestSignal ? { signal: requestSignal } : undefined;
  const startedAt = Date.now();
  const query = compactDiagnosticQuery(input, diagnosticLabel);

  const webReservation = webSearch
    ? reserveWebBudgetBeforeCall(client, diagnosticLabel, maxToolCalls || 4)
    : null;
  if (webReservation) request.max_tool_calls = webReservation.calls;

  try {
    const response = await client.responses.create(request, requestOptions);
    const usage = response?.usage || {};
    recordTokenUsage(client, usage);
    const stopReason =
      response?.incomplete_details?.reason ||
      (response?.status === "completed" ? "completed" : response?.status || "unknown");
    const toolCounts = diagnosticToolCounts(response);
    if (webSearch) {
      const webCalls = Number(toolCounts.web_search_call || 0);
      // OpenAI may return more tool-call output items than the requested
      // max_tool_calls. Report observed usage; do not cap away billable calls.
      if (Number(request.max_tool_calls) > 0 && webCalls > Number(request.max_tool_calls)) {
        console.warn("[WEB_TOOL_CALL_OVER_LIMIT] " + JSON.stringify({
          query: diagnosticLabel, requested_max: request.max_tool_calls,
          observed_calls: webCalls, cumulative_before: webUsageSnapshot(client)
        }));
      }
      recordWebUsage(client, diagnosticLabel, webCalls);
      recordWebBudgetUsage(
        client,
        diagnosticLabel,
        webCalls
      );
    }

    let parsed = null;
    let parseError = "";
    let repaired = false;
    let repairUsage = null;
    try {
      parsed = parseJson(response.output_text || "");
    } catch (error) {
      parseError = error?.message || "parse error";

      if (
        allowJsonRepair &&
        response.status === "completed" &&
        String(response.output_text || "").trim()
      ) {
        try {
          const repairStartedAt = Date.now();
          const repairRequest = {
            model,
            input:
              "Исправь ТОЛЬКО синтаксис/структуру следующего ответа JSON. " +
              "Не добавляй новые факты, компании, URL или выводы. " +
              "Сохрани всю информацию исходного ответа, которую можно однозначно восстановить.\n\n" +
              String(response.output_text || ""),
            max_output_tokens: Math.min(maxOutputTokens, 12000)
          };
          if (responseSchema) {
            repairRequest.text = {
              format: {
                type: "json_schema",
                name: schemaName + "_repair",
                strict: true,
                schema: responseSchema
              }
            };
          } else {
            repairRequest.text = { format: { type: "json_object" } };
          }

          const repairedResponse = await client.responses.create(
            repairRequest,
            requestOptions
          );
          repairUsage = repairedResponse?.usage || null;
          recordTokenUsage(client, repairUsage);
          if (!repairedResponse.status || repairedResponse.status === "completed") {
            parsed = parseJson(repairedResponse.output_text || "");
            repaired = true;
            parseError = "";
            console.log("[OPENAI_JSON_REPAIR] " + JSON.stringify({
              query,
              model,
              schema_name: responseSchema ? schemaName : null,
              duration_ms: Date.now() - repairStartedAt,
              input_tokens: repairUsage?.input_tokens ?? null,
              output_tokens: repairUsage?.output_tokens ?? null,
              reasoning_tokens: repairUsage?.output_tokens_details?.reasoning_tokens ?? null,
              rows_recovered: diagnosticRowCount(parsed)
            }));
          }
        } catch (repairError) {
          if (isOpenAIBillingStop(repairError)) throw repairError;
          console.error("[OPENAI_JSON_REPAIR] " + JSON.stringify({
            query,
            model,
            schema_name: responseSchema ? schemaName : null,
            status: "error",
            error: repairError?.message || String(repairError)
          }));
        }
      }
    }

    console.log("[OPENAI_DIAG] " + JSON.stringify({
      query,
      model,
      web_search: webSearch,
      file_search: Boolean(fileSearchVectorStoreId),
      structured_output: Boolean(responseSchema),
      schema_name: responseSchema ? schemaName : null,
      initial_prompt_chars: String(input || "").length,
      max_output_tokens: maxOutputTokens,
      max_tool_calls: maxToolCalls,
      timeout_ms: timeoutMs,
      status: response?.status || "",
      stop_reason: stopReason,
      duration_ms: Date.now() - startedAt,
      input_tokens: usage?.input_tokens ?? null,
      output_tokens: usage?.output_tokens ?? null,
      total_tokens: usage?.total_tokens ?? (
        Number(usage?.input_tokens || 0) + Number(usage?.output_tokens || 0)
      ),
      reasoning_tokens: usage?.output_tokens_details?.reasoning_tokens ?? null,
      cached_input_tokens: usage?.input_tokens_details?.cached_tokens ?? null,
      repair_total_tokens: repairUsage
        ? Number(repairUsage?.total_tokens || (
            Number(repairUsage?.input_tokens || 0) + Number(repairUsage?.output_tokens || 0)
          ))
        : 0,
      cumulative_tokens: tokenUsageSnapshot(client),
      estimated_api_cost_usd: estimatedApiCostUsd(client),
      tool_calls: toolCounts,
      web_search_queries: diagnosticWebQueries(response),
      output_chars: String(response?.output_text || "").length,
      rows_returned: parsed ? diagnosticRowCount(parsed) : null,
      evidence_urls: parsed ? diagnosticEvidenceUrlCount(parsed) : null,
      json_repaired: repaired,
      repair_input_tokens: repairUsage?.input_tokens ?? null,
      repair_output_tokens: repairUsage?.output_tokens ?? null,
      parse_error: parseError || null
    }));

    if (response.status && response.status !== "completed") {
      throw new Error(`OpenAI response status: ${response.status}; reason: ${stopReason}`);
    }
    if (parseError) throw new Error(parseError);
    return parsed;
  } catch (error) {
    if (isOpenAIBillingStop(error)) {
      error.code = "OPENAI_BILLING_STOP";
    }
    console.error("[OPENAI_DIAG] " + JSON.stringify({
      query,
      model,
      web_search: webSearch,
      file_search: Boolean(fileSearchVectorStoreId),
      structured_output: Boolean(responseSchema),
      schema_name: responseSchema ? schemaName : null,
      initial_prompt_chars: String(input || "").length,
      max_output_tokens: maxOutputTokens,
      timeout_ms: timeoutMs,
      status: "error",
      stop_reason: client.__jobSignal?.aborted ? "cancelled" : "error",
      duration_ms: Date.now() - startedAt,
      error: error?.message || String(error)
    }));
    throw error;
  } finally {
    releaseWebBudgetReservation(webReservation);
  }
}

function askResearch(
  client,
  input,
  maxOutputTokens = RESEARCH_MAX_OUTPUT_TOKENS,
  diagnosticLabel = "",
  maxToolCalls = 4
) {
  return askJson(client, {
    input,
    model: MODEL,
    maxOutputTokens,
    webSearch: true,
    responseSchema: DISCOVERY_SCHEMA,
    schemaName: "research_discovery",
    diagnosticLabel,
    maxToolCalls
  });
}

function askWithoutSearch(client, input, model, maxOutputTokens) {
  return askJson(client, {
    input,
    model,
    maxOutputTokens,
    webSearch: false
  });
}

function askTargetedSearch(client, input, timeoutMs = ENRICHMENT_SEARCH_TIMEOUT_MS, maxToolCalls = 2) {
  return askJson(client, {
    input,
    model: TARGETED_SEARCH_MODEL,
    maxOutputTokens: TARGETED_SEARCH_MAX_OUTPUT_TOKENS,
    webSearch: true,
    maxToolCalls,
    diagnosticLabel: "targeted enrichment | single",
    timeoutMs
  });
}

function contactSearchPrompt(row, region, kind = "contacts") {
  const organization = String(row?.["Организация"] || "").trim();
  const inn = normalizeInn(row?.["ИНН"]);
  const exactQuery = [
    organization,
    inn,
    kind === "phone" || !hasConfirmedPhone(row) ? "телефон контакты" : ["контакты",
      !companyEmailCell(row)?"электронная почта email":"",
      !hasConfirmedLeader(row)?"руководитель":""].filter(Boolean).join(" ")
  ].filter(Boolean).join(" ");

  return `ПОИСК КОНТАКТОВ ОДНОЙ КОМПАНИИ.
РЕГИОН: ${region}
ОРГАНИЗАЦИЯ: ${organization}
ИНН: ${inn || "не подтверждён"}
НЕЗАПОЛНЕННЫЕ ПОЛЯ: ${[!hasConfirmedPhone(row)?"телефон":"",!companyEmailCell(row)?"email":"",!hasConfirmedLeader(row)?"руководитель / ЛПР":""].filter(Boolean).join(", ")}.

ОБЯЗАТЕЛЬНЫЙ ПЕРВИЧНЫЙ ЗАПРОС: "${exactQuery}".
Используй web_search. Приоритет: официальный сайт/страница контактов, официальный реестр/документ, устойчивый бизнес-реестр.
Возвращай телефон ТОЛЬКО если он явно относится к этому юрлицу/ИНН. Не используй номер одноимённой или связанной компании.
Руководителя/ЛПР возвращай отдельно от телефона и только при явной привязке к этому юрлицу.
Российские телефоны нормализуй к 7XXXXXXXXXX. Несколько телефонов — отдельными элементами массива.
${kind==="phone"?"ЭТО ПОВТОРНЫЙ ПОИСК ТОЛЬКО ТЕЛЕФОНА. Найди номер организации по ИНН и названию, предпочтительно из другого публичного источника. Не трать запрос на email или руководителя. Если номер не подтверждён, оставь phones пустым.":!hasConfirmedPhone(row)?"ГЛАВНАЯ ЦЕЛЬ — найти хотя бы один действующий публичный телефон именно этого юридического лица. Сначала ищи телефон; email и руководителя извлекай лишь из тех же результатов, если они подтверждены. Не заменяй поиск телефона поиском email или директора.":"Телефон уже есть; ищи независимо только незаполненные email и руководителя. Не угадывай домен или адрес."}
Предпочитай публичные рабочие контакты закупок, снабжения, транспортного отдела и главного механика. Не подменяй их чужими номерами.
Возвращай organization точно из задания и inn только при подтверждённой привязке. Для каждого ответа укажи конкретную страницу источника; если источник не найден, не выдавай его за подтверждённую проверку.
Не выдумывай и не дополняй цифры.
Верни ТОЛЬКО JSON по схеме.`;
}

function compactContactBatchTarget(row) {
  const evidence = row?.__evidence || {};
  return {
    id: checkpointRowId(row),
    organization: String(row?.["Организация"] || "").slice(0, 170),
    inn: normalizeInn(row?.["ИНН"]),
    city: String(row?.["Город/район"] || "").slice(0, 110),
    need_phone: !hasConfirmedPhone(row),
    need_email: !companyEmailCell(row),
    need_leader: !hasConfirmedLeader(row),
    official_urls: (Array.isArray(evidence.source_urls) ? evidence.source_urls : [])
      .filter((url) => /^https?:\/\//i.test(String(url))).slice(0, 2)
  };
}
async function searchContactBatchWithWeb({ client, rows, region, deadlineAt }) {
  const remaining = deadlineRemaining(deadlineAt);
  if (remaining <= 8000) throw new Error("CONTACT_BATCH_DEADLINE");
  // Homogeneous primary cohorts keep telephone queries focused, without
  // increasing the number of tools allowed per existing paid batch.
  const phoneFirst=rows.some(row=>!hasConfirmedPhone(row));
  const response = await askJson(client, {
    input: "ПАКЕТНЫЙ ПОИСК КОНТАКТОВ. РЕГИОН: " + region +
      "\nКОМПАНИИ: " + JSON.stringify(rows.map(compactContactBatchTarget)) +
      "\nИспользуй только 1–2 общих web_search на пакет. Возвращай отдельные элементы по id/ИНН. " +
      "Убедись в строгой принадлежности телефона или руководителя К ЭТОМУ юрлицу, а не группе, филиалу, чужому перевозчику или одноимённой компании. " +
      (phoneFirst?
        "ГЛАВНАЯ ЦЕЛЬ ПАКЕТА — телефоны. Для каждого need_phone=true включай точное название и ИНН в телефонный поиск. Сначала найди хотя бы один публичный рабочий номер; email и ЛПР извлекай только попутно. Не расходуй web_search на email или руководителя вместо телефона. ":
        "Телефоны этих организаций уже найдены. Ищи только незаполненные email и руководителя. ") +
      "Для найденных контактов обязательны точные source_urls, привязанные к этому ИНН. Приоритет — закупки, снабжение, транспорт, главный механик, затем общий телефон или приёмная. Не подтверждены — оставь phones=[], emails=[], leader='' и status='not_found'. " +
      "Не выполняй отдельный web_search ради каждого телефона или директора. " +
      "Верни компактный JSON строго по схеме. Обязателен один элемент для КАЖДОГО id, включая not_found. " +
      "Не пропускай компании. Для неподтверждённых контактов используй пустые поля, не длинные пояснения. " +
      "Для найденных данных максимум две конкретные страницы-источника, короткое примечание. " +
      "Не изобретай источники для заполнения обязательных полей.",
    model: TARGETED_SEARCH_MODEL,
    maxOutputTokens: Math.min(OPENAI_MAX_OUTPUT_TOKENS,
      Math.max(CONTACT_SEARCH_MAX_OUTPUT_TOKENS, 3200, rows.length*900)),
    webSearch: true,
    responseSchema: CONTACT_BATCH_SCHEMA,
    schemaName: "contact_batch_search",
    maxToolCalls: CONTACT_BATCH_SETTINGS.batchWebCalls,
    diagnosticLabel: "contact batch | " + rows.length + " companies",
    timeoutMs: Math.min(CONTACT_SEARCH_TIMEOUT_MS * 2, Math.max(5000, remaining - 3000)),
    allowJsonRepair: false
  });
  const byId = new Map();
  for (const item of Array.isArray(response?.items) ? response.items : []) {
    const id = String(item?.id || "");
    if (id && !byId.has(id)) byId.set(id, item);
  }
  return rows.map((row) => ({
    id: checkpointRowId(row),
    result: validBatchContactItem(byId.get(checkpointRowId(row)), row, checkpointRowId(row))
  }));
}
async function searchContactsWithWeb({
  client,
  row,
  region,
  deadlineAt
}) {
  if (!needsAnyContact(row)) {
    return { status: "ok", phones: [], emails: [], leader: "", official_site: "", source_urls: [], note: "Already confirmed" };
  }
  const firstTimeout = Math.min(
    CONTACT_SEARCH_TIMEOUT_MS,
    Math.max(5000, deadlineRemaining(deadlineAt) - 2000)
  );
  const firstRaw = await askJson(client, {
    input: contactSearchPrompt(row, region, "contacts"),
    model: TARGETED_SEARCH_MODEL,
    maxOutputTokens: CONTACT_SEARCH_MAX_OUTPUT_TOKENS,
    webSearch: true,
    responseSchema: CONTACT_SEARCH_SCHEMA,
    schemaName: "contact_search",
    diagnosticLabel: `contact web | ${row?.["Организация"] || ""}`,
    maxToolCalls: 1,
    timeoutMs: firstTimeout,
    allowJsonRepair: false
  });

  // Single-company replies have the same identity and source gate as
  // batch replies; missing source is an omission, not a proven absence.
  const contactId=checkpointRowId(row);
  const first=validBatchContactItem({...firstRaw,id:contactId},row,contactId);
  if(!first)return null;
  return first;
}

async function searchMissingPhoneWithWeb({client,row,region,deadlineAt,previous}) {
  const id=checkpointRowId(row);
  const raw=await askJson(client,{
    input:contactSearchPrompt(row,region,"phone")+
      "\nПРЕДЫДУЩИЕ ИСТОЧНИКИ БЕЗ ТЕЛЕФОНА: "+
      JSON.stringify((previous?.source_urls||[]).slice(0,4))+
      "\nПроверь альтернативный источник с полным номером, если доступен. Не угадывай скрытые цифры.",
    model:TARGETED_SEARCH_MODEL,maxOutputTokens:CONTACT_SEARCH_MAX_OUTPUT_TOKENS,
    webSearch:true,responseSchema:CONTACT_SEARCH_SCHEMA,schemaName:"contact_phone_search",
    diagnosticLabel:"contact phone retry | "+String(row?.["Организация"]||""),
    maxToolCalls:1,timeoutMs:Math.min(CONTACT_SEARCH_TIMEOUT_MS,
      Math.max(5000,deadlineRemaining(deadlineAt)-2000)),allowJsonRepair:false
  });
  return validBatchContactItem({...raw,id},row,id);
}

async function verifyPhoneWithWebSearch({
  client,
  row,
  region,
  phone,
  deadlineAt
}) {
  const inn = normalizeInn(row?.["ИНН"]);
  if (!inn || deadlineRemaining(deadlineAt) <= 5000) {
    return null;
  }
  const timeoutMs = Math.min(
    CONTACT_SEARCH_TIMEOUT_MS,
    Math.max(5000, deadlineRemaining(deadlineAt) - 2000)
  );
  return askJson(client, {
    input: `ПРОВЕРКА ПРИНАДЛЕЖНОСТИ ТЕЛЕФОНА.
РЕГИОН: ${region}
КОМПАНИЯ: ${row?.["Организация"] || ""}
ИНН: ${inn}
ТЕЛЕФОН: ${phone}

Выполни web_search запрос строго по смыслу: "${phone} ${inn}".
confirmed=true только если конкретная HTTPS-страница явно связывает этот полный телефон именно с этим юрлицом/ИНН.
Верни исходные inn и phone без изменения, source_url и дословную evidence_excerpt из этой страницы, содержащую ИНН и полный номер. Если такой выдержки нет, confirmed=false, source_url="", evidence_excerpt="" и краткая причина. Не изобретай цитаты.
Одноимённые, соседние и связанные компании не подходят. Не угадывай.
Верни только JSON по схеме.`,
    model: TARGETED_SEARCH_MODEL,
    maxOutputTokens: Math.min(OPENAI_MAX_OUTPUT_TOKENS,1600),
    webSearch: true,
    responseSchema: PHONE_VERIFY_SCHEMA,
    schemaName: "phone_owner_verification",
    diagnosticLabel: `phone verify | ${phone} | ${inn}`,
    maxToolCalls: 2,
    timeoutMs,
    allowJsonRepair: false
  });
}

function askCourtArchive(client, input) {
  if (!COURT_VECTOR_STORE_ID) return null;
  return askJson(client, {
    input,
    model: COURT_ARCHIVE_MODEL,
    maxOutputTokens: RESEARCH_MAX_OUTPUT_TOKENS,
    fileSearchVectorStoreId: COURT_VECTOR_STORE_ID
  });
}

function courtArchiveInstruction(theme, region, alreadyFound = []) {
  const known = alreadyFound.length
    ? `\nУже найденные на предыдущих архивных проходах: ${alreadyFound.join("; ")}. Ищи прежде всего НОВЫЕ организации и новые дела.`
    : "";
  return `РЕГИОН: ${region}
ИСТОЧНИК: загруженный пользователем архив судебных актов в file_search.
ТЕМА АРХИВНОГО ПРОХОДА: ${theme}

ОБЯЗАТЕЛЬНО используй file_search по архиву. Ищи документы, связанные именно с выбранным регионом — по суду, месту события, маршруту, адресу организации или обстоятельствам дела.
Извлекай реальные организации, которые могут быть собственниками, перевозчиками, лизингополучателями, арендаторами или фактическими эксплуатантами тяжёлого транспорта.
В "__evidence.source_urls" не выдумывай URL архивного файла; в "__evidence.notes" укажи номер дела, суд, дату, транспорт, госномер/VIN, статью и обстоятельства, если они явно есть в найденном тексте.
Сам факт упоминания организации не даёт A/B. Не делай вывод о собственнике/эксплуатанте без текста судебного акта.
Возвращай только организации, имеющие отношение к тяжёлой автологистике, прицепной технике, весогабаритному контролю, лизингу/ремонту техники или иному релевантному транспортному спору.${known}`;
}

function commentValue(comment, label) {
  const line = String(comment || "")
    .split(/\r?\n/)
    .find((x) => x.trim().toLowerCase().startsWith(label.toLowerCase() + ":"));
  return line ? line.slice(line.indexOf(":") + 1).trim() : "";
}

function isMissingText(value) {
  const text = String(value || "").trim().toLowerCase();
  return !text ||
    text === "н/д" ||
    text.includes("не найден") ||
    text.includes("не подтвержден") ||
    text.includes("требуется финальная проверка");
}

function evidenceEmail(row) {
  // Free-form discovery notes frequently mention contractors, carriers,
  // customers or tender counterparties. A random address in those notes is
  // NOT safe proof that it belongs to this legal entity. Only explicit
  // scoped contact fields / exact-INN Saby records / existing own company
  // note can hydrate the visible e-mail column.
  return formatEmailCell(row?.__evidence?.email);
}

function compactActivityDescription(row) {
  const raw = String(
    row?.["Техника/сегмент"] ||
    row?.["Основание"] ||
    ""
  )
    .replace(/^\s*[ABC]\s*[—–:-]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return raw ? raw.slice(0, 420) : "требуется финальная проверка";
}

function mergeResearchComment(row, incomingComment = "") {
  const current = String(row?.__comment || "");
  const evidence = row?.__evidence || {};
  const pickIncoming = (label) => {
    const value = commentValue(incomingComment, label);
    return isMissingText(value) ? "" : value;
  };
  const pickCurrent = (label) => {
    const value = commentValue(current, label);
    return isMissingText(value) ? "" : value;
  };

  const source =
    pickIncoming("Сайт/источник") ||
    pickCurrent("Сайт/источник") ||
    String(evidence.official_site || "").trim() ||
    (Array.isArray(evidence.source_urls) ? String(evidence.source_urls[0] || "").trim() : "") ||
    "не подтверждено";
  const activity =
    pickIncoming("Деятельность") ||
    pickCurrent("Деятельность") ||
    compactActivityDescription(row);
  const manager = String(row?.["Управляющая компания"] || "").trim();
  const holding =
    pickIncoming("Холдинг/УК/группа") ||
    pickCurrent("Холдинг/УК/группа") ||
    (manager && !/не подтвержд/i.test(manager) ? manager : "") ||
    "не подтверждено";
  // The visible cell is canonical; keep the existing comment in sync.
  mergeCompanyEmail(row,pickIncoming("Email"),pickCurrent("Email"),
    evidenceEmail(row));
  const email=companyEmailCell(row)||"не найден";

  row.__comment = [
    `Сайт/источник: ${source}`,
    `ИНН: ${normalizeInn(row?.["ИНН"]) || "не подтверждено"}`,
    `Деятельность: ${activity}`,
    `Холдинг/УК/группа: ${holding}`,
    `Email: ${email}`
  ].join("\n");
  return row.__comment;
}

function missingResearchFields(row) {
  mergeResearchComment(row);
  const gaps = [];
  const comment = row?.__comment || "";
  if (isMissingText(commentValue(comment, "Email"))) gaps.push("email");

  const holding = commentValue(comment, "Холдинг/УК/группа");
  const manager = String(row?.["Управляющая компания"] || "").trim();
  if (isMissingText(holding) && (!manager || /не подтвержд/i.test(manager))) {
    gaps.push("холдинг/УК/группа");
  }

  if (isMissingText(row?.["Выручка последнего подтвержденного года"])) {
    gaps.push("выручка последнего подтвержденного года");
  }
  if (isMissingText(row?.["Численность"])) {
    gaps.push("численность");
  }

  return [...new Set(gaps)];
}

function prioritizedResearchGaps(row) {
  populateKnownEvidenceFields(row);
  return missingResearchFields(row);
}

function compactEnrichmentTarget(row) {
  const evidence = row?.__evidence || {};
  return {
    id: checkpointRowId(row),
    organization: String(row?.["Организация"] || "").slice(0, 180),
    inn: normalizeInn(row?.["ИНН"]),
    city: String(row?.["Город/район"] || "").slice(0, 120),
    manager: String(row?.["Управляющая компания"] || "").slice(0, 180),
    revenue: row?.["Выручка последнего подтвержденного года"] || "",
    headcount: row?.["Численность"] || "",
    comment: String(row?.__comment || "").slice(0, 1200),
    evidence_urls: (Array.isArray(evidence.source_urls) ? evidence.source_urls : [])
      .map(String).filter(Boolean).slice(0, 3),
    evidence_notes: (Array.isArray(evidence.notes) ? evidence.notes : [])
      .map(String).filter(Boolean).slice(0, 3).map((value) => value.slice(0, 420))
  };
}

function applyTargetedPatch(row, result) {
  // The model's bare numeric fields are NOT independent proof. Only values
  // backed by a quoted exact-INN source (with revenue year) reach the CRM.
  const manager=String(result?.fields?.["Управляющая компания"] || "").trim();
  if(manager && (!String(row["Управляющая компания"] || "").trim() ||
      /не подтвержд/i.test(String(row["Управляющая компания"])))) {
    row["Управляющая компания"]=manager;
  }
  applyPreSabyFinancialFacts(row,result);
  mergeResearchComment(row, String(result?.__comment || "").trim());
}

function buildConflictGroups(records) {
  const buckets = new Map();
  const add = (key, record) => {
    if (!key) return;
    if (!buckets.has(key)) buckets.set(key, []);
    const arr = buckets.get(key);
    if (!arr.some((x) => x.id === record.id)) arr.push(record);
  };

  for (const record of records) {
    const row = record.row || {};
    const org = normalizeOrgKey(row["Организация"]);
    const place = normalizePlaceKey(row["Город/район"]);
    if (org && place) add(`orgplace:${org}|${place}`, record);

    for (const phone of splitPhoneEntries(row["Телефон"])) {
      const normalized = normalizePhoneDigits(phone);
      if (normalized) add(`phone:${normalized}`, record);
    }
  }

  const groups = [];
  const seen = new Set();
  for (const [key, items] of buckets) {
    if (items.length < 2) continue;
    const inns = [...new Set(items.map((x) => normalizeInn(x.row?.["ИНН"])).filter(Boolean))];
    const canonicalIds = [...new Set(items.map((x) => x.canonical_id).filter(Boolean))];
    if (inns.length <= 1 && canonicalIds.length <= 1) continue;
    const signature = items.map((x) => x.id).sort().join("|");
    if (seen.has(signature)) continue;
    seen.add(signature);
    groups.push({ key, records: items });
  }
  return groups;
}


function testCandidateGrade(row) {
  const basis = String(row?.["Основание"] || "").trim().toUpperCase();
  if (basis.startsWith("A")) return "A";
  if (basis.startsWith("B")) return "B";
  return "";
}

function buildTestQualificationCandidates(parts) {
  const groups = new Map();
  let sequence = 0;

  for (let stageIndex = 0; stageIndex < parts.length; stageIndex++) {
    for (const row of allResearchRows(parts[stageIndex])) {
      const grade = testCandidateGrade(row);
      if (!grade) continue;

      const org = String(row?.["Организация"] || "").trim();
      const orgKey = normalizeOrgKey(org);
      if (!orgKey) continue;
      const place = String(row?.["Город/район"] || "").trim();
      const placeKey = normalizePlaceKey(place);
      const key = `${orgKey}|${placeKey}`;

      if (!groups.has(key)) {
        sequence++;
        groups.set(key, {
          id: `tq${String(sequence).padStart(5, "0")}`,
          organization: org,
          city: place,
          stages: new Set(),
          grades: new Set(),
          segments: new Set(),
          bases: new Set(),
          source_urls: new Set(),
          notes: new Set()
        });
      }

      const item = groups.get(key);
      item.stages.add(stageIndex + 1);
      item.grades.add(grade);
      if (row?.["Техника/сегмент"]) item.segments.add(String(row["Техника/сегмент"]).trim());
      if (row?.["Основание"]) item.bases.add(String(row["Основание"]).trim());
      for (const url of row?.__evidence?.source_urls || []) {
        if (url) item.source_urls.add(String(url));
      }
      for (const note of row?.__evidence?.notes || []) {
        if (note) item.notes.add(String(note));
      }
    }
  }

  return [...groups.values()].map((item) => ({
    id: item.id,
    organization: item.organization,
    city: item.city,
    stages: [...item.stages].sort(),
    discovery_grades: [...item.grades],
    segments: [...item.segments].slice(0, 8),
    bases: [...item.bases].slice(0, 12),
    evidence: {
      source_urls: [...item.source_urls].slice(0, 12),
      notes: [...item.notes].slice(0, 16)
    }
  }));
}

async function qualifyTestCandidates({ client, candidates, region, assertNotCancelled }) {
  const qualified = [];
  let excluded = 0;

  for (let offset = 0; offset < candidates.length; offset += TEST_QUALIFICATION_BATCH_SIZE) {
    await assertNotCancelled();
    const batch = candidates.slice(offset, offset + TEST_QUALIFICATION_BATCH_SIZE);

    const result = await askJson(client, {
      input: `ПРОВЕРКА КАЧЕСТВА КАНДИДАТОВ ТЕСТА ЭТАПОВ 1–2.
РЕГИОН: ${region}

Оцени ТОЛЬКО переданный evidence. Новый web_search запрещён.
Нужно оставить только компании, которые действительно релевантны продаже прицепной техники САТ.

INCLUDE:
A — есть конкретное подтверждение релевантной прицепной техники, предмета лизинга, VIN/госномера, закупки/ремонта/эксплуатации такой техники.
B — конкретной прицепной техники нет, но evidence подтверждает одновременно реальный целевой груз/процесс И тяжёлую автологистику/эксплуатационный сигнал (собственный или лизинговый тяжёлый парк, тягачи, профильные перевозки, CE-вакансии в релевантном контексте, транспортный контракт, обновление/ремонт парка).

EXCLUDE:
- только отрасль, ОКВЭД или общий профиль компании;
- только целевой груз без подтверждения тяжёлой автологистики;
- только вакансия без достаточной привязки к релевантному процессу;
- посредник/каталог/площадка, ошибочно принятые за конечного пользователя, если нет собственной эксплуатации;
- лизингодатель без релевантной роли для нашего списка;
- evidence не подтверждает заявленный A/B;
- связь основана на предположении.

Для каждого входного id верни ровно одно решение. При сомнении EXCLUDE.
reason — коротко и конкретно, какой факт делает компанию подходящей либо почему evidence недостаточно.
Не добавляй никаких новых фактов.

КАНДИДАТЫ:
${JSON.stringify(batch)}`,
      model: FINAL_QA_MODEL,
      maxOutputTokens: 16000,
      webSearch: false,
      responseSchema: TEST_QUALIFICATION_SCHEMA,
      schemaName: "test12_qualification",
      diagnosticLabel: `test12 qualification | batch ${Math.floor(offset / TEST_QUALIFICATION_BATCH_SIZE) + 1}`
    });

    const byId = new Map(batch.map((x) => [x.id, x]));
    const seen = new Set();
    for (const decision of result?.decisions || []) {
      const id = String(decision?.id || "");
      if (!id || seen.has(id) || !byId.has(id)) continue;
      seen.add(id);
      const source = byId.get(id);

      if (decision.decision === "include" && (decision.grade === "A" || decision.grade === "B")) {
        qualified.push({
          id,
          organization: source.organization,
          city: source.city,
          grade: decision.grade,
          reason: String(decision.reason || "").trim(),
          stages: source.stages,
          segments: source.segments,
          source_urls: source.evidence.source_urls.slice(0, 3)
        });
      } else {
        excluded++;
      }
    }

    // Missing decision = conservative exclude.
    excluded += batch.length - seen.size;
  }

  qualified.sort((a, b) => {
    if (a.grade !== b.grade) return a.grade === "A" ? -1 : 1;
    return a.organization.localeCompare(b.organization, "ru");
  });

  for (const company of qualified) {
    console.log("[TEST12_QUALIFIED_COMPANY] " + JSON.stringify({
      id: company.id,
      organization: company.organization,
      city: company.city,
      grade: company.grade,
      reason: company.reason,
      stages: company.stages,
      segments: company.segments,
      source_urls: company.source_urls
    }));
  }

  console.log("[TEST12_QUALIFICATION] " + JSON.stringify({
    candidates: candidates.length,
    qualified: qualified.length,
    excluded
  }));

  return { qualified, excluded };
}

function initialStatuses() {
  return STEPS.map((name, index) => ({
    step: index + 1,
    name,
    status: "waiting",
    detail: "",
    startedAt: null,
    completedAt: null
  }));
}

function startStep(status) {
  status.status = "running";
  status.startedAt = Date.now();
  status.completedAt = null;
}

function finishStep(status) {
  status.status = "done";
  status.completedAt = Date.now();
}

function mergePhone(current, found) {
  const parts = String(current || "")
    .split(";")
    .concat(String(found || "").split(";"))
    .map((x) => x.trim())
    .filter(Boolean);
  return [...new Set(parts)].join(";");
}

function applyContact(row, contact) {
  if (contact?.phone) row["Телефон"] = mergePhone(row["Телефон"], contact.phone);
  if (contact?.leader) row["Руководитель / ЛПР"] = contact.leader;
}

function normalizePhoneDigits(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) digits = "7" + digits.slice(1);
  if (digits.length === 10) digits = "7" + digits;
  return digits.length === 11 && digits.startsWith("7") ? digits : "";
}

function splitPhoneEntries(value) {
  return String(value || "")
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean);
}

function buildPhoneOwnerMap(rows) {
  const map = new Map();
  for (const row of rows) {
    for (const entry of splitPhoneEntries(row["Телефон"])) {
      const normalized = normalizePhoneDigits(entry);
      if (!normalized) continue;
      if (!map.has(normalized)) map.set(normalized, []);
      map.get(normalized).push(row);
    }
  }
  return map;
}

function filterAlreadyInCurrentCell(currentValue, candidateValue) {
  const existing = new Set(
    splitPhoneEntries(currentValue)
      .map(normalizePhoneDigits)
      .filter(Boolean)
  );
  return splitPhoneEntries(candidateValue).filter((entry) => {
    const normalized = normalizePhoneDigits(entry);
    return normalized && !existing.has(normalized);
  });
}

function hasConfirmedPhone(row) {
  return splitPhoneEntries(row?.["Телефон"]).some((entry) => Boolean(normalizePhoneDigits(entry)));
}

function hasConfirmedLeader(row) {
  return knownContactLeader(row);
}

function needsGoogleResearch(row) {
  return needsAnyContact(row);
}

function isPriorityAB(row) {
  const basis = String(row?.["Основание"] || "").trim().toUpperCase();
  return basis.startsWith("A") || basis.startsWith("B");
}

const TEST_PROFILES = {
  smoke: {
    stageLimit: 1,
    branchIndexes: { 0: [0, 1] },
    scopeLimit: 1,
    recovery: false,
    identityWebSearch: false
  },
  quality: {
    stageLimit: 2,
    branchIndexes: {
      0: [0, 1, 2, 5],
      1: [0, 2, 5]
    },
    scopeLimit: 2,
    recovery: false,
    identityWebSearch: true
  },
  test12: {
    stageLimit: 2,
    branchIndexes: null,
    scopeLimit: null,
    recovery: true,
    identityWebSearch: true
  },
  replay: {
    stageLimit: 0,
    branchIndexes: null,
    scopeLimit: 0,
    recovery: false,
    identityWebSearch: false
  },
  dedupe_replay: {
    stageLimit: 0,
    branchIndexes: null,
    scopeLimit: 0,
    recovery: false,
    identityWebSearch: false
  }
};

function testProfileForMode(mode, stageNumber = null) {
  if (mode === "stage_test") {
    const stage = Number(stageNumber);
    if (!Number.isInteger(stage) || stage < 1 || stage > 9) return null;
    return {
      stageLimit: 9,
      stageIndexes: [stage - 1],
      branchIndexes: null,
      scopeLimit: null,
      recovery: true,
      identityWebSearch: true,
      stageNumber: stage
    };
  }
  return TEST_PROFILES[mode] || null;
}

function discoverySnapshot(
  region,
  parts,
  sourceMode,
  identityCheckpoint = null,
  dedupeCheckpoint = null,
  qualificationCheckpoint = null
) {
  return {
    version: 4,
    region,
    source_mode: sourceMode,
    created_at: new Date().toISOString(),
    parts,
    identity_checkpoint: identityCheckpoint,
    dedupe_checkpoint: dedupeCheckpoint,
    qualification_checkpoint: qualificationCheckpoint
  };
}

const PIPELINE_CHECKPOINT_VERSION = 1;
const PIPELINE_PHASE_ORDER = {
  starting: 0,
  discovery: 1,
  pre_identity: 2,
  identity: 3,
  final_batches: 4,
  dedupe: 5,
  qualification: 6,
  final_inn: 7,
  enrichment: 8,
  statistics: 9,
  contacts: 10,
  saby: 11,
  priority: 12,
  completed: 13
};

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function checkpointPhaseAtLeast(checkpoint, phase) {
  return Number(PIPELINE_PHASE_ORDER[String(checkpoint?.phase || "")] || 0) >=
    Number(PIPELINE_PHASE_ORDER[phase] || 0);
}

function checkpointRowId(row) {
  return String(row?.__canonical_id || "").trim() ||
    [normalizeOrgKey(row?.["Организация"]), normalizePlaceKey(row?.["Город/район"])]
      .filter(Boolean)
      .join("|");
}

function checkpointSummaryForLog(checkpoint) {
  return {
    version: checkpoint?.version,
    phase: checkpoint?.phase,
    completed_stage: Number(checkpoint?.completed_stage || 0),
    completed_final_batches: Number(checkpoint?.completed_final_batches || 0),
    final_inn_completed: Array.isArray(checkpoint?.final_inn_completed_ids)
      ? checkpoint.final_inn_completed_ids.length : 0,
    final_inn_removed_without_inn: Number(checkpoint?.final_inn_removed_without_inn || 0),
    enrichment_completed: Array.isArray(checkpoint?.enrichment_completed_ids)
      ? checkpoint.enrichment_completed_ids.length : 0,
    contacts_completed: Array.isArray(checkpoint?.contact_completed_ids)
      ? checkpoint.contact_completed_ids.length : 0,
    updated_at: checkpoint?.updated_at || null
  };
}

export async function runResearchPipeline({ job, apiKey }) {
  if (!apiKey) throw new Error("OpenAI API key is required");

  const client = new OpenAI({ apiKey });
  guardOpenAIResponses(client, {beforeRequest:job.beforeOpenAIRequest,onBillingStop:job.onOpenAIBillingStop});
  client.__tokenUsage = emptyTokenUsage();
  client.__webUsage = { total: 0, by_scope: {} };
  const jobSignal = job.abortController?.signal;
  client.__jobSignal = jobSignal;
  const region = String(job.region || job.data?.region || "").trim();
  const mode = job.data?.memoryResume===true&&job.mode==="full"?"resume":String(job.mode || "full");
  const resumeCheckpoint =
    mode === "resume" && job.data?.checkpoint?.version === PIPELINE_CHECKPOINT_VERSION
      ? (job.checkpointWritesSynchronous===true?job.data.checkpoint:cloneJson(job.data.checkpoint))
      : null;
  const executionMode = mode === "resume" ? "full" : mode;
  const resumeAfterEnrichment=checkpointPhaseAtLeast(resumeCheckpoint,"statistics")&&
    Boolean(resumeCheckpoint?.final_result&&resumeCheckpoint?.qualification_counts);
  const requestedStage = Number(job.data?.stage || 0);
  const testProfile = testProfileForMode(executionMode, requestedStage);
  const diagnosticMode = Boolean(testProfile);
  const replayMode = executionMode === "replay";
  const dedupeReplayMode = executionMode === "dedupe_replay";
  const researchStageLimit = diagnosticMode ? testProfile.stageLimit : 9;
  const researchStageIndexes = Array.isArray(testProfile?.stageIndexes)
    ? testProfile.stageIndexes
    : Array.from({ length: researchStageLimit }, (_, index) => index);
  const diagnosticStep = mode === "stage_test" ? requestedStage : 2;
  if (mode === "quality") client.__webBudget = createQualityWebBudget();
  else if (mode === "full" || mode === "resume") client.__webBudget = createFullWebBudget();
  // A resume must not quietly reset spending to $0. Both the source run and
  // its continuation share the SAME estimated budget.
  const previousUsage = resumeCheckpoint?.api_usage || null;
  if (previousUsage?.token_usage) {
    for (const key of Object.keys(client.__tokenUsage)) {
      client.__tokenUsage[key] = Math.max(0, Number(previousUsage.token_usage[key] || 0));
    }
  }
  const previousWeb = previousUsage?.web_usage;
  if (previousWeb) {
    client.__webUsage = {
      total: Math.max(0, Number(previousWeb.total || 0)),
      by_scope: { ...(previousWeb.by_scope || {}) }
    };
  } else if (resumeCheckpoint && Number(resumeCheckpoint.web_usage_total || 0) > 0) {
    // Legacy checkpoints lack phase attribution and token counts. This
    // fallback prevents double-spending a large known web budget.
    client.__webUsage.total = Number(resumeCheckpoint.web_usage_total);
    client.__webUsage.by_scope = { unknown: client.__webUsage.total };
  }
  if (resumeCheckpoint && client.__webBudget) {
    const previousUsed = previousUsage?.web_budget_used;
    for (const key of Object.keys(client.__webBudget.used)) {
      const fallback = key === "total" ? client.__webUsage.total : 0;
      client.__webBudget.used[key] = Math.max(0,
        Number(previousUsed?.[key] ?? client.__webUsage.by_scope?.[key] ?? fallback));
    }
    console.log("[RESUME_COST_BUDGET] " + JSON.stringify({
      web_calls_restored: client.__webUsage.total,
      estimated_cost_usd: estimatedApiCostUsd(client),
      scopes: client.__webBudget.used,
      legacy_checkpoint: !previousUsage
    }));
  }
  if (!region) throw new Error("Region is required");

  const statuses = initialStatuses();
  const progress = async (patch = {}) => {
    await job.updateProgress({
      statuses,
      region,
      ...patch
    });
  };

  const checkpointState = resumeCheckpoint || {
    version: PIPELINE_CHECKPOINT_VERSION,
    region,
    source_mode: "full",
    phase: "starting",
    completed_stage: 0,
    parts: [],
    created_at: new Date().toISOString()
  };

  const pauseRequested=phase=>Boolean(job.memoryPauseRequested&&!job.cancelled&&
    (!resumeCheckpoint||Number(PIPELINE_PHASE_ORDER[phase]??-1)>=
      Number(PIPELINE_PHASE_ORDER[resumeCheckpoint.phase]??-1)));
  const memorySafePoint=async()=>{await job.memorySafePoint?.();};
  const persistCheckpoint = async (phase, patch = {}, memorySafe=false, skipSafePoint=false) => {
    // A resumed Stage11/12 snapshot is newer than Stage10. Replaying an
    // older deterministic step must never downgrade the only durable source
    // back to final_inn/enrichment/statistics before it can advance.
    if (resumeCheckpoint &&
        Number(PIPELINE_PHASE_ORDER[phase]??-1) <
          Number(PIPELINE_PHASE_ORDER[resumeCheckpoint.phase]??-1)) {
      console.warn("[CHECKPOINT_PHASE_REGRESSION_BLOCKED] "+JSON.stringify({
        saved_phase:resumeCheckpoint.phase,attempted_phase:phase
      }));
      return;
    }
    // Production SQLite serializes synchronously before the first await.
    // On serial Stage12 visits a second full JSON roundtrip serves no
    // purpose; keep the old detached-snapshot contract in injected tests
    // and all concurrent paid stages.
    const serialSaby=job.checkpointWritesSynchronous===true&&phase==="saby"&&
      patch.saby_pass_state?.version===1;
    Object.assign(checkpointState, serialSaby?patch:cloneJson(patch), {
      version: PIPELINE_CHECKPOINT_VERSION,
      region,
      source_mode: "full",
      phase,
      updated_at: new Date().toISOString()
    });
    if (!checkpointState.created_at) checkpointState.created_at = checkpointState.updated_at;
    checkpointState.api_usage = {
      estimated_cost_usd: estimatedApiCostUsd(client),
      token_usage: tokenUsageSnapshot(client),
      web_usage: { total: client.__webUsage?.total || 0, by_scope: { ...(client.__webUsage?.by_scope || {}) } },
      web_budget_used: { ...(client.__webBudget?.used || {}) },
      web_budget_limits: { ...(client.__webBudget?.limits || {}) },
      target_cost_usd: costEnvLimitUsd()
    };
    if (typeof job.updateCheckpoint === "function") {
      await job.updateCheckpoint(checkpointState);
    }
    console.log("[PIPELINE_CHECKPOINT] " + JSON.stringify({
      job_id: job.id || "",
      ...checkpointSummaryForLog(checkpointState)
    }));
    // Only quiescent, committed boundaries may unwind this job. Do not
    // throw out of checkpoint callbacks of concurrent paid workers.
    if(!skipSafePoint&&executionMode==="full"&&(memorySafe||
      ["starting","pre_identity","identity","final_batches","dedupe","qualification","statistics","saby","priority"].includes(phase)||
      (phase==="contacts"&&patch.stage11_completed===true)))
      await memorySafePoint();
  };

  const assertNotCancelled = async () => {
    if (job.cancelled || jobSignal?.aborted) throw new Error("JOB_CANCELLED");
  };

  const abortableSleep = (ms) =>
    new Promise((resolve, reject) => {
      if (jobSignal?.aborted) return reject(new Error("JOB_CANCELLED"));
      const timer = setTimeout(resolve, ms);
      if (jobSignal) {
        jobSignal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("JOB_CANCELLED"));
          },
          { once: true }
        );
      }
    });

  try {
  await progress({ phase: "starting", percent: 0 });
  // The Stage11 finalization marker (or later durable Saby/Stage13 state)
  // is authoritative: do not re-enter the paid identity/enrichment/contact
  // stages, and never downgrade this source to a Stage10 checkpoint.
  if(resumeCheckpoint && canResumeFromCompletedContacts(resumeCheckpoint)){
    return await runLateCheckpointResume({
      checkpoint:resumeCheckpoint,
      sourceJobId:String(job.data?.sourceJobId||""),
      client,env:process.env,signal:jobSignal,
      statuses,progress,persistCheckpoint,
      acquireSabyBrowser:job.acquireSabyBrowser,
      remainingOverallUsd:()=>Math.max(0,costEnvLimitUsd()-estimatedApiCostUsd(client)),
      onAIUsage:usage=>recordTokenUsage(client,usage)
    });
  }
  if (!resumeCheckpoint) {
    await persistCheckpoint("starting", { parts: [] });
  } else {
    console.log("[PIPELINE_RESUME] " + JSON.stringify({
      job_id: job.id || "",
      source_job_id: job.data?.sourceJobId || "",
      checkpoint: checkpointSummaryForLog(resumeCheckpoint)
    }));
  }

  if (dedupeReplayMode) {
    const snapshot = job.data?.snapshot;
    const identityCheckpoint = snapshot?.identity_checkpoint;
    if (
      !snapshot ||
      ![2, 3, 4].includes(snapshot.version) ||
      !Array.isArray(identityCheckpoint?.candidates)
    ) {
      throw new Error("Dedupe replay требует snapshot с identity checkpoint");
    }

    await progress({
      phase: "dedupe",
      step: 2,
      percent: 40,
      qualificationDetail: "dedupe replay · frozen identity checkpoint"
    });

    const canonicalPool = canonicalizeCandidates(identityCheckpoint.candidates, region);
    const stagedTest = { direct_buyers: [], intermediaries: [], leasing: [] };
    for (const canonical of canonicalPool) {
      const row = baselineRowFromCanonical(canonical);
      const sheet = preferredSheetForCanonical(canonical);
      stagedTest[sheet].push(row);
    }

    const beforeDedupe = makeQaRecords(stagedTest);
    const diagnostics = { merges: [] };
    const qaRecords = deterministicGlobalDedupe(beforeDedupe, diagnostics, region);
    const previousRecords = Array.isArray(snapshot?.dedupe_checkpoint?.records)
      ? snapshot.dedupe_checkpoint.records
      : [];

    const comparison = {
      identity_candidates: identityCheckpoint.candidates.length,
      canonical_before_dedupe: beforeDedupe.length,
      previous_after_dedupe: previousRecords.length || null,
      current_after_dedupe: qaRecords.length,
      previous_removed: previousRecords.length
        ? beforeDedupe.length - previousRecords.length
        : null,
      current_removed: beforeDedupe.length - qaRecords.length,
      delta_after: previousRecords.length
        ? qaRecords.length - previousRecords.length
        : null,
      merge_groups: diagnostics.merges.length,
      merges: diagnostics.merges
    };

    console.log("[DEDUPE_REPLAY_SUMMARY] " + JSON.stringify(comparison));
    await progress({
      phase: "completed",
      step: 2,
      percent: 100,
      qualificationDetail:
        `dedupe replay · ${beforeDedupe.length} → ${qaRecords.length} · merge-групп: ${diagnostics.merges.length}`
    });

    return {
      mode,
      region,
      result: { direct_buyers: [], intermediaries: [], leasing: [], statistics: [] },
      counts: {
        raw_mentions: identityCheckpoint.candidates.length,
        canonical_after_inn: beforeDedupe.length,
        after_global_dedupe: qaRecords.length,
        dedupe_removed: beforeDedupe.length - qaRecords.length,
        dedupe_merge_groups: diagnostics.merges.length
      },
      dedupe_comparison: comparison,
      qualified_companies: [],
      replay_comparison: null,
      discovery_snapshot: discoverySnapshot(
        region,
        Array.isArray(snapshot.parts) ? snapshot.parts : [],
        snapshot.source_mode || "dedupe_replay",
        identityCheckpoint,
        { version: DEDUPE_CHECKPOINT_VERSION, records: qaRecords },
        snapshot.qualification_checkpoint || null
      ),
      contacts: { total: 0, checked: 0, skipped: 0, ok: 0, unavailable: 0, notFound: 0 }
    };
  }

  const prompts = await Promise.all(Array.from({ length: 10 }, (_, i) => loadPrompt(i + 1)));
  let parts = resumeCheckpoint && Array.isArray(resumeCheckpoint.parts)
    ? cloneJson(resumeCheckpoint.parts)
    : [];
  const completedDiscoveryStage = resumeCheckpoint
    ? Math.max(0, Math.min(9, Number(resumeCheckpoint.completed_stage || 0)))
    : 0;
  for (let index = 0; index < completedDiscoveryStage; index++) {
    if (!parts[index]) continue;
    statuses[index].status = "done";
    statuses[index].detail =
      `восстановлен из checkpoint · ${rowCount(parts[index])} записей · ${uniqueResearchCount(parts[index])} уникальных`;
    statuses[index].completedAt = Date.now();
  }
  const compactCourtArchive = COURT_VECTOR_STORE_ID ? [] : courtArchiveCandidates(region, 180);
  const compactCourtArchiveMeta = COURT_VECTOR_STORE_ID ? null : courtArchiveStats();

  if (replayMode) {
    const snapshot = job.data?.snapshot;
    if (!snapshot || ![1, 2, 3, 4].includes(snapshot.version) || !Array.isArray(snapshot.parts)) {
      throw new Error("Replay snapshot отсутствует или имеет неподдерживаемый формат");
    }
    parts = snapshot.parts;
    console.log("[REPLAY_SNAPSHOT] " + JSON.stringify({
      region,
      source_mode: snapshot.source_mode || "",
      snapshot_version: snapshot.version,
      has_identity_checkpoint: Array.isArray(snapshot.identity_checkpoint?.candidates),
      has_dedupe_checkpoint: Array.isArray(snapshot.dedupe_checkpoint?.records),
      has_qualification_checkpoint: Array.isArray(snapshot.qualification_checkpoint?.records),
      parts: parts.length,
      rows: parts.reduce((sum, part) => sum + rowCount(part), 0)
    }));
    await progress({ phase: "qualification", step: Math.min(2, parts.length || 1), percent: 90 });
  }

  let researchScopes = [];
  if (!replayMode) {
    researchScopes = Array.isArray(resumeCheckpoint?.research_scopes)
      ? cloneJson(resumeCheckpoint.research_scopes)
      : executionMode === "smoke"
        ? [`весь регион: ${region}`]
        : await discoverRegionSearchScopes(client, region);

    if (testProfile?.scopeLimit) {
      researchScopes = researchScopes.slice(0, testProfile.scopeLimit);
    }

    console.log("[RESEARCH_SCOPES] " + JSON.stringify({
      region,
      mode: executionMode,
      resumed: Boolean(resumeCheckpoint),
      scopes: researchScopes
    }));
  }

  if(executionMode==="full"&&!checkpointPhaseAtLeast(resumeCheckpoint,"pre_identity")&&
      !Array.isArray(resumeCheckpoint?.research_scopes)) {
    await persistCheckpoint("discovery",{completed_stage:completedDiscoveryStage,parts,research_scopes:researchScopes});
  }

  const pendingResearchStageIndexes = !replayMode
    ? researchStageIndexes.filter((index) => index >= completedDiscoveryStage)
    : [];

  for (const i of pendingResearchStageIndexes) {
    await assertNotCancelled();
    startStep(statuses[i]);
    const stageTokenStart = tokenUsageSnapshot(client);
    const stageWebStart = webUsageSnapshot(client);

    const resumePartialStage = Number(resumeCheckpoint?.discovery_partial_stage || 0) === i + 1;
    const resumePartialBranch = resumePartialStage ? Math.max(0,
      Number(resumeCheckpoint?.discovery_partial_branch || 0)) : 0;
    const combined = resumePartialStage && parts[i] ? cloneJson(parts[i]) : emptyResearchResult();
    const branchDiagnostics = resumePartialStage &&
      Array.isArray(resumeCheckpoint?.discovery_partial_branch_diagnostics)
        ? cloneJson(resumeCheckpoint.discovery_partial_branch_diagnostics)
        : [];
    let committedBranch = resumePartialBranch;
    let archiveDone = i !== 6 || !COURT_VECTOR_STORE_ID ||
      (resumePartialStage && resumeCheckpoint.discovery_partial_archive_done !== false);
    // parts[i] contains only the completed archive/branch prefix; any
    // in-flight branch or recovery is reconstructed from complete responses.
    if (executionMode === "full") parts[i] = cloneJson(combined);
    const initialCalls = resumePartialStage ? resumeCheckpoint.discovery_partial_calls : {};
    const persistPartial = async () => {
      if (executionMode !== "full") return;
      await persistCheckpoint("discovery", {
        completed_stage: i, discovery_partial_stage: i+1,
        discovery_partial_branch: committedBranch,
        discovery_partial_branch_diagnostics: branchDiagnostics,
        discovery_partial_archive_done: archiveDone,
        discovery_partial_calls: discoveryLedger.snapshot(),
        parts, research_scopes: researchScopes
      }, true);
    };
    const discoveryLedger = createDiscoveryCallLedger(initialCalls, persistPartial);

    const compactCourtArchiveContext =
      i === 6 && !COURT_VECTOR_STORE_ID && compactCourtArchive.length
        ? `\n\nПОЛЬЗОВАТЕЛЬСКИЙ АРХИВ СУДЕБНЫХ АКТОВ — discovery-кандидаты:
Архив содержит ${compactCourtArchiveMeta?.documents || 10109} документов. Для выбранного региона компактный индекс дал:
${JSON.stringify(compactCourtArchive)}
Этот резервный индекс ограничен и отбирает по географии СУДА, а не по месту регистрации организации. Он не охватывает гарантированно все дела компаний региона; не объявляй его полным архивным поиском. Совпадение суда с регионом не доказывает регистрацию фирмы. Не добавляй организацию только из-за присутствия в этом списке. Используй кандидатов для поиска конкретного дела через web_search/официальный судебный источник и независимо подтверждай региональную, юридическую и транспортную релевантность.`
        : "";

    if (!archiveDone) {
      const archiveThemes = [
        "превышение массы и осевой нагрузки, автоматический весогабаритный контроль, ущерб дорогам, статья 12.21.1 КоАП",
        "тягачи, полуприцепы и прицепы, VIN, госномера, собственник, перевозчик, фактический эксплуатант",
        "лизинг, изъятие и возврат техники, ремонт полуприцепов, ДТП и страховые споры с идентификацией транспорта"
      ];

      for (let archivePass = 0; archivePass < archiveThemes.length; archivePass++) {
        await assertNotCancelled();
        const alreadyFound = foundOrganizationNames(combined, 300);
        statuses[i].detail = `судебный архив · ${archivePass + 1} / ${archiveThemes.length}`;
        await progress({ phase: "research", step: i + 1, percent: i * 9 });

        const archiveOutput = normalize(
          await discoveryLedger.run("archive:" + archivePass, () => askCourtArchive(
            client,
            prompts[i] +
              contract(false) +
              "\n\n" +
              courtArchiveInstruction(archiveThemes[archivePass], region, alreadyFound)
          ))
        );
        console.log("[DISCOVERY_ARCHIVE_RESULT] " + JSON.stringify({
          stage: i + 1,
          archive_pass: archivePass + 1,
          theme: archiveThemes[archivePass],
          rows: diagnosticRowCount(archiveOutput),
          token_usage_cumulative: tokenUsageSnapshot(client)
        }));
        console.log("[DISCOVERY_ARCHIVE_COMPANIES_SAMPLE] " + JSON.stringify({
          stage: i + 1,
          archive_pass: archivePass + 1,
          sample: diagnosticDiscoveryRows(archiveOutput).slice(0, 10)
        }));
        appendResearchResult(combined, archiveOutput, `archive-${archivePass + 1}`);
      }
      archiveDone = true;
      if (executionMode === "full") parts[i] = cloneJson(combined);
      discoveryLedger.clear();
      await persistPartial();
    }

    const allBranches = STAGE_SEARCH_BRANCHES[i] || [];
    const selectedIndexes = testProfile?.branchIndexes?.[i];
    const branches = Array.isArray(selectedIndexes)
      ? selectedIndexes.map((index) => allBranches[index]).filter(Boolean)
      : allBranches;
    let stageBudgetStopped = false;

    for (let branchIndex = Math.min(resumePartialBranch, branches.length); branchIndex < branches.length; branchIndex++) {
      await assertNotCancelled();
      const before = uniqueResearchCount(combined);
      statuses[i].detail =
        `ветка ${branchIndex + 1} / ${branches.length} · adaptive geo-scope · ${before} уникальных`;
      await progress({
        phase: "research",
        step: i + 1,
        percent: i * 9 + Math.floor((branchIndex / Math.max(1, branches.length)) * 8)
      });

      const extraContext = [
        compactCourtArchiveContext,
        i === 6 && COURT_VECTOR_STORE_ID
          ? "До web-поиска по судам уже выполнен file_search по пользовательскому архиву. Перепроверяй найденные там организации и дела через официальные источники."
          : ""
      ].filter(Boolean).join("\n");

      const alreadyFound = discoveryKnownNames(combined);
      const branchScopes = discoveryScopesForBranch(i, branchIndex, researchScopes);
      const branchWebStart = webUsageSnapshot(client);
      let branchResult;
      try {
        branchResult = await runResearchMicroBatch({
          client,
          region,
          stageIndex: i,
          branch: branches[branchIndex],
          branchIndex,
          branches,
          scopes: researchScopes,
          extraContext,
          alreadyFound,
          queryScope: (scopeIndex, request) => discoveryLedger.run("primary:"+branchIndex+":"+scopeIndex, request)
        });
      } catch (error) {
        if (!isWebBudgetStop(error)) throw error;
        if (executionMode === "full") {
          statuses[i].detail = "лимит бюджета — исследование не завершено; результаты сохранены";
          // The completed prefix and each completed scope are already saved.
          // Never append a partially replayed branch to that prefix.
          throw error;
        }
        stageBudgetStopped = true;
        statuses[i].detail =
          `web budget достигнут · ${uniqueResearchCount(combined)} уникальных · переходим дальше`;
        console.log("[QUALITY_STAGE_BUDGET_STOP] " + JSON.stringify({
          stage: i + 1,
          scope: error.scope,
          used: error.used,
          limit: error.limit,
          total_used: error.totalUsed,
          total_limit: error.totalLimit
        }));
        break;
      }
      appendResearchResult(combined, branchResult, `branch-${branchIndex + 1}`);
      const after = uniqueResearchCount(combined);
      const branchYield = discoveryYieldStats(branchResult, alreadyFound);
      const branchWebCalls = Math.max(0, webUsageSnapshot(client) - branchWebStart);
      const branchEconomics = webYieldMetrics(
        branchWebCalls,
        Math.max(0, after - before),
        branchYield.strongNew
      );
      console.log("[DISCOVERY_BRANCH_RESULT] " + JSON.stringify({
        stage: i + 1,
        branch: branchIndex + 1,
        branch_name: branches[branchIndex],
        rows: diagnosticRowCount(branchResult),
        unique_in_branch: uniqueResearchCount(branchResult),
        marginal_new: Math.max(0, after - before),
        quality_yield: branchYield,
        ...branchEconomics,
        token_usage_cumulative: tokenUsageSnapshot(client)
      }));
      console.log("[DISCOVERY_BRANCH_COMPANIES_SAMPLE] " + JSON.stringify({
        stage: i + 1,
        branch: branchIndex + 1,
        sample: diagnosticDiscoveryRows(branchResult).slice(0, 10)
      }));

      branchDiagnostics.push({
        branchIndex,
        branch: branches[branchIndex],
        rows: diagnosticRowCount(branchResult),
        uniqueInBranch: uniqueResearchCount(branchResult),
        marginalNew: Math.max(0, after - before),
        qualityScore: branchYield.qualityScore,
        strongNew: branchYield.strongNew,
        preliminaryA: branchYield.a,
        preliminaryB: branchYield.b,
        preliminaryC: branchYield.c,
        sourceFamilies: discoverySourceFamilyStats(branchResult),
        ...branchEconomics
      });
      statuses[i].detail =
        `ветка ${branchIndex + 1} / ${branches.length} · до ${branchScopes.length} geo-scope · +${Math.max(0, after - before)} новых · ${after} уникальных`;
      await progress({
        phase: "research",
        step: i + 1,
        percent: i * 9 + Math.floor(((branchIndex + 1) / Math.max(1, branches.length)) * 8)
      });
      if(executionMode==="full"){
        committedBranch=branchIndex+1;
        parts[i]=cloneJson(combined);
        discoveryLedger.clear();
        await persistPartial();
      }
    }

    // Recovery should deepen branches that have already proven they can yield
    // strong A/B evidence, not spend the safety-net budget on branches producing
    // almost exclusively weak C rows. If at least two branches have >=2 strong
    // discoveries, prioritize those; otherwise fall back to all branches.
    const recoverableBranches = branchDiagnostics.filter(
      (item) =>
        Number(item.strongNew || 0) >= 2 &&
        !recoveryBranchIsSaturated(i, item)
    );
    const recoveryPool = stageRecoveryEvidenceOriented(i)
      ? recoverableBranches
      : recoverableBranches.length >= 2 ? recoverableBranches : branchDiagnostics;
    const recoveryBranchOrder = [...recoveryPool]
      .sort((a, b) => {
        const aStrong = Number(a.strongNew || 0);
        const bStrong = Number(b.strongNew || 0);
        const aRows = Math.max(1, Number(a.uniqueInBranch || a.rows || 1));
        const bRows = Math.max(1, Number(b.uniqueInBranch || b.rows || 1));
        const aShare = aStrong / aRows;
        const bShare = bStrong / bRows;

        // Prefer proven but still under-covered branches: fewer absolute strong
        // finds first, then better strong-evidence density. This avoids wasting
        // recovery on nearly all-C branches while still seeking missing long tail.
        return (
          aStrong - bStrong ||
          bShare - aShare ||
          Number(a.qualityScore || 0) - Number(b.qualityScore || 0) ||
          Number(a.branchIndex || 0) - Number(b.branchIndex || 0)
        );
      });

    // Recovery is a safety net for under-covered branches, not a second full
    // traversal of every branch. Scale the number of recovery themes with
    // stage breadth: roughly one recovery branch per four primary branches,
    // while respecting the configured global ceiling.
    const adaptiveRecoveryLimit = recoveryPool.length
      ? Math.max(
          1,
          Math.min(
            stageRecoveryEvidenceOriented(i) ? 1 : RESEARCH_MAX_RECOVERY_BRANCHES,
            RESEARCH_MAX_RECOVERY_BRANCHES,
            Math.ceil(Math.max(1, branches.length) / 4)
          )
        )
      : 0;

    console.log("[DISCOVERY_BRANCH_COVERAGE] " + JSON.stringify({
      stage: i + 1,
      branches: branchDiagnostics,
      recovery_limit: adaptiveRecoveryLimit,
      recovery_policy: stageRecoveryEvidenceOriented(i)
        ? "evidence_oriented_saturation_stop"
        : "breadth_oriented",
      configured_recovery_limit: RESEARCH_MAX_RECOVERY_BRANCHES,
      recovery_pool: recoveryBranchOrder.map((item) => ({
        branchIndex: item.branchIndex,
        strongNew: item.strongNew,
        qualityScore: item.qualityScore,
        uniqueInBranch: item.uniqueInBranch
      }))
    }));

    let lowYieldStreak = 0;
    let previousRecovery = null;
    for (
      let recoveryIndex = 0;
      !stageBudgetStopped &&
      (!testProfile || testProfile.recovery) &&
      recoveryIndex < adaptiveRecoveryLimit &&
      lowYieldStreak < 2;
      recoveryIndex++
    ) {
      await assertNotCancelled();
      const before = uniqueResearchCount(combined);
      const recoveryWebStart = webUsageSnapshot(client);
      const alreadyFound = foundOrganizationNames(combined, 80);
      const theme = RESEARCH_RECOVERY_THEMES[recoveryIndex % RESEARCH_RECOVERY_THEMES.length];
      const orderedBranch =
        recoveryBranchOrder[recoveryIndex % Math.max(1, recoveryBranchOrder.length)] ||
        { branchIndex: 0, branch: branches[0] || DISCOVERY_STAGE_HINTS[i] || "" };
      let recoveryBranch = orderedBranch;
      let recoveryStrategy = "next_proven_branch";

      if (recoveryIndex > 0 && previousRecovery) {
        const prevNew = Math.max(1, Number(previousRecovery.qualityYield.newOrganizations || 1));
        const prevStrong = Number(previousRecovery.qualityYield.strongNew || 0);
        const prevStrongShare = prevStrong / prevNew;
        if (prevStrong >= 3 && prevStrongShare >= 0.3) {
          recoveryBranch = previousRecovery.branch;
          recoveryStrategy = "deepen_previous_strong_recovery";
        } else {
          const nextStrong = Number(orderedBranch.strongNew || 0);
          const nextRows = Math.max(1, Number(orderedBranch.uniqueInBranch || orderedBranch.rows || 1));
          const nextStrongShare = nextStrong / nextRows;
          if (nextStrong < 4 || nextStrongShare < 0.35) {
            console.log("[DISCOVERY_RECOVERY_SKIP] " + JSON.stringify({
              stage: i + 1,
              recovery: recoveryIndex + 1,
              reason: "no_strong_followup",
              previous_strong: prevStrong,
              previous_new: prevNew,
              next_branch: orderedBranch.branchIndex + 1,
              next_strong: nextStrong,
              next_rows: nextRows
            }));
            break;
          }
        }
      }

      const anchorBranch = recoveryBranch.branch || DISCOVERY_STAGE_HINTS[i] || "";
      const sourceFamilyGaps = discoverySourceFamilyGaps(recoveryBranch.sourceFamilies, 3);
      const saturatedSourceFamilies = discoverySaturatedSourceFamilies(
        recoveryBranch.sourceFamilies,
        4
      );

      statuses[i].detail =
        `добор ${recoveryIndex + 1} · ветка ${recoveryBranch.branchIndex + 1} · ${before} уникальных · проверяем насыщение`;
      await progress({ phase: "research", step: i + 1, percent: i * 9 + 8 });

      let successes = 0;
      let recoveryScopeLowYield = 0;
      const recoveryKnown = [...alreadyFound];
      const recoveryScopes = discoveryScopesForBranch(
        i,
        recoveryBranch.branchIndex,
        researchScopes
      );
      const recoveryYieldAggregate = {
        newOrganizations: 0,
        a: 0,
        b: 0,
        c: 0,
        ungraded: 0,
        strongNew: 0,
        qualityScore: 0,
        sourceFamilyNovelty: 0
      };
      let recoveryRegionalYield = null;
      let recoveryFirstLocalYield = null;
      let recoveryRegionalFamilies = {};
      let recoveryPreviousFamilies = {};

      for (let scopeIndex = 0; scopeIndex < recoveryScopes.length; scopeIndex++) {
        await assertNotCancelled();
        if (
          scopeIndex >= 2 &&
          recoveryFirstLocalYield &&
          !discoveryGeoExpansionWorthwhile(recoveryFirstLocalYield) &&
          !discoveryGeoExpansionWorthwhile(recoveryRegionalYield)
        ) {
          console.log("[DISCOVERY_GEO_EXPANSION_SKIP] " + JSON.stringify({
            stage: i + 1,
            recovery: recoveryIndex + 1,
            anchor_branch: recoveryBranch.branchIndex + 1,
            reason: "regional_and_first_local_scope_not_productive_enough",
            regional_quality_yield: recoveryRegionalYield,
            first_local_quality_yield: recoveryFirstLocalYield,
            skipped_scopes: recoveryScopes.length - scopeIndex
          }));
          break;
        }

        const scope = recoveryScopes[scopeIndex];
        const knownBeforeScope = [...recoveryKnown];

        try {
          const value = normalize(
            await discoveryLedger.run("recovery:"+recoveryIndex+":"+scopeIndex, () => askResearch(
              client,
              compactRecoveryPrompt({
                region,
                stageIndex: i,
                theme,
                scope,
                alreadyFound: recoveryKnown,
                uniqueCount: before,
                anchorBranch,
                sourceFamilyGaps,
                saturatedSourceFamilies
              }),
              RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
              `этап ${i + 1} | recovery ${recoveryIndex + 1} | ветка ${recoveryBranch.branchIndex + 1} | ${theme} | ${scope}`,
              3
            ))
          );

          const scopeYield = discoveryYieldStats(value, knownBeforeScope);
          const scopeFamilies = discoverySourceFamilyStats(value);
          scopeYield.sourceFamilyNovelty = discoverySourceFamilyNovelty(
            scopeFamilies,
            scopeIndex === 0 ? {} : recoveryPreviousFamilies
          );
          const addedInScope = scopeYield.newOrganizations;
          if (scopeIndex === 0) {
            recoveryRegionalYield = scopeYield;
            recoveryRegionalFamilies = scopeFamilies;
          }
          if (scopeIndex === 1) {
            scopeYield.sourceFamilyNovelty = discoverySourceFamilyNovelty(
              scopeFamilies,
              recoveryRegionalFamilies
            );
            recoveryFirstLocalYield = scopeYield;
          }
          recoveryPreviousFamilies = scopeFamilies;
          recoveryYieldAggregate.newOrganizations += scopeYield.newOrganizations;
          recoveryYieldAggregate.a += scopeYield.a;
          recoveryYieldAggregate.b += scopeYield.b;
          recoveryYieldAggregate.c += scopeYield.c;
          recoveryYieldAggregate.ungraded += scopeYield.ungraded;
          recoveryYieldAggregate.strongNew += scopeYield.strongNew;
          recoveryYieldAggregate.qualityScore = Number(
            (recoveryYieldAggregate.qualityScore + scopeYield.qualityScore).toFixed(2)
          );
          recoveryYieldAggregate.sourceFamilyNovelty += Number(
            scopeYield.sourceFamilyNovelty || 0
          );
          console.log("[DISCOVERY_RECOVERY_RESULT] " + JSON.stringify({
            stage: i + 1,
            recovery: recoveryIndex + 1,
            anchor_branch: recoveryBranch.branchIndex + 1,
            anchor_branch_name: anchorBranch,
            theme,
            source_family_gaps: sourceFamilyGaps,
            saturated_source_families: saturatedSourceFamilies,
            scope_index: scopeIndex + 1,
            scope,
            rows: diagnosticRowCount(value),
            new_organizations: addedInScope,
            quality_yield: scopeYield,
            source_families: scopeFamilies,
            source_family_novelty: scopeYield.sourceFamilyNovelty,
            token_usage_cumulative: tokenUsageSnapshot(client)
          }));
          console.log("[DISCOVERY_RECOVERY_COMPANIES_SAMPLE] " + JSON.stringify({
            stage: i + 1,
            recovery: recoveryIndex + 1,
            anchor_branch: recoveryBranch.branchIndex + 1,
            scope_index: scopeIndex + 1,
            sample: diagnosticDiscoveryRows(value).slice(0, 10)
          }));
          appendResearchResult(
            combined,
            value,
            `recovery-${recoveryIndex + 1}-scope-${scopeIndex + 1}`
          );
          mergeKnownOrganizationNames(recoveryKnown, value);
          successes++;

          if (scopeIndex > 0) {
            const threshold = adaptiveDiscoveryLowYieldThreshold(recoveryKnown.length);
            const streakLimit = adaptiveDiscoveryLowYieldStreak(recoveryScopes.length);
            recoveryScopeLowYield =
              addedInScope <= threshold || discoveryQualityIsLow(scopeYield)
                ? recoveryScopeLowYield + 1
                : 0;

            if (
              recoveryScopeLowYield >= streakLimit &&
              scopeIndex + 1 < recoveryScopes.length
            ) {
              console.log("[DISCOVERY_SCOPE_STOP] " + JSON.stringify({
                stage: i + 1,
                recovery: recoveryIndex + 1,
                processed_scopes: scopeIndex + 1,
                total_scopes: recoveryScopes.length,
                last_added: addedInScope,
                threshold,
                streak_limit: streakLimit
              }));
              break;
            }
          }
        } catch (error) {
          if (isWebBudgetStop(error) || isOpenAIBillingStop(error) || fatalDiscoveryError(error)) throw error;
          console.error("[DISCOVERY_RECOVERY_SCOPE_ERROR] " + JSON.stringify({
            stage: i + 1,
            recovery: recoveryIndex + 1,
            scope,
            error: error?.message || String(error)
          }));
        }
      }

      if (!successes) throw new Error(`Все микро-поиски добора этапа ${i + 1} завершились ошибкой`);

      const after = uniqueResearchCount(combined);
      const added = Math.max(0, after - before);
      const recoveryThreshold = adaptiveDiscoveryLowYieldThreshold(before);
      const recoveryLowQuality =
        added <= recoveryThreshold && discoveryQualityIsLow(recoveryYieldAggregate);
      lowYieldStreak = recoveryLowQuality ? lowYieldStreak + 1 : 0;
      const recoveryWebCalls = Math.max(0, webUsageSnapshot(client) - recoveryWebStart);
      console.log("[DISCOVERY_RECOVERY_SUMMARY] " + JSON.stringify({
        stage: i + 1,
        recovery: recoveryIndex + 1,
        anchor_branch: recoveryBranch.branchIndex + 1,
        strategy: recoveryStrategy,
        rows_added: added,
        quality_yield: recoveryYieldAggregate,
        ...webYieldMetrics(recoveryWebCalls, added, recoveryYieldAggregate.strongNew),
        low_yield: recoveryLowQuality,
        threshold: recoveryThreshold
      }));

      previousRecovery = {
        branch: recoveryBranch,
        qualityYield: { ...recoveryYieldAggregate }
      };

      if (lowYieldStreak >= 2) {
        statuses[i].detail = `разумные поисковые направления исчерпаны · ${after} уникальных`;
        break;
      }
    }

    parts[i] = combined;
    finishStep(statuses[i]);
    const stageTokenEnd = tokenUsageSnapshot(client);
    const stageTokenUsage = tokenUsageDelta(stageTokenEnd, stageTokenStart);
    const stageWebCalls = Math.max(0, webUsageSnapshot(client) - stageWebStart);
    const stageStrong = branchDiagnostics.reduce(
      (sum, item) => sum + Number(item.strongNew || 0), 0
    );
    console.log("[DISCOVERY_STAGE_SUMMARY] " + JSON.stringify({
      stage: i + 1,
      region,
      rows: rowCount(combined),
      unique: uniqueResearchCount(combined),
      branches: branches.length,
      branch_coverage: branchDiagnostics,
      ...webYieldMetrics(stageWebCalls, uniqueResearchCount(combined), stageStrong),
      token_usage: stageTokenUsage,
      token_usage_cumulative: stageTokenEnd
    }));
    console.log("[DISCOVERY_STAGE_COMPANIES_SAMPLE] " + JSON.stringify({
      stage: i + 1,
      region,
      sample: diagnosticDiscoveryRows(combined).slice(0, 20)
    }));
    statuses[i].detail =
      `выполнен · ${rowCount(combined)} записей · ${uniqueResearchCount(combined)} уникальных · ${branches.length} веток · tokens: ${stageTokenUsage.total_tokens} · adaptive geo-scope`;
    await progress({ phase: "research", step: i + 1, percent: (i + 1) * 9 });
    await persistCheckpoint("discovery", {
      completed_stage: i + 1,
      discovery_partial_stage:0, discovery_partial_branch:0,
      discovery_partial_branch_diagnostics:[], discovery_partial_calls:{},
      discovery_partial_archive_done:true,
      parts,
      research_scopes: researchScopes,
      web_usage_total: webUsageSnapshot(client)
    },true);
  }

  if (diagnosticMode) {
    const totalRows = parts.reduce((sum, part) => sum + rowCount(part), 0);
    const combinedTest = emptyResearchResult();
    for (const part of parts) appendResearchResult(combinedTest, part, "test-summary");
    const discoveryUnique = uniqueResearchCount(combinedTest);

    await assertNotCancelled();
    await progress({ phase: "qualification", step: diagnosticStep, percent: 92 });

    const candidatePool = flattenCandidates(parts);
    const replayCheckpoint = replayMode && Array.isArray(job.data?.snapshot?.identity_checkpoint?.candidates)
      ? job.data.snapshot.identity_checkpoint
      : null;

    let identityResolution;
    let reviewCandidates = [];
    if (replayCheckpoint) {
      identityResolution = {
        candidates: replayCheckpoint.candidates,
        clusters: Number(replayCheckpoint.clusters || 0),
        confirmedInnMentions: Number(replayCheckpoint.confirmedInnMentions || 0),
        failedClusters: Number(replayCheckpoint.failedClusters || 0),
        skippedWebClusters: Number(replayCheckpoint.skippedWebClusters || replayCheckpoint.clusters || 0),
        searchedWebClusters: 0
      };
      console.log("[REPLAY_IDENTITY_CHECKPOINT] " + JSON.stringify({
        candidates: identityResolution.candidates.length,
        clusters: identityResolution.clusters,
        source_searched_web_clusters: Number(replayCheckpoint.searchedWebClusters || 0)
      }));
      await progress({
        phase: "qualification",
        step: diagnosticStep,
        percent: 94,
        qualificationDetail:
          `identity checkpoint · ${identityResolution.candidates.length} resolved mentions · без повторного identity`
      });
    } else {
      const preIdentity = prefilterCandidatesForIdentity(candidatePool, region);
      reviewCandidates = preIdentity.reviewCandidates;
      identityResolution = await resolveCandidateIdentities({
        client,
        candidates: preIdentity.candidates,
        region,
        prompt: prompts[9],
        assertNotCancelled,
        onProgress: async ({ completed, total, confirmedInnMentions, failedClusters, skippedWebClusters, searchedWebClusters }) => {
          await progress({
            phase: "qualification",
            step: diagnosticStep,
            percent: 92 + Math.floor((completed / Math.max(1, total)) * 2),
            qualificationDetail:
              `identity ${completed}/${total}; ИНН: ${confirmedInnMentions}; без web: ${skippedWebClusters || 0}; с web: ${searchedWebClusters || 0}` +
              (failedClusters ? `; ошибок: ${failedClusters}` : "")
          });
        },
        allowWebSearch: testProfile?.identityWebSearch !== false
      });
    }

    identityResolution.candidates = appendReviewCandidates(
      identityResolution.candidates, reviewCandidates, region, "diagnostic"
    );
    const canonicalPool = canonicalizeCandidates(identityResolution.candidates, region);
    const canonicalMap = new Map(canonicalPool.map((x) => [x.canonical_id, x]));
    const stagedTest = { direct_buyers: [], intermediaries: [], leasing: [] };

    for (const canonical of canonicalPool) {
      const row = baselineRowFromCanonical(canonical);
      const sheet = preferredSheetForCanonical(canonical);
      stagedTest[sheet].push(row);
    }

    let qaRecords;
    // Replay must preserve the exact post-dedupe input captured by the source run.
    // The checkpoint version describes the algorithm that produced the snapshot;
    // it must not force a re-dedupe when we are measuring qualification stability.
    const replayDedupeCheckpoint =
      replayMode && Array.isArray(job.data?.snapshot?.dedupe_checkpoint?.records)
        ? job.data.snapshot.dedupe_checkpoint
        : null;

    if (replayDedupeCheckpoint) {
      qaRecords = replayDedupeCheckpoint.records;
      console.log("[REPLAY_DEDUPE_CHECKPOINT] " + JSON.stringify({
        records: qaRecords.length,
        checkpoint_version: Number(replayDedupeCheckpoint.version || 0),
        current_dedupe_version: DEDUPE_CHECKPOINT_VERSION,
        version_mismatch:
          Number(replayDedupeCheckpoint.version || 0) !== DEDUPE_CHECKPOINT_VERSION,
        source_mode: job.data?.snapshot?.source_mode || ""
      }));
    } else {
      const beforeDedupe = makeQaRecords(stagedTest);
      qaRecords = deterministicGlobalDedupe(beforeDedupe, null, region);
      if (replayMode) {
        console.log("[REPLAY_DEDUPE_CHECKPOINT_MISSING] " + JSON.stringify({
          before: beforeDedupe.length,
          after: qaRecords.length,
          current_dedupe_version: DEDUPE_CHECKPOINT_VERSION
        }));
      }
      console.log("[DETERMINISTIC_GLOBAL_DEDUPE] " + JSON.stringify({
        before: beforeDedupe.length,
        after: qaRecords.length,
        removed: beforeDedupe.length - qaRecords.length
      }));
    }

    await progress({
      phase: "qualification",
      step: diagnosticStep,
      percent: 95,
      qualificationDetail: replayDedupeCheckpoint
        ? `global dedupe checkpoint: ${qaRecords.length} canonical-строк · frozen replay input`
        : `global dedupe: ${qaRecords.length} canonical-строк · deterministic`
    });

    await progress({
      phase: "qualification",
      step: diagnosticStep,
      percent: 97,
      qualificationDetail: `финальная A/B/C: ${qaRecords.length} уникальных строк`
    });

    const decisions = await runFinalQualification({
      client,
      records: qaRecords,
      region,
      assertNotCancelled,
      diagnosticPrefix: "test12 final qualification"
    });
    const qualified = applyFinalQualification(qaRecords, decisions);
    let excludedAuditCount = 0;
    for (const record of qaRecords) {
      const decision = decisions.get(record.id);
      if (decision?.grade && decision?.decision === "include") continue;
      const row = record.row || {};
      console.log("[FINAL_EXCLUDED_COMPANY] " + JSON.stringify({
        id: record.id,
        organization: row["Организация"] || "",
        city: row["Город/район"] || "",
        sheet: record.sheet,
        reason: decision?.reason || "",
        segment: row["Техника/сегмент"] || "",
        basis: row["Основание"] || "",
        evidence_notes: (row.__evidence?.notes || []).slice(0, 5),
        source_urls: (row.__evidence?.source_urls || []).slice(0, 5)
      }));
      excludedAuditCount++;
    }
    console.log("[FINAL_EXCLUDED_AUDIT_SUMMARY] " + JSON.stringify({
      region,
      excluded: excludedAuditCount,
      no_additional_search: true
    }));
    const currentQualificationCheckpoint = buildQualificationCheckpoint(qaRecords, decisions);
    const replayQualificationComparison =
      replayMode && Array.isArray(job.data?.snapshot?.qualification_checkpoint?.records)
        ? compareQualificationCheckpoints(
            job.data.snapshot.qualification_checkpoint,
            currentQualificationCheckpoint
          )
        : null;

    if (replayQualificationComparison) {
      console.log("[REPLAY_QUALIFICATION_DIFF] " + JSON.stringify(replayQualificationComparison));
    }

    const qualifiedCompanies = [];
    for (const sheet of ["direct_buyers", "intermediaries", "leasing"]) {
      for (const row of qualified.result[sheet]) {
        const canonical = canonicalMap.get(row.__canonical_id);
        qualifiedCompanies.push({
          id: row.__canonical_id || "",
          organization: row["Организация"] || "",
          city: row["Город/район"] || "",
          grade: row.__final_grade || "",
          reason: row.__decision_reason || "",
          a_evidence: row.__a_evidence || "",
          a_rule: row.__a_rule || "",
          stages: canonical?.source_steps || [],
          segments: String(row["Техника/сегмент"] || "")
            .split("|")
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 8),
          source_urls: (row?.__evidence?.source_urls || []).slice(0, 3),
          sheet
        });
      }
    }

    qualifiedCompanies.sort((a, b) => {
      const rank = { A: 0, B: 1, C: 2 };
      const gradeDiff = (rank[a.grade] ?? 9) - (rank[b.grade] ?? 9);
      return gradeDiff || a.organization.localeCompare(b.organization, "ru");
    });

    for (const company of qualifiedCompanies) {
      console.log("[TEST12_QUALIFIED_COMPANY] " + JSON.stringify(company));
    }

    console.log("[TEST12_QUALIFICATION] " + JSON.stringify({
      mode,
      stage: mode === "stage_test" ? requestedStage : null,
      raw_mentions: candidatePool.length,
      identity_clusters: identityResolution.clusters,
      identity_skipped_web: identityResolution.skippedWebClusters,
      identity_searched_web: identityResolution.searchedWebClusters,
      web_budget: publicWebBudgetState(client.__webBudget),
      canonical_after_inn: canonicalPool.length,
      after_global_dedupe: qaRecords.length,
      A: qualified.counts.A,
      B: qualified.counts.B,
      C: qualified.counts.C,
      excluded: qualified.counts.excluded,
      qualified: qualifiedCompanies.length
    }));

    await progress({ phase: "completed", step: diagnosticStep, percent: 100 });
    return {
      mode,
      result: qualified.result,
      region,
      stage: mode === "stage_test" ? requestedStage : null,
      counts: {
        total_rows: totalRows,
        unique: discoveryUnique,
        stage: mode === "stage_test" ? requestedStage : null,
        stage_rows: mode === "stage_test"
          ? rowCount(parts[requestedStage - 1] || emptyResearchResult())
          : null,
        stage_unique: mode === "stage_test"
          ? uniqueResearchCount(parts[requestedStage - 1] || emptyResearchResult())
          : null,
        stage1_rows: rowCount(parts[0] || emptyResearchResult()),
        stage1_unique: uniqueResearchCount(parts[0] || emptyResearchResult()),
        stage2_rows: rowCount(parts[1] || emptyResearchResult()),
        stage2_unique: uniqueResearchCount(parts[1] || emptyResearchResult()),
        raw_mentions: candidatePool.length,
        identity_clusters: identityResolution.clusters,
        identity_skipped_web: identityResolution.skippedWebClusters,
        identity_searched_web: identityResolution.searchedWebClusters,
        web_budget: publicWebBudgetState(client.__webBudget),
        canonical_after_inn: canonicalPool.length,
        after_global_dedupe: qaRecords.length,
        A: qualified.counts.A,
        B: qualified.counts.B,
        C: qualified.counts.C,
        qualified: qualifiedCompanies.length,
        excluded_after_qualification: qualified.counts.excluded,
        qualification_changes: replayQualificationComparison?.changed_count ?? null,
        token_usage: tokenUsageSnapshot(client)
      },
      qualified_companies: qualifiedCompanies,
      replay_comparison: replayQualificationComparison,
      discovery_snapshot: discoverySnapshot(
        region,
        parts,
        mode,
        {
          candidates: identityResolution.candidates,
          clusters: identityResolution.clusters,
          confirmedInnMentions: identityResolution.confirmedInnMentions,
          failedClusters: identityResolution.failedClusters,
          skippedWebClusters: identityResolution.skippedWebClusters,
          searchedWebClusters: identityResolution.searchedWebClusters
        },
        {
          version: DEDUPE_CHECKPOINT_VERSION,
          records: qaRecords
        },
        currentQualificationCheckpoint
      ),
      contacts: { total: 0, checked: 0, skipped: 0, ok: 0, unavailable: 0, notFound: 0 }
    };
  }


  // A bounded history pass is part of real discovery, NOT a frozen benchmark.
  // Earlier completed studies supply only name/region/URL search hints. Never
  // transfer their INNs, phone numbers, A/B/C grades or legal identities.
  let historicalRuns = [];
  if (!diagnosticMode && !replayMode && executionMode === "full" && HISTORICAL_RECALL_ENABLED) {
    try {
      historicalRuns = await loadRecentCompletedResearch(region, HISTORICAL_RECALL_HISTORY_RUNS);
    } catch (error) {
      console.warn("[HISTORICAL_RECALL_HISTORY_ERROR] " + JSON.stringify({
        region, error: error?.message || String(error)
      }));
    }
  }
  let historicalRecall = cloneJson(resumeCheckpoint?.historical_recall || null);
  const historicalRecallCanRun = !diagnosticMode && !replayMode &&
    executionMode === "full" && HISTORICAL_RECALL_ENABLED &&
    !checkpointPhaseAtLeast(resumeCheckpoint, "pre_identity");
  if (historicalRecallCanRun && !historicalRecall?.completed) {
    if (!historicalRecall?.plan) {
      const plan = buildHistoricalRecallPlan(historicalRuns, flattenCandidates(parts), {
        maxCandidates: HISTORICAL_RECALL_MAX_BATCHES * HISTORICAL_RECALL_BATCH_SIZE
      });
      historicalRecall = {
        version: 1, plan, next_batch: 0, attempted_inns: [],
        accepted: 0, rejected: 0, calls: 0, completed: false
      };
      console.log("[HISTORICAL_RECALL_PLAN] " + JSON.stringify({
        prior_runs: plan.prior_runs.length,
        verified_history_unique: plan.verified_history_unique,
        already_seen_by_inn: plan.already_seen_by_inn,
        already_seen_by_name_unverified: plan.already_seen_by_name_unverified,
        ambiguity_holds: plan.ambiguous_history + plan.current_name_inn_conflicts,
        recently_attempted: plan.recently_attempted_in_previous_runs,
        eligible_missing: plan.total_missing_candidates,
        eligible_from_older_history: plan.older_history_eligible,
        selected_from_older_history: plan.older_history_selected,
        selected_for_search: plan.candidates.length,
        deferred_without_research: plan.deferred_candidates
      }));
      await persistCheckpoint("discovery", {
        completed_stage: 9, parts, research_scopes: researchScopes,
        historical_recall: historicalRecall
      });
    }
    const plan = historicalRecall.plan;
    const totalBatches = Math.min(HISTORICAL_RECALL_MAX_BATCHES,
      Math.ceil(plan.candidates.length / HISTORICAL_RECALL_BATCH_SIZE));
    for (let batchIndex = Number(historicalRecall.next_batch || 0);
      batchIndex < totalBatches; batchIndex++) {
      await assertNotCancelled();
      const budget = client.__webBudget;
      const remainingDiscovery = Number(budget.limits.discovery) -
        Number(budget.used.discovery || 0) - Number(budget.reserved.discovery || 0);
      const remainingTotal = Number(budget.limits.total) -
        Number(budget.used.total || 0) - Number(budget.reserved.total || 0);
      // Protect downstream identity + contact research and the dollar ceiling.
      if (remainingDiscovery < 25 || remainingTotal < 200 ||
          costEnvLimitUsd() - estimatedApiCostUsd(client) < 2) {
        historicalRecall.deferred_reason = "preserve_identity_and_contacts_budget";
        console.log("[HISTORICAL_RECALL_DEFER] " + JSON.stringify({
          remaining_discovery: remainingDiscovery,
          remaining_total: remainingTotal,
          remaining_estimated_usd: Number(
            (costEnvLimitUsd() - estimatedApiCostUsd(client)).toFixed(2))
        }));
        break;
      }
      const batch = plan.candidates.slice(batchIndex * HISTORICAL_RECALL_BATCH_SIZE,
        (batchIndex + 1) * HISTORICAL_RECALL_BATCH_SIZE);
      const beforeCalls = webUsageSnapshot(client);
      try {
        const response = normalize(await askResearch(
          client,
          historicalRecallPrompt(region, batch),
          RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
          "historical recall | batch " + (batchIndex + 1) + "/" + totalBatches,
          HISTORICAL_RECALL_MAX_CALLS_PER_BATCH
        ));
        const findings = filterHistoricalRecallFindings(response, batch);
        if (!parts[8]) parts[8] = emptyResearchResult();
        appendResearchResult(parts[8], findings.result, "historical-recall");
        historicalRecall.accepted += findings.accepted_count;
        // Record only fresh candidate names; this is a trace, NOT proof of
        // legal identity or permission to copy the old company's INN.
        historicalRecall.accepted_candidates ||= [];
        historicalRecall.accepted_candidates.push(
          ...allResearchRows(findings.result).map(row => ({
            name: String(row["Организация"] || "").slice(0, 180)
          }))
        );
        historicalRecall.rejected += findings.rejected_count;
        historicalRecall.attempted_inns.push(...batch.map(item => item.inn));
        historicalRecall.next_batch = batchIndex + 1;
        historicalRecall.calls += Math.max(0, webUsageSnapshot(client) - beforeCalls);
        console.log("[HISTORICAL_RECALL_BATCH] " + JSON.stringify({
          batch: batchIndex + 1, hints: batch.length,
          accepted: findings.accepted_count, rejected: findings.rejected_count,
          web_calls: Math.max(0, webUsageSnapshot(client) - beforeCalls),
          historical_inn_copied: false
        }));
      } catch (error) {
        if (isWebBudgetStop(error)) {
          historicalRecall.deferred_reason = "research_web_budget";
          console.log("[HISTORICAL_RECALL_DEFER] " + JSON.stringify({
            reason: "research_web_budget", scope: error.scope
          }));
          break;
        }
        if (isOpenAIBillingStop(error) || job.cancelled || jobSignal?.aborted) throw error;
        // Do not convert transient API errors into an unverified company.
        historicalRecall.next_batch = batchIndex + 1;
        historicalRecall.errors = Number(historicalRecall.errors || 0) + 1;
        console.warn("[HISTORICAL_RECALL_BATCH_ERROR] " + JSON.stringify({
          batch: batchIndex + 1, error: error?.message || String(error)
        }));
      }
      await persistCheckpoint("discovery", {
        completed_stage: 9, parts, research_scopes: researchScopes,
        historical_recall: historicalRecall,
        web_usage_total: webUsageSnapshot(client)
      });
    }
    historicalRecall.completed = true;
    await persistCheckpoint("discovery", {
      completed_stage: 9, parts, research_scopes: researchScopes,
      historical_recall: historicalRecall,
      web_usage_total: webUsageSnapshot(client)
    },true);
  }

  const censusCompatibleWithResume =
    !resumeCheckpoint || !checkpointPhaseAtLeast(resumeCheckpoint, "pre_identity");
  if (
    !diagnosticMode &&
    !replayMode &&
    CENSUS_ENABLED &&
    censusCompatibleWithResume &&
    !resumeCheckpoint?.census_completed
  ) {
    await assertNotCancelled();
    statuses[8].detail = "entity census · проверка полноты отраслей и географии";
    await progress({ phase: "research", step: 9, percent: 81 });
    const censusLedger=createDiscoveryCallLedger(resumeCheckpoint?.census_partial_calls,async()=>{
      await persistCheckpoint("discovery",{completed_stage:9,parts,research_scopes:researchScopes,
        census_partial_calls:censusLedger.snapshot()},true);
    });
    const census = await runEntityCensusAndGapSearch({
      client,
      region,
      parts,
      researchScopes,
      assertNotCancelled,
      query:(key,request)=>censusLedger.run(key,request)
    });
    if (!parts[8]) parts[8] = emptyResearchResult();
    appendResearchResult(parts[8], census.additions, "entity-census");
    await persistCheckpoint("discovery", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      census_completed: true,
      census_partial_calls:{},
      coverage_snapshot: census.coverage,
      coverage_gap_buckets: census.gapBuckets,
      web_usage_total: webUsageSnapshot(client)
    },true);
    statuses[8].detail =
      `выполнен · entity census добавил ${uniqueResearchCount(census.additions)} уникальных · coverage сохранён`;
  } else if (resumeCheckpoint && checkpointPhaseAtLeast(resumeCheckpoint, "pre_identity")) {
    console.log("[ENTITY_CENSUS_RESUME_SKIP] " + JSON.stringify({
      reason: "identity_or_later_checkpoint_must_keep_frozen_candidate_pool",
      phase: resumeCheckpoint.phase || ""
    }));
  }

  // Second opinion uses this run alone; selected discoveries still pass
  // the normal identity/dedupe/qualification stages without inherited fields.
  let autonomousCoverage = cloneJson(resumeCheckpoint?.autonomous_coverage || null);
  if (AUTONOMOUS_DISCOVERY_ENABLED && !diagnosticMode && !replayMode &&
      executionMode === "full" && !checkpointPhaseAtLeast(resumeCheckpoint, "pre_identity") &&
      !autonomousCoverage?.completed) {
    const current = emptyResearchResult();
    for (const part of parts) appendResearchResult(current, part, "current-run-only");
    if (!autonomousCoverage?.plan) {
      const plan = planAutonomousDiscoveryCoverage({
        current, sectors: ENTITY_CENSUS_BUCKETS,
        undercoveredGeography: coverageSnapshot(current, researchScopes).undercovered_geography,
        classifySource: discoverySourceFamily,
        gradeForRow: deterministicQualificationDecision,
        maxPasses: AUTONOMOUS_DISCOVERY_MAX_PASSES
      });
      autonomousCoverage = {version: 1, plan, next_pass: 0,
        accepted: 0, rejected: {}, calls: 0, completed: false};
      console.log("[AUTONOMOUS_DISCOVERY_PLAN] " + JSON.stringify({
        current_seen: plan.current_seen_organizations,
        selected: plan.passes.map(p => p.key),
        sectors: plan.sectors.map(x => ({key:x.key, count:x.count,
          strong:x.strong, diversity:x.source_diversity, eligible:x.eligible})),
        prior_runs_used: 0
      }));
      await persistCheckpoint("discovery", {
        completed_stage: 9, parts, research_scopes: researchScopes,
        census_completed: true, autonomous_coverage: autonomousCoverage,
        web_usage_total: webUsageSnapshot(client)
      });
    }
    for (let index = Number(autonomousCoverage.next_pass || 0);
      index < autonomousCoverage.plan.passes.length; index++) {
      await assertNotCancelled();
      const pass = autonomousCoverage.plan.passes[index];
      const budget = client.__webBudget;
      const remainingDiscovery = Number(budget.limits.discovery) -
        Number(budget.used.discovery || 0) - Number(budget.reserved.discovery || 0);
      const remainingTotal = Number(budget.limits.total) -
        Number(budget.used.total || 0) - Number(budget.reserved.total || 0);
      if (remainingDiscovery < AUTONOMOUS_DISCOVERY_MAX_TOOL_CALLS + 25 ||
          remainingTotal < 200 ||
          costEnvLimitUsd() - estimatedApiCostUsd(client) < 2) {
        autonomousCoverage.deferred_reason = "protect_identity_contacts_and_cost";
        console.log("[AUTONOMOUS_DISCOVERY_DEFER] " + JSON.stringify({
          sector: pass.key, reason: autonomousCoverage.deferred_reason
        }));
        break;
      }
      const before = webUsageSnapshot(client);
      try {
        const response = normalize(await askResearch(client,
          autonomousDiscoveryPrompt({
            region, pass, alreadyFound: foundOrganizationNames(current, 180),
            core: DISCOVERY_CORE_PROMPT
          }),
          RESEARCH_MICRO_MAX_OUTPUT_TOKENS,
          "discovery autonomous coverage | " + pass.key + " | " +
            (index + 1) + "/" + autonomousCoverage.plan.passes.length,
          AUTONOMOUS_DISCOVERY_MAX_TOOL_CALLS
        ));
        const sector = ENTITY_CENSUS_BUCKETS.find(s => s.key === pass.key);
        const filtered = filterAutonomousDiscoveryFindings({
          response, current, sector,
          isCommercial: row => !commercialEligibility(row).blocked
        });
        if (!parts[8]) parts[8] = emptyResearchResult();
        appendResearchResult(parts[8], filtered.result, "autonomous-coverage");
        appendResearchResult(current, filtered.result, "autonomous-new");
        autonomousCoverage.accepted += filtered.accepted;
        for (const [reason, count] of Object.entries(filtered.rejected)) {
          autonomousCoverage.rejected[reason] =
            Number(autonomousCoverage.rejected[reason] || 0) + count;
        }
        autonomousCoverage.calls += Math.max(0, webUsageSnapshot(client) - before);
        console.log("[AUTONOMOUS_DISCOVERY_PASS] " + JSON.stringify({
          sector: pass.key, accepted: filtered.accepted,
          rejected: filtered.rejected,
          web_calls: Math.max(0, webUsageSnapshot(client) - before),
          historical_runs_used: 0, inherited_inns: 0
        }));
      } catch (error) {
        if (isWebBudgetStop(error)) {
          autonomousCoverage.deferred_reason = "existing_web_budget";
          break;
        }
        if (isOpenAIBillingStop(error) || job.cancelled || jobSignal?.aborted) throw error;
        autonomousCoverage.errors = Number(autonomousCoverage.errors || 0) + 1;
        console.warn("[AUTONOMOUS_DISCOVERY_ERROR] " + JSON.stringify({
          sector: pass.key, error: error?.message || String(error)
        }));
      }
      autonomousCoverage.next_pass = index + 1;
      await persistCheckpoint("discovery", {
        completed_stage: 9, parts, research_scopes: researchScopes,
        census_completed: true, autonomous_coverage: autonomousCoverage,
        web_usage_total: webUsageSnapshot(client)
      });
    }
    autonomousCoverage.completed = true;
    await persistCheckpoint("discovery", {
      completed_stage: 9, parts, research_scopes: researchScopes,
      census_completed: true, autonomous_coverage: autonomousCoverage,
      web_usage_total: webUsageSnapshot(client)
    },true);
  }

  await assertNotCancelled();
  const stage10StartedAt = Date.now();
  const stage10DeadlineAt = stage10StartedAt + STAGE10_MAX_MS;
  startStep(statuses[9]);
  const candidatePool = flattenCandidates(parts);

  let preIdentity = null;
  let identityResolution = null;

  if (
    resumeCheckpoint &&
    checkpointPhaseAtLeast(resumeCheckpoint, "identity") &&
    Array.isArray(resumeCheckpoint?.identity_resolution?.candidates)
  ) {
    identityResolution = cloneJson(resumeCheckpoint.identity_resolution);
    statuses[9].detail =
      `identity восстановлен из checkpoint · ${identityResolution.candidates.length} упоминаний`;
    await progress({ phase: "dedupe", step: 10, percent: 84 });
    console.log("[RESUME_IDENTITY_CHECKPOINT] " + JSON.stringify({
      candidates: identityResolution.candidates.length,
      clusters: Number(identityResolution.clusters || 0),
      searched_web_clusters: Number(identityResolution.searchedWebClusters || 0)
    }));
  } else {
    statuses[9].detail = `identity resolution · подготовка ${candidatePool.length} упоминаний`;
    await progress({ phase: "dedupe", step: 10, percent: 81 });

    preIdentity = prefilterCandidatesForIdentity(candidatePool, region);
    statuses[9].detail =
      `pre-identity filter · ${candidatePool.length} → ${preIdentity.candidates.length + preIdentity.reviewCandidates.length} упоминаний`;
    await progress({ phase: "dedupe", step: 10, percent: 82 });
    await persistCheckpoint("pre_identity", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      pre_identity_summary: {
        input_mentions: candidatePool.length,
        keep_mentions: preIdentity.candidates.length,
        review_mentions: preIdentity.reviewCandidates.length,
        excluded_mentions: preIdentity.excludedCandidates.length
      }
    });

    identityResolution = await resolveCandidateIdentities({
      client,
      candidates: preIdentity.candidates,
      region,
      prompt: prompts[9],
      assertNotCancelled,
      onProgress: async ({ completed, total, confirmedInnMentions, failedClusters, skippedWebClusters, searchedWebClusters }) => {
        statuses[9].detail =
          `identity resolution · ${completed} / ${total} кластеров · ИНН: ${confirmedInnMentions} · без web: ${skippedWebClusters || 0} · с web: ${searchedWebClusters || 0}` +
          (failedClusters ? ` · ошибок: ${failedClusters}` : "");
        await progress({
          phase: "dedupe",
          step: 10,
          percent: 81 + Math.floor((completed / Math.max(1, total)) * 3)
        });
      }
    });

    identityResolution.candidates = appendReviewCandidates(
      identityResolution.candidates,
      preIdentity.reviewCandidates,
      region,
      "full"
    );
    await persistCheckpoint("identity", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution
    });
  }

  const canonicalPool = canonicalizeCandidates(identityResolution.candidates, region);
  console.log("[IDENTITY_SUMMARY] " + JSON.stringify({
    region,
    mentions: candidatePool.length,
    probable_clusters: identityResolution.clusters,
    confirmed_inn_mentions: identityResolution.confirmedInnMentions,
    failed_clusters: identityResolution.failedClusters,
    skipped_web_clusters: identityResolution.skippedWebClusters,
    searched_web_clusters: identityResolution.searchedWebClusters,
    canonical_after_inn: canonicalPool.length
  }));

  const batchCount = Math.max(1, Math.ceil(canonicalPool.length / FINAL_BATCH_SIZE));
  let stagedResult;

  if (
    resumeCheckpoint &&
    checkpointPhaseAtLeast(resumeCheckpoint, "final_batches") &&
    resumeCheckpoint.staged_result
  ) {
    stagedResult = cloneJson(resumeCheckpoint.staged_result);
    console.log("[DETERMINISTIC_STAGING_RESUME] " + JSON.stringify({
      rows: rowCount(stagedResult),
      completed_final_batches: Number(resumeCheckpoint.completed_final_batches || 0)
    }));
  } else {
    stagedResult = { direct_buyers: [], intermediaries: [], leasing: [] };
    for (const canonical of canonicalPool) {
      const row = baselineRowFromCanonical(canonical);
      const sheet = preferredSheetForCanonical(canonical);
      stagedResult[sheet].push(row);
    }

    console.log("[DETERMINISTIC_STAGING] " + JSON.stringify({
      canonical_companies: canonicalPool.length,
      staged_rows: rowCount(stagedResult),
      skipped_mass_llm_batches: batchCount
    }));
    statuses[9].detail =
      `deterministic staging · ${rowCount(stagedResult)} компаний · массовые LLM-batch отключены`;
    await progress({ phase: "dedupe", step: 10, percent: 87 });
    await persistCheckpoint("final_batches", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution,
      completed_final_batches: batchCount,
      staged_result: stagedResult,
      deterministic_staging: true
    });
  }

  await assertNotCancelled();
  let dedupedRecords = null;
  if (
    resumeCheckpoint &&
    checkpointPhaseAtLeast(resumeCheckpoint, "dedupe") &&
    Array.isArray(resumeCheckpoint.deduped_records)
  ) {
    dedupedRecords = cloneJson(resumeCheckpoint.deduped_records);
    statuses[9].detail = `global dedupe восстановлен · ${dedupedRecords.length} организаций`;
    await progress({ phase: "dedupe", step: 10, percent: 89 });
  } else {
  const beforeDeterministicDedupe = makeQaRecords(stagedResult);
  let qaRecords = deterministicGlobalDedupe(beforeDeterministicDedupe, null, region);
  console.log("[DETERMINISTIC_GLOBAL_DEDUPE] " + JSON.stringify({
    before: beforeDeterministicDedupe.length,
    after: qaRecords.length,
    removed: beforeDeterministicDedupe.length - qaRecords.length
  }));

  const conflictGroups = buildConflictGroups(qaRecords);
  if (conflictGroups.length) {
    statuses[9].detail = `разрешение неоднозначных конфликтов · ${conflictGroups.length} групп`;
    await progress({ phase: "dedupe", step: 10, percent: 88 });

    for (let offset = 0; offset < conflictGroups.length; offset += FINAL_CONFLICT_GROUP_BATCH_SIZE) {
      await assertNotCancelled();
      const groupBatch = conflictGroups.slice(offset, offset + FINAL_CONFLICT_GROUP_BATCH_SIZE);
      const conflictQa = await askJson(client, {
        input:
          prompts[9] +
          conflictContract() +
          `\n\nКОНФЛИКТНЫЕ ГРУППЫ:
${JSON.stringify(groupBatch)}`,
        model: CONFLICT_MODEL,
        maxOutputTokens: FINAL_QA_MAX_OUTPUT_TOKENS,
        webSearch: false,
        responseSchema: FINAL_QA_DELTA_SCHEMA,
        schemaName: "final_conflict_delta",
        diagnosticLabel: `final conflict qa | batch ${Math.floor(offset / FINAL_CONFLICT_GROUP_BATCH_SIZE) + 1}`
      });
      const resolved = applyFinalQa(qaRecords, conflictQa);
      qaRecords = makeQaRecords(resolved);
    }
  }

  dedupedRecords = qaRecords;
  statuses[9].detail = `глобальный QA · ${dedupedRecords.length} организаций · deterministic-first`;
  await progress({ phase: "dedupe", step: 10, percent: 89 });
  await persistCheckpoint("dedupe", {
    completed_stage: 9,
    parts,
    research_scopes: researchScopes,
    identity_resolution: identityResolution,
    completed_final_batches: batchCount,
    staged_result: stagedResult,
    deduped_records: dedupedRecords
  });
  }

  statuses[9].detail = `финальная A/B/C qualification · ${dedupedRecords.length} уникальных строк`;
  await progress({ phase: "dedupe", step: 10, percent: 89 });

  let qualifiedFinal;
  let finalResult;
  if (
    resumeCheckpoint &&
    checkpointPhaseAtLeast(resumeCheckpoint, "qualification") &&
    resumeCheckpoint.final_result &&
    resumeCheckpoint.qualification_counts
  ) {
    finalResult = cloneJson(resumeCheckpoint.final_result);
    qualifiedFinal = {
      result: finalResult,
      counts: cloneJson(resumeCheckpoint.qualification_counts)
    };
    console.log("[RESUME_QUALIFICATION_CHECKPOINT] " + JSON.stringify({
      input_rows: dedupedRecords.length,
      counts: qualifiedFinal.counts,
      output_rows: rowCount(finalResult)
    }));
  } else {
    const finalDecisions = await runFinalQualification({
      client,
      records: dedupedRecords,
      region,
      assertNotCancelled,
      diagnosticPrefix: "full final qualification"
    });
    qualifiedFinal = applyFinalQualification(dedupedRecords, finalDecisions);
    finalResult = qualifiedFinal.result;

    console.log("[FINAL_QUALIFICATION_SUMMARY] " + JSON.stringify({
      region,
      input_rows: dedupedRecords.length,
      A: qualifiedFinal.counts.A,
      B: qualifiedFinal.counts.B,
      C: qualifiedFinal.counts.C,
      excluded: qualifiedFinal.counts.excluded,
      output_rows: rowCount(finalResult)
    }));
    await persistCheckpoint("qualification", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution,
      completed_final_batches: batchCount,
      staged_result: stagedResult,
      deduped_records: dedupedRecords,
      qualification_counts: qualifiedFinal.counts,
      final_result: finalResult,
      enrichment_completed_ids: []
    });
  }

  await assertNotCancelled();
  const finalInnCompleted = new Set(
    Array.isArray(resumeCheckpoint?.final_inn_completed_ids)
      ? resumeCheckpoint.final_inn_completed_ids.map(String)
      : []
  );
  const finalInnTechnicalDeferred = new Map(
    (Array.isArray(resumeCheckpoint?.final_inn_technical_deferred)
      ? resumeCheckpoint.final_inn_technical_deferred : [])
      .filter(entry => entry?.reason === "max_output_tokens" && entry.id &&
        ["primary", "retry", "conflict"].includes(entry.pass))
      .map(entry => [entry.pass + ":" + entry.id, entry])
  );
  statuses[9].detail = `финальный поиск ИНН · уже обработано ${finalInnCompleted.size}`;
  await progress({ phase: "dedupe", step: 10, percent: 89 });

  let latestFinalInnProgress = {
    completedIds: finalInnCompleted,
    attempted: Number(resumeCheckpoint?.final_inn_attempted || 0),
    recovered: Number(resumeCheckpoint?.final_inn_recovered || 0),
    retried: Number(resumeCheckpoint?.final_inn_retried || 0),
    primaryBudgetDeferred: Number(resumeCheckpoint?.final_inn_primary_budget_deferred || 0),
    primaryBudgetDeferredIds: Array.isArray(resumeCheckpoint?.final_inn_primary_budget_deferred_ids)
      ? [...resumeCheckpoint.final_inn_primary_budget_deferred_ids] : [],
    pendingTotal: rowCount(finalResult)
  };
  let finalInnProgressEvents = 0;
  const finalInnCheckpointBatcher = createCheckpointBatcher(async () => {
    await persistCheckpoint("final_inn", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution,
      completed_final_batches: batchCount,
      staged_result: stagedResult,
      deduped_records: dedupedRecords,
      qualification_counts: qualifiedFinal.counts,
      final_result: finalResult,
      final_inn_completed_ids: [...latestFinalInnProgress.completedIds],
      final_inn_technical_deferred: [...finalInnTechnicalDeferred.values()],
      final_inn_attempted: latestFinalInnProgress.attempted,
      final_inn_recovered: latestFinalInnProgress.recovered,
      final_inn_retried: latestFinalInnProgress.retried,
      final_inn_pending_total: latestFinalInnProgress.pendingTotal,
      final_inn_primary_budget_deferred: Number(latestFinalInnProgress.primaryBudgetDeferred || 0),
      final_inn_primary_budget_deferred_ids: latestFinalInnProgress.primaryBudgetDeferredIds || [],
      enrichment_completed_ids: []
    });
  });

  const finalInnStats = resumeAfterEnrichment ? {
    completedIds:finalInnCompleted,
    attempted:latestFinalInnProgress.attempted,recovered:latestFinalInnProgress.recovered,
    retried:latestFinalInnProgress.retried,
    technicalDeferred:[...finalInnTechnicalDeferred.values()],
    primaryBudgetDeferred:latestFinalInnProgress.primaryBudgetDeferred,
    primaryBudgetDeferredIds:latestFinalInnProgress.primaryBudgetDeferredIds,
    retryBudgetDeferred:Number(resumeCheckpoint.final_inn_retry_budget_deferred||0),
    retryBudgetDeferredIds:resumeCheckpoint.final_inn_retry_budget_deferred_ids||[]
  } : await withFinalInnCheckpointFlush(() => resolveFinalMissingInns({
    client,
    finalResult,
    region,
    assertNotCancelled,
    completedIds: finalInnCompleted,
    technicalDeferred: finalInnTechnicalDeferred,
    shouldPause:()=>pauseRequested("final_inn"),
    onPause:async state=>{
      latestFinalInnProgress=state;
      await finalInnCheckpointBatcher.request({force:true});
      await memorySafePoint();
    },
    previousStats: {
      attempted: resumeCheckpoint?.final_inn_attempted || 0,
      recovered: resumeCheckpoint?.final_inn_recovered || 0,
      retried: resumeCheckpoint?.final_inn_retried || 0
    },
    onBatch: async (progressState) => {
      latestFinalInnProgress = progressState;
      finalInnProgressEvents++;
      statuses[9].detail =
        `финальный поиск ИНН · ${Math.min(progressState.completedIds.size, rowCount(finalResult))} / ${rowCount(finalResult)} · найдено: ${progressState.recovered} · retry: ${progressState.retried || 0}`;
      if (finalInnProgressEvents % 4 === 0) {
        await progress({ phase: "dedupe", step: 10, percent: 89 });
      }
      await finalInnCheckpointBatcher.request();
    }
  }), () => finalInnCheckpointBatcher.request({force:true}));

  const preservedStatistics = Array.isArray(finalResult.statistics)
    ? cloneJson(finalResult.statistics)
    : [];

  const postInnDiagnostics = { merges: [] };
  let postInn = postInnDedupe(finalResult, region, postInnDiagnostics);
  dedupedRecords = postInn.records;
  qualifiedFinal = postInn.qualified;
  finalResult = qualifiedFinal.result;
  if (preservedStatistics.length) finalResult.statistics = preservedStatistics;

  let innConflictGroups = duplicateInnConflictGroups(finalResult);
  let innConflictRechecks = resumeAfterEnrichment?Number(resumeCheckpoint.final_inn_conflict_rechecks||0):0;
  let innConflictBudgetDeferred = resumeAfterEnrichment?Number(resumeCheckpoint.final_inn_conflict_budget_deferred||0):0;
  if (innConflictGroups.length&&!resumeAfterEnrichment) {
    console.log("[POST_INN_CONFLICT_PLAN] " + JSON.stringify({
      groups: innConflictGroups.length,
      inns: innConflictGroups.map((group) => group.inn)
    }));
    // Extra conflict rechecks are optional once the first INN pass has
    // completed. If the identity web budget is exhausted, quarantine unresolved
    // claimants for review instead of failing the entire study.
    for (const [groupIndex, group] of innConflictGroups.entries()) {
      await assertNotCancelled();
      const conflictRows = group.rows.filter(row =>
        !finalInnTechnicalDeferred.has("conflict:" + checkpointRowId(row)));
      if (!conflictRows.length) continue;
      const rowsById = new Map(
        conflictRows.map((row) => [checkpointRowId(row), row]).filter(([id]) => id)
      );
      let result;
      try {
        result = await lookupFinalInnBatch({
          client,
          rows: conflictRows,
          region,
          assertNotCancelled,
          label: `post-inn-conflict-${groupIndex + 1}/${innConflictGroups.length}`
        });
      } catch (error) {
        if (!isWebBudgetStop(error)) throw error;
        innConflictBudgetDeferred = innConflictGroups.slice(groupIndex)
          .reduce((total, item) => total + item.rows.length, 0);
        console.warn("[POST_INN_CONFLICT_RECHECK_DEFERRED_BUDGET] " + JSON.stringify({
          error: error.message,
          deferred_rows: innConflictBudgetDeferred,
          checked_rows: innConflictRechecks,
          policy: "quarantine_ambiguous_inn_claimants"
        }));
        break;
      }
      const deferred = recordFinalInnTechnicalDeferrals(finalInnTechnicalDeferred, conflictRows, result, "conflict");
      innConflictRechecks += conflictRows.length - deferred.size;
      finalInnStats.recovered += applyFinalInnItems(rowsById, result);
    }

    postInn = postInnDedupe(finalResult, region, postInnDiagnostics);
    dedupedRecords = postInn.records;
    qualifiedFinal = postInn.qualified;
    finalResult = qualifiedFinal.result;
    if (preservedStatistics.length) finalResult.statistics = preservedStatistics;
    innConflictGroups = duplicateInnConflictGroups(finalResult);
  }

  const unresolvedInnConflictClear = innConflictGroups.length
    ? clearUnresolvedInnConflicts(finalResult)
    : { groups: 0, clearedRows: 0, quarantinedRows: 0, preservedVerifiedRows: 0 };
  if (unresolvedInnConflictClear.groups) {
    const afterConflictClear = postInnDedupe(finalResult, region, postInnDiagnostics);
    dedupedRecords = afterConflictClear.records;
    qualifiedFinal = afterConflictClear.qualified;
    finalResult = qualifiedFinal.result;
    if (preservedStatistics.length) finalResult.statistics = preservedStatistics;
    innConflictGroups = duplicateInnConflictGroups(finalResult);
  }

  // Legal status may become known only after final identity search.
  const eligibleSheets = { direct_buyers: [], intermediaries: [], leasing: [] };
  const excludedLegal = [];
  const excludedLegalRows = [];
  for (const sheet of ["direct_buyers", "intermediaries", "leasing"]) {
    for (const row of finalResult[sheet] || []) {
      const eligibility = commercialEligibility(row);
      row.__evidence = { ...(row.__evidence || {}), commercial_eligibility: eligibility };
      if (eligibility.blocked) {
        excludedLegal.push({
          canonical_id: row.__canonical_id, organization: row["Организация"],
          inn: row["ИНН"], kind: eligibility.kind, reason: eligibility.reason,
          source_url: eligibility.source_url
        });
        excludedLegalRows.push({
          ...row,
          __decision: "exclude",
          __final_grade: "",
          __a_evidence: "",
          __a_rule: "",
          __qualification_origin_sheet: sheet,
          __decision_reason: eligibility.reason
        });
      } else eligibleSheets[sheet].push(row);
    }
  }
  finalResult = {
    ...finalResult,
    ...eligibleSheets,
    qualification_review: mergedQualificationReviews(
      Array.isArray(finalResult.qualification_review) ? finalResult.qualification_review : []
    ),
    qualification_excluded: [
      ...(Array.isArray(finalResult.qualification_excluded) ? finalResult.qualification_excluded : []),
      ...excludedLegalRows
    ]
  };
  // Discovery candidates may be lost during identity or global dedupe even
  // when the eventual A/B/C qualifier is correct. Never silently drop sourced
  // transport leads; preserve the ORIGINAL evidence in the checkpoint only.
  const stagedRetention = stagedRetentionReview(stagedResult, finalResult, {
    isActionable: actionableUnqualifiedLead,
    isExcluded: (row) => commercialEligibility(row).blocked
  });
  finalResult.qualification_review = mergedQualificationReviews(
    finalResult.qualification_review, stagedRetention.rows
  );
  console.log("[FINAL_STAGED_RETENTION_AUDIT] " + JSON.stringify({
    ...stagedRetention.diagnostics,
    total_review: finalResult.qualification_review.length
  }));
  if (finalResult.qualification_review.length) {
    console.log("[FINAL_UNQUALIFIED_REVIEW_PRESERVED] " + JSON.stringify({
      count: finalResult.qualification_review.length,
      candidates: finalResult.qualification_review.map((row) => ({
        canonical_id: row.__canonical_id || "",
        organization: row["Организация"],
        inn: row["ИНН"] || "",
        origin_sheet: row.__qualification_origin_sheet || ""
      }))
    }));
  }
  qualifiedFinal.result = finalResult;
  qualifiedFinal.counts = {
    ...qualifiedFinal.counts,
    A: allResearchRows(finalResult).filter((row) => row.__final_grade === "A").length,
    B: allResearchRows(finalResult).filter((row) => row.__final_grade === "B").length,
    C: allResearchRows(finalResult).filter((row) => row.__final_grade === "C").length,
    excluded: Number(qualifiedFinal.counts?.excluded || 0) + excludedLegal.length
  };
  if (excludedLegal.length) console.log("[FINAL_LEGAL_EXCLUSIONS] " + JSON.stringify(excludedLegal));
  // Keep historical notes and source URLs unchanged. Only facts with an
  // INLINE citation in the same note receive a source pointer. A bare URL
  // list does not authorize attaching a citation to an unrelated claim.
  const provenanceRows = [
    ...allResearchRows(finalResult),
    ...(Array.isArray(finalResult.qualification_review) ? finalResult.qualification_review : [])
  ];
  const provenanceCounts = { notes: 0, linked: 0, ambiguous: 0, missing_inline: 0 };
  for (const row of provenanceRows) {
    const audit = attachInlineNoteProvenance(row);
    provenanceCounts.notes += audit.note_count;
    provenanceCounts.linked += audit.linked;
    provenanceCounts.ambiguous += audit.ambiguous;
    provenanceCounts.missing_inline += audit.unlinked;
  }
  console.log("[FINAL_NOTE_PROVENANCE_AUDIT] " + JSON.stringify(provenanceCounts));
  for (const row of allResearchRows(finalResult)) mergeResearchComment(row);

  finalInnStats.technicalDeferred = [...finalInnTechnicalDeferred.values()];
  finalResult.final_inn_technical_audit = {
    count: finalInnStats.technicalDeferred.length,
    deferred: finalInnStats.technicalDeferred
  };
  finalInnStats.missing = allResearchRows(finalResult)
    .filter((row) => !normalizeInn(row?.["ИНН"])).length;
  finalInnStats.innConflictBudgetDeferred = innConflictBudgetDeferred;
  finalInnStats.innConflictRechecks = innConflictRechecks;
  finalInnStats.remainingInnConflicts = innConflictGroups.length;

  console.log("[POST_INN_DEDUPE_SUMMARY] " + JSON.stringify({
    merges: postInnDiagnostics.merges.length,
    output_rows: rowCount(finalResult),
    qualification_counts: qualifiedFinal.counts,
    conflict_rechecks: innConflictRechecks,
    primary_inn_budget_deferred: finalInnStats.primaryBudgetDeferred || 0,
    optional_retry_budget_deferred: finalInnStats.retryBudgetDeferred || 0,
    conflict_recheck_budget_deferred: innConflictBudgetDeferred,
    unresolved_conflict_groups_quarantined: unresolvedInnConflictClear.groups,
    unresolved_conflict_rows_quarantined: unresolvedInnConflictClear.quarantinedRows || 0,
    conflict_verified_rows_preserved: unresolvedInnConflictClear.preservedVerifiedRows || 0,
    unresolved_conflict_inn_fields_cleared: 0,
    remaining_inn_conflicts: innConflictGroups.length,
    missing_inn: finalInnStats.missing
  }));

  const finalInnRemoved = enforceFinalInnRequirement(finalResult);
  finalInnStats.removedWithoutInn = finalInnRemoved.length+(resumeAfterEnrichment?Number(resumeCheckpoint.final_inn_removed_without_inn||0):0);

  await persistCheckpoint("final_inn", {
    completed_stage: 9,
    parts,
    research_scopes: researchScopes,
    identity_resolution: identityResolution,
    completed_final_batches: batchCount,
    staged_result: stagedResult,
    deduped_records: dedupedRecords,
    qualification_counts: qualifiedFinal.counts,
    final_result: finalResult,
    final_inn_completed_ids: [...finalInnStats.completedIds],
    final_inn_technical_deferred: finalInnStats.technicalDeferred,
    final_inn_attempted: finalInnStats.attempted,
    final_inn_retried: finalInnStats.retried,
    final_inn_primary_budget_deferred: finalInnStats.primaryBudgetDeferred || 0,
    final_inn_primary_budget_deferred_ids: finalInnStats.primaryBudgetDeferredIds || [],
    final_inn_retry_budget_deferred: finalInnStats.retryBudgetDeferred || 0,
    final_inn_retry_budget_deferred_ids: finalInnStats.retryBudgetDeferredIds || [],
    final_inn_conflict_budget_deferred: innConflictBudgetDeferred,
    final_inn_recovered: finalInnStats.recovered,
    final_inn_missing: finalInnStats.missing,
    final_inn_conflict_rechecks: finalInnStats.innConflictRechecks,
    final_inn_remaining_conflicts: finalInnStats.remainingInnConflicts,
    final_inn_removed_without_inn: finalInnStats.removedWithoutInn,
    enrichment_completed_ids: Array.isArray(resumeCheckpoint?.enrichment_completed_ids)
      ? resumeCheckpoint.enrichment_completed_ids
      : []
  },true);

  await assertNotCancelled();
  // Before ANY paid enrichment/contact lookups, run the same deterministic
  // quality gate which previously executed only AFTER stage 11. This saves
  // money by not enriching disputed or invalid sales prospects. Preserve
  // every held record in REVIEW and re-run after contacts for new evidence.
  const preEnrichmentQuality = finalizeProductionResearch(finalResult, {
    qualify: deterministicQualificationDecision,
    isActionable: actionableUnqualifiedLead
  });
  finalResult = preEnrichmentQuality.result;
  qualifiedFinal.result = finalResult;
  qualifiedFinal.counts = {
    ...qualifiedFinal.counts,
    ...preEnrichmentQuality.report.grades,
    review: preEnrichmentQuality.report.review_records,
    excluded: preEnrichmentQuality.report.excluded_records
  };
  console.log("[PRE_ENRICHMENT_QUALITY_GATE] " + JSON.stringify({
    before: preEnrichmentQuality.report.original_commercial_records,
    after: preEnrichmentQuality.report.active_commercial_records,
    held_before_paid_enrichment: preEnrichmentQuality.report.transitions.length,
    original_rows_preserved: preEnrichmentQuality.report.originals_lost === 0,
    api_calls: 0, web_search_calls: 0
  }));
  const finalCompaniesForEnrichment = allResearchRows(finalResult)
    .sort((a, b) => safeSearchPriority(b) - safeSearchPriority(a));
  let targetedSearches = Number(resumeCheckpoint?.targeted_searches || 0);
  const enrichmentCompleted = new Set(
    Array.isArray(resumeCheckpoint?.enrichment_completed_ids)
      ? resumeCheckpoint.enrichment_completed_ids.map(String)
      : []
  );
  let enrichmentProcessed = 0;
  let enrichmentErrors = 0;
  let enrichmentDeadlineSkipped = 0;
  let enrichmentBatchAccepted = 0;
  let enrichmentBatchBlank = 0;
  let enrichmentFallbackCalls = 0;
  let enrichmentBatchDeferred = 0;
  let enrichmentBudgetDeferred = 0;
  let enrichmentSingleCalls = 0;

  for (const row of finalCompaniesForEnrichment) mergeResearchComment(row);

  // Keep statistics independent of the enrichment deadline. Do not leave
  // a paid promise running after the job releases its queue slot.
  let statisticsState=resumeCheckpoint?.statistics_state||null;
  let statisticsCompletedForPause=regionalStatisticsCoverage(finalResult.statistics).complete;
  const enrichmentCheckpointBatcher = createCheckpointBatcher(async () => {
    await persistCheckpoint("enrichment", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution,
      completed_final_batches: batchCount,
      staged_result: stagedResult,
      deduped_records: dedupedRecords,
      qualification_counts: qualifiedFinal.counts,
      final_result: finalResult,
      final_inn_completed_ids: [...finalInnStats.completedIds],
      final_inn_attempted: finalInnStats.attempted,
      final_inn_retried: finalInnStats.retried,
      final_inn_recovered: finalInnStats.recovered,
      final_inn_missing: finalInnStats.missing,
      final_inn_removed_without_inn: finalInnStats.removedWithoutInn,
      targeted_searches: targetedSearches,
      enrichment_completed_ids: [...enrichmentCompleted],
      enrichment_errors: enrichmentErrors,
      enrichment_deadline_skipped: enrichmentDeadlineSkipped,
      enrichment_budget_deferred: enrichmentBudgetDeferred,
      statistics_completed:statisticsCompletedForPause,
      statistics_state:statisticsState
    });
  });
  const saveDrainedEnrichment=async()=>{
    await enrichmentCheckpointBatcher.request({force:true});
  };
  const pauseDrainedEnrichment=async()=>{
    if(!pauseRequested("enrichment"))return;
    await saveDrainedEnrichment();
    await memorySafePoint();
    throw Error("MEMORY_PAUSE_NOT_COMMITTED");
  };

  const enrichmentPending = resumeAfterEnrichment?[]:finalCompaniesForEnrichment.filter((row) => {
    const id = checkpointRowId(row);
    return !id || !enrichmentCompleted.has(id);
  });

  console.log("[ENRICHMENT_PLAN] " + JSON.stringify({
    total: finalCompaniesForEnrichment.length,
    already_completed: enrichmentCompleted.size,
    pending: enrichmentPending.length,
    concurrency: ENRICHMENT_CONCURRENCY,
    stage_deadline_ms: STAGE10_MAX_MS
  }));

  const enrichmentGroups = [];
  for (let i = 0; i < enrichmentPending.length; i += ENRICHMENT_BATCH_SIZE) {
    enrichmentGroups.push(enrichmentPending.slice(i, i + ENRICHMENT_BATCH_SIZE));
  }

  // Reserve a short tail of stage 10 for citation-checked A/B gaps.
  // Previously ordinary enrichment exhausted the shared deadline and no
  // A/B recovery batch ran. No API/budget limit is increased.
  const abRecoveryReserveMs = AB_RECOVERY_ENABLED && AB_RECOVERY_MAX_BATCHES > 0
    ? Math.min(120000, Math.floor(STAGE10_MAX_MS / 8)) : 0;
  const enrichmentStandardDeadlineAt = stage10DeadlineAt - abRecoveryReserveMs;
  console.log("[ENRICHMENT_PRIORITY_RESERVE] " + JSON.stringify({
    reserved_ms: abRecoveryReserveMs, deadline_ms: STAGE10_MAX_MS
  }));
  try { await mapWithConcurrency(
    enrichmentGroups,
    ENRICHMENT_CONCURRENCY,
    async (batch) => {
      await assertNotCancelled();
      const targets = batch.map((row) => ({
        ...compactEnrichmentTarget(row),
        missing: prioritizedResearchGaps(row)
      })).filter((row) => row.missing.length > 0);

      let groupedResults = new Map();
      let batchAttempted = false;
      let batchBudgetStopped = false;
      let batchFallbackRemaining = ENRICHMENT_MAX_FALLBACKS_PER_BATCH;
      let billingError=null;
      if (targets.length > 1 && deadlineRemaining(enrichmentStandardDeadlineAt) > 9000) {
        batchAttempted = true;
        try {
          targetedSearches++;
          const result = await askJson(client, {
            input: `ПАКЕТНОЕ ОБОГАЩЕНИЕ КОМПАНИЙ. РЕГИОН: ${region}. Компании уже проверены по ИНН. Для каждого id верни объект с id, fields (только УК, выручка целым числом рублей, численность целым числом сотрудников), financial_facts и __comment. Выручку и численность ПЕРВЫМИ проверяй до Saby по отчетности/ГИР БО/ФНС и публичным источникам конкретного ИНН. Каждое непустое финансовое значение продублируй в financial_facts как {"field":"полное имя колонки","value":"число без символов","year":"год для выручки, иначе пусто","source_url":"HTTPS-ссылка","evidence_excerpt":"дословная выдержка с ИНН, финансовым показателем, числом и годом для выручки"}. Без выдержки и года выручка не подтверждена — оставляй число пустым и financial_facts=[]. Не ищи ИНН, телефон и ЛПР. Не смешивай юрлица. Пустой результат — завершённая проверка, не ошибка. Выполни не более ${ENRICHMENT_BATCH_MAX_TOOL_CALLS} web_search на весь пакет, верни JSON. КОМПАНИИ: ${JSON.stringify(targets)}`,
            model: TARGETED_SEARCH_MODEL,
            maxOutputTokens: Math.max(TARGETED_SEARCH_MAX_OUTPUT_TOKENS, 4000),
            webSearch: true,
            responseSchema: ENRICHMENT_BATCH_SCHEMA,
            schemaName: "batch_company_enrichment",
            maxToolCalls: ENRICHMENT_BATCH_MAX_TOOL_CALLS,
            diagnosticLabel: `enrichment batch | ${targets.length} companies`,
            timeoutMs: Math.min(ENRICHMENT_SEARCH_TIMEOUT_MS * 2, Math.max(5000, deadlineRemaining(enrichmentStandardDeadlineAt) - 3000)),
            allowJsonRepair: false
          });
          const valid = new Set(targets.map((item) => String(item.id || "")));
          groupedResults = new Map(
            (Array.isArray(result?.items) ? result.items : [])
              .filter((item) => valid.has(String(item?.id || "")))
              .map((item) => [String(item.id), item])
          );
          console.log("[ENRICHMENT_BATCH_RESULT] " + JSON.stringify({
            requested: targets.length,
            returned: groupedResults.size,
            missing: targets.length - groupedResults.size,
            max_tool_calls: ENRICHMENT_BATCH_MAX_TOOL_CALLS
          }));
        } catch (error) {
          if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
          if(isOpenAIBillingStop(error))throw error;
          batchBudgetStopped = isWebBudgetStop(error);
          console.warn("[ENRICHMENT_BATCH_FALLBACK] " + JSON.stringify({
            size: targets.length,
            error: error?.message || String(error)
          }));
        }
      }

      for (const row of batch) {
        await assertNotCancelled();
        const rowId = checkpointRowId(row);
        const gaps = prioritizedResearchGaps(row);
        if (!gaps.length) {
          if (rowId) enrichmentCompleted.add(rowId);
          enrichmentProcessed++;
          await enrichmentCheckpointBatcher.request();
          continue;
        }

        const remaining = deadlineRemaining(enrichmentStandardDeadlineAt);
        if (remaining <= 7000) {
          enrichmentDeadlineSkipped++;
          enrichmentProcessed++;
          console.log("[ENRICHMENT_DEADLINE_SKIP] " + JSON.stringify({
            id: rowId,
            organization: row?.["Организация"] || "",
            gaps
          }));
          await enrichmentCheckpointBatcher.request();
          continue;
        }

        if (batchBudgetStopped && !groupedResults.has(rowId)) {
          // Budget exhaustion is NOT negative evidence. Preserve the row in
          // the checkpoint's pending enrichment set for a controlled resume.
          enrichmentBudgetDeferred++;
          enrichmentProcessed++;
          console.log("[ENRICHMENT_COST_DEFERRED] " + JSON.stringify({
            id: rowId, organization: row["Организация"], gaps
          }));
          await enrichmentCheckpointBatcher.request();
          continue;
        }

        const action = decideEnrichmentAction({
          batchAttempted,
          batchItem: groupedResults.get(rowId),
          rowId,
          priority: safeSearchPriority(row),
          globalFallbackRemaining: ENRICHMENT_MAX_FALLBACKS_TOTAL - enrichmentFallbackCalls,
          batchFallbackRemaining,
          deadlineRemainingMs: remaining
        });

        if (action.action === "defer") {
          // A missing ROW is a technical omission, not an excuse for an
          // unlimited second paid search across low-priority C companies.
          enrichmentBatchDeferred++;
          if (rowId) enrichmentCompleted.add(rowId);
          enrichmentProcessed++;
          console.log("[ENRICHMENT_BATCH_DEFERRED] " + JSON.stringify({
            id: rowId, grade: row.__final_grade || "", reason: action.reason, gaps
          }));
          await enrichmentCheckpointBatcher.request();
          continue;
        }

        if (action.consumesFallback) {
          batchFallbackRemaining--;
          enrichmentFallbackCalls++;
          console.log("[ENRICHMENT_BATCH_FALLBACK] " + JSON.stringify({
            id: rowId, reason: action.reason,
            fallback_used: enrichmentFallbackCalls,
            fallback_limit: ENRICHMENT_MAX_FALLBACKS_TOTAL
          }));
        }

        try {
          let enriched;
          if (action.action === "use_batch") {
            enriched = groupedResults.get(rowId);
            enrichmentBatchAccepted++;
            if (!Object.values(enriched.fields || {}).some((value) => String(value ?? "").trim()) &&
                !String(enriched.__comment || "").trim()) enrichmentBatchBlank++;
          } else {
            // Individual lookup is for single-item groups or one bounded
            // structural recovery, NEVER because a researched value is blank.
            targetedSearches++;
            if (action.action === "single") enrichmentSingleCalls++;
            enriched = await askTargetedSearch(
              client,
              targetedSearchContract() +
                `\n\nРЕГИОН: ${region}
КОМПАНИЯ:
${JSON.stringify(compactEnrichmentTarget(row))}
НЕДОСТАЮЩИЕ СВЕДЕНИЯ:
${JSON.stringify(gaps)}
Компания уже прошла identity, global dedupe, финальную A/B/C qualification и отдельную проверку ИНН.
Используй web_search только для этой компании. Не ищи телефон/ЛПР/ИНН и не перепроверяй заполненные поля. Пустой результат допустим.`,
              Math.min(ENRICHMENT_SEARCH_TIMEOUT_MS, Math.max(5000, remaining - 3000)),
              1 // budgeted 1 web call even for an exceptional single query
            );
          }
          applyTargetedPatch(row, enriched);
          if (rowId) enrichmentCompleted.add(rowId);
        } catch (error) {
          if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
          if(isOpenAIBillingStop(error)){
            billingError=error;
            batchBudgetStopped=true;
            enrichmentBudgetDeferred++;
          }else if (isWebBudgetStop(error)) enrichmentBudgetDeferred++;
          else enrichmentErrors++;
          console.error("[ENRICHMENT_ERROR] " + JSON.stringify({
            id: rowId,
            organization: row?.["Организация"] || "",
            error: error?.message || String(error)
          }));
        }

        enrichmentProcessed++;
        if (enrichmentProcessed % 10 === 0 || enrichmentProcessed === enrichmentPending.length) {
          statuses[9].detail =
            `enrichment ${enrichmentProcessed} / ${enrichmentPending.length} · search: ${targetedSearches} · errors: ${enrichmentErrors}`;
          await progress({ phase: "dedupe", step: 10, percent: 89 });
        }
        await enrichmentCheckpointBatcher.request();
      }
      if(billingError)throw billingError;
    },
    ()=>pauseRequested("enrichment")
  ); } catch(error) {
    try { await saveDrainedEnrichment(); }
    catch(saveError){error.checkpointFlushFailed=true;throw error;}
    throw error;
  }
  await pauseDrainedEnrichment();
  console.log("[ENRICHMENT_EFFICIENCY] " + JSON.stringify({
    planned_companies: enrichmentPending.length,
    batch_answered: enrichmentBatchAccepted,
    batch_empty_answers: enrichmentBatchBlank,
    individual_searches: enrichmentSingleCalls,
    structural_fallback_searches: enrichmentFallbackCalls,
    batch_omissions_deferred: enrichmentBatchDeferred,
    budget_deferred: enrichmentBudgetDeferred,
    errors: enrichmentErrors,
    targeted_model_calls: targetedSearches
  }));
    await enrichmentCheckpointBatcher.flush();

  // A/B gap recovery is bounded and shares the original $25 and web limits.
  // This does NOT change discovery and does not invent missing financial data.
  const abRecoveredIds = new Set(
    Array.isArray(resumeCheckpoint?.ab_recovery_completed_ids)
      ? resumeCheckpoint.ab_recovery_completed_ids.map(String) : []
  );
  let abRecoveryBatches = 0;
  let abRecoveryApplied = 0;
  let abRecoveryDeferred = 0;
  let abRecoveryFailed = 0;
  if (!resumeAfterEnrichment&&AB_RECOVERY_ENABLED && AB_RECOVERY_MAX_BATCHES > 0) {
    const abCandidates = eligiblePriorityRecoveryRows(
      finalCompaniesForEnrichment, abRecoveredIds, checkpointRowId,
      AB_RECOVERY_MAX_BATCHES * AB_RECOVERY_BATCH_SIZE
    );
    const abGroups = [];
    for (let index = 0; index < abCandidates.length; index += AB_RECOVERY_BATCH_SIZE) {
      abGroups.push(abCandidates.slice(index, index + AB_RECOVERY_BATCH_SIZE));
    }
    console.log("[AB_GAP_RECOVERY_PLAN] " + JSON.stringify({
      eligible: abCandidates.length,
      batches: abGroups.length,
      max_web_per_batch: AB_RECOVERY_MAX_TOOL_CALLS,
      spent_cost_usd: estimatedApiCostUsd(client)
    }));
    for (const batch of abGroups) {
      await assertNotCancelled();
      if (deadlineRemaining(stage10DeadlineAt) <= 8000) {
        abRecoveryDeferred += batch.length;
        console.log("[AB_GAP_RECOVERY_DEFERRED] " + JSON.stringify({
          reason: "deadline", count: batch.length
        }));
        break;
      }
      const targets = batch.map((row) => ({
        id: checkpointRowId(row),
        organization: row["Организация"],
        inn: normalizeInn(row["ИНН"]),
        city: row["Город/район"],
        gaps: priorityRecoveryGaps(row),
        evidence_urls: (row.__evidence?.source_urls || []).slice(0, 2)
      }));
      try {
        const answer = await askJson(client, {
          input: [
            "ДОЗАПОЛНЕНИЕ ТОЛЬКО ПОДТВЕРЖДЕННЫХ A/B КОМПАНИЙ.",
            "РЕГИОН: " + region,
            "Для каждого id верни ровно указанные организацию и ИНН и массив facts.",
            "Ищи только отсутствующие поля: Руководитель / ЛПР, Выручка последнего подтвержденного года (целое число рублей и год), Численность (целое число).",
            "Каждый факт подтверждай конкретной HTTPS-страницей о ТОМ ЖЕ юридическом лице.",
            "evidence_excerpt для каждого факта должен ДОСЛОВНО содержать ИНН и значение; для выручки также год. Иначе не возвращай факт.",
            "Не переноси выручку/численность/руководителя с холдинга на дочернюю компанию или с другого одноимённого ООО.",
            "Не ищи новые компании, телефон, ИНН или прицепы. Не меняй ранее подтверждённые значения.",
            "Нечего подтвердить — верни facts:[]; это исследованный пустой результат.",
            "КОМПАНИИ: " + JSON.stringify(targets)
          ].join("\n"),
          model: TARGETED_SEARCH_MODEL,
          maxOutputTokens: Math.max(4000, TARGETED_SEARCH_MAX_OUTPUT_TOKENS),
          webSearch: true,
          responseSchema: AB_RECOVERY_SCHEMA,
          schemaName: "ab_verified_gap_recovery",
          maxToolCalls: AB_RECOVERY_MAX_TOOL_CALLS,
          diagnosticLabel: "enrichment priority | " + batch.length + " verified A/B entities",
          timeoutMs: Math.min(ENRICHMENT_SEARCH_TIMEOUT_MS * 2,
            Math.max(5000, deadlineRemaining(stage10DeadlineAt) - 3000)),
          allowJsonRepair: false
        });
        abRecoveryBatches++;
        const answers = new Map(
          (Array.isArray(answer?.items) ? answer.items : [])
            .filter((item) => item && typeof item.id === "string")
            .map((item) => [String(item.id), item])
        );
        for (const row of batch) {
          const id = checkpointRowId(row);
          const applied = applyPriorityRecoveryItem(row, answers.get(id), id);
          if (applied.researched) {
            abRecoveredIds.add(id);
            abRecoveryApplied += applied.applied.length;
            if (applied.applied.length) mergeResearchComment(
              row, "Сайт/источник: " + applied.applied[0].source_url
            );
          } else {
            abRecoveryDeferred++;
          }
        }
        console.log("[AB_GAP_RECOVERY_RESULT] " + JSON.stringify({
          batch: abRecoveryBatches,
          requested: batch.length,
          completed: batch.filter((r) => abRecoveredIds.has(checkpointRowId(r))).length,
          new_verified_facts: abRecoveryApplied
        }));
      } catch (error) {
        if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
        if(isOpenAIBillingStop(error)){
          try{
            await persistCheckpoint("enrichment",{
              final_result:finalResult,ab_recovery_completed_ids:[...abRecoveredIds]
            },false,true);
          }catch(saveError){error.checkpointFlushFailed=true;}
          throw error;
        }
        abRecoveryFailed++;
        abRecoveryDeferred += batch.length;
        console.warn("[AB_GAP_RECOVERY_ERROR] " + JSON.stringify({
          error: error?.message || String(error), budget_stop: isWebBudgetStop(error)
        }));
        if (isWebBudgetStop(error)) break;
      }
      // Accepted facts and completed IDs are saved in the same checkpoint.
      if (abRecoveryBatches % 4 === 0 || abRecoveryFailed > 0 || pauseRequested("enrichment")) {
        await persistCheckpoint("enrichment", {
          final_result: finalResult,
          ab_recovery_completed_ids: [...abRecoveredIds]
        });
      }
      await pauseDrainedEnrichment();
    }
    await persistCheckpoint("enrichment", {
      final_result: finalResult,
      ab_recovery_completed_ids: [...abRecoveredIds],
      ab_recovery_stats: {
        batches: abRecoveryBatches, accepted_facts: abRecoveryApplied,
        deferred: abRecoveryDeferred, errors: abRecoveryFailed
      }
    });
    console.log("[AB_GAP_RECOVERY_SUMMARY] " + JSON.stringify({
      batches: abRecoveryBatches, new_verified_facts: abRecoveryApplied,
      deferred: abRecoveryDeferred, errors: abRecoveryFailed
    }));
  }

  statuses[9].detail = "региональная статистика";
  await progress({ phase: "dedupe", step: 10, percent: 89 });
  // A late Stage11 continuation must not start Stage10 requests. New or
  // interrupted Stage10 runs can independently recover only missing metrics.
  if(!checkpointPhaseAtLeast(resumeCheckpoint,"contacts")){
    const statistics=await runRegionalStatistics({
      initialRows:finalResult.statistics,initialState:statisticsState,
      assertNotCancelled,isBudgetStop:isWebBudgetStop,
      maxAttempts:executionMode==="full"?2:1,
      request:(items,{attempt})=>askJson(client,{
        input:regionalStatisticsPrompt(items)+"\n\nРЕГИОН: "+region,
        model:TARGETED_SEARCH_MODEL,
        maxOutputTokens:STATISTICS_MAX_OUTPUT_TOKENS,
        webSearch:true,maxToolCalls:attempt===1?3:2,
        diagnosticLabel:"regional statistics | attempt "+attempt,
        timeoutMs:45000,allowJsonRepair:false
      }),
      onCheckpoint:async({rows,state})=>{
        finalResult.statistics=rows;
        statisticsState=state;
        statisticsCompletedForPause=state.complete;
        await persistCheckpoint("statistics",{
          completed_stage:9,final_result:finalResult,
          statistics_completed:state.complete,statistics_state:state
        },true,state.status==="billing_paused");
      }
    });
    finalResult.statistics=statistics.rows;
    statisticsState=statistics.state;
    statisticsCompletedForPause=statistics.state.complete;
    console.info("[REGIONAL_STATISTICS] "+JSON.stringify(statisticsState));
  }

  await persistCheckpoint("statistics", {
    completed_stage: 9,
    parts,
    research_scopes: researchScopes,
    identity_resolution: identityResolution,
    completed_final_batches: batchCount,
    staged_result: stagedResult,
    deduped_records: dedupedRecords,
    qualification_counts: qualifiedFinal.counts,
    final_result: finalResult,
    final_inn_completed_ids: [...finalInnStats.completedIds],
    final_inn_attempted: finalInnStats.attempted,
    final_inn_retried: finalInnStats.retried,
    final_inn_recovered: finalInnStats.recovered,
    final_inn_missing: finalInnStats.missing,
    final_inn_removed_without_inn: finalInnStats.removedWithoutInn,
    targeted_searches: targetedSearches,
    enrichment_completed_ids: [...enrichmentCompleted],
    enrichment_errors: enrichmentErrors,
    enrichment_deadline_skipped: enrichmentDeadlineSkipped,
    enrichment_budget_deferred: enrichmentBudgetDeferred,
    statistics_completed:statisticsCompletedForPause,
    statistics_state:statisticsState,
    stage10_duration_ms: Date.now() - stage10StartedAt
  });

  finishStep(statuses[9]);
  statuses[9].detail =
    `выполнен · ${rowCount(finalResult)} организаций · identity-кластеров: ${identityResolution.clusters} · точечных поисков: ${targetedSearches}` +
    (statisticsState?` · статистика: ${statisticsState.numeric??statisticsState.accepted}/8 числовых · н/д: ${8-(statisticsState.numeric??statisticsState.accepted)}`:"") +
    (finalInnStats.technicalDeferred.length
      ? ` · технически отложено проверок ИНН: ${finalInnStats.technicalDeferred.length} (лимит ответа)`
      : "") +
    (finalInnStats.primaryBudgetDeferred
      ? ` · первичные проверки ИНН отложены: ${finalInnStats.primaryBudgetDeferred} (лимит identity, данные сохранены)`
      : "") +
    (finalInnStats.retryBudgetDeferred
      ? ` · дополнительные повторы ИНН отложены: ${finalInnStats.retryBudgetDeferred} (лимит)`
      : "") +
    (innConflictBudgetDeferred
      ? ` · перепроверка спорных ИНН отложена: ${innConflictBudgetDeferred}`
      : "");
  await progress({ phase: "dedupe", step: 10, percent: 90 });

  const companies = allResearchRows(finalResult);
  if (previousContactCacheEnabled(process.env)) {
    try {
      // Read several COMPLETED studies; the newest source-confirmed phone wins.
      // A company absent from the latest run may still have a recent verified
      // contact in an older run. No phone is carried without exact matching INN.
      const priorRuns = await loadRecentCompletedResearch(region, 5);
      const byInn = new Map();
      for (const historical of priorRuns.flatMap(
        previous => allResearchRows(previous.final_result))) {
        const inn = normalizeInn(historical?.["ИНН"]);
        const proof = historical?.__evidence?.contact_verification;
        const age = Date.now() - Date.parse(String(proof?.verified_at || ""));
        if (!inn || proof?.inn !== inn || !/^https?:\/\//i.test(String(proof?.source_url || "")) ||
            !Number.isFinite(age) || age < 0 || age > 90 * 24 * 3600 * 1000) continue;
        const phone = normalizePhoneDigits(proof?.phone);
        if (phone && splitPhoneEntries(historical["Телефон"]).some((item) => normalizePhoneDigits(item) === phone)) {
          if (!byInn.has(inn)) byInn.set(inn, { phone, source_url: proof.source_url });
        }
      }
      let recovered = 0;
      for (const row of companies) {
        if (hasConfirmedPhone(row)) continue;
        const inn = normalizeInn(row["ИНН"]);
        const priorPhone = byInn.get(inn);
        if (!inn || !priorPhone) continue;
        row["Телефон"] = priorPhone.phone;
        recovered++;
        row.__evidence = { ...(row.__evidence || {}), notes: [ ...(row.__evidence?.notes || []), `Контакт восстановлен по подтверждённому ИНН из исследования этого региона за последние 90 дней: ${priorPhone.source_url}` ] };
      }
      console.log("[PREVIOUS_CONTACT_CACHE] " + JSON.stringify({
        recovered, eligible: byInn.size, completed_studies_consulted: priorRuns.length
      }));
    } catch (error) {
      console.warn("[PREVIOUS_CONTACT_CACHE_ERROR] " + JSON.stringify({ error: error?.message || String(error) }));
    }
  } else {
    console.log("[PREVIOUS_CONTACT_CACHE_DISABLED] " + JSON.stringify({
      autonomous_discovery: AUTONOMOUS_DISCOVERY_ENABLED,
      legacy_opt_in_ignored_in_autonomous_mode: AUTONOMOUS_DISCOVERY_ENABLED &&
        String(process.env.OPENAI_PREVIOUS_CONTACT_CACHE || "").toLowerCase() === "true"
    }));
  }
  // Low-memory, no-paid-request prepass. All prior paid discovery and
  // Stage10 ledgers remain intact; a checkpoint created by an older
  // binary simply has no public-contact ledger yet.
  let publicContactOutcomes=resumeCheckpoint?.public_contact_outcomes||{};
  let publicContactStats=resumeCheckpoint?.public_contact_stats||null;
  let fnsContactOutcomes=resumeCheckpoint?.fns_contact_outcomes||{};
  let fnsContactStats=resumeCheckpoint?.fns_contact_stats||null;
  const publicContactPass=async(phase)=>{
    if(executionMode!=="full"||!publicContactEnabled(process.env))return;
    const settings=publicContactSettings(process.env);
    // Reserve 30% of each free-source budget for site hints discovered
    // during the paid contact stage and Saby. A prepass must not consume
    // the whole recovery budget before the new sources become available.
    const contactEnv=phase==="saby"?process.env:{...process.env,
      PUBLIC_CONTACTS_MAX_COMPANIES:String(Math.max(1,Math.floor(settings.maxCompanies*0.7))),
      PUBLIC_CONTACTS_MAX_REQUESTS:String(Math.max(1,Math.floor(settings.maxRequests*0.7))),
      PUBLIC_CONTACTS_MAX_MS:String(Math.max(15000,Math.floor(settings.maxMs*0.7)))};
    const state=await runPublicContactEnrichment({
      result:finalResult,env:contactEnv,signal:jobSignal,priorOutcomes:publicContactOutcomes,
      previousStats:publicContactStats,shouldPause:()=>pauseRequested(phase),
      onCheckpoint:async({stats,outcomes})=>{
        publicContactOutcomes=outcomes;publicContactStats=stats;
        await persistCheckpoint(phase,{
          completed_stage:9,final_result:finalResult,
          public_contact_stats:stats,public_contact_outcomes:outcomes
        },true);
      },
      onProgress:async stats=>{
        const index=phase==="saby"?11:10;
        statuses[index].detail="Открытые контакты · "+stats.current+" / "+stats.total+
          " · телефон +"+stats.phone_added+" · email +"+stats.email_added;
        await progress({phase:index===11?"saby":"google_ai",step:index+1,
          percent:index===11?99:90,publicContactStats:stats});
      }
    });
    publicContactOutcomes=state.outcomes;publicContactStats=state.stats;
  };
  await publicContactPass(resumeCheckpoint?.phase==="contacts"?"contacts":"statistics");
  const phoneOwners = buildPhoneOwnerMap(companies);
  const googleCompanies = contactResumeCandidates(companies,resumeCheckpoint,checkpointRowId,needsGoogleResearch);
  const skippedGoogle = companies.length - googleCompanies.length;
  const stage11StartedAt = Date.now();
  const stage11DeadlineAt = stage11StartedAt + STAGE11_MAX_MS;

  startStep(statuses[10]);
  statuses[10].detail = googleCompanies.length
    ? `web-first контакты · 0 / ${googleCompanies.length} · готовых: ${skippedGoogle}`
    : `контакты уже заполнены · пропущено: ${skippedGoogle}`;
  await progress({
    phase: "google_ai",
    step: 11,
    percent: 90,
    contactCurrent: 0,
    contactTotal: googleCompanies.length
  });

  const resumedContactStats = resumeCheckpoint?.contact_stats || {};
  const contactCheckpointVersion = Number(resumedContactStats.version || 0);
  const contactCompleted = new Set(
    contactCheckpointVersion >= 2 && Array.isArray(resumeCheckpoint?.contact_completed_ids)
      ? resumeCheckpoint.contact_completed_ids.map(String)
      : []
  );

  let webOk = Number(resumedContactStats.webOk || 0);
  let webNotFound = Number(resumedContactStats.webNotFound || 0);
  let webUnavailable = Number(resumedContactStats.webUnavailable || 0);
  let browserFallbacks = Number(resumedContactStats.browserFallbacks || 0);
  let browserRecovered = Number(resumedContactStats.browserRecovered || 0);
  let browserUnavailable = Number(resumedContactStats.browserUnavailable || 0);
  let phoneConflicts = Number(resumedContactStats.phoneConflicts || 0);
  let phoneVerified = Number(resumedContactStats.phoneVerified || 0);
  let deadlineSkipped = Number(resumedContactStats.deadlineSkipped || 0);
  let solRetries = 0;
  let solRecovered = 0;

  const primaryResults = new Map(
    contactCheckpointVersion >= 2 &&
    resumeCheckpoint?.contact_primary_results &&
    typeof resumeCheckpoint.contact_primary_results === "object"
      ? Object.entries(resumeCheckpoint.contact_primary_results)
      : []
  );
  const phoneConflictProofs=new Map(Object.entries(resumeCheckpoint?.contact_conflict_verifications||{}));
  const contactOutcomes = new Map();
  const resumedOk = contactCheckpointVersion >= 2 ? Number(resumedContactStats.ok || 0) : 0;
  const resumedUnavailable = contactCheckpointVersion >= 2 ? Number(resumedContactStats.unavailable || 0) : 0;
  const resumedNotFound = contactCheckpointVersion >= 2 ? Number(resumedContactStats.notFound || 0) : 0;
  // Previous primaryProcessed included deferred omissions. Resume progress
  // from actually completed/received results, not prior attempts.
  let primaryProcessed = 0;
  // Initialized here because contactStatsSnapshot closes over these values
  // and may be called before the first batch starts.
  const resumedCount=key=>Math.max(0,Math.floor(Number(resumedContactStats[key])||0));
  let contactBatchCalls=resumedCount("batchModelCalls"),
    contactBatchMatched=resumedCount("batchMatchedCompanies"),
    contactFallbackCalls=resumedCount("individualFallbacks");
  let contactBatchOmissions=resumedCount("batchOmissions"),
    contactBudgetDeferred=resumedCount("budgetDeferred");
  const omissionLimits=contactOmissionRecheckLimits();
  const omissionRecheckIds=new Set((Array.isArray(resumedContactStats.omissionRecheckIds)?
    resumedContactStats.omissionRecheckIds:[]).map(String));
  let omissionRecheckModelCalls=resumedCount("omissionRecheckModelCalls");
  let omissionRecheckResearched=resumedCount("omissionRecheckResearched");
  let omissionRecheckBudgetStopped=false;
  let phoneRecoveryCandidates=0;
  const phoneRetryIds=new Set((Array.isArray(resumeCheckpoint?.contact_phone_retry_ids)?
    resumeCheckpoint.contact_phone_retry_ids:[]).map(String));
  const previousPhoneRetries=Math.max(phoneRetryIds.size,Number(resumedContactStats.phoneRetriesUsed)||0);
  const phoneRetryBudget={remaining:Math.max(0,CONTACT_BATCH_SETTINGS.phoneRetries-previousPhoneRetries)};
  let phoneRetryRecovered=Number(resumedContactStats.phoneRetryRecovered)||0;

  const contactStatsSnapshot = () => ({
    version: 2,
    ok: resumedOk + [...contactOutcomes.values()].filter((value) => value === "ok").length,
    unavailable: resumedUnavailable + [...contactOutcomes.values()].filter((value) => value === "unavailable").length,
    notFound: resumedNotFound + [...contactOutcomes.values()].filter((value) => value === "not_found").length,
    solRetries,
    solRecovered,
    webOk,
    webNotFound,
    webUnavailable,
    browserFallbacks,
    browserRecovered,
    browserUnavailable,
    phoneConflicts,
    phoneVerified,
    deadlineSkipped,
    primaryProcessed,
    // Batch metrics may be populated after the plan is constructed.
    batchModelCalls: contactBatchCalls,
    batchMatchedCompanies: contactBatchMatched,
    individualFallbacks: contactFallbackCalls,
    phoneRetriesUsed: Math.max(previousPhoneRetries,CONTACT_BATCH_SETTINGS.phoneRetries-phoneRetryBudget.remaining),
    phoneRetryRecovered,
    batchOmissions: contactBatchOmissions,
    omissionRecheckIds:[...omissionRecheckIds],
    omissionRecheckModelCalls,
    omissionRecheckResearched,
    budgetDeferred: contactBudgetDeferred,
    browserCircuitOpen: false,
    unsearched: contactUnsearched.size
  });

  let browserCircuitOpen = false;
  const persistContactsCheckpoint = async () => {
    const stats = contactStatsSnapshot();
    stats.browserCircuitOpen = browserCircuitOpen;
    await persistCheckpoint("contacts", {
      completed_stage: 9,
      parts,
      research_scopes: researchScopes,
      identity_resolution: identityResolution,
      completed_final_batches: batchCount,
      staged_result: stagedResult,
      deduped_records: dedupedRecords,
      qualification_counts: qualifiedFinal.counts,
      final_result: finalResult,
      targeted_searches: targetedSearches,
      enrichment_completed_ids: [...enrichmentCompleted],
      contact_completed_ids: [...contactCompleted],
      contact_primary_results: Object.fromEntries(primaryResults),
      contact_phone_retry_ids:[...phoneRetryIds],
      contact_conflict_verifications:Object.fromEntries(phoneConflictProofs),
      contact_unsearched_ids: [...contactUnsearched],
      contact_stats: stats,
      stage10_duration_ms: Date.now() - stage10StartedAt,
      stage11_duration_ms: Date.now() - stage11StartedAt
    });
  };
  const contactCheckpointBatcher = createCheckpointBatcher(persistContactsCheckpoint);

  googleCompanies.sort((a, b) =>
    contactResearchPriority(b) - contactResearchPriority(a));
  const contactPending = pendingContactRows(googleCompanies, contactCompleted, primaryResults, checkpointRowId);
  primaryProcessed = Math.max(0, googleCompanies.length - contactPending.length);

  console.log("[CONTACT_WEB_PLAN] " + JSON.stringify({
    total_companies: companies.length,
    target_companies: googleCompanies.length,
    already_completed: contactCompleted.size,
    pending: contactPending.length,
    concurrency: CONTACT_CONCURRENCY,
    stage_deadline_ms: STAGE11_MAX_MS
  }));

  const batchEnabled = String(process.env.OPENAI_CONTACT_BATCH_ENABLED || "true").toLowerCase() !== "false";
  const groupSize = batchEnabled ? CONTACT_BATCH_SETTINGS.batchSize : 1;
  const {priorityPhoneGroups,phoneGroups,otherGroups}=planPriorityContactGroups(contactPending,groupSize);
  const contactFallbackBudget = {
    remaining:Math.max(0,CONTACT_BATCH_SETTINGS.individualFallbacks-contactFallbackCalls)
  };
  const contactUnsearched = restoredDeferredContactIds(
    resumeCheckpoint,
    googleCompanies.map(checkpointRowId),
    contactCompleted
  );

  console.log("[CONTACT_BATCH_PLAN] " + JSON.stringify({
    pending: contactPending.length,
    batches: priorityPhoneGroups.length+phoneGroups.length+otherGroups.length,
    priority_phone_batches:priorityPhoneGroups.length,
    phone_batches:priorityPhoneGroups.length+phoneGroups.length,secondary_batches:otherGroups.length,
    batch_enabled: batchEnabled,
    batch_size: groupSize,
    max_web_tools_per_batch: CONTACT_BATCH_SETTINGS.batchWebCalls,
    max_single_fallbacks: CONTACT_BATCH_SETTINGS.individualFallbacks,
    max_phone_retries: CONTACT_BATCH_SETTINGS.phoneRetries
  }));

  const runContactGroups=async groups=>{
    try { await mapWithConcurrency(
    groups,
    Math.min(CONTACT_CONCURRENCY, 6),
    async (batch) => {
      await assertNotCancelled();
      let answers = new Map();
      let budgetStop = false;
      let batchError = "";
      let billingError=null;
      if (deadlineRemaining(stage11DeadlineAt) > 8000) {
        try {
          if (batch.length === 1) {
            // Avoid an expensive batch request for the final singleton.
            const row = batch[0];
            const result = await searchContactsWithWeb({
              client, row, region, deadlineAt: stage11DeadlineAt
            });
            answers.set(checkpointRowId(row), result);
          } else {
            contactBatchCalls++;
            const results = await searchContactBatchWithWeb({
              client, rows: batch, region, deadlineAt: stage11DeadlineAt
            });
            for (const item of results) {
              if (item.result) {
                answers.set(item.id, item.result);
                contactBatchMatched++;
              }
            }
          }
        } catch (error) {
          if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
          if(isOpenAIBillingStop(error))throw error;
          budgetStop = isWebBudgetStop(error);
          batchError = String(error?.message || error);
          console.log("[CONTACT_BATCH_UNAVAILABLE] " + JSON.stringify({
            size: batch.length, budget_stop: budgetStop, message: batchError
          }));
        }
      } else batchError = "contact deadline reached";

      for (const row of batch) {
        await assertNotCancelled();
        const rowId = checkpointRowId(row);
        let result = answers.get(rowId) || null;
        const priority = safeSearchPriority(row);
        const mayFallback = batch.length>1 && !budgetStop && !result &&
          (!hasConfirmedPhone(row)||priority>=2) &&
          contactFallbackBudget.remaining > 0 &&
          deadlineRemaining(stage11DeadlineAt) > 8000;
        if (mayFallback) {
          // Structural batch omission only: a valid, empty researched answer
          // does NOT trigger another paid query.
          contactFallbackBudget.remaining--;
          contactFallbackCalls++;
          try {
            result = await searchContactsWithWeb({
              client, row, region, deadlineAt: stage11DeadlineAt
            });
          } catch (error) {
            if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
            if(isOpenAIBillingStop(error)){billingError=error;budgetStop=true;}
            if (isWebBudgetStop(error)) budgetStop = true;
            batchError = String(error?.message || error);
          }
        }
        if (result) {
          recordContactAttempt(rowId, true, contactCompleted, contactUnsearched);
          primaryResults.set(rowId, {
            ...result,
            __needPhone: !hasConfirmedPhone(row),
            __needEmail: !companyEmailCell(row),
            __needLeader: !hasConfirmedLeader(row)
          });
          if (result.status === "ok") webOk++;
          else webNotFound++;
          if (Array.isArray(result.source_urls) && result.source_urls.length) {
            const ev = row.__evidence || {};
            row.__evidence = { ...ev,
              source_urls: [...new Set([...(ev.source_urls || []), ...result.source_urls])] };
          }
        } else {
          // Never mark a company "contact checked" after a missing batch
          // response or exhausted budget. Preserve it for checkpoint resume.
          recordContactAttempt(rowId, false, contactCompleted, contactUnsearched);
          contactBatchOmissions++;
          webUnavailable++;
          if (budgetStop) contactBudgetDeferred++;
          if (deadlineRemaining(stage11DeadlineAt) <= 8000) deadlineSkipped++;
          console.log("[CONTACT_NOT_RESEARCHED_DEFERRED] " + JSON.stringify({
            id: rowId, grade: row.__final_grade || "",
            cause: budgetStop ? "web_budget" : batchError || "batch_omission"
          }));
        }
        primaryProcessed++;
        if (primaryProcessed % 10 === 0 || primaryProcessed === googleCompanies.length) {
          statuses[10].detail =
            `пакетные контакты · ${primaryProcessed} / ${googleCompanies.length} · ok: ${webOk} · отложено: ${contactUnsearched.size}`;
          await progress({
            phase: "google_ai", step: 11,
            percent: 90 + Math.floor((primaryProcessed / Math.max(1, googleCompanies.length)) * 5),
            contactCurrent: primaryProcessed,
            contactTotal: googleCompanies.length,
            contactCompany: "",
            contactStats: contactStatsSnapshot()
          });
        }
        await contactCheckpointBatcher.request();
      }
      if(billingError)throw billingError;
    },
    ()=>pauseRequested("contacts")
  ); } catch(error) {
      try { await contactCheckpointBatcher.request({force:true}); }
      catch(saveError){error.checkpointFlushFailed=true;throw error;}
      throw error;
    }
  };
  // Paid contacts share one hard web and estimated-dollar budget. Reserve
  // a bounded slice before dispatching concurrent primary calls, so the
  // late omission/phone-retry checks cannot be starved by primary batches.
  const contactWebBudget=client.__webBudget;
  const availableContactCalls=()=>{
    const available=key=>Number(contactWebBudget.limits[key])-Number(contactWebBudget.used[key]||0)-
      Number(contactWebBudget.reserved?.[key]||0);
    const price=OPENAI_WEB_SEARCH_COST_PER_CALL||0.01;
    const cash=Math.floor(Math.max(0,costEnvLimitUsd()-estimatedApiCostUsd(client)-
      Number(contactWebBudget.reserved?.total||0)*price-0.15)/price);
    return Math.max(0,Math.min(available("contacts"),available("total"),cash));
  };
  const uncommittedPhoneRows=googleCompanies.filter(row=>!contactCompleted.has(checkpointRowId(row))&&
    !hasConfirmedPhone(row));
  const priorityPhoneRows=uncommittedPhoneRows.filter(isPriorityPhoneGap);
  const remainingPhoneRows=uncommittedPhoneRows.filter(row=>!isPriorityPhoneGap(row));
  const conflictReserve=contactStageReserve(availableContactCalls(),{
    hasPhoneGaps:uncommittedPhoneRows.length>0,conflictLimit:omissionLimits.reservedWebForPhoneConflicts
  }).conflictWebCalls;
  const holdPrimaryRecovery=(cohort,rows)=>{
    const recoveryWebCalls=contactStageReserve(Math.max(0,availableContactCalls()-conflictReserve),{
      hasRecoveryCandidates:rows.length>0,
      phoneRetries:phoneRetryBudget.remaining,
      omissionBatches:Math.max(0,omissionLimits.batches-omissionRecheckModelCalls),
      batchWebCalls:CONTACT_BATCH_SETTINGS.batchWebCalls
    }).recoveryWebCalls;
    contactWebBudget.contactStageHold={conflictWebCalls:conflictReserve,recoveryWebCalls};
    console.info("[CONTACT_PRIORITY_BUDGET_PLAN] "+JSON.stringify({
      cohort,phone_gaps:rows.length,available_web:availableContactCalls(),
      conflict_reserve:conflictReserve,recovery_reserve:recoveryWebCalls
    }));
  };
  const releaseRecoveryHold=()=>{
    contactWebBudget.contactStageHold={conflictWebCalls:conflictReserve,recoveryWebCalls:0};
  };
  const contactSafePoint=async()=>{
    if(pauseRequested("contacts")){
      await contactCheckpointBatcher.request({force:true});
      await memorySafePoint();
      throw Error("MEMORY_PAUSE_NOT_COMMITTED");
    }
  };
  const runContactGapRecovery=async(cohortRows,cohort)=>{
    const omissionPlan = planContactOmissionRechecks(
      cohortRows.filter(row=>!hasConfirmedPhone(row)&&!primaryResults.has(checkpointRowId(row))&&
        !omissionRecheckIds.has(checkpointRowId(row))), contactUnsearched, contactCompleted,
      checkpointRowId, contactResearchPriority, {...omissionLimits,
        batches:Math.max(0,omissionLimits.batches-omissionRecheckModelCalls)}
    );
    const eligiblePhoneRecovery=()=>planPhoneGapRecovery(
      cohortRows.filter(row=>!contactCompleted.has(checkpointRowId(row))),
      primaryResults,contactCompleted,phoneRetryIds,checkpointRowId);
    const reservedPhoneRetries=Math.min(6,2*phoneRetryBudget.remaining,2*eligiblePhoneRecovery().length);
    console.log("[CONTACT_OMISSION_RECHECK_PLAN] " + JSON.stringify({
      cohort,eligible: omissionPlan.eligible, selected: omissionPlan.selected,
      batches: omissionPlan.groups.length,
      deferred_without_recheck: omissionPlan.deferredWithoutRecheck
    }));
    for (const batch of omissionPlan.groups) {
      await assertNotCancelled();
      const budget = client.__webBudget;
      const availableContacts = Number(budget.limits.contacts) -
        Number(budget.used.contacts || 0) -
        Number(budget.reserved?.contacts || 0);
      const availableTotal = Number(budget.limits.total) -
        Number(budget.used.total || 0) -
        Number(budget.reserved?.total || 0);
      if (availableContacts < CONTACT_BATCH_SETTINGS.batchWebCalls + 1 +
          conflictReserve + reservedPhoneRetries ||
          availableTotal < CONTACT_BATCH_SETTINGS.batchWebCalls + 1 +
          conflictReserve + reservedPhoneRetries ||
          costEnvLimitUsd() - estimatedApiCostUsd(client) < 0.5 ||
          deadlineRemaining(stage11DeadlineAt) <= 12000) {
        console.log("[CONTACT_OMISSION_RECHECK_DEFER] " + JSON.stringify({
          reason: "protect_residual_phone_and_cost_budget",
          available_contacts: availableContacts, available_total: availableTotal,
          reserved_phone_retry_calls:reservedPhoneRetries
        }));
        break;
      }
      try {
        omissionRecheckModelCalls++;
        for(const row of batch)omissionRecheckIds.add(checkpointRowId(row));
        const items = await searchContactBatchWithWeb({
          client, rows: batch, region, deadlineAt: stage11DeadlineAt
        });
        let researched = 0;
        for (const item of items) {
          if (!item.result || !contactUnsearched.has(item.id)) continue;
          const row = batch.find(candidate => checkpointRowId(candidate) === item.id);
          if (!row) continue;
          recordContactAttempt(item.id, true, contactCompleted, contactUnsearched);
          primaryResults.set(item.id, {
            ...item.result,
            __needPhone: !hasConfirmedPhone(row),
            __needEmail: !companyEmailCell(row),
            __needLeader: !hasConfirmedLeader(row)
          });
          if (item.result.status === "ok") webOk++;
          else webNotFound++;
          const evidence = row.__evidence || {};
          if (item.result.source_urls?.length) {
            row.__evidence = { ...evidence,
              source_urls: [...new Set([...(evidence.source_urls || []),
                ...item.result.source_urls])] };
          }
          researched++;
          contactBatchMatched++;
        }
        omissionRecheckResearched += researched;
        console.log("[CONTACT_OMISSION_RECHECK_BATCH] " + JSON.stringify({
          requested: batch.length, researched,
          remaining_unsearched: contactUnsearched.size
        }));
      } catch (error) {
        if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
        const billingStop=isOpenAIBillingStop(error),budgetStop=isWebBudgetStop(error);
        if(billingStop||budgetStop){
          omissionRecheckModelCalls--;
          for(const row of batch)omissionRecheckIds.delete(checkpointRowId(row));
        }
        if(billingStop){
          try{await contactCheckpointBatcher.request({force:true});}
          catch(saveError){error.checkpointFlushFailed=true;}
          throw error;
        }
        omissionRecheckBudgetStopped ||= budgetStop;
        console.warn("[CONTACT_OMISSION_RECHECK_ERROR] " + JSON.stringify({
          error: error?.message || String(error),
          budget_stop: omissionRecheckBudgetStopped
        }));
        if (budgetStop) break;
      }
      await contactCheckpointBatcher.request({ force: true });
      if(pauseRequested("contacts")){
        await memorySafePoint();
        throw Error("MEMORY_PAUSE_NOT_COMMITTED");
      }
    }
    // The old singleton-only retry allowance was rarely used in batched
    // research. Spend only its remaining slots on exact-INN phone gaps before
    // email/leader-only batches. No increase to the study/web/dollar caps.
    const phoneRecovery=eligiblePhoneRecovery();
    phoneRecoveryCandidates+=phoneRecovery.length;
    console.info("[CONTACT_PHONE_RECOVERY_PLAN] "+JSON.stringify({
      cohort,eligible:phoneRecovery.length,remaining_retries:phoneRetryBudget.remaining
    }));
    for(const row of phoneRecovery){
      await assertNotCancelled();
      const budget=client.__webBudget;
      const available=key=>Number(budget.limits[key])-Number(budget.used[key]||0)-
        Number(budget.reserved?.[key]||0);
      // Reserve the existing conflict-check allowance and overcall buffer.
      const remainingCalls=Math.min(available("contacts"),available("total"));
      const remainingCost=costEnvLimitUsd()-estimatedApiCostUsd(client);
      if(phoneRetryBudget.remaining<=0||deadlineRemaining(stage11DeadlineAt)<=12000||
        remainingCost<0.5||remainingCalls<conflictReserve+2){
        console.info("[CONTACT_PHONE_RECOVERY_LIMIT] "+JSON.stringify({
          remaining_retries:phoneRetryBudget.remaining,remaining_calls:remainingCalls,
          remaining_cost_usd:remainingCost,remaining_ms:deadlineRemaining(stage11DeadlineAt)
        }));break;
      }
      const id=checkpointRowId(row),first=primaryResults.get(id);
      phoneRetryIds.add(id);phoneRetryBudget.remaining--;
      try{
        const recovered=await searchMissingPhoneWithWeb({client,row,region,deadlineAt:stage11DeadlineAt,previous:first});
        const merged=mergeRecoveredPhoneResult(first,recovered);
        if(merged!==first){
          primaryResults.set(id,merged);
          if(merged.phones?.length)phoneRetryRecovered++;
        }
      }catch(error){
        if(jobSignal?.aborted||error?.message==="JOB_CANCELLED")throw error;
        if(isOpenAIBillingStop(error)){
          phoneRetryIds.delete(id);phoneRetryBudget.remaining++;
          try{await contactCheckpointBatcher.request({force:true});}
          catch(saveError){error.checkpointFlushFailed=true;}
          throw error;
        }
        console.warn("[CONTACT_PHONE_RECOVERY_DEFER] "+JSON.stringify({
          id,budget_stop:isWebBudgetStop(error)}));
        if(isWebBudgetStop(error)){
          phoneRetryIds.delete(id);phoneRetryBudget.remaining++;
          await contactCheckpointBatcher.request({force:true});
          break;
        }
      }
      await contactCheckpointBatcher.request({force:true});
      if(pauseRequested("contacts")){
        await memorySafePoint();
        throw Error("MEMORY_PAUSE_NOT_COMMITTED");
      }
    }
  };
  // Complete A/B phone recovery before spending the rest on lower grades.
  // Both cohorts share the same durable omission and individual retry quotas.
  holdPrimaryRecovery("priority_ab",priorityPhoneRows);
  await runContactGroups(priorityPhoneGroups);
  await contactSafePoint();
  releaseRecoveryHold();
  await runContactGapRecovery(priorityPhoneRows,"priority_ab");
  await contactSafePoint();
  holdPrimaryRecovery("remaining_phone",remainingPhoneRows);
  await runContactGroups(phoneGroups);
  await contactSafePoint();
  releaseRecoveryHold();
  await runContactGapRecovery(remainingPhoneRows,"remaining_phone");
  await contactSafePoint();
  // Secondary contact searches cannot spend the ownership-proof reserve.
  await runContactGroups(otherGroups);
  await contactSafePoint();
  delete contactWebBudget.contactStageHold;
  console.log("[CONTACT_BATCH_EFFICIENCY] " + JSON.stringify({
    batch_model_calls: contactBatchCalls,
    batch_matched_companies: contactBatchMatched,
    individual_fallbacks: contactFallbackCalls,
    omission_recheck_batches: omissionRecheckModelCalls,
    omission_recheck_researched: omissionRecheckResearched,
    phone_retries: Math.max(previousPhoneRetries,CONTACT_BATCH_SETTINGS.phoneRetries-phoneRetryBudget.remaining),
    phone_recovery_candidates:phoneRecoveryCandidates,phone_recovery_results:phoneRetryRecovered,
    companies_deferred: contactUnsearched.size,
    budget_deferred: contactBudgetDeferred,
    recheck_budget_stopped: omissionRecheckBudgetStopped
  }));

  // Build a global claim map BEFORE accepting newly found phones. This catches
  // both conflicts with existing cells and the same new phone returned for
  // several legal entities in the concurrent primary pass.
  const phoneClaims = new Map();
  const addPhoneClaim = (phone, row, source) => {
    const normalized = normalizePhoneDigits(phone);
    if (!normalized) return;
    if (!phoneClaims.has(normalized)) phoneClaims.set(normalized, []);
    const claims = phoneClaims.get(normalized);
    if (!claims.some((item) => item.row === row && item.source === source)) {
      claims.push({ row, source });
    }
  };

  for (const row of companies) {
    for (const phone of splitPhoneEntries(row["Телефон"])) {
      addPhoneClaim(phone, row, "existing");
    }
  }
  for (const row of googleCompanies) {
    if (contactCompleted.has(checkpointRowId(row))) continue;
    const result = primaryResults.get(checkpointRowId(row));
    for (const phone of result?.phones || []) addPhoneClaim(phone, row, "web");
  }

  const conflictChecks = [];
  const primaryRowsToApply = googleCompanies.filter((row) => {
    const id = checkpointRowId(row);
    return id && !contactCompleted.has(id) && primaryResults.has(id);
  });

  for (const row of primaryRowsToApply) {
    const rowId = checkpointRowId(row);
    const result = primaryResults.get(rowId);
    if (!result) continue;

    if (result.leader && !hasConfirmedLeader(row)) {
      row["Руководитель / ЛПР"] = String(result.leader).trim();
    }
    if (result.emails?.length && result.source_urls?.length&&!companyEmailCell(row))
      mergeCompanyEmail(row,result.emails);

    for (const phone of result.phones || []) {
      const normalized = normalizePhoneDigits(phone);
      if (!normalized) continue;
      const claims = phoneClaims.get(normalized) || [];
      const otherRows = claims.some((claim) => claim.row !== row);

      if (!otherRows) {
        row["Телефон"] = mergePhone(row["Телефон"], normalized);
        if (!phoneOwners.has(normalized)) phoneOwners.set(normalized, []);
        if (!phoneOwners.get(normalized).includes(row)) phoneOwners.get(normalized).push(row);
        continue;
      }

      phoneConflicts++;
      conflictChecks.push({ row, rowId, phone: normalized });
    }
  }

  // Primary web and the optional browser fallback share the same durable
  // conflict verdict. A cached negative/insufficient proof is not positive.
  const resolvePhoneConflict=async(row,rowId,phone)=>{
    const target={rowId,inn:normalizeInn(row["ИНН"]),phone};
    const key=phoneConflictKey(rowId,target.inn,phone);
    if(!key)return null;
    let proof=restorePhoneConflictProof(phoneConflictProofs.get(key),target);
    if(proof)return proof;
    if(deadlineRemaining(stage11DeadlineAt)<=6000)return null;
    let verification;
    try{
      verification=await verifyPhoneWithWebSearch({client,row,region,phone,deadlineAt:stage11DeadlineAt});
    }catch(error){
      if(isOpenAIBillingStop(error)||jobSignal?.aborted||error?.message==="JOB_CANCELLED")throw error;
      console.error("[PHONE_CONFLICT_VERIFY_ERROR] "+JSON.stringify({
        id:rowId,phone,error:error?.message||String(error)
      }));
      return null;
    }
    proof=assessPhoneConflictProof(verification,target);
    if(!proof)return null;
    phoneConflictProofs.set(key,proof);
    if(proof.status==="confirmed")phoneVerified++;
    await contactCheckpointBatcher.request({force:true});
    return proof;
  };
  const retainPhoneConflict=(row,rowId,phone,proof)=>{
    const evidence=row.__evidence||{};
    const previous=Array.isArray(evidence.contact_conflict_verifications)?evidence.contact_conflict_verifications:[];
    row.__evidence={...evidence,contact_conflict_verifications:[
      ...previous.filter(item=>item.phone!==phone),
      proof||{row_id:rowId,inn:normalizeInn(row["ИНН"]),phone,status:"deferred"}
    ]};
  };

  const verifiedConflictPhones = new Map();
  try {
    await mapWithConcurrency(
      conflictChecks, CONTACT_CONCURRENCY,
      async ({row,rowId,phone})=>{
        await assertNotCancelled();
        const proof=await resolvePhoneConflict(row,rowId,phone);
        const key=phoneConflictKey(rowId,normalizeInn(row["ИНН"]),phone);
        if(key&&proof)verifiedConflictPhones.set(key,proof);
      },
      ()=>pauseRequested("contacts")
    );
  }catch(error){
    try{await contactCheckpointBatcher.request({force:true});}
    catch(saveError){error.checkpointFlushFailed=true;}
    throw error;
  }
  for(const {row,rowId,phone} of conflictChecks){
    const target={rowId,inn:normalizeInn(row["ИНН"]),phone};
    const key=phoneConflictKey(rowId,target.inn,phone);
    const proof=verifiedConflictPhones.get(key)||restorePhoneConflictProof(phoneConflictProofs.get(key),target);
    retainPhoneConflict(row,rowId,phone,proof);
    if(proof?.status!=="confirmed")continue;
    row["Телефон"]=mergePhone(row["Телефон"],phone);
    if(!phoneOwners.has(phone))phoneOwners.set(phone,[]);
    if(!phoneOwners.get(phone).includes(row))phoneOwners.get(phone).push(row);
  }
  await contactCheckpointBatcher.request({force:true});
  if(pauseRequested("contacts")){
    await memorySafePoint();
    throw Error("MEMORY_PAUSE_NOT_COMMITTED");
  }

  for (const row of primaryRowsToApply) {
    const rowId = checkpointRowId(row);
    const result = primaryResults.get(rowId);
    if (!result) continue;
    rememberPublicContactSourceHints(row,result);
    const verifiedSource = String(result.official_site || "").trim();
    if(verifiedSource&&result.source_urls?.length){
      const ev=row.__evidence||{};
      // A model's proposed site is a HINT, not legal-identity proof. The
      // public parser independently verifies the actual page before use.
      row.__evidence={...ev,public_contact_site_hints:[...new Set([
        ...(Array.isArray(ev.public_contact_site_hints)?ev.public_contact_site_hints:[]),
        verifiedSource])].slice(0,5)};
    }
    const inn = normalizeInn(row["ИНН"]);
    if (inn && /^https?:\/\//i.test(verifiedSource)) {
      const accepted = (result.phones || []).map(normalizePhoneDigits).filter(Boolean)
        .find((phone) => splitPhoneEntries(row["Телефон"]).some((entry) => normalizePhoneDigits(entry) === phone));
      if (accepted) row.__evidence = {
        ...(row.__evidence || {}),
        contact_verification: { inn, phone: accepted, source_url: verifiedSource, verified_at: new Date().toISOString() }
      };
    }
    const gainedPhone = Boolean(result.__needPhone && hasConfirmedPhone(row));
    const gainedEmail=Boolean(result.__needEmail!==false&&result.emails?.length&&companyEmailCell(row));
    const gainedLeader = Boolean(
      result.__needLeader &&
      result?.leader &&
      hasConfirmedLeader(row)
    );
    if (rowId) contactOutcomes.set(
      rowId,
      gainedPhone || gainedLeader || gainedEmail
        ? "ok"
        : result.status === "unavailable"
          ? "unavailable"
          : "not_found"
    );
  }

  // Google AI Mode is now a small fallback for unresolved A/B rows only.
  // It is never the primary path and never triggers a full automatic Sol retry.
  // Disabled by default after repeated computer-turn-limit failures; explicit opt-in only.
  const browserFallbackEnabled = String(process.env.GOOGLE_AI_FALLBACK_ENABLED || "false").toLowerCase() === "true";
  const browserFallbackCandidates = (browserFallbackEnabled ? primaryRowsToApply : []).filter((row) => {
    if (!isPriorityAB(row)) return false;
    if (!needsGoogleResearch(row)) return false;
    return deadlineRemaining(stage11DeadlineAt) > 45000;
  });

  let browser = null;
  const browserSessions = [];
  let browserAttemptsThisRun = 0;
  let browserUnavailableThisRun = 0;

  if (browserFallbackCandidates.length && deadlineRemaining(stage11DeadlineAt) > 45000) {
    try {
      browser = await launchResearchBrowser();
      const sessionCount = Math.min(
        GOOGLE_FALLBACK_CONCURRENCY,
        browserFallbackCandidates.length
      );
      for (let index = 0; index < sessionCount; index++) {
        browserSessions.push(await createResearchSession(browser));
      }
      if (jobSignal) {
        jobSignal.addEventListener(
          "abort",
          () => browser?.close().catch(() => {}),
          { once: true }
        );
      }

      await mapWithConcurrency(
        browserFallbackCandidates,
        browserSessions.length,
        async (row, _index, workerIndex) => {
          await assertNotCancelled();
          if (browserCircuitOpen || deadlineRemaining(stage11DeadlineAt) <= 15000) return;

          const rowId = checkpointRowId(row);
          const timeoutMs = Math.min(
            GOOGLE_AI_COMPANY_TIMEOUT_MS,
            Math.max(10000, deadlineRemaining(stage11DeadlineAt) - 5000)
          );
          const timeoutSignal = AbortSignal.timeout(timeoutMs);
          const attemptSignal = jobSignal
            ? AbortSignal.any([jobSignal, timeoutSignal])
            : timeoutSignal;

          browserAttemptsThisRun++;
          browserFallbacks++;
          let contact;
          try {
            contact = await enrichCompanyWithGoogleAI({
              client,
              session: browserSessions[workerIndex],
              row,
              region,
              needPhone: !hasConfirmedPhone(row),
              needEmail: !companyEmailCell(row),
              needLeader: !hasConfirmedLeader(row),
              forceFallback: false,
              isCancelled: () => Boolean(job.cancelled || jobSignal?.aborted),
              signal: attemptSignal
            });
          } catch (error) {
            if (jobSignal?.aborted || error?.message === "JOB_CANCELLED") throw error;
            contact = {
              status: "unavailable",
              phone: "",
              leader: "",
              note: error?.message || "browser fallback unavailable"
            };
          }

          if (contact?.status === "unavailable") {
            browserUnavailable++;
            browserUnavailableThisRun++;
          }

          if (
            browserAttemptsThisRun >= 10 &&
            browserUnavailableThisRun / browserAttemptsThisRun >= 0.7
          ) {
            browserCircuitOpen = true;
            console.log("[GOOGLE_AI_CIRCUIT_OPEN] " + JSON.stringify({
              attempts: browserAttemptsThisRun,
              unavailable: browserUnavailableThisRun,
              unavailable_share: Number(
                (browserUnavailableThisRun / browserAttemptsThisRun).toFixed(3)
              )
            }));
          }

          let applied = false;
          if (contact?.status === "ok") {
            // Google AI must provide the company's own official source before
            // its e-mail is accepted; no guessed domain or group leakage.
            if (contact.email && !companyEmailCell(row) &&
              String(contact.official_site||"").startsWith("https://"))
              applied=mergeCompanyEmail(row,contact.email)||applied;
            if (contact.leader && !hasConfirmedLeader(row)) {
              row["Руководитель / ЛПР"] = String(contact.leader).trim();
              applied = true;
            }

            for (const entry of splitPhoneEntries(contact.phone)) {
              const normalized = normalizePhoneDigits(entry);
              if (!normalized) continue;
              const owners = phoneOwners.get(normalized) || [];
              const belongsElsewhere = owners.some((owner) => owner !== row);
              let accept = !belongsElsewhere;

              if (belongsElsewhere) {
                phoneConflicts++;
                const proof=await resolvePhoneConflict(row,rowId,normalized);
                retainPhoneConflict(row,rowId,normalized,proof);
                accept=proof?.status==="confirmed";
              }

              if (!accept) continue;
              row["Телефон"] = mergePhone(row["Телефон"], normalized);
              if (!phoneOwners.has(normalized)) phoneOwners.set(normalized, []);
              if (!phoneOwners.get(normalized).includes(row)) {
                phoneOwners.get(normalized).push(row);
              }
              applied = true;
            }
          }

          if (applied) {
            browserRecovered++;
            if (rowId) contactOutcomes.set(rowId, "ok");
          }
        }
      );
    } catch (error) {
      if (isOpenAIBillingStop(error)||jobSignal?.aborted||error?.message==="JOB_CANCELLED") {
        try{await contactCheckpointBatcher.request({force:true});}
        catch(saveError){error.checkpointFlushFailed=true;}
        throw error;
      }
      browserCircuitOpen = true;
      console.error("[GOOGLE_AI_FALLBACK_STAGE_ERROR] " + JSON.stringify({
        error: error?.message || String(error)
      }));
    } finally {
      for (const session of browserSessions) {
        await closeResearchSession(session);
      }
      if (browser) await browser.close().catch(() => {});
    }
  }

  for (const row of primaryRowsToApply) {
    const rowId = checkpointRowId(row);
    if (!rowId) continue;
    if (!contactOutcomes.has(rowId)) {
      contactOutcomes.set(
        rowId,
        needsGoogleResearch(row) ? "not_found" : "ok"
      );
    }
    contactCompleted.add(rowId);
    await contactCheckpointBatcher.request();
  }
  await contactCheckpointBatcher.flush();

  const contactStats = contactStatsSnapshot();
  contactStats.phone_coverage=contactPhoneCoverage(finalResult);
  console.info("[CONTACT_PHONE_COVERAGE] "+JSON.stringify({phase:"stage11",...contactStats.phone_coverage}));
  contactStats.browserCircuitOpen = browserCircuitOpen;
  contactStats.unsearched = contactUnsearched.size;
  const ok = contactStats.ok;
  const unavailable = contactStats.unavailable;
  const notFound = contactStats.notFound;

  // No extra model/search call: finalize the CURRENT research, not a region-
  // specific historical reviewed manifest. Run after contact enrichment so
  // late source notes cannot silently change an A/B/C claim in the XLSX.
  await assertNotCancelled();
  const finalQuality = finalizeProductionResearch(finalResult, {
    qualify: deterministicQualificationDecision,
    isActionable: actionableUnqualifiedLead
  });
  finalResult = finalQuality.result;
  if (HISTORICAL_RECALL_ENABLED) {
  // Always preserve an offline continuity report. Absence from the current
  // CRM is not proof of an error: older candidates can be false/irrelevant.
  // This register never promotes a historical row or copies its data.
  const historicalCoveragePlan = buildHistoricalRecallPlan(
    historicalRuns.map(run => ({ ...run, recall_attempted_inns: [] })),
    finalResult, { maxCandidates: 60 }
  );
  const historicalLedger = buildHistoricalCoverageLedger(historicalRuns, finalResult);
  const historicalCoverage = {
    version: 2,
    source_run_count: historicalCoveragePlan.prior_runs.length,
    prior_verified_inn_unique: historicalCoveragePlan.verified_history_unique,
    present_in_current_or_queues_by_inn: historicalCoveragePlan.already_seen_by_inn,
    same_name_but_identity_not_confirmed: historicalCoveragePlan.already_seen_by_name_unverified,
    ambiguous_historical_identity: historicalCoveragePlan.ambiguous_history,
    same_name_different_inn: historicalCoveragePlan.current_name_inn_conflicts,
    not_found_by_current_name_or_inn: historicalCoveragePlan.total_missing_candidates,
    // ALL source-backed older records are retained in a read-only ledger,
    // not only a truncated 60-item sample. No historical row enters CRM.
    ledger: historicalLedger,
    sample_only_not_automatically_promoted: historicalCoveragePlan.candidates.map(item => ({
      organization: item.name, prior_inn: item.inn,
      grade_is_old_priority_only: item.grade,
      source_job_id: item.source_job_id
    }))
  };
  // Model-found historical hints may disappear during alias merge, or
  // coincide with another legal entity. Report name matches and INN conflicts
  // without claiming that history recovered a verified legal identity.
  const historicalTrace = auditHistoricalRecallOutcome(historicalRecall, finalResult);
  historicalCoverage.historical_recall_trace = historicalTrace;
  finalQuality.report.historical_coverage = historicalCoverage;
  console.log("[HISTORICAL_RECALL_FINAL_TRACE] " + JSON.stringify({
    accepted_candidates: historicalTrace.accepted_discovery_candidates,
    active_name_matches: historicalTrace.active_name_matches,
    review_name_matches: historicalTrace.review_name_matches,
    excluded_name_matches: historicalTrace.excluded_name_matches,
    unmatched_by_name: historicalTrace.unmatched_by_name,
    possible_inn_conflicts: historicalTrace.possible_inn_conflicts,
    identity_verified_by_name: false
  }));
  console.log("[HISTORICAL_COVERAGE_FINAL] " + JSON.stringify({
    ...historicalCoverage,
    // The complete ledger is in the checkpoint/quality report; do not emit
    // thousands of historical company records into an already large log.
    ledger: historicalLedger.counts,
    sample_only_not_automatically_promoted:
      historicalCoverage.sample_only_not_automatically_promoted.length,
    historical_recall_accepted: Number(historicalRecall?.accepted || 0),
    historical_recall_calls: Number(historicalRecall?.calls || 0),
    old_records_copied_to_current: 0
  }));
  }
  if (AUTONOMOUS_DISCOVERY_ENABLED) {
    finalQuality.report.autonomous_discovery = {
      ...(autonomousCoverage || {completed: false, accepted: 0, calls: 0}),
      prior_runs_used: 0, inherited_inns: 0,
      named_company_targets: 0
    };
  }
  qualifiedFinal.counts = {
    ...qualifiedFinal.counts,
    ...finalQuality.report.grades,
    excluded: finalQuality.report.excluded_records,
    review: finalQuality.report.review_records
  };
  console.log("[FINAL_PRODUCTION_QUALITY_GATE] " + JSON.stringify({
    original_rows: finalQuality.report.original_row_count,
    active: finalQuality.report.active_commercial_records,
    grades: finalQuality.report.grades,
    review: finalQuality.report.review_records,
    excluded: finalQuality.report.excluded_records,
    transitions: finalQuality.report.transitions.length,
    identity_conflicts: finalQuality.report.shared_inn_conflict_records,
    originals_lost: finalQuality.report.originals_lost,
    openai_calls: 0, web_search_calls: 0
  }));

  finishStep(statuses[10]);
  statuses[10].detail =
    `выполнен · web-first ${googleCompanies.length - contactUnsearched.size} / ${googleCompanies.length} · отложено: ${contactUnsearched.size} · REVIEW: ${finalQuality.report.review_records} · QA: OK`;
  // Finance is researched and checkpointed independently BEFORE Saby.
  // Missing verified figures stay missing; Saby later supplements only.
  const preSabyFinancialStats=preSabyFinancialCoverage(finalResult);
  console.log("[PRE_SABY_FINANCIALS] "+JSON.stringify(preSabyFinancialStats));
  // The batcher flush above is not guaranteed to write if its last batch
  // already hit the flush threshold. Persist the *finished* Stage11, the
  // latest QA result, and the exact deferred/contact ledger unconditionally.
  // "completed" means the bounded stage ended, not that every contact exists.
  await persistCheckpoint("contacts",{
    completed_stage:9,stage11_completed:true,
    final_result:finalResult,final_quality_gate:finalQuality.report,
    pre_saby_financial_stats:preSabyFinancialStats,
    contact_completed_ids:[...contactCompleted],
    contact_primary_results:Object.fromEntries(primaryResults),
    contact_unsearched_ids:[...contactUnsearched],
    contact_stats:contactStats,
    stage11_duration_ms:Date.now()-stage11StartedAt
  });
  await progress({
    phase: "saby", step: 11, percent: 96,
    contactCurrent: googleCompanies.length,
    contactTotal: googleCompanies.length, contactStats
  });

  // Stage 12 performs browser-only, INN-verified Saby enrichment AFTER the
  // deterministic quality gate. Trucks never promote a sales grade to A and
  // contacts never overwrite already verified phone numbers. Disabled by
  // default on VPS, enabled explicitly for Windows testing.
  const stage12StartedAt = Date.now();
  startStep(statuses[11]);
  statuses[11].detail = "подготовка Saby · без OpenAI-запросов";
  await progress({phase:"saby", step:12, percent:96});
  const sabyOutcome = await runCheckpointedSabyStage12({
    result:finalResult,
    completedInns:resumeCheckpoint?.saby_completed_inns || [],
    attemptedInns:resumeCheckpoint?.saby_attempted_inns || [],
    signal:jobSignal,
    startedAt:stage12StartedAt,
    girboPriorOutcomes:resumeCheckpoint?.girbo_backfill_outcomes||{},
    region,innRecoveryPriorOutcomes:resumeCheckpoint?.independent_inn_backfill_outcomes||{},
    innRecoveryPriorStats:resumeCheckpoint?.saby_inn_recovery_stats||null,
    onInnRecoveryProgress:async stats=>{
      statuses[11].detail="ЕГРЮЛ: восстановление ИНН · "+stats.processed+" / "+stats.scheduled+" · найдено "+stats.added;
      await progress({phase:"saby",step:12,percent:96,innRecoveryStats:stats});
    },
    persistCheckpoint,
    acquireSabyBrowser:job.acquireSabyBrowser,
    contactFirst:true,passState:resumeCheckpoint?.saby_pass_state,
    recoverBrowserSession:true,
    onGirboProgress:async stats=>{
      statuses[11].detail="ГИР БО ФНС · "+stats.processed+" / "+stats.scheduled+" · выручка +"+stats.added;
      await progress({phase:"saby",step:12,percent:96,girboStats:stats});
    },
    onProgress:async stats=>{
      statuses[11].detail = (stats.phaseLabel?stats.phaseLabel+" · "+stats.passProcessed+" / "+stats.passTotal+" · ":"")+
        `проверено ${stats.processed} / ${stats.scheduled} · контакты +${stats.phonesAdded} · транспорт +${stats.transportsAdded} · review ${stats.review}`;
      const ratio=stats.passCount?((stats.passIndex-1)+(stats.passTotal?stats.passProcessed/stats.passTotal:1))/stats.passCount:
        stats.scheduled ? stats.processed/stats.scheduled : 1;
      await progress({phase:"saby", step:12,
        percent:96+Math.floor(Math.min(1,ratio)*3),
        sabyCurrent:stats.processed, sabyTotal:stats.scheduled,
        sabyStats:stats});
    }
  });
  const sabyStats=sabyOutcome.stats;
  const sabySystemicFailure = sabyStats.enabled && sabyStats.scheduled>0 &&
    (Boolean(sabyStats.browserError) || sabyStats.circuitOpen ||
      (sabyStats.processed===0 && sabyStats.deferred>0));
  if (sabySystemicFailure) {
    // Stage13 can still finish safely, but a zero-visit Saby stage MUST NOT
    // be labelled as successful. All unvisited INNs remain in SQLite for
    // one-click Saby-only continuation from the normal browser UI.
    statuses[11].status="waiting";
    statuses[11].completedAt=Date.now();
    statuses[11].detail=`Saby недоступен · проверено ${sabyStats.processed} / ${sabyStats.scheduled} · отложено ${sabyStats.deferred} · продолжите только Saby (без OpenAI)` +
      (sabyStats.browserError
        ? ` · причина: ${String(sabyStats.browserError).slice(0,180)}`
        : " · браузер временно отключён после повторных ошибок");
  } else {
    finishStep(statuses[11]);
    statuses[11].detail = !sabyStats.enabled
      ? "отключен (SABY_STAGE12_ENABLED=false)"
      : `${sabyStats.deferred>0?"частично выполнен":"выполнен"} · проверено ${sabyStats.processed} / ${sabyStats.scheduled} · телефоны +${sabyStats.phonesAdded} · транспорт +${sabyStats.transportsAdded} · отложено ${sabyStats.deferred}`;
  }
  // Finish remaining contact gaps using newly discovered site hints after
  // Saby. The cumulative HTTP budget is shared with the prepass. No paid
  // contact searches are restarted and no Stage13 score is changed here.
  if(executionMode==="full"&&(publicContactEnabled(process.env)||fnsContactEnabled(process.env))){
    await persistCheckpoint("saby",{
      stage11_completed:true,public_contact_post_saby_ready:true,final_result:finalResult,
      saby_stats:sabyStats,saby_completed_inns:sabyOutcome.completedInns,
      saby_deferred_inns:sabyOutcome.deferredInns,saby_attempted_inns:sabyOutcome.attemptedInns
    });
    await publicContactPass("saby");
    if(fnsContactEnabled(process.env)){
      const state=await runFnsContactEnrichment({
        result:finalResult,signal:jobSignal,priorOutcomes:fnsContactOutcomes,
        previousStats:fnsContactStats,shouldPause:()=>pauseRequested("saby"),
        onCheckpoint:async({stats,outcomes})=>{
          fnsContactStats=stats;fnsContactOutcomes=outcomes;
          await persistCheckpoint("saby",{stage11_completed:true,final_result:finalResult,
            fns_contact_stats:stats,fns_contact_outcomes:outcomes},true);
        }
      });
      fnsContactOutcomes=state.outcomes;fnsContactStats=state.stats;
    }
  }
  // Stage 13: exact 57-model catalog stays deterministic. Optionally classify
  // UNKNOWN models using the existing OpenAI client, without web search.
  // AI may establish only the ordinary 20-39 group, never green/white or A/B/C.
  // If model calls fail or cost cap is reached, use the deterministic result.
  await assertNotCancelled();
  startStep(statuses[12]);
  statuses[12].detail="Каталог моделей и ограниченная проверка неизвестных через OpenAI";
  await progress({phase:"priority",step:13,percent:99,sabyStats});
  const priorityAIStats=await classifyStage13UnknownModels(finalResult,{
    client,env:process.env,signal:jobSignal,
    previousRows:resumeCheckpoint?.final_result?.direct_buyers||[],
    remainingOverallUsd:()=>Math.max(0,costEnvLimitUsd()-estimatedApiCostUsd(client)),
    onUsage:usage=>recordTokenUsage(client,usage),
    onBatchComplete:async aiState=>{
      statuses[12].detail=`OpenAI: ${aiState.classified} моделей, ${aiState.calls} запросов; без веб-поиска`;
      // Persist each completed batch: a resumed job can reuse model decisions
      // from the source-fingerprinted JSON instead of paying for them again.
      await persistCheckpoint("priority",{
        completed_stage:12,final_result:finalResult,priority_ai_stats:aiState
      });
      await progress({phase:"priority",step:13,percent:99,
        sabyStats,priorityAIStats:aiState});
    }
  });
  const priorityStats=applyPriorityStage13(finalResult,{aiStats:priorityAIStats});
  const commercialPostprocess=finalizeStage13CommercialOutput(finalResult);
  priorityStats.commercial_postprocess=commercialPostprocess;
  contactStats.final_phone_coverage=contactPhoneCoverage(finalResult);
  console.info("[CONTACT_PHONE_COVERAGE] "+JSON.stringify({phase:"final",...contactStats.final_phone_coverage}));
  finishStep(statuses[12]);
  statuses[12].detail=`выполнен · проверено ${priorityStats.processed} · прямых ${finalResult.direct_buyers.length} · лизинг ${finalResult.leasing.length} · зелёных ${priorityStats.tiers.green} · белых ${priorityStats.tiers.white}`;
  await progress({
    phase:"completed", step:13, percent:100,
    contactCurrent:googleCompanies.length,
    contactTotal:googleCompanies.length, contactStats, sabyStats,priorityStats
  });
  await persistCheckpoint("completed", {
    completed_stage: 9,
    parts,
    research_scopes: researchScopes,
    identity_resolution: identityResolution,
    completed_final_batches: batchCount,
    staged_result: stagedResult,
    deduped_records: dedupedRecords,
    qualification_counts: qualifiedFinal.counts,
    final_result: finalResult,
    final_quality_gate: finalQuality.report,
    historical_recall: historicalRecall,
    // Historical recall is optional (disabled during autonomous discovery).
    // The block-local historicalCoverage variable is not always defined.
    historical_coverage: finalQuality.report.historical_coverage ?? null,
    targeted_searches: targetedSearches,
    enrichment_completed_ids: [...enrichmentCompleted],
    contact_completed_ids: [...contactCompleted],
    contact_primary_results: {},
    contact_stats: contactStats,
    contact_unsearched_ids: [...contactUnsearched],
    saby_completed_inns: sabyOutcome.completedInns,
    saby_deferred_inns: sabyOutcome.deferredInns,
    saby_attempted_inns: sabyOutcome.attemptedInns,
    saby_stats: sabyStats,
    priority_stats:priorityStats,
    priority_ai_stats:priorityAIStats,
    stage13_duration_ms:statuses[12].completedAt-statuses[12].startedAt,
    stage10_duration_ms: Date.now() - stage10StartedAt,
    stage11_duration_ms: Date.now() - stage11StartedAt,
    stage12_duration_ms: Date.now() - stage12StartedAt
  });

  return {
    mode: mode === "resume" ? "resume" : "full",
    result: finalResult,
    quality: finalQuality.report,
    region,
    counts: {
      direct_buyers: finalResult.direct_buyers.length,
      intermediaries: finalResult.intermediaries.length,
      leasing: finalResult.leasing.length,
      statistics: finalResult.statistics.length
    },
    contacts: {
      public_sources:publicContactStats,fns:fnsContactStats,
      total: companies.length,
      checked: googleCompanies.length,
      skipped: skippedGoogle,
      ok,
      unavailable,
      notFound,
      solRetries,
      solRecovered,
      webOk,
      webNotFound,
      webUnavailable,
      browserFallbacks,
      browserRecovered,
      browserUnavailable,
      phoneConflicts,
      phoneVerified,
      deadlineSkipped,
      browserCircuitOpen,
      stage11DurationMs: Date.now() - stage11StartedAt
    },
    saby: sabyStats,
    priority:priorityStats
  };
  } catch (error) {
    // Preserve actual reported API usage even when an optional request or
    // fatal billing error exits between checkpoint intervals. Do not change
    // phase or invent a successful result for an incomplete call.
    if(executionMode==="full" && error?.name!=="MemoryPauseError" &&
        error?.code!=="DISCOVERY_CHECKPOINT_WRITE_FAILED") {
      try { await persistCheckpoint(checkpointState.phase,{},false,true); }
      catch(saveError){
        error.checkpointFlushFailed=true;
        console.error("[FINAL_ERROR_CHECKPOINT_FLUSH_FAILED]",saveError?.message||String(saveError));
      }
    }
    throw error;
  }
}

export {
  prefilterCandidatesForIdentity,
  deterministicQualificationDecision,
  appendReviewCandidates,
  discoveryYieldStats,
  classifyEntityType,
  postInnDedupe,
  duplicateInnConflictGroups,
  clearUnresolvedInnConflicts,
  applyFinalInnItems,
  lookupFinalInnBatch,
  withFinalInnCheckpointFlush,
  resolveFinalMissingInns,
  resolveClusterWithoutWeb,
  applyIdentityResult,
  extractInnFromEvidenceNotes,
  shouldRetryFinalInn,
  actionableUnqualifiedLead,
  createFullWebBudget,
  reserveWebBudgetBeforeCall,
  releaseWebBudgetReservation,
  recordWebUsage,
  recordWebBudgetUsage,
  estimatedApiCostUsd
};
