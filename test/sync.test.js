import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseClient, CloudError, acceptLinkedSession } from '../src/supabase.js';
import { SyncController, LOCAL_KEY } from '../src/sync.js';
import { emptyData } from '../src/model.js';
const storage = () => {
 const map = new Map(); return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)};
};
const doc = value => ({...emptyData(),goals:{'2026':value}});
const deferred = () => {let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function setup(t, overrides={}) {
 const store=storage(), updates=[];
 const client={url:'https://example.supabase.co',user:async()=>({id:'user-a',email:'a@example.com'}),load:async()=>null,save:async()=>({revision:1}),signOut:async()=>{},...overrides};
 const sync=new SyncController(client,store,{onData:data=>updates.push(data),onStatus:()=>{}});
 t.after(()=>clearTimeout(sync.timer)); return {sync,store,updates,client};
}
test('REST uses public apikey separately from a user token and scopes document reads', async()=>{
 const store=storage(),requests=[];
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'sb_publishable_example'},store,async(url,options)=>{
  requests.push({url,options});return new Response(JSON.stringify([]),{status:200});
 });
 client.setSession({access_token:'user-token',refresh_token:'refresh',expires_at:Date.now()/1000+3600});
 await client.load('user-a');
 assert.match(requests[0].url,/user_id=eq.user-a/);
 assert.equal(requests[0].options.headers.apikey,'sb_publishable_example');
 assert.equal(requests[0].options.headers.Authorization,'Bearer user-token');
});
test('expired sessions refresh once for concurrent requests and persist the replacement',async()=>{
 const store=storage();let refreshes=0;
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},store,async(url)=>{
  if(url.includes('refresh_token')){refreshes++;return new Response(JSON.stringify({access_token:'new',refresh_token:'new-refresh',expires_in:3600}));}
  return new Response(JSON.stringify({id:'user-a'}));
 });
 client.setSession({access_token:'expired',refresh_token:'old-refresh',expires_at:0});
 await Promise.all([client.user(),client.user()]);
 assert.equal(refreshes,1);assert.equal(JSON.parse(store.getItem(client.sessionKey)).access_token,'new');
});
test('REST distinguishes conflict and missing schema without hiding server errors',async()=>{
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},storage(),async()=>new Response(JSON.stringify({code:'40001'}),{status:409}));
 await assert.rejects(client.request('/rest/v1/rpc/save_calendar_document'),error=>error.code==='40001');
 client.fetcher=async()=>new Response(JSON.stringify({code:'PGRST205'}),{status:404});
 await assert.rejects(client.request('/rest/v1/calendar_documents'),/supabase\/setup.sql/);
});
test('REST recognizes Postgres 40001 in HTTP 500 and document conflicts in HTTP 409',async()=>{
 for(const [status,body] of [[500,{code:'40001'}],[500,{code:40001}],[409,{code:'PT409'}],[409,null]]){
  const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},storage(),async()=>new Response(body?JSON.stringify(body):'',{status}));
  await assert.rejects(client.request('/rest/v1/rpc/save_calendar_document'),error=>error.code==='40001'&&error.message.includes('thiết bị khác'));
 }
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},storage(),async()=>new Response(JSON.stringify({code:'23505'}),{status:409}));
 await assert.rejects(client.request('/rest/v1/rpc/save_calendar_document'),error=>error.code==='23505');
});
test('sign-in loads cloud data without silently uploading local-only finances',async t=>{
 let writes=0;const {sync,store}=setup(t,{load:async()=>({data:doc(200),revision:2}),save:async()=>{writes++;}});
 store.setItem(LOCAL_KEY,JSON.stringify(doc(999)));
 await sync.open();assert.equal(sync.data.goals['2026'],200);assert.equal(sync.revision,2);assert.equal(writes,0);
 assert.equal(JSON.parse(store.getItem(LOCAL_KEY)).goals['2026'],999);
});
test('edits made during an in-flight save are retained for the next revision',async t=>{
 const first=deferred();let calls=0;const revisions=[];
 const {sync}=setup(t,{save:async(data,revision)=>{revisions.push(revision);calls++;return calls===1?first.promise:{revision:2};}});
 await sync.open();sync.save(doc(100));const pending=sync.commit();
 sync.save(doc(200));first.resolve({revision:1});await pending;
 assert.equal(sync.dirty,true);assert.equal(sync.data.goals['2026'],200);
 await sync.commit();assert.equal(sync.dirty,false);assert.deepEqual(revisions,[0,1]);
});
test('conflicting offline draft survives reload and cannot silently overwrite another device',async t=>{
 const {sync,store}=setup(t,{save:async()=>{throw new CloudError('Conflict','40001');}});
 store.setItem('lich-cloud:example.supabase.co:user-a',JSON.stringify({data:doc(99),revision:1,dirty:true}));
 await sync.open();assert.equal(sync.status,'conflict');assert.equal(sync.dirty,true);
 assert.equal(sync.data.goals['2026'],99);assert.equal(JSON.parse(store.getItem(sync.cacheKey)).dirty,true);
 sync.save(doc(100));assert.equal(sync.status,'conflict');assert.equal(sync.data.goals['2026'],100);
});
test('a remote refresh cannot replace edits made while the request was in flight',async t=>{
 const remote=deferred();const {sync,client}=setup(t);await sync.open();
 client.load=async()=>remote.promise;const pending=sync.refresh();sync.save(doc(123));
 remote.resolve({data:doc(900),revision:9});await pending;
 assert.equal(sync.data.goals['2026'],123);assert.equal(sync.revision,0);
});
test('logout clears the screen and account caches remain separate',async t=>{
 const {sync,store,client}=setup(t);store.setItem(LOCAL_KEY,JSON.stringify(doc(50)));
 await sync.open();sync.save(doc(100));await sync.commit();const aKey=sync.cacheKey;
 await sync.logout();assert.equal(sync.user,null);assert.deepEqual(sync.data,emptyData());
 client.user=async()=>({id:'user-b'});await sync.open();assert.equal(sync.data.goals['2026'],undefined);
 assert.notEqual(sync.cacheKey,aKey);assert.equal(JSON.parse(store.getItem(aKey)).data.goals['2026'],100);
});
test('network save failure keeps the draft dirty and reports failure',async t=>{
 const {sync,store}=setup(t,{save:async()=>{throw new CloudError('Offline','NETWORK');}});
 await sync.open();sync.save(doc(321));await sync.commit();
 assert.equal(sync.status,'error');assert.equal(sync.dirty,true);assert.equal(JSON.parse(store.getItem(sync.cacheKey)).data.goals['2026'],321);
});
test('draft polling retains connection failures; explicit retry reads without submitting or replacing typing',async t=>{
 let reads=0,writes=0,offline=false;
 const {sync,store}=setup(t,{load:async()=>{reads++;if(offline)throw new CloudError('Offline','NETWORK');return {data:doc(10),revision:1};},save:async()=>{writes++;return {revision:2};}});
 await sync.open();sync.save(doc(321));sync.expenseInputs={raw:{title:'Keep raw typing'}};offline=true;sync.statusChanged('error','Offline');
 const before=JSON.stringify(sync.data),count=reads;await sync.refresh();assert.equal(reads,count);assert.equal(sync.status,'error');
 await sync.refresh({checkDraft:true});assert.equal(reads,count+1);assert.equal(sync.status,'error');assert.equal(JSON.stringify(sync.data),before);assert.equal(sync.queued,null);assert.equal(writes,0);
 offline=false;await sync.refresh({checkDraft:true});assert.equal(sync.status,'draft');assert.equal(sync.dirty,true);assert.equal(sync.revision,1);assert.equal(JSON.stringify(sync.data),before);assert.equal(sync.confirmedData.goals['2026'],10);assert.equal(sync.confirmedExpenses!==null,true);assert.deepEqual(sync.expenseInputs,{raw:{title:'Keep raw typing'}});assert.equal(writes,0);
 const cache=JSON.parse(store.getItem(sync.cacheKey));assert.equal(cache.data.goals['2026'],321);assert.equal(cache.confirmedData.goals['2026'],10);assert.deepEqual(cache.expenseInputs,sync.expenseInputs);
});
test('explicit draft retry detects remote revision changes or deletion and preserves both books',async t=>{
 let remote={data:doc(10),revision:1};const {sync,store}=setup(t,{load:async()=>remote});await sync.open();
 const draft=doc(321);draft.regional={vietnam:doc(654)};sync.save(draft);const before=JSON.stringify(sync.data);remote={data:doc(999),revision:2};
 await sync.refresh({checkDraft:true});assert.equal(sync.status,'conflict');assert.equal(sync.revision,1);assert.equal(JSON.stringify(sync.data),before);assert.equal(sync.confirmedData.goals['2026'],10);assert.equal(JSON.parse(store.getItem(sync.cacheKey)).data.regional.vietnam.goals['2026'],654);
 sync.statusChanged('error','Connection');remote=null;await sync.refresh({checkDraft:true});assert.equal(sync.status,'conflict');assert.equal(JSON.stringify(sync.data),before);
});
test('explicit retry submits only the previous saved snapshot and keeps newer unsaved text',async t=>{
 let fail=true;const submitted=[];const {sync}=setup(t,{save:async data=>{if(fail)throw new CloudError('Offline','NETWORK');submitted.push(data.goals['2026']);return {revision:1};}});
 await sync.open();sync.save(doc(100));await sync.commit();sync.save(doc(200));fail=false;await sync.refresh({checkDraft:true});assert.deepEqual(submitted,[100]);assert.equal(sync.data.goals['2026'],200);assert.equal(sync.status,'draft');assert.equal(sync.dirty,true);
});
test('late draft connectivity checks cannot replace newer typing or another account',async t=>{
 const response=deferred(),{sync,client}=setup(t);await sync.open();sync.save(doc(100));client.load=async()=>response.promise;const pending=sync.refresh({checkDraft:true});sync.save(doc(200));response.resolve({data:doc(900),revision:9});await pending;assert.equal(sync.data.goals['2026'],200);assert.equal(sync.revision,0);assert.equal(sync.status,'draft');
 const other=deferred();client.load=async()=>other.promise;const oldAccount=sync.refresh({checkDraft:true});await sync.logout();other.resolve({data:doc(999),revision:99});await oldAccount;assert.equal(sync.status,'guest');assert.deepEqual(sync.data,emptyData());assert.equal(sync.confirmedData,null);
});
test('a late draft retry cannot override a submitted save or its successful acknowledgement',async t=>{
 for(const failRead of [false,true])for(const finishWriteFirst of [false,true]){
  const read=deferred(),write=deferred(),{sync,client}=setup(t,{save:async()=>write.promise});await sync.open();sync.save(doc(100));
  client.load=async()=>{await read.promise;if(failRead)throw new CloudError('Late network failure','NETWORK');return {data:doc(900),revision:99};};
  const probe=sync.refresh({checkDraft:true}),pendingSave=sync.commit();if(finishWriteFirst){write.resolve({revision:1});await pendingSave;}
  read.resolve();await probe;assert.equal(sync.status,finishWriteFirst?'ready':'saving');
  if(!finishWriteFirst){write.resolve({revision:1});await pendingSave;}assert.equal(sync.status,'ready');assert.equal(sync.revision,1);assert.equal(sync.dirty,false);assert.equal(sync.data.goals['2026'],100);assert.equal(sync.confirmedData.goals['2026'],100);
 }
});
test('cache failure after an accepted new remote revision is still reported',async t=>{
 const {sync,client,store}=setup(t);await sync.open();client.load=async()=>({data:doc(123),revision:2});store.setItem=()=>{throw Error('Synthetic cache quota');};
 await sync.refresh();assert.equal(sync.status,'error');assert.equal(sync.message,'Synthetic cache quota');assert.equal(sync.revision,2);
});
test('logout never displays legacy guest data, even if it is corrupt',async t=>{
 const {sync,store}=setup(t,{load:async()=>({data:doc(999),revision:1})});
 await sync.open();store.setItem(LOCAL_KEY,'corrupt original');await sync.logout();
 assert.equal(sync.user,null);assert.deepEqual(sync.data,emptyData());
 assert.equal(store.getItem(LOCAL_KEY),'corrupt original');
});
test('guests cannot create data or overwrite legacy guest storage',t=>{
 const {sync,store}=setup(t);store.setItem(LOCAL_KEY,'original');
 assert.throws(()=>sync.save(doc(100)),/đăng nhập/);
 assert.deepEqual(sync.data,emptyData());assert.equal(store.getItem(LOCAL_KEY),'original');
});
test('typing and polling do not submit a draft; it restores privately after reauthentication',async t=>{
 let writes=0;const {sync,store,client}=setup(t,{save:async()=>{writes++;return {revision:1}}});
 await sync.open();sync.save(doc(123));await sync.refresh();
 assert.equal(writes,0);assert.equal(sync.status,'draft');assert.equal(JSON.parse(store.getItem(sync.cacheKey)).queued,null);
 await sync.logout();assert.deepEqual(sync.data,emptyData());await sync.open();
 assert.equal(sync.data.goals['2026'],123);assert.equal(sync.status,'draft');assert.equal(writes,0);
 await sync.commit();assert.equal(writes,1);assert.equal(sync.status,'ready');
});
test('retry submits the last explicitly saved snapshot, never later unsaved typing',async t=>{
 const submitted=[];const {sync,client}=setup(t,{save:async()=>{throw new CloudError('Offline','NETWORK')}});
 await sync.open();sync.save(doc(100));await sync.commit();sync.save(doc(200));
 client.save=async data=>{submitted.push(data.goals['2026']);return {revision:1}};
 await sync.refresh();assert.deepEqual(submitted,[100]);assert.equal(sync.data.goals['2026'],200);assert.equal(sync.status,'draft');
});
test('a second explicit save queues behind the first without capturing subsequent typing',async t=>{
 const first=deferred(),values=[];const {sync}=setup(t,{save:async data=>{values.push(data.goals['2026']);return values.length===1?first.promise:{revision:2}}});
 await sync.open();sync.save(doc(100));const pending=sync.commit();sync.save(doc(200));const next=sync.commit();sync.save(doc(300));first.resolve({revision:1});
 await Promise.all([pending,next]);assert.deepEqual(values,[100,200]);assert.equal(sync.data.goals['2026'],300);assert.equal(sync.status,'draft');
});
test('a previously submitted offline save retries on sign-in and becomes clean',async t=>{
 const {sync,client}=setup(t,{save:async()=>{throw new CloudError('Offline','NETWORK')}});
 await sync.open();sync.save(doc(123));await sync.commit();await sync.logout();
 let written;client.save=async data=>{written=data;return {revision:1}};
 await sync.open();assert.equal(written.goals['2026'],123);assert.equal(sync.dirty,false);assert.equal(sync.status,'ready');
});
test('invalid sessions never load private cached data or allow editing',async t=>{
 const {sync,store}=setup(t,{user:async()=>{throw new CloudError('Expired','401')}});
 store.setItem('lich-cloud:example.supabase.co:user-a',JSON.stringify({data:doc(999),dirty:false,revision:1}));
 await sync.open();assert.equal(sync.user,null);assert.deepEqual(sync.data,emptyData());assert.throws(()=>sync.save(doc(1)),/đăng nhập/);
});
test('corrupt account caches stay intact and do not echo private fragments into guest errors',async t=>{
 const {sync,store}=setup(t);const key='lich-cloud:example.supabase.co:user-a';store.setItem(key,'SECRET_FINANCIAL_NOTE invalid json');
 await sync.open();assert.equal(sync.user,null);assert.equal(sync.message.includes('SECRET_FINANCIAL_NOTE'),false);assert.equal(store.getItem(key),'SECRET_FINANCIAL_NOTE invalid json');
});

