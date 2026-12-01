import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("final pipeline stage durations freeze before later stages, not at final checkpoint time",()=>{
  const source=fs.readFileSync(new URL("../src/pipeline.js",import.meta.url),"utf8");
  for(const [stage,index] of [[10,9],[11,10],[12,11]]){
    const frozen="const stage"+stage+"DurationMs=Math.max(0,statuses["+index+"].completedAt-stage"+stage+"StartedAt);";
    assert.ok(source.includes(frozen));
    assert.ok(source.lastIndexOf("stage"+stage+"_duration_ms:stage"+stage+"DurationMs")>source.indexOf(frozen));
    assert.ok(source.indexOf(frozen)<source.lastIndexOf('await persistCheckpoint("completed"'));
  }
  assert.ok(source.includes("post_saby_contacts_duration_ms:postSabyDurationMs"));
  const tail=source.slice(source.lastIndexOf('await persistCheckpoint("completed"'));
  assert.doesNotMatch(tail,/stage1[012]_duration_ms:\s*Date\.now\(\)/);
});
