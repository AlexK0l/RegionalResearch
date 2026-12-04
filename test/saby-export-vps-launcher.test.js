import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const script=fileURLToPath(new URL("../scripts/saby-export-vps-test.sh",import.meta.url));
const suite=fileURLToPath(new URL("../scripts/saby-export-vps-suite.sh",import.meta.url));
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
  assert.match(help.stdout,/--gap-repair=RUN_STAMP/);
  assert.match(help.stdout,/--gap-repair-owner=RUN_STAMP/);
  assert.match(help.stdout,/--single-visit-batch=RUN_STAMP/);
  assert.match(help.stdout,/--single-visit-size-batch=RUN_STAMP/);
  assert.match(help.stdout,/--resume-single-visit=RUN_STAMP/);
});

test("single acceptance suite has valid Bash syntax, nonmutating help and explicit 30-company scope",
  {skip:process.platform==="win32"},()=>{
  assert.equal(spawnSync("bash",["-n",suite],{encoding:"utf8",timeout:10000}).status,0);
  const h=spawnSync("bash",[suite,"--help"],{encoding:"utf8",timeout:10000});
  assert.equal(h.status,0,h.stderr);assert.match(h.stdout,/30-company/);assert.match(h.stdout,/187/);
  const invalid=spawnSync("bash",[suite,"invalid","--resume=invalid"],{encoding:"utf8",timeout:10000});
  assert.notEqual(invalid.status,0);
});

test("single-visit matched suite has valid syntax and nonmutating help", {skip:process.platform==="win32"},()=>{
  const single=fileURLToPath(new URL("../scripts/saby-export-vps-single-visit-suite.sh",import.meta.url));
  assert.equal(spawnSync("bash",["-n",single],{encoding:"utf8",timeout:10000}).status,0);
  const h=spawnSync("bash",[single,"--help"],{encoding:"utf8",timeout:10000});
  assert.equal(h.status,0,h.stderr);assert.match(h.stdout,/30-company/);assert.match(h.stdout,/187/);
  assert.match(h.stdout,/--optimized/);
});