test('confirmed snapshots only enter account data/cache after successful optimistic save',async t=>{
 let fail=true;const {sync,store,client}=setup(t,{save:async()=>{if(fail)throw new CloudError('offline','NETWORK');return {revision:2};}});
 await sync.open();const before=structuredClone(sync.data),next=doc(123);
 await assert.rejects(sync.commitConfirmed(next));assert.deepEqual(sync.data,before);assert.deepEqual(JSON.parse(store.getItem(sync.cacheKey)).data,before);assert.equal(sync.queued,null);
 fail=false;await sync.commitConfirmed(next);assert.deepEqual(sync.data,next);assert.equal(sync.status,'ready');
 assert.deepEqual(JSON.parse(store.getItem(sync.cacheKey)).data,next);
 client.save=async()=>{throw new CloudError('stale revision','40001');};await assert.rejects(sync.commitConfirmed(doc(456)));assert.equal(sync.status,'conflict');assert.deepEqual(sync.data,next);
});

test('concurrent confirmed updates keep optimistic conflicts and account caches isolated',async t=>{
 let remote=doc(0),revision=1;
 const api={load:async()=>({data:remote,revision}),save:async(next,expected)=>{if(expected!==revision)throw new CloudError('conflict','40001');remote=structuredClone(next);return {revision:++revision};}};
 const first=setup(t,api),second=setup(t,api);await first.sync.open();await second.sync.open();
 await first.sync.commitConfirmed(doc(3));await assert.rejects(second.sync.commitConfirmed(doc(4)));assert.equal(second.sync.status,'conflict');assert.equal(remote.goals['2026'],3);
 second.client.user=async()=>({id:'user-b',email:'b@example.com'});second.client.load=async()=>null;
 await second.sync.logout();await second.sync.open();assert.equal(second.sync.data.goals['2026'],undefined);assert.equal(second.sync.cacheKey,'lich-cloud:example.supabase.co:user-b');
 assert.equal(JSON.parse(first.store.getItem(first.sync.cacheKey)).data.goals['2026'],3);
});

