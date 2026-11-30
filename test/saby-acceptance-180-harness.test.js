import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const harness=fileURLToPath(new URL("../scripts/saby-acceptance-180.mjs",import.meta.url));
const launcher=fileURLToPath(new URL("../scripts/saby-acceptance-180.py",import.meta.url));

test("expanded Saby diagnostic selftest uses actual production full-card cursor and evidence merge without browser",()=>{
  const run=spawnSync(process.execPath,["--input-type=module","-"],{
    input:fs.readFileSync(harness,"utf8"),cwd:root,encoding:"utf8",
    env:{...process.env,RR_ACCEPTANCE_MODE:"selftest"},timeout:30000
  });
  assert.equal(run.status,0,run.stderr+run.stdout);
  assert.match(run.stdout,/\[ACCEPTANCE_SELFTEST_OK\]/);
});

test("root acceptance launcher is syntactically valid without accessing host or credentials",()=>{
  const run=spawnSync("python3",["-c","import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())",launcher],
    {encoding:"utf8",timeout:10000});
  assert.equal(run.status,0,run.stderr+run.stdout);
});
