import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const harness=fileURLToPath(new URL("../scripts/saby-acceptance-186.mjs",import.meta.url));

test("recovery acceptance checks actual in-memory Stage12 and rejects missing baseline contacts and fleet",()=>{
  const run=spawnSync(process.execPath,["--input-type=module","-"],{
    input:fs.readFileSync(harness,"utf8"),cwd:root,encoding:"utf8",
    env:{...process.env,RR_ACCEPTANCE_MODE:"selftest"},timeout:30000
  });
  assert.equal(run.status,0,run.stderr+run.stdout);
  assert.match(run.stdout,/\[ACCEPTANCE_SELFTEST_OK\].*"recovery_gate":true/);
});
