// Synthetic identities/documents only; every remote request is intercepted.
import assert from 'node:assert/strict';
import {newRegionalBook} from '../src/region-model.js';
import {normalizeData} from '../src/model.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const url=process.env.CALENDAR_URL||'http://127.0.0.1:5185',sessionKey='lich-auth:mjgxzzxmfifhoymvdaoe.supabase.co';
const book=()=>{const d=newRegionalBook('JP');d.accounts={openedOn:'2026-11-01',bank:100000,cash:50000,creditDebt:0,creditLimit:null,transfers:[]};d.bookSettings.modules.receivables=true;return d;};
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
async function open(d,{language='vi',hash='',answer=true}={}){
 const s={doc:normalizeData(d),revision:1,mode:null,saves:0,documents:0,checks:0,errors:[],dialogs:[],owners:[]};
 const context=await browser.newContext({viewport:{width:1600,height:1000}}),page=await context.newPage();page.setDefaultTimeout(10000);
 await page.clock.install({time:new Date('2026-11-05T03:00:00Z')});page.on('pageerror',e=>s.errors.push(e.message));page.on('dialog',async q=>{s.dialogs.push(q.message());if(answer)await q.accept();else await q.dismiss();});
 await page.route('https://**/*',async route=>{const req=route.request(),target=req.url(),linked=req.headers().authorization==='Bearer linked';let body;
  if(target.includes('/auth/v1/user'))body=linked?{id:'linked-user',email:'linked@example.test'}:{id:'loan-user',email:'loan@example.test'};
  else if(target.includes('/auth/v1/token'))body={access_token:'mock',refresh_token:'mock',expires_in:3600};
  else if(target.includes('calendar_is_admin'))body=false;
  else if(target.includes('calendar_profiles'))body=[{username:'loan-fixture'}];
  else if(target.includes('select=revision&')){s.checks++;body=[{revision:s.revision}];}
  else if(target.includes('calendar_documents')){s.documents++;s.owners.push(new URL(target).searchParams.get('user_id'));body=[{data:s.doc,revision:s.revision}];}
  else if(target.includes('save_calendar_document')){
   if(s.mode==='down'){await route.fulfill({status:503,json:{code:'NETWORK'}});return;}
   const p=req.postDataJSON();if(p.p_expected_revision!==s.revision){await route.fulfill({status:409,json:{code:'PT409'}});return;}
   s.doc=normalizeData(p.p_data);body={revision:++s.revision};s.saves++;if(s.mode==='lost-ack'){s.mode=null;await route.abort('connectionreset');return;}
  }else throw Error('Unexpected remote '+target);
  await route.fulfill({json:body});});
 await page.addInitScript(([key,language])=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({access_token:'mock',refresh_token:'mock',expires_at:Date.now()/1000+36000}));localStorage.setItem('calendar-display',JSON.stringify({theme:'light',language}));},[sessionKey,language]);
 await page.goto(url+'/'+hash);await page.locator('[data-current-balance=bank]').waitFor({state:'attached'});
 return {s,page,close:async()=>{assert.deepEqual(s.errors,[]);await context.close();}};
}
const items=s=>Object.values(s.doc.days).flatMap(d=>d.items),field=(page,key)=>page.locator(`.day-panel .expense-entry [data-field=${key}]`).last(),panel=page=>page.locator('.receivables-panel article'),dialog=page=>page.locator('#cash-entry-dialog'),balance=async(page,value)=>page.waitForFunction(value=>document.querySelector('[data-current-balance=bank]')?.textContent===value,value);
async function lend(page,title,amount){await page.locator('[data-action=quick-expense]').click();await field(page,'title').fill(title);await field(page,'amount').fill(String(amount));await field(page,'movement').selectOption('loan');await field(page,'status').selectOption('paid');}
const save=page=>page.locator('[data-action=save]').first().click();
try{
 {
  const {s,page,close}=await open(book());await lend(page,'Cho A vay',30000);await save(page);await panel(page).first().waitFor();assert.equal(await panel(page).count(),1);await balance(page,'70,000 JPY');
  await page.locator('[data-edit-receivable]').click();assert.match(await dialog(page).innerText(),/Sửa khoản cho vay[^]*cùng nội dung và số tiền/);await dialog(page).locator('[name=amount]').fill('3000');await dialog(page).locator('form button').click();await dialog(page).waitFor({state:'detached'});
  assert.equal(items(s)[0].amount,3000);assert.equal(s.doc.receivables[0].amount,3000);await balance(page,'97,000 JPY');
  await page.locator('[data-remove-receivable]').click();const text=await dialog(page).innerText();for(const part of ['Hủy khoản cho vay','05/11/2026','Ngân hàng','3,000 JPY'])assert(text.includes(part),part);
  s.mode='down';await dialog(page).locator('form button').click();await page.waitForFunction(()=>document.querySelector('#cash-entry-dialog [role=status]')?.textContent);assert.equal(items(s).length,1);assert.equal(await panel(page).count(),1);s.mode=null;
  await dialog(page).locator('form button').click();await dialog(page).waitFor({state:'detached'});assert.equal(items(s).length,0);assert.deepEqual(s.doc.receivables,[]);await balance(page,'100,000 JPY');await close();
  console.log('PASS a loan appears at once, is corrected on both sides, survives a failed cancel and is then removed on both sides');
 }
 {
  const {s,page,close}=await open(book());await lend(page,'Cho B vay',20000);s.mode='lost-ack';await save(page);await page.locator('#cloud-notice .cloud-warning').waitFor();assert.equal(s.revision,2);
  await save(page);await balance(page,'80,000 JPY');assert.equal(await page.locator('#cloud-notice .cloud-warning').count(),0);assert.equal(items(s).length,1);assert.equal(s.doc.receivables.length,1);assert.equal(items(s)[0].loanReceivableId,s.doc.receivables[0].id);await close();
  console.log('PASS saving a loan again after a lost acknowledgement keeps one loan and no false conflict');
 }
 {
  const d=book();d.incomes['2026-11']={salary:250000,bonus:0,status:'planned',receivedOn:'2026-11-25'};d.incomes['2026-10']={salary:1000,bonus:0,status:'received',receivedOn:'2026-11-01'};
  d.receivables=[{id:'paid-back',title:'Tiền mặt',amount:500}];d.receipts=[{id:'back',date:'2026-11-02',type:'repayment',source:'cash',amount:500,note:'',receivableId:'paid-back'}];
  const {page,close}=await open(d);const salary=page.locator('.calendar-day[data-day="25"] [data-money-kind=income]');assert.equal(await salary.innerText(),'DK 250,000');assert.match(await salary.getAttribute('title'),/Dự kiến/);await close();
  const english=await open(d,{language:'en'});await english.page.locator('.receivables-panel details summary').click();assert.equal(await english.page.locator('.receivables-panel details article span').first().innerText(),'Tiền mặt');await english.close();
  console.log('PASS a planned salary is marked as planned and a settled receivable keeps its own title');
 }
 {
  const hash='#access_token=linked&refresh_token=linked&expires_in=3600&type=signup';
  const kept=await open(book(),{hash,answer:false});await balance(kept.page,'100,000 JPY');assert.equal(kept.s.dialogs.length,1);for(const email of ['linked@example.test','loan@example.test'])assert(kept.s.dialogs[0].includes(email));assert.deepEqual([...new Set(kept.s.owners)],['eq.loan-user']);assert.equal(await kept.page.evaluate(()=>location.hash),'');assert.equal(await kept.page.evaluate(key=>JSON.parse(localStorage.getItem(key)).access_token,sessionKey),'mock');await kept.close();
  const moved=await open(book(),{hash});await balance(moved.page,'100,000 JPY');assert.deepEqual([...new Set(moved.s.owners)],['eq.linked-user']);await moved.close();
  console.log('PASS a session link names both accounts and changes nothing without consent');
 }
 {
  const {s,page,close}=await open(book());await balance(page,'100,000 JPY');const before=s.documents;
  for(let n=0;n<4;n++){const checks=s.checks;await page.clock.runFor(30000);for(let wait=0;s.checks===checks&&wait<100;wait++)await new Promise(r=>setTimeout(r,20));assert.equal(s.checks,checks+1);}
  assert.equal(s.documents,before);
  s.doc.days['2026-11-05']={note:'',items:[{id:'other-device',title:'Other device',amount:1000,status:'paid',category:'Khác',paymentMethod:'bank'}]};s.revision++;await page.clock.runFor(31000);await balance(page,'99,000 JPY');assert.equal(s.documents,before+1);await close();
  console.log('PASS idle polling reads only the revision and downloads the document after another device changed it');
 }
}finally{await browser.close();}
