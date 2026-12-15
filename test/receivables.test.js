import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyData,normalizeData,monthSummary,dayTotal} from '../src/model.js';
import {addReceipt,receivableRemaining,normalizeReceivables} from '../src/receipt-model.js';
import {accountBalances} from '../src/account-model.js';
import {cashPeriodDetails} from '../src/cash-model.js';
import {cleanupSafety} from '../src/safety-cleanup.js';

function fixture(){
 const data=emptyData();
 data.accounts={openedOn:'2026-01-01',bank:1000,cash:500,savings:200,creditDebt:0,creditLimit:null,transfers:[]};
 data.receivables=[{id:'r1',title:'Cho A vay',amount:300}];
 return data;
}

test('partial receivable repayments credit the user-selected source and are not income',()=>{
 const data=fixture();
 addReceipt(data,{id:'p1',date:'2026-02-10',type:'repayment',source:'cash',amount:100,note:'Đợt 1',receivableId:'r1'});
 addReceipt(data,{id:'p2',date:'2026-02-12',type:'repayment',source:'bank',amount:200,note:'Đợt 2',receivableId:'r1'});
 assert.equal(receivableRemaining(data,'r1'),0);
 assert.equal(accountBalances(data,'2026-02-12').cash,600);
 assert.equal(accountBalances(data,'2026-02-12').bank,1200);
 assert.equal(monthSummary(data,2026,1).otherIncome,0);
 assert.equal(monthSummary(data,2026,1).otherReceipts,300);
 assert.equal(cashPeriodDetails(data,{year:2026,month:1,asOf:'2026-02-28'}).nonIncomeIn,300);
 assert.deepEqual(normalizeData(data),data);
});

test('receivable repayment rejects over-collection without mutating the ledger',()=>{
 const data=fixture();
 addReceipt(data,{id:'p1',date:'2026-02-10',type:'repayment',source:'bank',amount:250,note:'',receivableId:'r1'});
 const before=structuredClone(data);
 assert.throws(()=>addReceipt(data,{id:'p2',date:'2026-02-11',type:'repayment',source:'cash',amount:51,note:'',receivableId:'r1'}),/vượt nợ gốc/);
 assert.deepEqual(data,before);
});

test('loan principal is excluded from ordinary spending totals but remains a cash outflow',()=>{
 const data=fixture();
 data.days['2026-02-10']={note:'',items:[{id:'loan-expense',title:'Cho A vay',amount:300,status:'paid',paymentMethod:'cash',category:'Cho vay'}]};
 assert.equal(dayTotal(data.days['2026-02-10'],'paid'),0);
 assert.equal(monthSummary(data,2026,1).expense,0);
 assert.equal(accountBalances(data,'2026-02-10').cash,200);
 assert.equal(cashPeriodDetails(data,{year:2026,month:1,asOf:'2026-02-28'}).actualCashOut,300);
});

test('receivable normalization prevents deleting a receivable with repayment history',()=>{
 const data=fixture();
 addReceipt(data,{id:'p1',date:'2026-02-10',type:'repayment',source:'bank',amount:50,note:'',receivableId:'r1'});
 assert.throws(()=>normalizeReceivables([],data.receipts),/Không tìm thấy khoản phải thu/);
});

test('linked loanReceivableId accepts paid bank/cash matching exact amount and rejects invalid links',()=>{
 for(const paymentMethod of ['bank','cash']){
  const ok=fixture();
  ok.days['2026-02-10']={note:'',items:[{id:'loan-ok',title:'Cho A vay',amount:300,status:'paid',paymentMethod,category:'Cho vay',loanReceivableId:'r1'}]};
  assert.equal(normalizeData(ok).days['2026-02-10'].items[0].loanReceivableId,'r1');
 }

 const planned=fixture();
 planned.days['2026-02-10']={note:'',items:[{id:'loan-planned',title:'Cho A vay',amount:300,status:'planned',paymentMethod:'bank',category:'Cho vay',loanReceivableId:'r1'}]};
 assert.throws(()=>normalizeData(planned),/đã chi/);

 const card=fixture();
 card.days['2026-02-10']={note:'',items:[{id:'loan-card',title:'Cho A vay',amount:300,status:'paid',paymentMethod:'card',category:'Cho vay',loanReceivableId:'r1'}]};
 assert.throws(()=>normalizeData(card),/thẻ tín dụng/);

 const mismatch=fixture();
 mismatch.days['2026-02-10']={note:'',items:[{id:'loan-mismatch',title:'Cho A vay',amount:299.999,status:'paid',paymentMethod:'cash',category:'Cho vay',loanReceivableId:'r1'}]};
 assert.throws(()=>normalizeData(mismatch),/không khớp/);
});

test('cleanupSafety rejects deleting a planned row with loanReceivableId',()=>{
 const data=fixture();
 data.days['2026-02-10']={note:'',items:[{id:'loan-planned',title:'Cho A vay',amount:300,status:'planned',paymentMethod:'bank',category:'Cho vay',loanReceivableId:'r1'}]};
 assert.throws(()=>cleanupSafety(data,{action:'planned',id:JSON.stringify(['2026-02-10','loan-planned']),date:'2026-02-10'}),/Chỉ xóa khoản dự kiến thông thường chưa chi/);
});
