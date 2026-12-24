import {EventEmitter} from "node:events";
import {headSampleAudit} from "../scripts/saby-collision-heads.mjs";
import {readDirectSabyCatalog} from "../src/sabyDirectSearchCatalog.js";
import test from "node:test";
import assert from "node:assert/strict";
import {resolveSabyHeadOffice,readSabyHeadOfficeList,readSabyHeadOfficeCard,
  scanSabyHeadRelation} from "../src/sabyHeadOffice.js";
import {DIRECT_CATALOG_INPUT,DIRECT_CATALOG_LIST,DIRECT_RESULT,DIRECT_RESULT_INN} from "../src/sabyDirectSearchCatalog.js";

const inn="0275009544",kpp="027501001",name="ООО Фикстура",title="Фикстура, ООО";
const url=n=>"https://profile.saby.ru/page/contractor-info?id=11111111-2222-4333-8444-"+String(n).padStart(12,"0");
const target={inn,kpp,name};
const head={inn,kpp,title,route:url(2),pairReason:"unique_about_pair",documentStamp:123,headTab:false,
  branch:false,ceased:false,parent:null,branchCode:false,parentLabel:false,closed:false};
const branch={...head,route:url(1),title:"Филиал Фикстура",headTab:true,branch:true,parentLabel:true,parent:url(2)};
function sample(ids=[1,2]){
  const titles=ids.map(n=>({title,caption:title,href:url(n)}));
  return {inn,grid:{doc:123,visible:ids.length,found:ids.length,rows:titles.map(t=>({
    caption:title,names:[title],kpps:[kpp],links:[t.href],head:false,branch:false,inactive:false}))},titles};
}
function example(){
  const list=sample();
  const cards=structuredClone([branch,head]);
  return {target:{...target},cards,list,row:list.grid.rows[1],a:cards[0],b:cards[1]};
}
test("a same-INN same-KPP branch can appear first, last or among 40 identical titles",()=>{
  for(let i=0;i<40;i++){
    const ids=Array.from({length:39},(_,n)=>n===0?1:n+2);
    ids.splice(i,0,2);
    const list=sample(ids),cards=[head,branch];
    const copy=structuredClone({list,cards});
    assert.deepEqual(resolveSabyHeadOffice(target,list,cards),{status:"head_verified",index:i});
    assert.deepEqual({list,cards},copy);
  }
});
test("no original KPP needed when the two scoped Saby cards establish the directed relationship",()=>{
  const list=sample();
  list.grid.rows[1].kpps=[];
  const child={...branch,kpp:"027543001",parent:url(2)+"&anchor=about&local=false"};
  assert.deepEqual(resolveSabyHeadOffice({inn,name,kpp:""},list,[child,head]),{status:"head_verified",index:1});
});
test("several branch links to one parent are consistent, even with no branch word and a labelled code",()=>{
  const other={...branch,route:url(3),branch:false,branchCode:true,title};
  assert.deepEqual(resolveSabyHeadOffice(target,sample([3,1,2]),[other,branch,head]),{status:"head_verified",index:2});
});
const cases=[
  ["no identity evidence from a single remaining row",x=>{x.list=sample([2]);x.cards=[];}],
  ["even a matching prior route and 01 KPP do not prove role",x=>{x.target.route=url(2).split("=")[1];x.cards=[head];}],
  ["free text head and no explicit link",x=>{x.list.grid.rows[0].head=true;x.a.parent=null;}],
  ["head tab is not a self designation",x=>x.b.headTab=true],
  ["a parent that itself has a parent label",x=>x.b.parentLabel=true],
  ["a branch code on the destination",x=>x.b.branchCode=true],
  ["branch title on the destination",x=>x.b.branch=true],
  ["ceased card",x=>x.b.ceased=true],
  ["inactive child",x=>x.a.closed=true],
  ["foreign child INN",x=>x.a.inn="1000002634"],
  ["different parent INN",x=>x.b.inn="1000002634"],
  ["unproven requisites on the source",x=>x.a.pairReason="about_scope_conflict"],
  ["no labelled KPP on the parent",x=>x.b.kpp=""],
  ["KPP conflict",x=>x.target.kpp="027543001"],
  ["conflicting prior route",x=>x.target.route=url(1).split("=")[1]],
  ["parent self-link",x=>x.a.parent=url(1)],
  ["competing parent links",x=>x.cards.push({...branch,route:url(3),parent:url(4)})],
  ["unverified link origin",x=>x.a.parent=url(2).replace("profile.saby.ru","example.org")],
  ["unrelated navigation value",x=>x.a.parent+="&other=value"],
  ["duplicate route parameters",x=>x.a.parent+="&id="+url(2).split("=")[1]],
  ["missing explicit branch evidence",x=>{x.a.branch=false;x.a.title=title;}],
  ["wrong legal form",x=>x.b.title="Фикстура, АО"],
  ["similar name",x=>x.b.title="Фикстура-2, ООО"],
  ["duplicate destination card with changed requisites",x=>x.cards.push({...head,kpp:"027543001"})],
  ["parent link without destination",x=>x.cards.pop()],
  ["invalid target",x=>x.target.inn="0275009545"],
  ["IP",x=>x.target.inn="123456789012"],
  ["unknown count",x=>x.list.grid.found=null],
  ["window rather than full results",x=>x.list.grid.found=60],
  ["missing list identity",x=>x.list.inn="1000002634"],
  ["aggregate counts cannot select rows",x=>x.list={by_kpp:1,head_signs:1,by_card:1}],
  ["destination in two rows",x=>x.list=sample([2,1,2])],
  ["the same ID on an unbound second row",x=>{x.list.titles[0]=null;x.list.grid.rows[0].links=[url(2)];}],
  ["only a link on another control",x=>x.list.titles[1]=null],
  ["wrong link label",x=>x.list.titles[1].title="Не та компания, ООО"],
  ["different row on return",x=>x.row.links=[url(3)]],
  ["conflicting grid KPP",x=>x.row.kpps=["027543001"]],
  ["two grid KPPs",x=>x.row.kpps.push("027543001")],
  ["inactive result",x=>x.row.inactive=true],
  ["branch marker on line",x=>x.row.branch=true],
  ["ambiguous head caption on line",x=>x.row.head=true]
];
for(const [description,mutate] of cases)test(description,()=>{
  const x=example();mutate(x);
  const answer=resolveSabyHeadOffice(x.target,x.list,x.cards);
  assert.equal(answer.status,"review");
  assert.deepEqual(Object.keys(answer).sort(),["reason","status"]);
  assert.match(answer.reason,/^[a-z_]+$/);
});

