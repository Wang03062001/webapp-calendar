import {COUNTRIES,MODULES,REGIONS,availableRegions,regionLabel,countryOf,moduleEnabled,configureBook} from './region-model.js';
import {RECEIPT_TYPES,receiptTotals,addReceipt,receivableRemaining,normalizeReceivables,linkedLoan,updateLoan,cancelLoan} from './receipt-model.js';
import {formatAmount} from './model.js';
import {currencyLabel} from './preferences.js';
import {accountBalances} from './account-model.js';
import {financeView} from './credit-access.js';
import {subtractMoney} from './money.js';
import {walletName,walletSource} from './wallet-model.js';
import {tokyoToday} from './finance-date.js';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=x=>`${formatAmount(x)} ${currencyLabel()}`;
export function regionBar(data,region,document){
 const regions=availableRegions(document);
 return `<section class="region-bar card" aria-label="Khu vực tài chính"><div class="region-tabs">${regions.map(key=>`<button data-region="${key}" aria-pressed="${region===key}">${esc(regionLabel(document,key))}</button>`).join('')}</div><button class="button secondary" data-action="region-settings">Chọn quốc gia & chức năng</button><button class="button secondary" data-action="manage-regions">Quản lý khu vực</button>${regions.length>1?'<button class="text-button danger" data-action="remove-region">Xóa khu vực khỏi danh sách</button>':''}<p>${regions.length===1?'Đang sử dụng một khu vực. Có thể bật lại khu vực khác trong Quản lý khu vực.':'Mỗi khu vực có số dư riêng. Nhập tiền gửi và thực nhận thủ công; không quy đổi tỷ giá.'}</p></section>`;
}
export function showRegionManager(context,removeRegion){
 if(!context.canEdit())return;
 const original=context.getDocument(),snapshot=JSON.stringify(original),actor=context.getUserId(),regions=availableRegions(original);
 const d=modal('region-manager-dialog','Quản lý khu vực',`<p>Xóa khỏi danh sách chỉ ẩn khu vực khỏi phần sử dụng. Mọi số dư, giao dịch, bản nháp và lịch sử vẫn được giữ; có thể bật lại tại đây. Báo cáo Excel và sao lưu JSON vẫn bao gồm dữ liệu được phép xem của cả hai khu vực.</p><div class="region-manager-list">${REGIONS.map(key=>`<article><strong>${esc(regionLabel(original,key))}</strong><span>${regions.includes(key)?'Đang sử dụng':'Đã xóa khỏi danh sách'}</span><button type="button" class="button secondary" data-region-toggle="${key}" ${regions.includes(key)&&regions.length===1?'disabled':''}>${regions.includes(key)?'Xóa khỏi danh sách':'Bật lại khu vực'}</button></article>`).join('')}</div><p>Cần giữ ít nhất một khu vực đang sử dụng.</p><form hidden><p data-region-confirm></p><button class="account-submit">Xác nhận xóa khỏi danh sách</button><button type="button" class="button secondary" data-cancel-remove>Hủy</button></form>`);
 d.setAttribute('aria-labelledby','region-manager-title');d.querySelector('h2').id='region-manager-title';
 let selected=null;
 const current=()=>{if(!d.open||!context.canEdit()||context.getUserId()!==actor||JSON.stringify(context.getDocument())!==snapshot)throw Error('Dữ liệu đã thay đổi. Đóng và mở lại để kiểm tra.');};
 const apply=async(key,visible)=>{
  if(d.busy)return;
  try{current();d.busy=true;d.querySelectorAll('button').forEach(b=>b.disabled=true);await context.setRegionVisible(key,visible);d.close();}
  catch(error){d.querySelector('[role=status]').textContent=error.message;}
  finally{d.busy=false;d.querySelectorAll('button').forEach(b=>b.disabled=false);if(regions.length===1)d.querySelector(`[data-region-toggle="${regions[0]}"]`).disabled=true;}
 };
 const choose=key=>{
  if(!regions.includes(key)){void apply(key,true);return;}
  if(regions.length===1)return;
  selected=key;d.querySelector('form').hidden=false;
  d.querySelector('[data-region-confirm]').textContent=`${regionLabel(original,key)}: xóa khỏi danh sách sử dụng và giữ nguyên dữ liệu. Bạn có thể bật lại sau.`;
  d.querySelector('form .account-submit').focus();
 };
 d.querySelectorAll('[data-region-toggle]').forEach(b=>b.onclick=()=>choose(b.dataset.regionToggle));
 d.querySelector('[data-cancel-remove]').onclick=()=>{selected=null;d.querySelector('form').hidden=true;};
 d.querySelector('form').onsubmit=e=>{e.preventDefault();if(selected)void apply(selected,false);};
 if(removeRegion)choose(removeRegion);
}

