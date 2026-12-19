import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

// Run with npm test. The fixture lives entirely inside a rolled-back transaction.
test('隔离账号、宝宝、聊天与记录，撤销记录保留原对话', async () => {
  const db = new pg.Client({
    host: process.env.BABY_DB_HOST, user: 'baby_record_api', database: 'postgres',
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
    await rows(`insert into baby_record.chat_turns(baby_id,thread_id,id,question,answer,record_id)
      values ($1,$2,$3,'睡了','已记录','one')`,[first,randomUUID(),randomUUID()]);
    const b = await create();
    await createBaby('B1');
    assert.deepEqual(await readAvatar(first),[]);
    assert.deepEqual(await rows('select id from baby_record.accounts'),[{id:b.account}]);
    assert.deepEqual(await rows('select * from baby_record.records'),[]);
    assert.deepEqual(await rows('select * from baby_record.chat_turns'),[]);
    assert.deepEqual(await rows("update baby_record.babies set profile=profile where id=$1 returning id",[first]),[]);
    assert.deepEqual(await rows('delete from baby_record.records where baby_id=$1 returning id',[first]),[]);
    await db.query('savepoint mismatch');
    await assert.rejects(insertRecord(first,'foreign'),{code:'23503'});
    await db.query('rollback to mismatch');
    await assert.rejects(rows('insert into baby_record.babies(account_id,profile) values ($1,$2)',
      [a.account,{name:'wrong',birthDate:'2026-01-01'}]),{code:'42501'});
    await db.query('rollback to mismatch');
    await identify(a.token);
    await rows('delete from baby_record.records where baby_id=$1',[second]);
    assert.deepEqual(await rows('select record_id from baby_record.chat_turns'),[{record_id:'one'}]);
    await rows('delete from baby_record.records where baby_id=$1',[first]);
    assert.deepEqual(await rows('select record_id from baby_record.chat_turns'),[{record_id:null}]);
    await identify('');
    assert.deepEqual(await rows('select * from baby_record.babies'),[]);
    assert.deepEqual(await rows('select * from baby_record.imports'),[]);
  } finally {
    await db.query('rollback');
    await db.end();
  }
});