// Small DOM fixtures for the real serialized callbacks. Page exposes only
// url and evaluate. No network, browser login or real company is needed.
function element(text="",children={}){
  return {innerText:text,textContent:text,isConnected:true,getClientRects:()=>[1],
    getBoundingClientRect:()=>({width:100,height:20}),getAttribute:()=>null,hasAttribute:()=>false,
    closest:()=>null,querySelectorAll:q=>children[q]||[],contains:n=>Object.values(children).flat().includes(n),
    compareDocumentPosition:()=>4};
}
const cardPage=(c,extra="",unrelated=false,field=false)=>{
  const parent={...element("Головная компания"),href:c.parent};
  const values=(key,value)=>element(key+" "+value,{
    ".contractor-Dialog_About-publicINN_label":[element(key)],".contractor-Dialog_INNKPP-pointer":[element(value)]});
  const a=values("ИНН",inn),b=values("КПП",kpp),h=element(c.title);
  const about=element([a.innerText,b.innerText,extra].join("\n"));
  a.parentElement=b.parentElement=about;
  a.closest=b.closest=q=>q===".contractor-Dialog_About"?about:null;
  if(field){
    const key={...element("Головная организация:"),children:[]};
    parent.innerText=title;
    parent.parentElement={...element(key.innerText+" "+title),parentElement:about,children:[key,parent],
      firstElementChild:key,lastElementChild:parent};
    about.contains=x=>x===parent||x===parent.parentElement;
    about.innerText+="\n"+parent.parentElement.innerText;
  }
  const header=element(c.title+(c.parent&&!unrelated&&!field?"\nГоловная компания":""),{"h1":[h],"a[href]":c.parent&&!unrelated&&!field?[parent]:[]});
  const root=element(header.innerText+"\n"+about.innerText,{
    '[data-qa="headersNew-Content"] h1':[h],'[data-qa="headersNew-Content"]':[header],
    '[data-qa="ContractorCard-About-ИНН"]':[a],'[data-qa="ContractorCard-About-КПП"]':[b],
    "a[href]":c.parent?[parent]:[],".contractor-Dialog_About":[about]});
  return element("",{'[data-qa="contractorCard-dialog-Stack"]':[root]});
};
function companies(withBranch=false){
  const cells=[1,2].map(n=>{
    const label=withBranch&&n===1?branch.title:title;
    const a=Object.assign(element(label),{href:url(n)});
    const cell=element(label+" "+inn,{[DIRECT_RESULT_INN]:[element(inn)],"a[href]":[a],"span,a,div":[a]});
    const row=element(cell.innerText,{[DIRECT_RESULT]:[cell]});
    cell.closest=q=>q==='[data-qa="row"]'?row:null;
    return cell;
  });
  const list=element("",{[DIRECT_RESULT]:cells});
  list.parentElement=element();list.contains=r=>cells.some(c=>c.closest('[data-qa="row"]')===r);
  const doc=element("",{[DIRECT_CATALOG_LIST]:[list],[DIRECT_CATALOG_INPUT]:[{...element(),value:inn}],
    '[data-qa="ContractorCommon-filterCompany__view"]':[element()]});
  doc.body=element("Найдено 2");
  return doc;
}
function pageAt(route,doc){
  return {url:()=>route,async evaluate(fn,args){
    const env={document:doc,location:new URL(route),Node:{DOCUMENT_POSITION_FOLLOWING:4},
      getComputedStyle:()=>({opacity:"1",visibility:"visible",display:"block"})};
    const keys=Object.keys(env),old=keys.map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
    try{Object.assign(globalThis,env);return fn(args);}
    finally{keys.forEach((k,i)=>old[i]?Object.defineProperty(globalThis,k,old[i]):delete globalThis[k]);}
  }};
}
test("actual list and scoped card readers join by the directed ID, without clicking",async()=>{
  const page=pageAt("https://profile.saby.ru/page/company-list-prof",companies());
  assert.equal(await readSabyHeadOfficeList(page,inn,{hasSettledExactInnResponse:()=>false}),null);
  const list=await readSabyHeadOfficeList(page,inn,{hasSettledExactInnResponse:()=>true});
  assert.equal(list?.grid.rows.length,2);
  const cards=await Promise.all([branch,head].map(c=>readSabyHeadOfficeCard(pageAt(c.route,cardPage(c)),inn)));
  assert.equal(cards[0]?.parent,head.route);
  assert.equal(cards[1]?.parent,null);
  assert.deepEqual(resolveSabyHeadOffice(target,list,cards),{status:"head_verified",index:1});
});
test("reject links outside own scope, blank branch code and a changed document",async()=>{
  const scope={route:branch.route,inn,kpp,documentStamp:performance.timeOrigin};
  const read=(doc,p=scope)=>pageAt(branch.route,doc).evaluate(scanSabyHeadRelation,p);
  assert.equal((await read(cardPage(branch,"",true))).parent,null);
  assert.equal((await read(cardPage(branch,"",false,true))).parent,head.route);
  assert.equal(await read(cardPage(branch,"Головная организация")),null);
  assert.equal(await read(cardPage(branch,"Код филиала:")),null);
  assert.equal((await read(cardPage(branch,"Код филиала: 000"))).branchCode,true);
  assert.equal(await read(cardPage(branch),{...scope,documentStamp:0}),null);
});
test("a pending render that changes the branch's parent must never bind",async()=>{
  const p=pageAt(branch.route,cardPage(branch)),other=pageAt(branch.route,cardPage({...branch,parent:url(3)}));
  let calls=0;
  assert.equal(await readSabyHeadOfficeCard({url:p.url,evaluate:(fn,args)=>
    (++calls>2?other:p).evaluate(fn,args)},inn),null);
});

