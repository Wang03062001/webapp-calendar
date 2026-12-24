import {previousDate} from './finance-date.js';
import {isTrackingCardPayment} from './credit-types.js';
import {cardPayments} from './card-ledger.js';
import {sumMoney,addMoney,subtractMoney,moneyUnits,unitsMoney,runningUnits} from './money.js';
import {validateFunds,reservedBySource,fundBalance,fundTimeline} from './safety-model.js';
import {separateWallets,activeWalletTransfers,walletUnderlying} from './wallet-model.js';
import { financeView } from './credit-access.js';
import { cardMoney, cardDate, roundCard, statementNumbers, validMonth } from './card-model.js';
export const accountSource = item => item.paymentMethod === 'card' ? 'card' : item.paymentMethod === 'bank' ? 'bank' : item.paymentMethod==='savings'?'savings':'cash';
export const isInternalMovement = item => ['withdraw','deposit','save'].includes(item.movement);
export const movementSources=item=>item.movement==='save'?{from:'bank',to:'savings'}:item.movement==='withdraw'?{from:'bank',to:'cash'}:{from:'cash',to:'bank'};
export const movementTitle=movement=>({withdraw:'Rút tiền mặt',deposit:'Nạp tiền vào ngân hàng',save:'Chuyển vào tiết kiệm'})[movement];
export const monthEnd = month => { if(!validMonth(month))throw Error('Tháng không hợp lệ.'); const [year,m]=month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(year,m,0)).getUTCDate()).padStart(2,'0')}`; };
const walletMarker=row=>{if(row.walletMode!==undefined&&row.walletMode!==true)throw Error('Mốc ví không hợp lệ.');return row.walletMode?{walletMode:true}:{};};
const signedMoney=value=>{const n=Number(value);if(!Number.isFinite(n)||roundCard(n)!==n)throw Error('Số tiền đối chiếu không hợp lệ.');return n;};
export const moneyKind = item => item.cardPaymentMonth||isTrackingCardPayment(item) ? 'payment' : accountSource(item);
export const isCardPayment = item => Boolean(item.cardPaymentMonth);
// A source-opening correction never changes the original credit baseline.
// The last confirmed entry is active; earlier entries remain an audit trail.
export function sourceOpening(accounts) {
  if(!accounts)return null;
  const latest=accounts.openingHistory?.at(-1);
  return {date:latest?.date||accounts.openedOn,timing:latest?.timing||'start',...(latest?.walletMode?{walletMode:true}:{}),bank:latest?.bank??accounts.bank,cash:latest?.cash??accounts.cash,
    ...(accounts.savings!==undefined?{savings:latest?.savings??accounts.savings,savingsDate:latest?.savings!==undefined?latest.date:accounts.savingsOpenedOn||accounts.openedOn,savingsTiming:latest?.savings!==undefined?latest.timing:'start',...(latest?.savings!==undefined&&latest.walletMode?{savingsWalletMode:true}:{})}:{})};
}
export function normalizeAccounts(raw) {
  if (!raw || !cardDate(raw.openedOn) || !Array.isArray(raw.transfers)) throw new Error('Sổ nguồn tiền không hợp lệ.');
  const result = { openedOn:raw.openedOn, bank:cardMoney(raw.bank), cash:cardMoney(raw.cash), creditDebt:cardMoney(raw.creditDebt), creditLimit:raw.creditLimit == null ? null : cardMoney(raw.creditLimit), transfers:[] };
  if(raw.savings!==undefined){result.savings=cardMoney(raw.savings);if(raw.savingsOpenedOn!==undefined){if(!cardDate(raw.savingsOpenedOn))throw Error('Ngày tiết kiệm không hợp lệ.');result.savingsOpenedOn=raw.savingsOpenedOn;}}
  if(raw.openingHistory!==undefined){
    if(!Array.isArray(raw.openingHistory))throw Error('Lịch sử số dư đầu kỳ không hợp lệ.');
    result.openingHistory=[];
    for(const row of raw.openingHistory){
      if(!row||!String(row.id||'').trim()||result.openingHistory.some(r=>r.id===String(row.id))||!cardDate(row.date)||!cardDate(row.confirmedOn)||row.date>row.confirmedOn||!['start','end'].includes(row.timing)||row.timing==='end'&&row.date!==monthEnd(row.date.slice(0,7)))throw Error('Mốc số dư đầu kỳ không hợp lệ.');
      if(row.savings!==undefined&&result.savings===undefined)throw Error('Chưa thiết lập nguồn tiết kiệm.');
      result.openingHistory.push({id:String(row.id),date:row.date,timing:row.timing,...walletMarker(row),bank:cardMoney(row.bank),cash:cardMoney(row.cash),...(row.savings!==undefined?{savings:cardMoney(row.savings)}:{}),confirmedOn:row.confirmedOn,note:String(row.note||'').slice(0,20000)});
    }
  }
  if(result.savingsOpenedOn&&result.openingHistory?.at(-1)?.savings===undefined&&result.savingsOpenedOn<sourceOpening(result).date)throw Error('Ngày tiết kiệm không hợp lệ.');
  for(const item of raw.transfers) {
    if(!item || !String(item.id||'').trim() || result.transfers.some(t=>t.id===String(item.id)) || !cardDate(item.date) || !['bank','cash','savings'].includes(item.from) || !['bank','cash','savings'].includes(item.to) || item.from===item.to || cardMoney(item.amount)<=0) throw new Error('Chuyển tiền không hợp lệ.');
    result.transfers.push({id:String(item.id),date:item.date,from:item.from,to:item.to,amount:cardMoney(item.amount)});
  }
  if(raw.reconciliations!==undefined){
    if(!Array.isArray(raw.reconciliations))throw Error('Lịch sử đối chiếu không hợp lệ.');
    result.reconciliations=[];
    for(const row of raw.reconciliations){
      if(!row||!String(row.id||'').trim()||result.reconciliations.some(r=>r.id===String(row.id))||!cardDate(row.date)||(row.kind!=='manual'&&row.date!==monthEnd(row.date.slice(0,7)))||row.date<sourceOpening(result).date)throw Error('Đối chiếu cuối tháng không hợp lệ.');
      const r={id:String(row.id),date:row.date,...walletMarker(row),bank:cardMoney(row.bank),cash:cardMoney(row.cash),expectedBank:signedMoney(row.expectedBank),expectedCash:signedMoney(row.expectedCash),deltaBank:signedMoney(row.deltaBank),deltaCash:signedMoney(row.deltaCash),note:String(row.note||'').slice(0,20000)};
      if(r.deltaBank!==subtractMoney(r.bank,r.expectedBank)||r.deltaCash!==subtractMoney(r.cash,r.expectedCash))throw Error('Chênh lệch đối chiếu không khớp.');
      if(row.savings!==undefined){r.savings=cardMoney(row.savings);r.expectedSavings=signedMoney(row.expectedSavings);r.deltaSavings=signedMoney(row.deltaSavings);if(r.deltaSavings!==subtractMoney(r.savings,r.expectedSavings))throw Error('Chênh lệch tiết kiệm không khớp.');}
      if(row.kind!==undefined){if(row.kind!=='manual'||!cardDate(row.confirmedOn)||row.date>row.confirmedOn||row.date===monthEnd(row.date.slice(0,7)))throw Error('Cập nhật số dư không hợp lệ.');r.kind='manual';r.confirmedOn=row.confirmedOn;}
      result.reconciliations.push(r);
    }
  }
  for(const month of new Set([...(result.reconciliations||[]).filter(r=>r.kind==='manual'),...(result.openingHistory||[])].map(r=>r.confirmedOn.slice(0,7))))if(balanceUpdateCount(result,month)>3)throw Error('Đã dùng hết 3 lượt cập nhật số dư trong tháng.');
  return result;
}
export function moneyOut(data,prefix){
 const direct=Object.entries(data.days).filter(([date])=>date.startsWith(prefix)).flatMap(([,entry])=>entry.items).filter(i=>!['planned','cancelled','draft'].includes(i.status)&&accountSource(i)!=='card'&&!isCardPayment(i)&&!isInternalMovement(i));
 return sumMoney([...direct.map(i=>i.amount),...cardPayments(data).filter(p=>p.date.startsWith(prefix)).map(p=>p.amount)]);
}
// Every dated change of a money source or of the legacy card debt, listed once.
// Both the single-date balance and the many-date timeline are built from it.
function sourceChanges(data,a,through='9999-12-31'){
  const rows=[],change=(source,date,amount,sign=1)=>rows.push({source,date,units:moneyUnits(amount)*BigInt(sign)});
  const requireSavings=()=>{if(a.savings===undefined)throw Error('Chưa thiết lập nguồn tiết kiệm.');};
  const cardDebt=(date,amount,sign)=>{if(date>=a.openedOn)change('creditDebt',date,amount,sign);};
  const move=(from,to,date,amount)=>{if(from==='savings'||to==='savings')requireSavings();change(from,date,amount,-1);change(to,date,amount);};
  for(const [month,income] of Object.entries(data.incomes))if(income.status!=='planned'){
    const date=income.receivedOn||`${month}-15`,source=income.account==='cash'?'cash':income.account==='savings'?'savings':'bank';
    change(source,date,income.salary||0);change(source,date,income.bonus||0);
  }
  for(const [date,entry] of Object.entries(data.days))if(date<=through)for(const item of entry.items) {
    if(['planned','cancelled','draft'].includes(item.status)||isCardPayment(item))continue;
    if(isInternalMovement(item)){const {from,to}=movementSources(item);move(from,to,date,item.amount);continue;}
    const source=accountSource(item);
    if(source!=='card')change(source,date,item.amount,-1);else if(!item.creditTracking)cardDebt(date,item.amount);
  }
  for(const payment of cardPayments(data)){change(payment.source,payment.date,payment.amount,-1);cardDebt(payment.date,payment.amount,-1);}
  for(const r of data.cards?.adjustments||[])if(!r.voided){if(r.type==='bank-refund')change(r.source,r.date,r.amount);else cardDebt(r.date,r.amount,-1);}
  for(const item of a.transfers)move(item.from,item.to,item.date,item.amount);
  if(separateWallets(data))for(const t of activeWalletTransfers(data)){const from=walletUnderlying(data,t.from),to=walletUnderlying(data,t.to);if(from!==to)move(from,to,t.date,t.amount);}
  for(const r of data.receipts||[]){
    if(r.type==='savings-withdrawal'){
      requireSavings();if(!['bank','cash'].includes(r.source))throw Error('Rút tiết kiệm chỉ nhận vào ngân hàng hoặc tiền mặt.');
      change('savings',r.date,r.amount,-1);
    }
    change(r.source,r.date,r.amount);
  }
  return rows;
}
// The observed balance a source starts from at a date, and which later changes
// count on top of it: an opening "start" includes its own day, "end" and month
// closings do not.
function sourceBaselines(data,a,opening,through,{ignoreReconciliationOn,reservedAt}={}) {
  const net=(value,source,date,timing,marked)=>moneyUnits(value)+(marked&&separateWallets(data)?reservedAt(timing==='start'?previousDate(date):date)[source]:0n);
  const latest=rows=>rows.filter(r=>r.date<=through&&r.date!==ignoreReconciliationOn).reduce((last,r)=>!last||r.date>=last.date?r:last,null);
  const from=(source,start,timing,marked,closing)=>({units:closing?net(closing[source],source,closing.date,'end',closing.walletMode):net(opening[source],source,start,timing,marked),start,startIncluded:timing!=='end',closed:closing?.date||''});
  const rows=a.reconciliations||[],closing=latest(rows),result={};
  for(const source of ['bank','cash'])result[source]=from(source,opening.date,opening.timing,opening.walletMode,closing);
  if(a.savings!==undefined&&through>=opening.savingsDate)result.savings=from('savings',opening.savingsDate,opening.savingsTiming,opening.savingsWalletMode,latest(rows.filter(r=>r.savings!==undefined)));
  return result;
}
const countsAfter=(base,date)=>(base.startIncluded?date>=base.start:date>base.start)&&date>base.closed;
export function accountBalances(data, through, {ignoreReconciliationOn,raw=false} = {}) {
  if(!data.accounts)return null;
  if(!cardDate(through))throw new Error('Ngày không hợp lệ.');
  const a=normalizeAccounts(data.accounts), opening=sourceOpening(a);if(through<opening.date)return null;
  const reservedAt=date=>Object.fromEntries(Object.entries(reservedBySource(data,date)).map(([source,value])=>[source,moneyUnits(value)]));
  const bases=sourceBaselines(data,a,opening,through,{ignoreReconciliationOn,reservedAt}),units={bank:bases.bank.units,cash:bases.cash.units,savings:bases.savings?.units??0n,creditDebt:moneyUnits(a.creditDebt)};
  for(const row of sourceChanges(data,a,through))if(row.date<=through&&(row.source==='creditDebt'||bases[row.source]&&countsAfter(bases[row.source],row.date)))units[row.source]+=row.units;
  const balances={bank:unitsMoney(units.bank),cash:unitsMoney(units.cash),creditDebt:through<a.openedOn?null:unitsMoney(units.creditDebt),available:null};
  if(a.savings!==undefined)balances.savings=unitsMoney(units.savings);
  if(a.creditLimit!==null && balances.creditDebt!==null && balances.creditDebt>=0)balances.available=subtractMoney(a.creditLimit,balances.creditDebt);
  if(separateWallets(data)&&!raw){
    const reserved=reservedBySource(data,through);balances.funds=Object.fromEntries((data.safety?.funds||[]).map(f=>[f.id,fundBalance(data,f.id,through)]));
    for(const source of ['bank','cash','savings'])if(balances[source]!==undefined)balances[source]=subtractMoney(balances[source],reserved[source]);
    balances.walletTotal=sumMoney([balances.bank,balances.cash,balances.savings||0,...Object.values(balances.funds)]);
  }
  return balances;
}
// Source balances for many dates from one pass over the book, in integer units.
// raw matches accountBalances(…,{raw:true}); net leaves out separate fund wallets.
export function balanceTimeline(data,fundsAt=fundTimeline(data)) {
  if(!data.accounts)return ()=>null;
  const a=normalizeAccounts(data.accounts),opening=sourceOpening(a),changes=sourceChanges(data,a),reservedAt=date=>fundsAt(date).reserved;
  const totals=Object.fromEntries(['bank','cash','savings'].map(source=>[source,runningUnits(changes.filter(row=>row.source===source))]));
  return date=>{
    if(date<opening.date)return null;
    const bases=sourceBaselines(data,a,opening,date,{reservedAt}),{funds,reserved}=fundsAt(date),raw={},net={};
    for(const source of a.savings===undefined?['bank','cash']:['bank','cash','savings']){
      const base=bases[source],total=totals[source];
      if(!base)raw[source]=0n;
      else{const skipped=base.closed>=base.start?total.through(base.closed):base.startIncluded?total.before(base.start):total.through(base.start);raw[source]=base.units+total.through(date)-skipped;}
      net[source]=separateWallets(data)?raw[source]-reserved[source]:raw[source];
    }
    return {raw,net,reserved,funds};
  };
}

export function transferRows(data,prefix='') {
  return (data.accounts?.transfers||[]).filter(t=>t.date.startsWith(prefix)).map(t=>({id:`legacy-transfer-${t.id}`,legacyTransferId:t.id,transferTo:t.to,date:t.date,title:t.from==='bank'&&t.to==='cash'?'Rút tiền mặt':t.from==='cash'&&t.to==='bank'?'Nạp tiền vào ngân hàng':`Tiết kiệm: ${t.from} → ${t.to}`,category:'Chuyển tiền nội bộ',movement:t.from==='bank'?'withdraw':'deposit',paymentMethod:t.from,status:'paid',amount:t.amount}));
}
export const balanceUpdateCount=(accounts,month)=>(accounts?.reconciliations||[]).filter(r=>r.kind==='manual'&&r.confirmedOn.startsWith(month+'-')).length+(accounts?.openingHistory||[]).filter(r=>r.confirmedOn.startsWith(month+'-')).length;
export function setSourceOpening(data,entry,{today}={}) {
  if(!data.accounts)throw Error('Cần thiết lập nguồn tiền trước.');
  if(!cardDate(today)||entry.confirmedOn!==today||entry.date>today)throw Error('Không thể thiết lập số dư cho ngày tương lai.');
  if(balanceUpdateCount(data.accounts,today.slice(0,7))>=3)throw Error('Đã dùng hết 3 lượt cập nhật số dư trong tháng.');
  if((data.accounts.reconciliations||[]).some(r=>r.date<entry.date))throw Error('Mốc mới phải ở trước hoặc cùng ngày đối chiếu đầu tiên để giữ lịch sử.');
  if(separateWallets(data))entry={...entry,walletMode:true};
  const next=normalizeAccounts({...data.accounts,openingHistory:[...(data.accounts.openingHistory||[]),entry]});
  const candidate={...data,accounts:next};validateSavingsLedger(candidate);validateFunds(candidate);
  data.accounts=next;
  return next.openingHistory.at(-1);
}

export function reconcileMonth(data,date,actual,{id,currency='JPY',today,manual=false,creditAllowed=true}={}) {
  if(!cardDate(date)||(!manual&&date!==monthEnd(date.slice(0,7)))||(manual&&(!cardDate(today)||date===monthEnd(date.slice(0,7))))||(today&&date>today))throw Error('Chỉ đối chiếu khi đã đến ngày cuối tháng.');
  if(manual&&balanceUpdateCount(data.accounts,today.slice(0,7))>=3)throw Error('Đã dùng hết 3 lượt cập nhật số dư trong tháng.');
  if(!id||(data.accounts?.reconciliations||[]).some(r=>r.id===id))throw Error('Đối chiếu đã tồn tại.');
  const expected=accountBalances(financeView(data,creditAllowed),date,{ignoreReconciliationOn:date});if(!expected)throw Error('Cần thiết lập số dư đầu ngày trước khi đối chiếu.');
  const row={id,date,...(separateWallets(data)?{walletMode:true}:{}),bank:cardMoney(actual.bank),cash:cardMoney(actual.cash),expectedBank:expected.bank,expectedCash:expected.cash};
  if(manual){row.kind='manual';row.confirmedOn=today;}
  if(actual.savings!==undefined){if(expected.savings===undefined)throw Error('Chưa thiết lập nguồn tiết kiệm.');row.savings=cardMoney(actual.savings);row.expectedSavings=expected.savings;row.deltaSavings=subtractMoney(row.savings,row.expectedSavings);}
  row.deltaBank=subtractMoney(row.bank,row.expectedBank);row.deltaCash=subtractMoney(row.cash,row.expectedCash);
  const fmt=n=>new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(n);
  row.note=`[Đối chiếu ${date} · ${currency}] Ngân hàng: sổ ${fmt(row.expectedBank)}, thực tế ${fmt(row.bank)}, chênh lệch ${fmt(row.deltaBank)}. Tiền mặt: sổ ${fmt(row.expectedCash)}, thực tế ${fmt(row.cash)}, chênh lệch ${fmt(row.deltaCash)}. Tổng chênh lệch ${fmt(addMoney(row.deltaBank,row.deltaCash))}. Số dư thực tế được dùng từ cuối ngày đối chiếu.`;
  const note=[data.days[date]?.note,row.note].filter(Boolean).join('\n');if(note.length>20000)throw Error('Ghi chú ngày đã đầy. Hãy rút ngắn ghi chú trước khi xác nhận.');
  const accounts=normalizeAccounts({...data.accounts,reconciliations:[...(data.accounts.reconciliations||[]),row]});
  data.accounts=accounts;const entry=data.days[date] ||= {note:'',items:[]};entry.note=note;
  return row;
}

export function validateSavingsLedger(data){
 const a=data.accounts,dates=[];
 const deposits=Object.entries(data.days).filter(([,entry])=>entry.items.some(i=>i.movement==='save'&&!['planned','cancelled','draft'].includes(i.status))).map(([date])=>date);
 dates.push(...deposits);
 for(const [date,entry] of Object.entries(data.days))if(entry.items.some(i=>i.paymentMethod==='savings'&&!['planned','cancelled','draft'].includes(i.status)))dates.push(date);
 for(const [month,i] of Object.entries(data.incomes))if(i.account==='savings'&&(i.salary||i.bonus))dates.push(i.receivedOn||`${month}-15`);
 for(const r of data.receipts||[])if(r.source==='savings'||r.type==='savings-withdrawal')dates.push(r.date);
 for(const t of a?.transfers||[])if(t.from==='savings'||t.to==='savings')dates.push(t.date);
 if(separateWallets(data))for(const t of activeWalletTransfers(data))if(walletUnderlying(data,t.from)==='savings'||walletUnderlying(data,t.to)==='savings')dates.push(t.date);
 for(const p of cardPayments(data))if(p.source==='savings')dates.push(p.date);
 for(const r of data.cards?.adjustments||[])if(!r.voided&&r.type==='bank-refund'&&r.source==='savings')dates.push(r.date);
 if(dates.length&&a?.savings===undefined)throw Error('Chưa thiết lập nguồn tiết kiệm.');
 if(a?.savings===undefined)return;
 const start=sourceOpening(a).savingsDate;
 if(dates.some(d=>d<(separateWallets(data)?[start,a.savingsOpenedOn||a.openedOn].sort()[0]:start)))throw Error('Giao dịch tiết kiệm có trước ngày bắt đầu nguồn tiền.');
 dates.push(start,...(a.reconciliations||[]).map(r=>r.date));
 const balancesAt=balanceTimeline(data);
 for(const date of new Set(dates))if((balancesAt(date)?.net.savings??0n)<0n)throw Error('Số dư tiết kiệm không đủ cho giao dịch.');
 if(deposits.length){
  const first=deposits.slice().sort()[0];
  const bankDates=new Set([...dates,...Object.keys(data.days),...Object.entries(data.incomes).map(([m,i])=>i.receivedOn||m+'-15'),...(data.receipts||[]).map(r=>r.date),...(a.transfers||[]).map(t=>t.date),...cardPayments(data).map(p=>p.date),...(data.cards?.adjustments||[]).filter(r=>!r.voided).map(r=>r.date)]);
  for(const date of bankDates)if(date>=first&&(balancesAt(date)?.net.bank??0n)<0n)throw Error('Số dư ngân hàng không đủ để chuyển vào tiết kiệm.');
 }
}
