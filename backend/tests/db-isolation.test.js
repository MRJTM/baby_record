import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { authorizeSpeaker, grantHash, recordSpeakerEvent } from '../xiaoai.js';
import { voiceInput, speakerChat } from '../speaker-chat.js';
import { parseSpeakerEvent } from '../local-speaker.js';

// Run with npm test. The fixture lives entirely inside a rolled-back transaction.
test('隔离账号、宝宝、聊天与记录，撤销记录保留原对话', async () => {
  const pooled=process.env.BABY_DB_HOST.endsWith('.pooler.supabase.com');
  const db = new pg.Client({
    host: process.env.BABY_DB_HOST, port:pooled?6543:5432, database: 'postgres',
    user:pooled?'baby_record_api.'+process.env.BABY_DB_PROJECT:'baby_record_api',
    password: process.env.BABY_DB_PASSWORD, connectionTimeoutMillis: 15000,
    ssl: { ca: readFileSync(new URL('../supabase-ca.crt', import.meta.url), 'utf8'), rejectUnauthorized: true },
  });
  await db.connect();
  const rows = async (sql, params) => (await db.query(sql,params)).rows;
  const identify = async (session, name='') => rows(`select set_config('baby_record.token_hash',$1,true),
    set_config('baby_record.username',$2,true)`,[session,name]);
  async function create() {
    const token = randomBytes(32).toString('hex');
    const name = randomUUID();
    await identify(token,name);
    const [account] = await rows("insert into baby_record.accounts(username,password_hash) values ($1,'test-only') returning id",[name]);
    await rows('insert into baby_record.sessions(account_id,token_hash) values ($1,$2)',[account.id,token]);
    await identify(token);
    return { token, account:account.id };
  }
  const createBaby = async name => (await rows('insert into baby_record.babies(profile) values ($1) returning id',
    [{name,birthDate:'2026-10-01'}]))[0].id;
  const insertRecord = (baby, id) => rows('insert into baby_record.records(baby_id,id,data) values ($1,$2,$3)',
    [baby,id,{id,type:'sleep',startAt:'2026-11-03T15:30:00'}]);
  try {
    await db.query('begin');
    const a = await create();
    const first = await createBaby('A1');
    const second = await createBaby('A2');
    await rows('update baby_record.babies set profile=profile || $2::jsonb where id=$1',[first,{avatar:'bunny'}]);
    const readAvatar = id => rows("select profile->>'avatar' as avatar from baby_record.babies where id=$1",[id]);
    assert.deepEqual(await readAvatar(first),[{avatar:'bunny'}]);
    assert.deepEqual(await readAvatar(second),[{avatar:null}]);
    await insertRecord(first,'one');
    await insertRecord(second,'one');
    const upload=randomUUID();
    await rows(`insert into baby_record.chat_turns(baby_id,thread_id,id,question,answer,record_id)
      values ($1,$2,$3,'睡了','已记录','one')`,[first,randomUUID(),upload]);
    const addImage=baby=>rows(`insert into baby_record.library_images(baby_id,id,title,photo,preview)
      values ($1,$2,'fixture',$3,$3)`,[baby,upload,Buffer.alloc(80)]);
    await addImage(first);
    await rows('insert into baby_record.library_sources(baby_id,turn_id,image_id) values ($1,$2,$2)',[first,upload]);
    await rows('savepoint wrong_baby');
    await assert.rejects(addImage(second),{code:'23503'});
    await rows('rollback to wrong_baby');
    const b = await create();
    await createBaby('B1');
    const job=randomUUID();
    await rows("insert into baby_record.speaker_relay(id,destination,request) values($1,repeat('0',64),'test')",[job]);
    await identify(a.token);
    assert.deepEqual(await rows('select request from baby_record.speaker_relay where id=$1',[job]),[]);
    assert.deepEqual(await rows('delete from baby_record.speaker_relay where id=$1 returning id',[job]),[]);
    await identify(b.token);
    assert.deepEqual(await rows('update baby_record.speaker_relay set claimed=true where id=$1 returning id',[job]),[]);
    assert.deepEqual(await rows('delete from baby_record.speaker_relay where id=$1 returning id',[job]),[{id:job}]);
    assert.deepEqual(await readAvatar(first),[]);
    assert.deepEqual(await rows('select id from baby_record.accounts'),[{id:b.account}]);
    assert.deepEqual(await rows('select * from baby_record.records'),[]);
    assert.deepEqual(await rows('select * from baby_record.chat_turns'),[]);
    assert.deepEqual(await rows('select * from baby_record.library_images'),[]);
    assert.deepEqual(await rows('select * from baby_record.library_sources'),[]);
    assert.deepEqual(await rows('update baby_record.library_images set enabled=true returning id'),[]);
    assert.deepEqual(await rows('delete from baby_record.library_images returning id'),[]);
    assert.deepEqual(await rows("update baby_record.babies set profile=profile where id=$1 returning id",[first]),[]);
    assert.deepEqual(await rows('delete from baby_record.records where baby_id=$1 returning id',[first]),[]);
    await db.query('savepoint mismatch');
    await assert.rejects(insertRecord(first,'foreign'),{code:'23503'});
    await db.query('rollback to mismatch');
    await assert.rejects(rows('insert into baby_record.babies(account_id,profile) values ($1,$2)',
      [a.account,{name:'wrong',birthDate:'2026-01-01'}]),{code:'42501'});
    await db.query('rollback to mismatch');
    await identify(a.token);
    assert.deepEqual(await rows('select id from baby_record.library_images'),[{id:upload}]);
    await rows('delete from baby_record.library_images where baby_id=$1',[first]);
    assert.deepEqual(await rows('select * from baby_record.library_sources'),[]);
    await rows('delete from baby_record.records where baby_id=$1',[second]);
    assert.deepEqual(await rows('select record_id from baby_record.chat_turns'),[{record_id:'one'}]);
    await rows('delete from baby_record.records where baby_id=$1',[first]);
    assert.deepEqual(await rows('select record_id from baby_record.chat_turns'),[{record_id:null}]);
    const scope={account_id:a.account,baby_id:second,user_id:'test',device_id:'box',app_id:'test',
      secret:randomBytes(32).toString('base64')};
    await identify(b.token);
    await assert.rejects(authorizeSpeaker(db,scope,b.account,second,true,168),{status:403});
    await identify(a.token);
    await authorizeSpeaker(db,scope,a.account,second,true,168);
    const command=parseSpeakerEvent({time:Date.now(),query:'记录宝宝喝奶一百三十五毫升'},Date.now()-1000);
    const submit=()=>recordSpeakerEvent(db,scope,command,item=>({...item,id:randomUUID()}));
    await submit();
    await submit();
    const feeds=()=>rows("select baby_id,data->>'amountMl' as amount from baby_record.records");
    assert.deepEqual(await feeds(),[{baby_id:second,amount:'135'}]);
    await identify(b.token);
    assert.deepEqual(await feeds(),[]);
    await identify(a.token);
    await rows('delete from baby_record.records where baby_id=$1',[second]);
    await submit();
    assert.deepEqual(await feeds(),[]);
    const submitPhrase=(query,clock)=>{
      const time=Date.parse('2026-12-26T'+clock+':00+08:00');
      const event=parseSpeakerEvent({time,query},time-100,time);
      return recordSpeakerEvent(db,scope,event,(item,existing)=>({...existing,...item,id:existing?.id??randomUUID()}));
    };
    for(let repeat=0;repeat<2;repeat++){
      await submitPhrase('宝宝刚才睡了一小时','14:58');
      await submitPhrase('宝宝刚刚喝奶了一百毫升','14:59');
      await submitPhrase('宝宝睡着了','15:03');
      await submitPhrase('宝宝刚刚睡着了','15:04');
      await submitPhrase('宝宝醒了','15:22');
    }
    const events=await rows("select data from baby_record.records where baby_id=$1 order by data->>'startAt'",[second]);
    assert.deepEqual(events.map(({data:d})=>[d.type,d.startAt.slice(11,16),d.endAt?.slice(11,16),d.amountMl]),[
      ['sleep','13:58','14:58',undefined],['feeding','14:59',undefined,100],['sleep','15:03','15:22',undefined]
    ]);
    assert.equal((await rows('select id from baby_record.records where baby_id=$1',[first])).length,0);
    await submitPhrase('小宝宝睡了一小时','16:59');
    const repeated=await submitPhrase('刚刚宝宝睡了一小时','17:00');
    assert.match(repeated.response.to_speak.text,/未重复记录/);
    const sleeps=await rows("select data from baby_record.records where baby_id=$1 and data->>'type'='sleep' and data->>'startAt'>='2026-12-26T15:59:00'",[second]);
    assert.deepEqual(sleeps.map(r=>[r.data.startAt,r.data.endAt]),[['2026-12-26T15:59:00','2026-12-26T16:59:00']]);
    const voice=async(query,clock,plan)=>{
      const time=Date.parse('2026-12-27T'+clock+':00+08:00');
      const input=voiceInput({query,time},time-1,time);
      assert.ok(input,query);
      return speakerChat(fn=>fn(db),scope,input,parseSpeakerEvent({query,time},time-1,time),
        (item,old)=>({...old,...item,id:old?.id||randomUUID(),updatedAt:clock}),
        async (_,thread,question,{speaker})=>{
          assert.equal(question,input.text);
          assert.ok(!JSON.stringify(speaker).includes(scope.secret));
          if (plan?.action==='correct') assert.ok(speaker.recent.length);
          return plan;
        });
    };
    const voiceRecords=()=>rows("select data from baby_record.records where baby_id=$1 and data->>'startAt'>='2026-12-27'",[second]);
    const voiceTurns=()=>rows("select question,record_id,thread_id from baby_record.chat_turns where baby_id=$1 and id::text like 'a10a1___-____-8%' order by created_at",[second]);
    const say='小爱同学，宝宝刚才睡了一个小时';
    await voice(say,'15:59',{action:'add',kind:'sleep',value:60});
    await voice(say,'15:59',null);
    const [{data:nap}]=await voiceRecords();
    assert.equal(nap.startAt,'2026-12-27T14:59:00');
    assert.match(await voice('刚刚宝宝睡了一小时','16:00',{action:'repeat',kind:'sleep',value:60}),/重叠/);
    assert.match(await voice('不对，是半小时','16:01',{action:'correct',kind:'sleep',value:30}),/已更正/);
    const turns=await voiceTurns();
    assert.deepEqual(turns.map(t=>t.question),['宝宝刚才睡了一个小时','刚刚宝宝睡了一小时','不对，是半小时']);
    assert.equal(new Set(turns.map(t=>t.thread_id)).size,1);
    assert.deepEqual(turns.map(t=>t.record_id),[nap.id,null,nap.id]);
    assert.deepEqual((await voiceRecords()).map(({data:d})=>[d.id,d.startAt,d.endAt]),[[nap.id,'2026-12-27T15:29:00','2026-12-27T15:59:00']]);
    assert.match(await voice('不对，是四十分钟','16:02',{action:'correct',kind:'sleep',value:90}),/没改/);
    await rows("update baby_record.records set data=data-'voiceThread' where baby_id=$1 and id=$2",[second,nap.id]);
    assert.match(await voice('不对，是四十分钟','16:03',null),/没改/);
    assert.equal(await voice('不对，是五十分钟','16:10',null),null);
    assert.match(await voice('小宝宝睡了十分钟','16:15',null),/10 分钟/);
    assert.match(await voice('宝宝刚才喝了100毫升奶','16:16',null),/100 毫升/);
    assert.match(await voice('不对，是一百二十毫升','16:17',{action:'correct',kind:'bottle',value:120}),/120 毫升/);
    assert.match(await voice('宝宝尿了','16:18',{action:'add',kind:'wet'}),/小便/);
    assert.match(await voice('宝宝睡着了','16:19',null),/入睡/);
    assert.match(await voice('宝宝醒了','16:30',null),/11 分钟/);
    assert.equal((await voiceRecords()).length,5);
    assert.match(await voice('宝宝睡了一个小时，不对，是半小时','17:25',{action:'add',kind:'sleep',value:30}),/30 分钟/);
    assert.equal((await voiceRecords()).length,6);
    for (const plan of [{action:'clarify'},null]) {
      await voice('记录宝宝换了一次尿布','17:35',plan);
    }
    assert.match(await voice('记录一下换尿布','18:15',{action:'add',kind:'wet'}),/18:15 换尿布一次/);
    assert.match(await voice('宝宝换了一片纸尿裤','18:25',null),/18:25 换尿布一次/);
    assert.match(await voice('今天下午三点半换了尿布','18:35',null),/15:30 换尿布一次/);
    const diapers=(await voiceRecords()).map(r=>r.data).filter(d=>d.type==='diaper' && !d.diaperKind);
    assert.deepEqual(diapers.map(d=>d.startAt.slice(11)).sort(),['15:30:00','17:35:00','18:15:00','18:25:00']);
    assert.ok(diapers.every(d=>d.startAt===d.endAt && d.diaperKind===null));
    await identify(b.token);
    assert.deepEqual(await voiceTurns(),[]);
    await identify(a.token);
    await authorizeSpeaker(db,scope,a.account,second,false);
    await identify(grantHash(scope));
    assert.deepEqual(await rows('select * from baby_record.babies'),[]);
    await identify('');
    assert.deepEqual(await rows('select * from baby_record.babies'),[]);
    assert.deepEqual(await rows('select * from baby_record.imports'),[]);
  } finally {
    await db.query('rollback');
    await db.end();
  }
});
