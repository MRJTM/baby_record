import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBridge,parseSpeakerEvent } from '../local-speaker.js';
import { recent,scan } from '../mi-cloud.js';

test('只记录绑定之后的新瓶喂口令，使用北京时间',()=>{
  const time=Date.parse('2026-12-30T16:02:21Z');
  const parse=(query,stamp=time)=>parseSpeakerEvent({query,time:stamp},time-500,time+500);
  const phrase='记录宝宝喝奶一百三十五毫升';
  assert.deepEqual(parse(phrase),{amount:135,at:'2026-12-31T00:02:21',requestId:String(time)});
  for (const q of ['宝宝喝奶120ml','记录宝宝喝奶130ml吗','记录宝宝喝奶130ml又喝了60ml','不要记录宝宝喝奶120ml']) assert.equal(parse(q),null);
  assert.equal(parse(phrase,time-500),null);
  assert.equal(parse(phrase,time+800),null);
  assert.equal(parseSpeakerEvent({query:phrase,time},time-100,time+300001),null);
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
  const now=Date.now();
  rows=[{query:'宝宝刚刚喝奶了一百毫升',time:now},{query:'宝宝刚才睡了一小时',time:now-1}];
  await tick();
  await tick();
  assert.equal(writes.length,3);
  assert.equal(writes[1][2].type,'sleep');
  assert.equal(Date.parse(writes[1][2].endAt+'+08:00')-Date.parse(writes[1][2].startAt+'+08:00'),3600000);
  assert.equal(writes[2][2].amountMl,100);
  assert.equal((await call('one','GET')).last.amount,100);
  rows=[{query:'记录宝宝刚刚喝奶',time:Date.now()}];
  await tick();
  assert.match((await call('one','GET')).last.summary,/未识别/);
  assert.equal(writes.length,3);
  await call('one','DELETE',first,'newSession');
  const count=ids.length;
  await tick();
  assert.equal(ids.length,count);
  assert.equal((await call('one','GET')).state,'idle');
});

test('手机确认可省略 code，签名使用原始大整数，授权和列表错误分开显示',async t=>{
  const {createHash}=await import('node:crypto');
  const signal=new AbortController().signal;
  let permit=false,signature;
  t.mock.method(globalThis,'fetch',async url=>{
    const u=new URL(url);
    if (u.pathname==='/lp') return new Response('&&&START&&&{"userId":123,"nonce":1234567890123456789,"ssecurity":"test","location":"https://api2.mina.mi.com/sts"}');
    if (u.pathname==='/sts') {
      signature=u.searchParams.get('clientSign');
      return new Response(null,{status:302,headers:permit?{'set-cookie':'serviceToken=TEST; Secure'}:{}});
    }
    return Response.json({code:13});
  });
  const run=()=>scan('https://ak.lp.account.xiaomi.com/lp',signal);
  await assert.rejects(run,/没有授予音箱访问权限/);
  assert.equal(signature,createHash('sha1').update('nonce=1234567890123456789&test').digest('base64'));
  permit=true;
  await assert.rejects(run,/音箱列表不可用.*13/);
});

test('新码替换旧码，延迟旧回调无效，获取设备失败可沿用授权重试',async()=>{
  const baby=randomUUID(),account=randomUUID(),calls=[];
  const cloud={
    loginCode:async()=>({image:'png'+calls.length,lp:'private'}),
    scan:(_,signal,progress)=>new Promise((resolve,reject)=>calls.push({resolve,reject,signal,progress})),
    listDevices:async auth=>({...auth,devices:[{key:'a',id:'private',name:'卧室'}]})
  };
  const session=fn=>fn({query:async()=>({rowCount:1})},{id:account});
  const bridge=createBridge(null,null,cloud);
  const get=()=>bridge(session,account,'web','GET',{});
  const login=(id,key='web')=>bridge(session,account,key,'POST',{action:'login',id,baby});
  const a=await login();
  assert.equal((await get()).image,'png0');
  await assert.rejects(login(a.id,'else'),{status:409});
  const b=await login(a.id);
  assert.equal(b.image,'png1');
  assert.equal(calls[0].signal.aborted,true);
  calls[0].resolve({devices:[{name:'old'}]});
  await assert.rejects(login(a.id),{status:409});
  assert.equal((await get()).state,'scan');
  calls[1].progress('listing',{cookie:'private',uid:'private'});
  calls[1].reject(new Error('private'));
  await new Promise(resolve=>setImmediate(resolve));
  const retry=await get();
  assert.equal(retry.state,'retryList');
  assert.doesNotMatch(JSON.stringify(retry),/private|png/);
  await bridge(session,account,'web','POST',{action:'retryList',id:b.id,baby});
  assert.equal((await get()).state,'choose');
  assert.equal(calls.length,2);
  await assert.rejects(login(b.id),{status:409});
  await bridge(session,account,'web','DELETE',{id:b.id});
});