test("integrated read-only pair, real readers, isolated tab lifecycle",async()=>{
 const page=pageAt("https://profile.saby.ru/page/company-list-prof",companies(true));
 const tx={hasSettledExactInnResponse:()=>true};
 const list=await readSabyHeadOfficeList(page,inn,tx);
 const v=await readDirectSabyCatalog(page,inn);
 const result={v,observed:list.grid,titles:list.titles};
 let closed=0,opened=0;
 page.context=()=>({newPage:async()=>{
   const tab=new EventEmitter();
   let dest=pageAt("about:blank",null);
   return Object.assign(tab,{
     mainFrame:()=>tab,url:()=>dest.url(),close:async()=>{closed++},
     evaluate:(...args)=>dest.evaluate(...args),
     goto:async href=>{
       opened++;
       const c=href===branch.route?branch:head;
       assert.equal(c.route,href);
       dest=pageAt(href,cardPage(c));
       tab.emit("request",{url:()=>href,isNavigationRequest:()=>true,frame:()=>tab,method:()=>"GET",redirectedFrom:()=>null});
       const r={status:()=>200,url:()=>href};
       tab.emit("response",r);
       return r;
     }
   });
 }});
 const audit=headSampleAudit(page);
 assert.deepEqual(await audit.run(target,result,tx,async()=>{}),{reason:"head_verified",ordinal:2});
 assert.equal(closed,2);
 assert.equal(opened,2);
});
