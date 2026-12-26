import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBridge,parseFeed } from '../local-speaker.js';
import { recent,scan } from '../mi-cloud.js';

test('只记录绑定之后的新瓶喂口令，使用北京时间',()=>{
  const time=Date.parse('2026-12-30T16:02:21Z');
  const parse=(query,stamp=time)=>parseFeed({query,time:stamp},time-500,time+500);
  const phrase='记录宝宝喝奶一百三十五毫升';
  assert.deepEqual(parse(phrase),{amount:135,at:'2026-12-31T00:02:21',requestId:String(time)});
  for (const q of ['宝宝喝奶120ml','记录宝宝喝奶130ml吗','记录宝宝喝奶130ml又喝了60ml','不要记录宝宝喝奶120ml']) assert.equal(parse(q),null);
  assert.equal(parse(phrase,time-500),null);
  assert.equal(parse(phrase,time+800),null);
  assert.equal(parseFeed({query:phrase,time},time-100,time+300001),null);
});

test('模拟小米登录回调和音箱列表，凭据限定在服务端，忽略其他设备',async t=>{
  const signal=new AbortController().signal;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const u=new URL(url);
    assert.equal(opts.redirect,'manual');
    if (u.pathname==='/lp') return new Response('&&&START&&&'+JSON.stringify({code:0,userId:123,location:'https://api2.mina.mi.com/sts'}));
    if (u.pathname==='/sts') return new Response('ok',{headers:{'set-cookie':'serviceToken=TEST; Secure'}});
    if (u.pathname.endsWith('/device_list')) return Response.json({code:0,data:[{deviceID:'dev',hardware:'X8F',name:'客厅'}]});
    assert.equal(opts.headers.cookie,'userId=123; serviceToken=TEST; deviceId=dev');
    return Response.json({code:0,data:JSON.stringify({records:[{query:'a',time:2,deviceId:'dev'},{query:'b',time:3,deviceId:'else'}]})});
  });
  const auth=await scan('https://ak.lp.account.xiaomi.com/lp',signal);
  assert.equal(auth.devices.length,1);
  assert.deepEqual(await recent(auth,auth.devices[0],signal),[{query:'a',time:2}]);
});

test('绑定锁定登录会话、账号、宝宝和勾选的音箱，重复轮询只记一次，解除后停止',async()=>{
  const baby=randomUUID(), ids=[], writes=[];
  let rows=[];
  const cloud={
    loginCode:async()=>({image:'png',lp:'private'}),
    scan:async()=>({cookie:'private',uid:'private',devices:['a','b'].map(key=>({key,id:'private'+key,name:key}))}),
    recent:async(auth,device)=>{ids.push(device.key);return rows;}
  };
  const db={query:async(sql,args)=>{
    if (sql.startsWith('insert into baby_record.records')) writes.push(args);
    return {rowCount:1,rows:sql.startsWith('insert into baby_record.sessions')?[{expiresAt:new Date(Date.now()+60000)}]:[]};
  }};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,25));
  const bridge=createBridge(async (hash,account,fn)=>{assert.equal(account,'one');return fn(db);},x=>({...x,id:randomUUID()}),cloud,5);
  const call=(account,method,body={},key='web')=>bridge(fn=>fn(db,{id:account}),account,key,method,body);
  const login=async account=>{
    await call(account,'POST',{action:'login',baby});
    const s=await call(account,'GET');
    assert.equal(s.state,'choose');
    assert.doesNotMatch(JSON.stringify(s),/private/);
    return {action:'bind',id:s.id,baby,devices:['a']};
  };
  const first=await login('one');
  await assert.rejects(call('one','POST',first,'different'),{status:409});
  await assert.rejects(call('one','POST',{...first,baby:randomUUID()}),{status:409});
  await assert.rejects(call('one','POST',{...first,devices:['c']}),{status:403});
  await call('one','POST',first);
  const second=await login('two');
  await assert.rejects(call('two','POST',second),{status:409});
  await call('two','DELETE',second);
  await tick();
  rows=[{query:'记录宝宝喝奶120ml',time:Date.now()},{query:'打开电视',time:Date.now()-1}];
  await tick();
  assert.equal((await call('one','GET')).last.amount,120);
  assert.equal(writes.length,1);
  assert.equal(writes[0][0],baby);
  assert.ok(ids.length>1 && ids.every(id=>id==='a'));
  await call('one','DELETE',first,'newSession');
  const count=ids.length;
  await tick();
  assert.equal(ids.length,count);
  assert.equal((await call('one','GET')).state,'idle');
});
