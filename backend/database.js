import pg from 'pg';
import { readFileSync } from 'node:fs';
import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

if (!process.env.BABY_DB_HOST || !process.env.BABY_DB_PASSWORD) throw new Error('请配置宝宝记录数据库');
const pooled = process.env.BABY_DB_HOST.endsWith('.pooler.supabase.com');
const pool = new pg.Pool({
  host: process.env.BABY_DB_HOST, port: pooled ? 6543 : 5432,
  user: pooled ? 'baby_record_api.'+process.env.BABY_DB_PROJECT : 'baby_record_api', database: 'postgres',
  password: process.env.BABY_DB_PASSWORD, max: pooled ? 2 : 5, idleTimeoutMillis: pooled ? 10000 : 120000,
  connectionTimeoutMillis: 15000, ...(pooled ? {} : {statement_timeout: 12000}),
  ssl: { ca: readFileSync(new URL('./supabase-ca.crt', import.meta.url), 'utf8'), rejectUnauthorized: true },
});
pool.on('error', error => console.error('数据库连接异常', error.code));
export const digest = text => createHash('sha256').update(text).digest('hex');
export function fail(status, message) { throw Object.assign(new Error(message), { status }); }

// All context is transaction-local. A pooled connection cannot inherit the last family's identity.
async function transaction(token, username, claim, fn, speakerGrant) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query(`select set_config('baby_record.token_hash',$1,true),
      set_config('baby_record.username',$2,true), set_config('baby_record.claim_hash',$3,true)`,
      [speakerGrant ?? digest(token), username, claim ? digest(claim) : '']);
    const value = await fn(db);
    await db.query('commit');
    return value;
  } catch (error) {
    await db.query('rollback').catch(() => {});
    throw error;
  } finally { db.release(); }
}

const derive = promisify(argon2);
async function hashPassword(password, salt) {
  return derive('argon2id', { message: Buffer.from(password), nonce: salt,
    memory: 65536, passes: 3, parallelism: 1, tagLength: 32 });
}
export async function authenticate({ username, password }, register) {
  username = typeof username === 'string' ? username.normalize('NFKC').trim().toLowerCase() : '';
  if (!/^[\p{L}\p{N}_.@-]{3,40}$/u.test(username)) fail(400, '账号需为 3–40 个字，可用中文、字母、数字或 _.@-');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail(400, '密码需为 8–128 位');
  const token = randomBytes(32).toString('hex');
  return transaction(token, username, '', async db => {
    let user;
    if (register) {
      const salt = randomBytes(16);
      const key = await hashPassword(password, salt);
      const encoded = ['argon2id-v1', salt.toString('hex'), key.toString('hex')].join('$');
      const result = await db.query(`insert into baby_record.accounts(username,password_hash)
        values ($1,$2) on conflict (username) do nothing returning id,username`, [username, encoded]);
      user = result.rows[0];
      if (!user) fail(409, '这个账号已被注册，请直接登录或换一个账号');
    } else {
      const result = await db.query('select id,username,password_hash from baby_record.accounts where username=$1', [username]);
      const row = result.rows[0];
      const [,salt,expected] = row?.password_hash.split('$') || [];
      const key = await hashPassword(password, salt ? Buffer.from(salt,'hex') : randomBytes(16));
      if (!row || !timingSafeEqual(key, Buffer.from(expected,'hex'))) fail(401, '账号或密码不正确');
      user = { id: row.id, username: row.username };
    }
    await db.query('insert into baby_record.sessions(token_hash,account_id) values ($1,$2)', [digest(token),user.id]);
    return { token, user };
  });
}

export async function withSession(token, expectedAccount, fn, claim = '') {
  if (!token) fail(401, '请先登录');
  return transaction(token, '', claim, async db => {
    const { rows: [user] } = await db.query('select id,username from baby_record.accounts where id=baby_record.owner_id()');
    if (!user || (expectedAccount && expectedAccount !== user.id)) fail(401, '账号已切换或登录已过期，请刷新');
    return fn(db, user);
  });
}

export async function withSpeakerGrant(grant,account,fn) {
  return transaction(null,'','',async db=>{
    const {rowCount}=await db.query(`select token_hash from baby_record.sessions
      where token_hash=$1 and account_id=$2 and expires_at>now()`,[grant,account]);
    if (!rowCount) fail(403,'请先在宝宝成长记授权音箱');
    return fn(db);
  },grant);
}

// The worker can only see the relay queue for its own destination. No family
// identity is installed in this transaction.
export async function relayTransaction(access,fn) {
  return transaction(null,'','',async db=>{
    await db.query("select set_config('baby_record.relay',$1,true)",[access]);
    return fn(db);
  },'');
}

export async function claimImport(db) {
  // Atomic redemption. Rollback preserves the code if any row fails validation.
  const { rows: [archive] } = await db.query('delete from baby_record.imports returning profile,records');
  if (!archive) fail(404, '导入码无效或已被使用');
  const { rows: [baby] } = await db.query('insert into baby_record.babies(profile) values ($1) returning id', [archive.profile]);
  await db.query(`insert into baby_record.records(baby_id,id,data)
    select $1, item->>'id', item from jsonb_array_elements($2::jsonb) item`, [baby.id,JSON.stringify(archive.records)]);
  return { id: baby.id, count: archive.records.length };
}

export async function babyData(db, id) {
  const { rows: [baby] } = await db.query(`select b.id, b.profile,
    coalesce((select jsonb_agg(r.data order by r.data->>'startAt',r.data->>'createdAt',r.id) from baby_record.records r
      where r.account_id=b.account_id and r.baby_id=b.id),'[]') records,
    coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'threadId',t.thread_id,'question',t.question,
      'reply',t.answer,'recordId',t.record_id,'time',t.created_at) order by t.created_at)
      from baby_record.chat_turns t where t.account_id=b.account_id and t.baby_id=b.id),'[]') turns
    from baby_record.babies b where b.id=$1`, [id]);
  if (!baby) fail(404, '没有找到这个宝宝');
  return baby;
}
