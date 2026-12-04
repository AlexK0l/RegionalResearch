import test from "node:test";
import assert from "node:assert/strict";
import {runSabyCardReadAhead} from "../src/sabyCardReadAhead.js";
const rows=[{inn:"7707083893",name:"Alpha"},{inn:"7702070139",name:"Beta"},{inn:"1000002634",name:"Gamma"}];
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release};};
function harness(){
  const first={},second={},events=[],results=[],calls=[];
  let pages=0;
  return {events,results,calls,get pages(){return pages;},opts:{rows,initialPage:first,openPage:async()=>{pages++;return second;},
    wait:async()=>{},lookup:async(page,r)=>{calls.push(["lookup",r.inn,page]);return {inn:r.inn,page};},
    verify:async(page,r,c)=>{calls.push(["verify",r.inn,page]);return c.inn===r.inn&&c.page===page;},
    collect:async(page,r,c)=>{calls.push(["collect",r.inn,page]);return {inn:r.inn,status:"verified"};},
    review:(e,r)=>({inn:r.inn,status:"review",reason:e.message}),isSystemic:()=>false,
    record:async r=>{results.push(r);},onEvent:e=>events.push(e)}};
}
test("read-only lookahead overlaps actual section read, uses one spare, and preserves ordered results",async()=>{
  const h=harness(),opened=gate(),release=gate();
  const lookup=h.opts.lookup,collect=h.opts.collect;
  h.opts.lookup=async(p,r)=>{const c=await lookup(p,r);if(r.inn===rows[1].inn)opened.release();return c;};
  h.opts.collect=async(p,r,c)=>{if(r.inn===rows[0].inn){await opened.promise;await release.promise;}return collect(p,r,c);};
  const run=runSabyCardReadAhead(h.opts);await opened.promise;
  assert.equal(h.results.length,0);release.release();
  const result=await run;assert.equal(result.complete,true);assert.equal(result.new_exports,0);
  assert.equal(h.pages,1);assert.deepEqual(h.results.map(r=>r.inn),rows.map(r=>r.inn));
  assert.equal(h.events.filter(e=>e.stage==="card_lookahead_handoff").length,2);
  assert.equal(h.calls.filter(c=>c[0]==="lookup").length,3);
});
test("failed speculative read is never repeated; resource guard retains sequential owner lookup",async()=>{
  const h=harness(),lookup=h.opts.lookup;
  h.opts.lookup=async(p,r)=>{if(r.inn===rows[1].inn){h.calls.push(["lookup",r.inn,p]);throw Error("local_review");}return lookup(p,r);};
  assert.equal((await runSabyCardReadAhead(h.opts)).complete,true);
  assert.deepEqual(h.results.map(r=>r.status),["verified","review","verified"]);
  assert.equal(h.calls.filter(c=>c[0]==="lookup").length,3);
  const low=harness();low.opts.canLookup=async()=>false;
  assert.equal((await runSabyCardReadAhead(low.opts)).complete,true);
  assert.equal(low.pages,0);assert.equal(low.calls.filter(c=>c[0]==="lookup").length,3);
});
test("failed owner guard never enters collector; storage failure drains without processing next owner",async()=>{
  const h=harness();h.opts.verify=async()=>false;
  await runSabyCardReadAhead(h.opts);assert.equal(h.calls.filter(c=>c[0]==="collect").length,0);assert.equal(h.pages,0);
  const d=harness();d.opts.record=async()=>{throw Error("disk");};
  await assert.rejects(runSabyCardReadAhead(d.opts),/disk/);
  assert.equal(d.calls.filter(c=>c[0]==="collect").length,1);
});