test('regional documents sync as a single revision without dropping the inactive book',async t=>{
 const {sync,client}=setup(t);await sync.open();
 const foreign=doc(1),vn={...doc(2),currencies:{cash:'VND',savings:'VND'},bookSettings:{country:'VN',modules:{salary:false,receipts:true,savings:true,debts:true,receivables:true,cards:true}}};
 foreign.regional={vietnam:vn};let saved;
 client.save=async(data,revision)=>{saved=structuredClone(data);return {revision:revision+1};};
 sync.save(foreign);await sync.commit();assert.equal(saved.goals['2026'],1);assert.equal(saved.regional.vietnam.goals['2026'],2);
 const next=structuredClone(sync.data);next.regional.vietnam.goals['2026']=3;await sync.commitConfirmed(next);assert.equal(sync.data.goals['2026'],1);assert.equal(sync.data.regional.vietnam.goals['2026'],3);
 client.load=async()=>({data:saved,revision:sync.revision});await sync.refresh();assert.equal(sync.data.regional.vietnam.goals['2026'],3);
});

test('Auth surfaces GoTrue v2 error_code even when numeric HTTP status code is present in JSON body',async()=>{
 const cases=[
  [400,{code:400,error_code:'invalid_credentials',msg:'Invalid login credentials'},'invalid_credentials','Email hoặc mật khẩu chưa đúng.'],
  [400,{error:'invalid_grant',error_description:'Invalid login credentials'},'invalid_grant','Email hoặc mật khẩu chưa đúng.'],
  [400,{code:400,error_code:'email_not_confirmed',msg:'Email not confirmed'},'email_not_confirmed','Hãy xác nhận email trước khi đăng nhập.'],
  [400,{code:400,error_code:'user_banned',msg:'User is banned'},'user_banned','Tài khoản đang bị khóa.'],
  [422,{code:422,error_code:'weak_password',msg:'Password is too weak'},'weak_password','Mật khẩu chưa đủ mạnh. Hãy dùng ít nhất 8 ký tự.'],
  [422,{code:422,error_code:'same_password',msg:'New password should be different'},'same_password','Mật khẩu mới phải khác mật khẩu hiện tại.'],
  [403,{code:403,error_code:'otp_expired',msg:'Token has expired or is invalid'},'otp_expired','Mã xác nhận không đúng hoặc đã hết hạn. Hãy yêu cầu mã mới.'],
 ];
 for(const [status,body,expectedCode,expectedMessage] of cases){
  const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},storage(),async()=>new Response(JSON.stringify(body),{status}));
  await assert.rejects(client.signIn('user@example.com','secret123'),error=>error.code===expectedCode&&error.message===expectedMessage);
 }
});

