// A Wasaby detail can cover a still-mounted list without adding a usable
// history entry. Bind an actual close control to that single card only.
// Page context, no imports, storage, typed query, title or URL in the result.
export function findSabyDetailClose({detail,stamp}){
  if(location.href!==detail||performance.timeOrigin!==stamp)return null;
  const visible=e=>{
    const css=getComputedStyle(e),box=e.getBoundingClientRect();
    return e.isConnected&&box.width>0&&box.height>0&&css.display!=="none"&&
      css.visibility==="visible"&&css.opacity!=="0";
  };
  const all=s=>[...document.querySelectorAll(s)].filter(visible);
  const scope='[data-qa="contractorCard-dialog-Stack"]';
  const cards=all(scope);
  if(cards.length!==1||document.querySelectorAll('[data-qa="contractorMain-listBrowser__list"]').length!==1)return null;
  const dialogs='[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],'+
    '[data-qa="ContractorCard-SaveToFile__saveButton"],[data-qa="longOperations_history__popup"],'+
    '[data-qa="longOperations_notifier__popup"],[data-name="controls-FilterPanelPopup"],'+
    '[templateforlog="ContractorCard/_toolbarActions/Actions/AdditionalAction/Menu"]';
  if(all(dialogs).length)return null;
  const buttons=all('[data-qa="controls-stack-Button__close"]');
  if(buttons.length!==1)return null;
  const x=buttons[0],card=cards[0];
  if(x.getAttribute("title")!=="Закрыть"||x.getAttribute("sbisname")!=="floatAreaCloseButton"||
    x.closest('[inert],[aria-disabled="true"],button[type="submit"],a,form'))return null;
  const stack=card.closest(".controls-StackTemplate");
  if(!card.contains(x)&&(!stack||x.closest(".controls-StackTemplate")!==stack))return null;
  if(x.closest(".controls-StackTemplate")!==stack||x.closest('[role="dialog"]')!==card.closest('[role="dialog"]'))return null;
  const b=x.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
  return hit&&x.contains(hit)?x:null;
}

export async function returnToSabyList(page,prior,timeoutMs){
  if(!Number.isFinite(prior.stamp)||prior.stamp<=0||typeof page.evaluateHandle!=="function"||
    typeof page.waitForURL!=="function"||page.url()!==prior.detail)return "unavailable";
  let handle,attempted=false;
  try{
    handle=await page.evaluateHandle(findSabyDetailClose,{detail:prior.detail,stamp:prior.stamp});
    const close=handle.asElement();
    if(!close||page.url()!==prior.detail)return "unavailable";
    // Never re-resolve by index across an SPA remount and never click twice.
    attempted=true;
    await close.click({timeout:Math.min(900,timeoutMs)});
    if(page.url()!==prior.listing)
      await page.waitForURL(prior.listing,{waitUntil:"commit",timeout:Math.min(1600,timeoutMs)});
    if(page.url()===prior.listing&&await page.evaluate(()=>performance.timeOrigin)===prior.stamp&&
      page.url()===prior.listing)return "mounted";
    return "miss";
  }catch{return attempted?"miss":"unavailable";}
  finally{if(handle)await handle.dispose().catch(()=>{});}
}

// Saby's ordinary authenticated Companies link was observed on a card
// where the list was absent. The exact first-party destination and one
// current detail are mandatory. Never derive a URL from a row or use a
// generic text click. This is only navigation, never an ownership proof.
export function findSabyCompaniesLink({detail,listing,stamp}){
  if(location.href!==detail||performance.timeOrigin!==stamp||
     listing!=="https://profile.saby.ru/page/company-list-prof")return null;
  const visible=e=>{
    const css=getComputedStyle(e),r=e.getBoundingClientRect();
    return e.isConnected&&r.width>0&&r.height>0&&css.display!=="none"&&
      css.visibility==="visible"&&css.pointerEvents!=="none"&&css.opacity!=="0";
  };
  const all=s=>[...document.querySelectorAll(s)].filter(visible);
  if(all('[data-qa="contractorCard-dialog-Stack"]').length!==1||
     document.querySelectorAll('[data-qa="contractorMain-listBrowser__list"]').length!==0)return null;
  if(all('[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],'+
    '[data-qa="ContractorCard-SaveToFile__saveButton"],[data-qa="longOperations_history__popup"],'+
    '[data-qa="longOperations_notifier__popup"],[data-name="controls-FilterPanelPopup"],'+
    '[templateforlog="ContractorCard/_toolbarActions/Actions/AdditionalAction/Menu"],'+
    'input[type="password"],input[autocomplete="one-time-code"]').length)return null;
  const links=all('a[data-name="company-list-prof"][data-qa="Компании"]');
  if(links.length!==1)return null;
  const a=links[0];
  if(a.href!==listing||a.getAttribute("href")!=="/page/company-list-prof"||
     !a.matches(".NavigationPanels-Accordion__item.NavigationPanels-Accordion__item_level-1.NavigationPanels-Accordion__prevent-default")||
     a.closest('[inert],[aria-disabled="true"],form,[role="dialog"],[data-qa="contractorCard-dialog-Stack"]')||
     a.hasAttribute("download")||a.hasAttribute("target")||a.hasAttribute("ping"))return null;
  const titles=[...a.querySelectorAll('[data-qa="NavigationPanels-Accordion__title"]')].filter(visible);
  if(titles.length!==1||titles[0].innerText.trim()!=="Компании")return null;
  const b=a.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
  return hit&&a.contains(hit)?a:null;
}

export async function returnViaCompanies(page,{detail,listing,stamp},timeoutMs){
  if(!Number.isFinite(stamp)||stamp<=0||typeof page.evaluateHandle!=="function"||
    typeof page.waitForURL!=="function"||page.url()!==detail)return "unavailable";
  let handle,attempted=false;
  try{
    handle=await page.evaluateHandle(findSabyCompaniesLink,{detail,listing,stamp});
    const link=handle.asElement();
    if(!link||page.url()!==detail)return "unavailable";
    attempted=true;
    await link.click({timeout:Math.min(1200,timeoutMs)});
    if(page.url()!==listing)
      await page.waitForURL(listing,{waitUntil:"commit",timeout:Math.min(2300,timeoutMs)});
    if(page.url()!==listing)return "miss";
    const current=await page.evaluate(()=>performance.timeOrigin);
    if(page.url()!==listing)return "miss";
    return current===stamp?"mounted":"new_document";
  }catch{return attempted?"miss":"unavailable";}
  finally{if(handle)await handle.dispose().catch(()=>{});}
}