function modal(id,title,contents){document.querySelector('#'+id)?.remove();const d=document.createElement('dialog');d.id=id;d.className='account-dialog ledger-dialog';d.innerHTML=`<button class="dialog-close" aria-label="Đóng">×</button><h2>${title}</h2>${contents}<p role="status" aria-live="polite"></p>`;document.body.append(d);d.showModal();d.querySelector('.dialog-close').onclick=()=>{if(!d.busy)d.close();};d.addEventListener('cancel',e=>{if(d.busy)e.preventDefault();});d.addEventListener('close',()=>d.remove());return d;}
function bindForm(d,context,apply){const user=context.getUserId(),before=JSON.stringify(context.getDocument?.()||context.getData());d.querySelector('form').onsubmit=async e=>{e.preventDefault();if(d.busy)return;try{if(!d.open||!context.canEdit()||context.getUserId()!==user||JSON.stringify(context.getDocument?.()||context.getData())!==before)throw Error('Dữ liệu đã thay đổi. Đóng và mở lại để kiểm tra.');const next=structuredClone(context.getData());apply(next,e.target.elements);d.busy=true;d.querySelectorAll('button,input,select').forEach(x=>x.disabled=true);await context.commitConfirmed(next);d.close();}catch(error){d.querySelector('[role=status]').textContent=error.message;}finally{d.busy=false;d.querySelectorAll('button,input,select').forEach(x=>x.disabled=false);}};}
export function showRegionSettings(context,region){
 const data=context.getData(),country=countryOf(data);
 const d=modal('region-dialog','Quốc gia & chức năng',`<form><label>Quốc gia<select name="country" ${region==='vietnam'?'disabled':''}>${Object.entries(COUNTRIES).filter(([key])=>region==='vietnam'?key==='VN':key!=='VN'||country==='VN').map(([key,value])=>`<option value="${key}" ${key===country?'selected':''}>${value.name} · ${value.currency}</option>`).join('')}</select></label><p>Chỉ đổi quốc gia khi sổ chưa có dữ liệu. Tắt mục chỉ ẩn giao diện, không xóa số tiền hoặc lịch sử.</p>${Object.entries(MODULES).filter(([key])=>key!=='cards').map(([key,label])=>`<label class="module-option"><input type="checkbox" name="${key}" ${moduleEnabled(data,key)?'checked':''}> ${label}</label>`).join('')}<button class="account-submit">Lưu thay đổi</button></form>`);
 bindForm(d,context,(next,f)=>Object.assign(next,configureBook(next,region==='vietnam'?'VN':f.country.value,Object.fromEntries(Object.keys(MODULES).map(k=>[k,f[k]?.checked??moduleEnabled(data,k)])))));
}
export function receiptsPanel(data,prefix){
 const rows=(data.receipts||[]).filter(r=>r.date.startsWith(prefix)),totals=receiptTotals(data,prefix);
 return `<section class="card receipts-panel"><div class="card-heading"><div><h2>Tiền vào khác</h2><p>Không tính vào lương. Tiền bản thân, thu hồi gốc, tiền vay nhận về và hoàn tiền được theo dõi riêng với thu nhập mới.</p></div><button class="button" data-action="add-receipt">+ Ghi tiền nhận</button></div><p class="account-note">Thu nhập khác: ${money(totals.income)} · Tiền vào không tạo thu nhập: ${money(totals.nonIncome)}</p><div class="receipt-list">${rows.map(r=>`<article><span>${r.date} · ${RECEIPT_TYPES[r.type]}${r.type==='savings-withdrawal'?`<small>Tiết kiệm → ${r.source==='bank'?'Ngân hàng':'Tiền mặt'}</small>`:''}<small translate="no">${esc(r.note)}</small></span><strong>${money(r.amount)}</strong><button class="text-button" data-edit-receipt="${esc(r.id)}">Sửa</button><button class="text-button danger" data-remove-receipt="${esc(r.id)}">Xóa</button></article>`).join('')||'<p>Chưa có khoản tiền vào.</p>'}</div></section>`;
}
export function receivablesPanel(data){
 const open=(data.receivables||[]).filter(r=>receivableRemaining(data,r.id)>0);
 const settled=(data.receivables||[]).filter(r=>receivableRemaining(data,r.id)===0);
 return `<section class="card receipts-panel receivables-panel"><div class="card-heading"><div><h2>Khoản phải thu</h2><p>Ghi số tiền người khác đang nợ bạn. Thu hồi gốc không được tính là thu nhập.</p></div><button class="button" data-action="add-receivable">+ Ghi khoản phải thu</button></div><div class="receipt-list">${open.map(r=>`<article><span translate="no">${esc(r.title)}</span><span>Gốc: ${money(r.amount)} · Còn: ${money(receivableRemaining(data,r.id))}</span><button class="button secondary" data-repay-receivable="${esc(r.id)}">Thu hồi</button><button class="text-button" data-edit-receivable="${esc(r.id)}">Sửa</button><button class="text-button danger" data-remove-receivable="${esc(r.id)}">${linkedLoan(data,r.id)?'Hủy khoản cho vay':'Xóa'}</button></article>`).join('')||'<p>Không có khoản đang chờ thu.</p>'}</div>${settled.length?`<details><summary>Đã thu hồi đủ (${settled.length})</summary><div class="receipt-list">${settled.map(r=>`<article><span translate="no">${esc(r.title)}</span><span>Đã thu đủ · ${money(r.amount)}</span></article>`).join('')}</div></details>`:''}</section>`;
}
export function showCashEntry(context,date,mode,id){
 if(!context.canEdit())return;const data=context.getData(),loanMode=['receivable','editLoan'].includes(mode),repayMode=mode==='repayLoan',removeMode=['remove','removeLoan'].includes(mode),existing=mode==='editReceipt'?data.receipts?.find(r=>r.id===id):['editLoan','repayLoan'].includes(mode)?data.receivables?.find(r=>r.id===id):null;
 if(['editReceipt','editLoan','repayLoan'].includes(mode)&&!existing)return;if(repayMode&&receivableRemaining(data,id)<=0)return;
 const loan=['editLoan','removeLoan'].includes(mode)?linkedLoan(data,id):null,loanSource=loan&&walletSource(data,loan.item);
 const sourceOptions=['bank','cash',...(data.accounts?.savings!==undefined?['savings']:[])].map(s=>`<option value="${esc(s)}">${s==='bank'?'Tài khoản ngân hàng':s==='cash'?'Tiền mặt':'Tiết kiệm'}</option>`).join('');const source=`<label>Nơi nhận tiền<select name="source" required>${sourceOptions}</select></label>`;
 const contents=repayMode?`<p>Khoản nợ: <strong>${esc(existing.title)}</strong></p><p>Còn phải thu: <strong>${money(receivableRemaining(data,id))}</strong></p><label>Ngày thu hồi<input name="date" type="date" value="${date}" max="${tokyoToday()}" required></label>${source}<label>Số tiền thu hồi · ${currencyLabel()}<input name="amount" data-money inputmode="decimal" max="${receivableRemaining(data,id)}" required></label><label>Ghi chú<input name="note" maxlength="500"></label>`:loanMode?`${loan?'<p>Khoản chi cho vay liên kết sẽ đổi cùng nội dung và số tiền. Để đổi ngày hoặc nguồn tiền, hãy hủy khoản cho vay rồi ghi lại.</p>':''}<label>Người nợ / nội dung<input name="title" required maxlength="500"></label><label>Nợ gốc còn phải thu<input name="amount" data-money inputmode="decimal" required></label>`:removeMode?(loan?`<p><strong translate="no">${esc(loan.item.title)}</strong></p><p>Ngày ghi nhận: <strong>${loan.date.split('-').reverse().join('/')}</strong></p><p>Nguồn tiền: <strong ${loanSource.startsWith('fund:')?'translate="no"':''}>${esc(walletName(data,loanSource))}</strong></p><p>Số tiền: <strong>${money(loan.item.amount)}</strong></p><p>Khoản chi cho vay và khoản phải thu sẽ bị xóa cùng lúc. Số tiền quay lại nguồn đã chi.</p>`:mode==='removeLoan'?'<p>Chỉ xóa khoản phải thu chưa có lịch sử thu hồi. Không thay đổi số dư.</p>':'<p>Xóa khoản nhận sẽ giảm số dư tương ứng. Với Rút tiết kiệm, số tiền được hoàn lại tiết kiệm và trừ khỏi ngân hàng hoặc tiền mặt đã nhận.</p>'):`<label>Ngày nhận<input name="date" type="date" value="${date}" max="${tokyoToday()}" required></label><label>Loại tiền vào<select name="type">${Object.entries(RECEIPT_TYPES).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>${source}<label>Số tiền · ${currencyLabel()}<input name="amount" data-money inputmode="decimal" required></label><div data-withdraw-preview hidden></div><label>Khoản phải thu (chỉ khi thu hồi gốc)<select name="receivableId"><option value="">Chọn khoản phải thu</option>${(data.receivables||[]).map(r=>`<option value="${esc(r.id)}">${esc(r.title)} · ${money(receivableRemaining(data,r.id))}</option>`).join('')}</select></label><label>Ghi chú<input name="note" maxlength="500"></label>`;
 const d=modal('cash-entry-dialog',repayMode?'Thu hồi khoản phải thu':mode==='receivable'?'Ghi khoản phải thu':loan?(removeMode?'Hủy khoản cho vay':'Sửa khoản cho vay'):removeMode?'Xóa tiền nhận':'Ghi tiền nhận',`<form>${contents}<button class="account-submit">Xác nhận</button></form>`);
 if(existing&&!repayMode){for(const [key,value]of Object.entries(existing)){const field=d.querySelector('form').elements.namedItem(key);if(field)field.value=key==='amount'?formatAmount(value):value;}}
 if(!loanMode&&!repayMode&&!removeMode){
  const form=d.querySelector('form');if(mode==='withdrawSavings')form.elements.type.value='savings-withdrawal';
  const preview=()=>{
   const f=form.elements,withdraw=f.type.value==='savings-withdrawal',panel=d.querySelector('[data-withdraw-preview]'),option=f.source.querySelector('[value=savings]');
   if(option)option.disabled=withdraw;if(withdraw&&f.source.value==='savings')f.source.value='bank';panel.hidden=!withdraw;
   f.receivableId.closest('label').hidden=f.type.value!=='repayment';
   if(!withdraw)return;
   try{
    const book=structuredClone(context.getActualData?.()||context.getData());if(existing)book.receipts=(book.receipts||[]).filter(r=>r.id!==existing.id);
    const balances=accountBalances(financeView(book,context.hasCreditAccess?.()===true),f.date.value),amount=Number(f.amount.value.replaceAll(',',''));
    panel.innerHTML=`<p>Rút từ số dư tiết kiệm thực của khu vực này, cùng đơn vị tiền. Không tạo thu nhập mới.</p><p>Tiết kiệm tại ngày nhận: <strong>${balances?.savings===undefined?'Chưa thiết lập':money(balances.savings)}</strong></p>${balances?.savings!==undefined&&Number.isFinite(amount)&&amount>0?`<p>Sau khi rút: <strong data-withdraw-remaining>${money(subtractMoney(balances.savings,amount))}</strong></p><p>Nhận vào ${f.source.value==='bank'?'ngân hàng':'tiền mặt'}: <strong>${money(amount)}</strong></p>`:''}`;
   }catch{panel.textContent='Chưa có số dư tại ngày này';}
  };
  form.addEventListener('input',preview);form.addEventListener('change',preview);preview();
 }
 bindForm(d,context,(next,f)=>{if(repayMode){addReceipt(next,{id:crypto.randomUUID(),date:f.date.value,type:'repayment',source:f.source.value,amount:f.amount.value,note:f.note.value,receivableId:id});}else if(mode==='editLoan')updateLoan(next,id,{title:f.title.value,amount:f.amount.value});else if(loanMode)next.receivables=normalizeReceivables([...(next.receivables||[]),{id:crypto.randomUUID(),title:f.title.value,amount:f.amount.value}],next.receipts||[]);else if(mode==='removeLoan')cancelLoan(next,id);else if(mode==='remove'){if(!next.receipts?.some(r=>r.id===id))throw Error('Không tìm thấy khoản nhận.');next.receipts=next.receipts.filter(r=>r.id!==id);}else{if(mode==='editReceipt')next.receipts=next.receipts.filter(r=>r.id!==id);addReceipt(next,{id:mode==='editReceipt'?id:crypto.randomUUID(),date:f.date.value,type:f.type.value,source:f.source.value,amount:f.amount.value,note:f.note.value,receivableId:f.receivableId.value});}});
}