test('verifyRecovery does not persist a session until password reset completes and supports token revocation',async()=>{
 const store=storage(),requests=[];
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},store,async(url,options)=>{
  requests.push({url,method:options.method,auth:options.headers.Authorization});
  if(url.endsWith('/auth/v1/verify'))return new Response(JSON.stringify({access_token:'rec-tok',refresh_token:'rec-ref',expires_in:3600}));
  return new Response(JSON.stringify({}));
 });
 const recovery=await client.verifyRecovery('user@example.com','123456');
 assert.equal(recovery.access_token,'rec-tok');
 assert.equal(client.session,null);
 assert.equal(store.getItem(client.sessionKey),null);
 await client.updatePassword('new-secret-123',recovery.access_token);
 assert.equal(requests[1].method,'PUT');
 assert.equal(requests[1].auth,'Bearer rec-tok');
 assert.equal(client.session,null);
 await client.revokeToken(recovery.access_token);
 assert.match(requests[2].url,/\/auth\/v1\/logout\?scope=local$/);
 assert.equal(requests[2].auth,'Bearer rec-tok');
});


test('idle polling reads only the revision and downloads the document when it changed',async t=>{
 let remote={data:doc(1),revision:4},loads=0,checks=0;
 const {sync,updates}=setup(t,{load:async()=>{loads++;return structuredClone(remote);},revision:async()=>{checks++;return remote?.revision||0;}});
 await sync.open();assert.equal(loads,1);assert.equal(checks,0);
 const shown=updates.length;sync.confirmedAt=null;await sync.refresh();
 assert.equal(checks,1);assert.equal(loads,1);assert.equal(sync.status,'ready');assert.equal(updates.length,shown);assert.notEqual(sync.confirmedAt,null);
 remote={data:doc(2),revision:5};await sync.refresh();assert.equal(loads,2);assert.equal(sync.revision,5);assert.equal(sync.data.goals['2026'],2);assert.equal(sync.confirmedData.goals['2026'],2);
 remote=null;await sync.refresh();assert.equal(loads,3);assert.equal(sync.revision,0);assert.deepEqual(sync.data.goals,{});
});
test('a failed or late revision check never hides an error, a draft or another account',async t=>{
 const row={data:doc(1),revision:4};let reply=async()=>4,loads=0;
 const {sync}=setup(t,{load:async()=>{loads++;return structuredClone(row);},revision:()=>reply()});
 await sync.open();reply=async()=>{throw new CloudError('offline','NETWORK');};await sync.refresh();assert.equal(sync.status,'error');assert.equal(sync.data.goals['2026'],1);
 await sync.refresh();assert.equal(loads,2);assert.equal(sync.status,'ready');
 const late=deferred();reply=()=>late.promise;const pending=sync.refresh();sync.save(doc(9));late.resolve(4);await pending;assert.equal(sync.status,'draft');assert.equal(sync.data.goals['2026'],9);
});
test('the revision check asks PostgREST for the revision column only',async()=>{
 const urls=[],client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},storage(),async url=>{urls.push(url);return new Response(JSON.stringify(urls.length===1?[{revision:7}]:[]));});
 client.setSession({access_token:'user-token',refresh_token:'refresh',expires_at:Date.now()/1000+3600});
 assert.equal(await client.revision('user-a'),7);assert.equal(await client.revision('user-a'),0);
 assert.match(urls[0],/user_id=eq.user-a&select=revision&limit=1$/);
});
function linkClient(current){
 const store=storage(),users={'link-token':{id:'link-user',email:'link@example.test'},'own-token':{id:'own-user',email:'own@example.test'}};
 const client=new SupabaseClient({url:'https://example.supabase.co',key:'public'},store,async(url,{headers})=>{const user=users[headers.Authorization?.slice(7)];return new Response(JSON.stringify(user||{code:'bad_jwt'}),{status:user?200:401});});
 if(current)client.setSession({access_token:current,refresh_token:'own-refresh',expires_at:Date.now()/1000+3600});
 return {client,store};
}
const link={access_token:'link-token',refresh_token:'link-refresh',expires_in:3600};
test('a session link never replaces the signed-in account without an answer that names both accounts',async()=>{
 const {client,store}=linkClient('own-token'),before=store.getItem(client.sessionKey),asked=[];
 assert.equal(await acceptLinkedSession(client,link,async(...accounts)=>{asked.push(accounts);return false;}),false);
 assert.deepEqual(asked,[['link@example.test','own@example.test']]);assert.equal(store.getItem(client.sessionKey),before);assert.equal(client.session.access_token,'own-token');
 assert.equal(await acceptLinkedSession(client,link,async()=>true),true);assert.equal(client.session.access_token,'link-token');
});
test('a session link asks a signed-out visitor too, and is rejected when its token is not valid',async()=>{
 const {client}=linkClient(null);let asked=0;
 assert.equal(await acceptLinkedSession(client,link,async(email,current)=>{asked++;assert.equal(current,null);return false;}),false);assert.equal(asked,1);assert.equal(client.session,null);
 await assert.rejects(acceptLinkedSession(client,{...link,access_token:'forged'},async()=>true));assert.equal(client.session,null);
});
test('a session link for the account already in use needs no question',async()=>{
 const {client}=linkClient('own-token');
 assert.equal(await acceptLinkedSession(client,{...link,access_token:'own-token'},async()=>assert.fail('must not ask')),true);assert.equal(client.session.refresh_token,'link-refresh');
});
