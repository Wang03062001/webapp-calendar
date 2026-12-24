import {sumMoney,subtractMoney} from './money.js';
import {cardMoney,cardDate,roundCard} from './card-model.js';
import {validateSavingsLedger} from './account-model.js';
import {validateFunds} from './safety-model.js';
export const RECEIPT_TYPES={gift:'Tiền được cho',freelance:'Làm thêm',interest:'Tiền lãi',own:'Tiền của bản thân gửi về',repayment:'Thu hồi nợ gốc',borrow:'Tiền vay nhận về',refund:'Hoàn tiền thực nhận','savings-withdrawal':'Rút tiết kiệm',other:'Thu nhập khác'};
export const isIncomeReceipt=row=>!['own','repayment','borrow','refund','savings-withdrawal'].includes(row.type);
export const CASH_SOURCES=['bank','cash','savings'];
export function normalizeCashEntries(raw){
 if(!Array.isArray(raw))throw Error('Danh sách tiền vào không hợp lệ.');
 const result=[];
 for(const r of raw){
  if(!r||!String(r.id||'').trim()||result.some(x=>x.id===String(r.id))||!cardDate(r.date)||!Object.hasOwn(RECEIPT_TYPES,r.type)||!CASH_SOURCES.includes(r.source)||cardMoney(r.amount)<=0||r.type==='repayment'&&!String(r.receivableId||'').trim())throw Error('Khoản tiền vào không hợp lệ.');
  if(r.type==='savings-withdrawal'&&!['bank','cash'].includes(r.source))throw Error('Rút tiết kiệm chỉ nhận vào ngân hàng hoặc tiền mặt.');
  result.push({id:String(r.id),date:r.date,type:r.type,source:r.source,amount:cardMoney(r.amount),note:String(r.note||'').slice(0,500),...(r.type==='repayment'?{receivableId:String(r.receivableId)}:{})});
 }
 return result;
}
export const receiptTotals=(data,prefix)=>{
 const rows=(data.receipts||[]).filter(r=>r.date.startsWith(prefix));
 return {income:sumMoney(rows.filter(isIncomeReceipt).map(r=>r.amount)),nonIncome:sumMoney(rows.filter(r=>!isIncomeReceipt(r)).map(r=>r.amount))};
};
export const receivableRemaining=(data,id)=>{const loan=(data.receivables||[]).find(r=>r.id===id);return loan?subtractMoney(loan.amount,sumMoney((data.receipts||[]).filter(r=>r.type==='repayment'&&r.receivableId===id).map(r=>r.amount))):NaN;};
export function normalizeReceivables(raw,receipts){
 if(!Array.isArray(raw))throw Error('Khoản phải thu không hợp lệ.');const result=[];
 for(const r of raw){if(!r||!String(r.id||'').trim()||result.some(x=>x.id===String(r.id))||!String(r.title||'').trim()||cardMoney(r.amount)<=0)throw Error('Khoản phải thu không hợp lệ.');result.push({id:String(r.id),title:String(r.title).slice(0,500),amount:cardMoney(r.amount)});}
 for(const r of receipts.filter(r=>r.type==='repayment'))if(!result.some(x=>x.id===r.receivableId))throw Error('Không tìm thấy khoản phải thu.');
 for(const r of result)if(receivableRemaining({receivables:result,receipts},r.id)<0)throw Error('Tiền thu hồi vượt nợ gốc còn lại.');
 return result;
}
export function addReceipt(data,row){const next=normalizeCashEntries([...(data.receipts||[]),row]);normalizeReceivables(data.receivables||[],next);if(row.type==='savings-withdrawal'){const draft={...data,receipts:next};validateSavingsLedger(draft);validateFunds(draft);}data.receipts=next;if(Array.isArray(data.years)&&!data.years.includes(Number(row.date.slice(0,4))))data.years.push(Number(row.date.slice(0,4)));}
// A paid loan is one event with two sides: the outgoing expense and the
// receivable. Correct or cancel both together, never one of them alone.
export function linkedLoan(data,id){
 for(const [date,entry]of Object.entries(data.days))for(const item of entry.items)if(item.loanReceivableId===id)return {date,item};
 return null;
}
export function updateLoan(data,id,{title,amount}){
 if(!data.receivables?.some(r=>r.id===id))throw Error('Không tìm thấy khoản phải thu.');
 const receivables=normalizeReceivables(data.receivables.map(r=>r.id===id?{...r,title,amount}:r),data.receipts||[]),saved=receivables.find(r=>r.id===id),loan=linkedLoan(data,id);
 if(loan)Object.assign(loan.item,{title:saved.title,amount:saved.amount});
 data.receivables=receivables;
}
export function cancelLoan(data,id){
 if(!data.receivables?.some(r=>r.id===id))throw Error('Không tìm thấy khoản phải thu.');
 if(data.receipts?.some(r=>r.type==='repayment'&&r.receivableId===id))throw Error('Khoản phải thu đã có lịch sử thu hồi, không thể xóa.');
 const loan=linkedLoan(data,id);
 if(loan)data.days[loan.date].items=data.days[loan.date].items.filter(item=>item!==loan.item);
 data.receivables=data.receivables.filter(r=>r.id!==id);
}
