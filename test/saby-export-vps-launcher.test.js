import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const script=fileURLToPath(new URL("../scripts/saby-export-vps-test.sh",import.meta.url));
test("VPS export launcher has valid Bash syntax and a nonmutating help command",
  {skip:process.platform==="win32"},()=>{
  const syntax=spawnSync("bash",["-n",script],{encoding:"utf8",timeout:10000});
  assert.equal(syntax.status,0,syntax.stderr);
  const help=spawnSync("bash",[script,"--help"],{encoding:"utf8",timeout:10000});
  assert.equal(help.status,0,help.stderr);
  assert.match(help.stdout,/exact tested git SHA/);
  assert.match(help.stdout,/--resume-pilot=RUN_STAMP/);
  assert.match(help.stdout,/--resume-pilot-clean=RUN_STAMP/);
  assert.match(help.stdout,/--resume-pilot-file=RUN_STAMP SHA256/);
  assert.match(help.stdout,/--pilot-batch=RUN_STAMP/);
  assert.match(help.stdout,/--benchmark-base=RUN_STAMP/);
});
