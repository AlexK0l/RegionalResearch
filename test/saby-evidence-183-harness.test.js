import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const harness=fileURLToPath(new URL("../scripts/saby-evidence-183.mjs",import.meta.url));

test("structural evidence harness verifies Stage12 contract and restores diagnostic observer without browser",()=>{
  const run=spawnSync(process.execPath,["--input-type=module","-"],{
    input:fs.readFileSync(harness,"utf8"),cwd:root,encoding:"utf8",
    env:{...process.env,RR_ACCEPTANCE_MODE:"selftest"},timeout:30000
  });
  assert.equal(run.status,0,run.stderr+run.stdout);
  assert.match(run.stdout,/\[ACCEPTANCE_SELFTEST_OK\].*"observer_restored":true/);
});
