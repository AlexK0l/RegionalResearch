// Usage: node scripts/saby-cold-timing-cli.mjs /path/to/snapshot/events.jsonl
import {readFileSync} from "node:fs";
import {coldTiming,summarizeTiming} from "./saby-cold-timing.mjs";
const {visits,...meta}=coldTiming(readFileSync(process.argv[2]??0,"utf8"));
const excel=visits.filter(r=>["parsed","rejected"].includes(r.kind));
console.log(JSON.stringify({...meta,completed:visits.length,excel_visits:excel.length,
  all:summarizeTiming(visits),excel:summarizeTiming(excel),visits}));
