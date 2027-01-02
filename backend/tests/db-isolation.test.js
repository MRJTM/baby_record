import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

// Run with npm test. The fixture lives entirely inside a rolled-back transaction.
test('隔离账号、宝宝、聊天与记录，撤销记录保留原对话', async t => {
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
    assert.deepEqual(await rows('select report_day from baby_record.daily_reports'),[]);
    assert.equal((await rows("select has_table_privilege(current_user,'baby_record.daily_reports','insert') as writes"))[0].writes,false);
    const lessons=()=>rows('select lesson_no from baby_record.lesson_index order by lesson_no');
    assert.deepEqual(await lessons(),[]);
    const a = await create();
    assert.deepEqual(await rows('select report_day from baby_record.daily_reports'),[]);
    const shared=await lessons();
    assert.ok(shared.length>0);
    assert.equal((await rows("select has_table_privilege(current_user,'baby_record.lesson_index','UPDATE') as can_write"))[0].can_write,false);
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
    assert.deepEqual(await lessons(),shared);
    await createBaby('B1');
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
    // Drive the real chat transaction with the current test identity. All
    // turns and notes below share the outer rollback, including multi-entry saves.
    process.env.DEEPSEEK_API_KEY = '';
    const {chat,changeRecord} = await import('../server.js');
    // The same-day 03:00 bath must be in the past even during overnight CI.
    t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-01-02T12:00:00+08:00')});
    const talk = (baby,text,id=randomUUID()) => chat(fn=>fn(db),baby,{text,id,threadId:randomUUID()});
    for (const text of ['12 点瓶喂 120 毫升','母乳喂养，从 10 点 50 到 11 点 20']) {
      await assert.rejects(talk(first,text),/旧版快捷示例未发送/);
    }
    assert.equal((await rows('select id from baby_record.records')).length,0);
    const batch = '2026年10月12日上午九点半打了乙肝疫苗，2026年10月13号做了体检，身高60厘米，体重9斤，头围39厘米';
    const key = randomUUID();
    const saved = await talk(first,batch,key);
    assert.deepEqual(saved.records.map(r=>r.type),['vaccine','checkup']);
    assert.equal(saved.records[0].vaccineName,'乙肝疫苗');
    assert.equal((await talk(first,batch,key)).records[0].vaccineName,'乙肝疫苗');
    assert.equal(saved.records[0].startAt,'2026-10-12T09:30:00');
    assert.equal(saved.records[1].dateOnly,true);
    assert.deepEqual((await talk(first,batch,key)).recordIds,saved.recordIds);
    const milestone=await talk(first,'2026年10月20日宝宝第一次翻身了');
    assert.equal(milestone.record.type,'other');
    assert.match((await talk(first,'上次体检结果怎么样？')).reply,/头围39厘米/);
    assert.match((await talk(first,'宝宝第一次翻身是哪天？')).reply,/2026-10-20/);
    assert.match((await talk(first,'上次接种了什么疫苗？')).reply,/乙肝/);
    assert.doesNotMatch((await talk(second,'上次接种了什么疫苗？')).reply,/乙肝/);
    assert.equal((await rows('select id from baby_record.records where baby_id=$1',[first])).length,3);
    await rows('delete from baby_record.records where baby_id=$1 and id=$2',[first,saved.records[0].id]);
    assert.doesNotMatch((await talk(first,'上次接种了什么疫苗？')).reply,/乙肝/);
    assert.match((await talk(first,'上次体检结果怎么样？')).reply,/头围39厘米/);
    // Independent threads for each message, same authorized baby.
    const start=await talk(second,'他1点开始睡');
    const feedId=randomUUID();
    const milk=await talk(second,'2点给他喂了20ml奶粉',feedId);
    assert.equal(milk.record.amountMl,20);
    assert.equal(milk.sleepUpdates[0].id,start.record.id);
    assert.equal(milk.sleepUpdates[0].endAt.slice(11,16),'02:00');
    assert.equal((await talk(second,'2点给他喂了20ml奶粉',feedId)).record.id,milk.record.id);
    const wake=await talk(second,'他4点醒了');
    assert.match(wake.reply,/01:00–02:00.*60 分钟/);
    assert.equal(wake.record,null);
    assert.match((await talk(second,'今天睡了多久？')).reply,/60 分钟/);
    const stored=await rows('select data from baby_record.records where baby_id=$1',[second]);
    assert.equal(stored.length,2);
    assert.equal(stored.find(r=>r.data.type==='sleep').data.inferredWake.id,milk.record.id);
    const at=milk.record.startAt.slice(0,11)+'02:30:00';
    const edit=await changeRecord(db,second,{startAt:at,endAt:at},milk.record.id);
    assert.equal(edit.sleepUpdates[0].endAt,at);
    const undo=await changeRecord(db,second,null,milk.record.id);
    assert.equal(undo.sleepUpdates[0].endAt,null);
    const bath=await talk(second,'三点开始洗澡');
    assert.equal(bath.sleepUpdates[0].endAt.slice(11,16),'03:00');
    const meds=await talk(second,'昨天早上八点宝宝吃了维生素 B3 一粒和维生素 D4 两滴');
    assert.deepEqual(meds.records.map(r=>r.type),['medication','medication']);
    assert.deepEqual(meds.records.map(r=>r.medicationDose),['一粒','两滴']);
    assert.match((await talk(second,'昨天维生素B3是什么时候吃的？')).reply,/08:00.*B3.*一粒/);
    assert.doesNotMatch((await talk(first,'昨天吃了维生素B3吗？')).reply,/一粒/);
    const entry=meds.records[0];
    const updated=await changeRecord(db,second,{...entry,medicationDose:null,note:''},entry.id);
    assert.equal(updated.record.medicationDose,null);
    assert.match((await talk(second,'上次吃B3是几点？')).reply,/用量未填/);
    await changeRecord(db,second,null,entry.id);
    assert.match((await talk(second,'上次吃B3是几点？')).reply,/没查到/);
    assert.match((await talk(second,'上次吃D4是几点？')).reply,/两滴/);
    const manual=await chat(fn=>fn(db),first,{id:randomUUID(),threadId:randomUUID(),text:'12 点瓶喂 120 毫升',submitted:true});
    assert.equal(manual.record.amountMl,120);
    await identify('');
    assert.deepEqual(await rows('select * from baby_record.babies'),[]);
    assert.deepEqual(await rows('select * from baby_record.imports'),[]);
  } finally {
    await db.query('rollback');
    await db.end();
  }
});
