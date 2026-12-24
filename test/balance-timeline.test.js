import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeData} from '../src/model.js';
import {newRegionalBook} from '../src/region-model.js';
import {accountBalances,balanceTimeline,monthEnd} from '../src/account-model.js';
import {fundBalance,reservedBySource} from '../src/safety-model.js';
import {unitsMoney} from '../src/money.js';

// Deterministic pseudo-random ledgers, so a failure can be replayed by seed.
const random=seed=>()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
const date=n=>new Date(Date.UTC(2026,0,1+n)).toISOString().slice(0,10);
function ledger(seed){
 const next=random(seed),pick=list=>list[Math.floor(next()*list.length)],amount=()=>1+Math.floor(next()*9000)/pick([1,10,1000]),wallets=seed%2===0;
 const round=n=>Math.round(n*1000)/1000,data=newRegionalBook('GB'),source=()=>pick(['bank','cash','savings']);
 data.accounts={openedOn:date(5),bank:1e7,cash:1e7,savings:1e7,...(next()<.5?{savingsOpenedOn:date(9)}:{}),creditDebt:100,creditLimit:50000,transfers:[]};
 const start=data.accounts.savingsOpenedOn?10:6;
 if(next()<.5)data.accounts.openingHistory=[{id:'o',date:date(30),timing:'end',bank:9e6,cash:9e6,...(next()<.5?{savings:9e6}:{}),...(wallets?{walletMode:true}:{}),confirmedOn:date(120),note:''}];
 const savedFrom=data.accounts.openingHistory?.[0].savings!==undefined&&!wallets?32:start;
 for(let i=0;i<6;i++){const from=source(),to=pick(['bank','cash','savings'].filter(s=>s!==from));data.accounts.transfers.push({id:'t'+i,date:date(savedFrom+Math.floor(next()*150)),from,to,amount:round(amount())});}
 if(next()<.7)data.accounts.reconciliations=['2026-03','2026-05'].map((m,i)=>({id:'r'+i,date:monthEnd(m),bank:8e6,cash:8e6,expectedBank:8e6,expectedCash:8e6,deltaBank:0,deltaCash:0,...(i?{savings:8e6,expectedSavings:8e6,deltaSavings:0}:{}),...(wallets&&i?{walletMode:true}:{}),note:''}));
 data.safety={funds:['bank','savings'].map((s,i)=>({id:'f'+i,name:'F'+i,kind:'goal',source:s,target:1000,entries:[{id:'a',date:date(savedFrom),direction:'allocate',amount:50000,note:''},{id:'b',date:date(100),direction:'release',amount:round(amount()/10),note:''}]}))};
 for(let i=0;i<60;i++){
  const key=date(savedFrom+Math.floor(next()*160)),row=data.days[key]||={note:'',items:[]},kind=next(),fund=kind<.2?pick(data.safety.funds):null;
  row.items.push({id:'i'+i,title:'x',amount:round(amount()/10),category:'Khác',status:pick(['paid','paid','paid','planned','cancelled']),paymentMethod:fund?fund.source:kind<.3?'card':source(),...(fund?{fundId:fund.id}:kind>=.3&&kind<.45?{movement:pick(['withdraw','deposit','save'])}:{})});
 }
 for(const m of ['2026-03','2026-04'])data.incomes[m]={salary:round(amount()),bonus:round(amount()),account:source(),status:pick(['received','planned'])};
 data.receipts=[0,1,2,3].map(i=>{const type=pick(['gift','savings-withdrawal']);return {id:'c'+i,date:date(savedFrom+Math.floor(next()*150)),type,source:type==='gift'?source():pick(['bank','cash']),amount:round(amount()),note:''};});
 if(wallets)data.wallets={version:1,enabled:true,transfers:[0,1,2,3].map(i=>({id:'w'+i,date:date(savedFrom+Math.floor(next()*150)),...pick([{from:'bank',to:'fund:f1'},{from:'savings',to:'fund:f0'},{from:'cash',to:'bank'},{from:'fund:f0',to:'cash'}]),amount:round(amount()/10),note:'',...(i===3?{voided:true,voidedOn:date(200)}:{})}))};
 return data;
}
test('the timeline equals the single-date balances for every day of varied ledgers',()=>{
 let valid=0,wallets=0;
 for(let seed=1;seed<=60;seed++){
  let data;try{data=normalizeData(ledger(seed));}catch{continue;}
  valid++;if(data.wallets)wallets++;
  const at=balanceTimeline(data);
  for(let n=0;n<190;n++){
   const day=date(n),raw=accountBalances(data,day,{raw:true}),net=accountBalances(data,day),row=at(day),reserved=reservedBySource(data,day);
   if(!raw){assert.equal(row,null);continue;}
   for(const source of ['bank','cash','savings']){
    assert.equal(unitsMoney(row.raw[source]),raw[source],`${seed} ${day} ${source}`);
    assert.equal(unitsMoney(row.net[source]),net[source],`${seed} ${day} net ${source}`);
    assert.equal(unitsMoney(row.reserved[source]),reserved[source],`${seed} ${day} reserved ${source}`);
   }
   for(const fund of data.safety.funds)assert.equal(unitsMoney(row.funds[fund.id]),fundBalance(data,fund.id,day));
  }
 }
 assert(valid>=30,`only ${valid} ledgers were usable`);assert(wallets>=10,`only ${wallets} wallet ledgers were usable`);
});
test('an unset savings source stays unset and dates before the opening have no balance',()=>{
 const data=newRegionalBook('JP');data.accounts={openedOn:'2026-11-01',bank:100,cash:50,creditDebt:0,creditLimit:null,transfers:[]};
 const at=balanceTimeline(normalizeData(data));assert.equal(at('2026-10-31'),null);assert.equal(at('2026-11-01').raw.savings,undefined);assert.equal(at('2026-11-01').raw.bank,100000n);
 assert.equal(balanceTimeline(newRegionalBook('JP'))('2026-11-01'),null);
});
test('checking three years of entries with funds or wallets does not grow with days times entries',()=>{
 for(const wallets of [false,true]){
  const data=newRegionalBook('JP');data.accounts={openedOn:'2024-01-01',bank:5e7,cash:1e7,savings:5e6,creditDebt:0,creditLimit:null,transfers:[]};
  data.safety={funds:['bank','savings'].map((source,i)=>({id:'f'+i,name:'F'+i,kind:'goal',source,target:1000,entries:[{id:'a',date:'2024-01-01',direction:'allocate',amount:1000,note:''}]}))};
  if(wallets)data.wallets={version:1,enabled:true,transfers:[{id:'w',date:'2024-01-02',from:'bank',to:'cash',amount:10,note:''}]};
  for(let n=0;n<1000;n++)data.days[new Date(Date.UTC(2024,0,1+n)).toISOString().slice(0,10)]={note:'',items:Array.from({length:5},(_,i)=>({id:n+'-'+i,title:'x',amount:100,status:'paid',category:'Khác',paymentMethod:i?'bank':'savings'}))};
  const started=performance.now();normalizeData(data);const took=performance.now()-started;
  assert(took<1500,`normalizing took ${Math.round(took)} ms`); // Several seconds when every date rescans the ledger.
 }
});
