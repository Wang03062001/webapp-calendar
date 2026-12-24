// JSON keeps the existing numeric format. All ledger arithmetic uses integer
// thousandths, preserving legacy fractional records without rounding them away.
export function moneyUnits(value){
  const text=String(value??0).replace(/,/g,'').trim(),match=/^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(text);
  if(!match)throw Error('Số tiền không hợp lệ hoặc vượt độ chính xác được hỗ trợ.');
  return (match[1]?-1n:1n)*(BigInt(match[2])*1000n+BigInt((match[3]||'').padEnd(3,'0')));
}
export function unitsMoney(units){
  const magnitude=units<0n?-units:units;
  const result=Number(`${units<0n?'-':''}${magnitude/1000n}.${String(magnitude%1000n).padStart(3,'0')}`);
  if(!Number.isFinite(result)||Math.abs(result)>Number.MAX_SAFE_INTEGER||moneyUnits(result)!==units)throw Error('Tổng số tiền vượt giới hạn tính toán an toàn.');
  return result;
}
export const sumMoney=values=>unitsMoney(Array.from(values).reduce((sum,value)=>sum+moneyUnits(value),0n));
export const addMoney=(...values)=>sumMoney(values);
export const subtractMoney=(value,...others)=>unitsMoney(others.reduce((sum,other)=>sum-moneyUnits(other),moneyUnits(value)));
// Totals of dated integer amounts at any date, without rescanning the rows.
export function runningUnits(rows){
  const byDate=new Map();for(const {date,units} of rows)byDate.set(date,(byDate.get(date)||0n)+units);
  const dates=[...byDate.keys()].sort(),totals=[0n];for(const date of dates)totals.push(totals.at(-1)+byDate.get(date));
  const count=(date,inclusive)=>{let low=0,high=dates.length;while(low<high){const mid=(low+high)>>1;if(dates[mid]<date||inclusive&&dates[mid]===date)low=mid+1;else high=mid;}return low;};
  return {through:date=>totals[count(date,true)],before:date=>totals[count(date,false)]};
}
export function wholeCurrencyMoney(value,currency='JPY',legacyValue){
  const units=moneyUnits(value);
  if(['JPY','VND'].includes(currency)&&units%1000n!==0n&&value!==legacyValue)throw Error('JPY và VND phải nhập số nguyên; số lẻ lịch sử được giữ nguyên.');
  return unitsMoney(units);
}
