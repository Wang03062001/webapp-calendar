import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyData,normalizeData,monthSummary,dayTotal} from '../src/model.js';
import {addReceipt,receivableRemaining,normalizeReceivables,linkedLoan,updateLoan,cancelLoan} from '../src/receipt-model.js';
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

function linkedFixture(){
 const data=fixture();
 data.days['2026-02-10']={note:'Keep note',items:[
  {id:'lunch',title:'Ăn trưa',amount:20,status:'paid',paymentMethod:'cash',category:'Ăn uống'},
  {id:'loan',title:'Cho A vay',amount:300,status:'paid',paymentMethod:'cash',category:'Cho vay',loanReceivableId:'r1'},
 ]};
 return normalizeData(data);
}

test('canceling a linked loan removes both sides once and returns the money to its source',()=>{
 const data=linkedFixture();
 assert.equal(linkedLoan(data,'r1').date,'2026-02-10');
 assert.equal(accountBalances(data,'2026-02-10').cash,180);
 cancelLoan(data,'r1');
 const saved=normalizeData(data);
 assert.deepEqual(saved.receivables,[]);
 assert.deepEqual(saved.days['2026-02-10'].items.map(i=>i.id),['lunch']);
 assert.equal(saved.days['2026-02-10'].note,'Keep note');
 assert.equal(accountBalances(saved,'2026-02-10').cash,480);
});

test('canceling a receivable without a linked expense leaves every expense alone',()=>{
 const data=linkedFixture();data.receivables.push({id:'old',title:'Nợ cũ',amount:50});
 assert.equal(linkedLoan(data,'old'),null);
 const days=structuredClone(data.days);cancelLoan(data,'old');
 assert.deepEqual(data.days,days);assert.deepEqual(data.receivables.map(r=>r.id),['r1']);
});

test('a loan with repayment history cannot be canceled and stays unchanged',()=>{
 const data=linkedFixture();
 addReceipt(data,{id:'p1',date:'2026-02-12',type:'repayment',source:'cash',amount:100,note:'',receivableId:'r1'});
 const before=structuredClone(data);
 assert.throws(()=>cancelLoan(data,'r1'),/lịch sử thu hồi/);assert.deepEqual(data,before);
});

test('correcting a linked loan changes the expense and the receivable together',()=>{
 const data=linkedFixture();
 updateLoan(data,'r1',{title:'Cho B vay',amount:'30'});
 const saved=normalizeData(data),loan=saved.days['2026-02-10'].items[1];
 assert.deepEqual(saved.receivables,[{id:'r1',title:'Cho B vay',amount:30}]);
 assert.equal(loan.amount,30);assert.equal(loan.title,'Cho B vay');assert.equal(loan.loanReceivableId,'r1');
 assert.equal(accountBalances(saved,'2026-02-10').cash,450);
});

test('a loan cannot be corrected below the amount already repaid or to an invalid amount',()=>{
 const data=linkedFixture();
 addReceipt(data,{id:'p1',date:'2026-02-12',type:'repayment',source:'cash',amount:100,note:'',receivableId:'r1'});
 const before=structuredClone(data);
 assert.throws(()=>updateLoan(data,'r1',{title:'Cho A vay',amount:99}),/vượt nợ gốc/);
 assert.throws(()=>updateLoan(data,'r1',{title:'Cho A vay',amount:0}),/không hợp lệ/);
 assert.throws(()=>updateLoan(data,'missing',{title:'X',amount:1}),/Không tìm thấy khoản phải thu/);
 assert.deepEqual(data,before);
});
