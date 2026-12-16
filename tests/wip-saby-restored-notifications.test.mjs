import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
const src=readFileSync("src/sabyExportSerialAdapter.js","utf8");
const body=src.slice(src.indexOf("export async function settleRestoredExport"),src.indexOf("export function classifySabyExportNotice"));
const {settleRestoredExport:run}=await import("data:text/javascript,"+encodeURIComponent(body));
function fixture(at=Infinity){
 let time=0,done=false;
 const calls=[];
 return {calls,opts:{wait:async ms=>{time+=ms},quiet:async()=>done||time<at,guard:async()=>{calls.push("guard")},hasPeer:()=>false,reconcile:async()=>{calls.push("check");done=true},emit:e=>calls.push(e.stage)},elapsed:()=>time}
}
test("finite wait",async()=>{const f=fixture();await run(f.opts);assert.equal(f.elapsed(),15000);assert.deepEqual(f.calls,["restored_export_quiet"])});
for(const ms of [0,9000,15000])test("restored at "+ms,async()=>{const f=fixture(ms);await run(f.opts);assert.deepEqual(f.calls,["guard","restored_export_seen","check","guard"]);assert.equal(f.elapsed(),ms)});
test("peer",async()=>{const f=fixture(0);await assert.rejects(run({...f.opts,hasPeer:()=>true}),/PARALLEL_UI_BUSY/);assert.deepEqual(f.calls,[])});
test("owner changed",async()=>{const f=fixture(0);await assert.rejects(run({...f.opts,guard:async()=>{throw Error("OWNER")}}),/OWNER/);assert.deepEqual(f.calls,[])});
test("still visible",async()=>await assert.rejects(run({...fixture(0).opts,reconcile:async()=>{}}),/PREEXISTING_NOTIFICATION/));
test("unknown",async()=>await assert.rejects(run({...fixture(0).opts,reconcile:async()=>{throw Error("UNKNOWN")}}),/UNKNOWN/));