test('自然陈述可记奶量、跨日睡眠时长及入睡和醒来，忽略问题、计划和否定',()=>{
  const time=Date.parse('2026-12-26T14:59:00+08:00');
  const parse=(query,t=time)=>parseSpeakerEvent({query,time:t},t-1,t);
  for (const query of ['宝宝刚刚喝奶了一百毫升','宝宝刚喝了100ml奶','刚才给宝宝喂奶了100毫升','小爱同学，宝宝刚才喝奶100毫升。']) {
    assert.equal(parse(query)?.amount,100,query);
  }
  const t=time-60000;
  for (const q of ['小宝宝睡了一小时','宝宝睡了一小时','刚刚宝宝睡了一小时','小爱同学，小宝宝睡了一个小时。']) {
    const event=parse(q,t);
    assert.equal(event?.kind,'sleep',q);
    assert.equal(event.minutes,60);
    assert.equal(event.at,'2026-12-26T13:58:00');
  }
  assert.equal(parse('刚刚小宝宝喝奶一百毫升').amount,100);
  for (const q of ['小宝宝睡了一小时吗','小宝宝没睡一小时','小宝宝睡一小时够不够','小宝宝一会儿要睡一小时'])
    assert.equal(parse(q),null,q);
  assert.deepEqual(parse('宝宝刚才睡了一小时',t),{
    kind:'sleep',minutes:60,at:'2026-12-26T13:58:00',endAt:'2026-12-26T14:58:00',requestId:String(t)
  });
  assert.equal(parse('宝宝睡了一个半小时',Date.parse('2026-12-26T00:15:00+08:00')).at,'2026-12-25T22:45:00');
  assert.equal(parse('记录宝宝睡了半个小时').minutes,30);
  assert.equal(parse('宝宝睡了一小时二十分钟').minutes,80);
  assert.equal(parse('宝宝刚刚睡着了').endAt,null);
  assert.equal(parse('宝宝醒来了').kind,'wake');
  for(const q of ['宝宝没睡着','宝宝睡了吗','宝宝刚才睡了一小时吗','宝宝喝奶了100毫升？','宝宝要睡一个小时','宝宝刚才没喝奶100毫升','宝宝睡了多久','我睡了一小时','宝宝睡了0分钟','宝宝睡了半天','宝宝睡了48小时','宝宝喝奶了100毫升又睡了一小时','宝宝睡了一个小时再喂奶','宝宝喝奶了100毫升够不够']) assert.equal(parse(q),null,q);
});

test('小漪只接收近期宝宝口述及相关改口，保留原句，过滤无关对话',async()=>{
  const {voiceInput}=await import('../speaker-chat.js');
  const parse=(query,time=1000)=>voiceInput({query,time},500,2000);
  assert.equal(parse('小爱同学，宝宝刚才睡了一个小时').text,'宝宝刚才睡了一个小时');
  assert.ok(parse('不对，是半小时').fix);
  for (const text of ['换尿布','记录一下换尿布','记录宝宝换了一次尿布','宝宝换了拉拉裤']) assert.equal(parse(text)?.text,text);
  for (const text of ['换尿布吗','提醒我换尿布','我没换尿布']) assert.equal(parse(text),null);
  for(const text of ['我睡了一小时','记录会议一个小时','宝宝睡了吗','播放宝宝睡眠音乐','宝宝喝了多少奶','不要记录宝宝睡了半小时','打开卧室灯','宝宝明天要睡一小时','验证码是123456']) assert.equal(parse(text),null,text);
  assert.equal(parse('宝宝睡了一小时',500),null);
});

test('开启小漪后音箱原话进入同一对话，重轮询不重写，过滤无关内容',async()=>{
  const baby=randomUUID(),account=randomUUID(),turns=[],events=[],prompts=[];
  const device={id:'speaker',key:'device',name:'卧室'};
  const rows=[];
  const cloud={loginCode:async()=>({image:'png'}),scan:async()=>({uid:'mi',devices:[device]}),recent:async()=>rows};
  const db={query:async(sql,args)=>{
    if (sql.startsWith('insert into baby_record.records')) events.push(args[2]);
    if (sql.startsWith('select id from baby_record.chat_turns')) return {rowCount:0,rows:[]};
    if (sql.startsWith('insert into baby_record.chat_turns')) turns.push(args);
    return {rowCount:1,rows:sql.startsWith('insert into baby_record.sessions')?[{expiresAt:new Date(Date.now()+60000)}]:[]};
  }};
  const bridge=createBridge((hash,account,fn)=>fn(db),r=>({...r,id:randomUUID()}),cloud,5,
    async (_,thread,text)=>{prompts.push(text);return {action:'add',kind:'sleep',value:60};});
  const call=(method,body={})=>bridge(fn=>fn(db,{id:account}),account,'web',method,body);
  const {id}=await call('POST',{action:'login',baby});
  const state=await call('POST',{action:'bind',baby,id,devices:['device'],voiceChat:true});
  assert.equal(state.voiceChat,true);
  await new Promise(r=>setTimeout(r,20));
  const time=Date.now();
  rows.push({query:'小爱同学，宝宝刚才睡了一个小时',time},{query:'播放儿歌',time:time-1});
  await new Promise(r=>setTimeout(r,40));
  await call('DELETE',{id});
  assert.deepEqual(prompts,['宝宝刚才睡了一个小时']);
  assert.equal(turns.length,1);
  assert.equal(turns[0][0],baby);
  assert.equal(turns[0][3],prompts[0]);
  assert.equal(turns[0][5],events[0].id);
  assert.equal(+turns[0][6],time);
});
