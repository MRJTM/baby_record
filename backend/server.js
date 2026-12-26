import { webSource } from '../deploy/web-files.mjs';
import { growthError, currentBatchReply } from './growth.js';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';

const dir = path.dirname(fileURLToPath(import.meta.url));
const hosted = process.env.VERCEL === '1';
const config = path.join(dir, '.env');
if (!hosted && existsSync(config)) process.loadEnvFile(config);
process.env.TZ = 'Asia/Shanghai';
const { authenticate, withSession, withSpeakerGrant, babyData, claimImport, fail, digest } = await import('./database.js');
const { trialConfig, verifiedCommand, grantHash, authorizeSpeaker, recordSpeakerEvent } = await import('./xiaoai.js');
const { validId, validJPEG, imageRequest, attachLibrary, readLibrary, linkSources } = await import('./library.js');
const { ask, reviewTurn } = await import('./agent.js');

const localSpeaker = hosted ? null : (await import('./local-speaker.js')).createBridge(withSpeakerGrant,normalizeRecord);
const PORT = Number(process.env.PORT || 18787);
const HOST = '127.0.0.1';
const invite = process.env.BABY_INVITE_CODE || '';
if (hosted && invite.length < 12) throw new Error('必须配置家庭邀请码');
const model = process.env.DEEPSEEK_API_KEY ? process.env.DEEPSEEK_MODEL || 'deepseek-flash' : null;
const TYPES = new Set(['feeding','sleep','diaper','growth','other']);

function cleanText(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeRecord(input, existing = {}) {
  if (!input || typeof input !== 'object') fail(400, '记录内容不能为空');
  const type = input.type || existing.type;
  if (!TYPES.has(type)) fail(400, '不支持的记录类型');
  const startAt = cleanText(input.startAt || existing.startAt, 30);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(startAt)) fail(400, '请提供正确的开始时间');
  const endAt = cleanText(input.endAt === undefined ? existing.endAt : input.endAt, 30) || null;
  if (![startAt, endAt].every(x => !x || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(x) && Number.isFinite(Date.parse(x)))) ||
      (endAt && new Date(endAt) < new Date(startAt))) fail(400, '记录时间无效');
  const now = new Date().toISOString();
  const value = (key) => Object.prototype.hasOwnProperty.call(input, key) ? input[key] : existing[key];
  if (type === 'growth') {
    const heightCm = value('heightCm') ?? null;
    const weightKg = value('weightKg') ?? null;
    const error = growthError(heightCm,weightKg);
    if (error) fail(400,error);
    if (new Date(startAt).toLocaleDateString('sv-SE') !== startAt.slice(0,10) ||
        startAt.slice(0,10) > new Date().toLocaleDateString('sv-SE')) fail(400,'请核对测量日期');
    return {
      id:existing.id || randomUUID(),type,startAt,endAt:startAt,heightCm,weightKg,
      note:cleanText(value('note'),500),source:existing.source || input.source || 'manual',
      createdAt:existing.createdAt || now,updatedAt:now,
    };
  }
  const amount = value('amountMl');
  const feedingMethod = value('feedingMethod');
  const side = value('side');
  const diaperKind = value('diaperKind');
  return {
    id: existing.id || randomUUID(),
    type,
    startAt,
    endAt: endAt || (type === 'diaper' || type === 'other' || (type === 'feeding' && feedingMethod === 'bottle') ? startAt : null),
    feedingMethod: ['breast', 'bottle'].includes(feedingMethod) ? feedingMethod : null,
    amountMl: feedingMethod === 'breast' || amount === null || amount === '' || amount === undefined ? null : Math.max(0, Math.min(2000, Number(amount) || 0)),
    side: ['left', 'right', 'both'].includes(side) ? side : null,
    diaperKind: ['wet', 'dirty', 'mixed'].includes(diaperKind) ? diaperKind : null,
    note: cleanText(value('note'), 500),
    source: existing.source || input.source || 'manual',
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
}

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

async function serveStatic(res, pathname) {
  const requested = pathname === '/' ? 'index.html' : pathname.slice(1);
  const source = webSource(requested);
  if (!source) return send(res,404,{error:'页面不存在'});
  const file = path.join(dir,'..',source);
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(content);
  } catch {
    send(res, 404, { error: '页面不存在' });
  }
}

async function bodyOf(req,limit=32000) {
  if (req.method === 'GET') return {};
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '需要 JSON');
  // Vercel can provide a parsed request body. Local Node passes a stream.
  if (hosted && req.body !== undefined) {
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || JSON.stringify(payload).length > limit) fail(400,'请求内容无效');
    return payload;
  }
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) fail(413, '输入太长了');
  }
  try {
    const value = JSON.parse(raw || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  fail(400, '请求内容无效');
}

const presetAvatars = new Set([
  'girl-bow','girl-buns','girl-daisy','boy-curl','boy-cap','boy-bib',
  'bunny','bear','chick','cat','panda','koala', // Previously saved profiles.
]);
function validAvatar(value) {
  if (value === null || presetAvatars.has(value)) return true;
  return validJPEG(value,28000,192,true);
}
function profile(input) {
  const name = cleanText(input.name, 30);
  const birthDate = cleanText(input.birthDate, 10);
  const date = new Date(birthDate);
  if (!name) fail(400,'请先填写宝宝的名字');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !Number.isFinite(+date) ||
      date.toISOString().slice(0,10) !== birthDate || birthDate > new Date().toLocaleDateString('sv-SE')) fail(400,'出生日期无效');
  const data = { name, birthDate, sex: ['男','女'].includes(input.sex) ? input.sex : '', updatedAt:new Date().toISOString() };
  if (input.birthTime !== undefined) {
    const time=input.birthTime;
    if (typeof time!=='string' || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) fail(400,'出生时间请填写到小时和分钟');
    if (time && new Date(birthDate+'T'+time+':00') > new Date()) fail(400,'出生时间不能晚于现在');
    data.birthTime=time;
  }
  // Older app versions omit avatar on PUT. Preserve the saved photo in that case.
  if (input.avatar !== undefined) {
    if (!validAvatar(input.avatar)) fail(400,'头像无效，请重新选择');
    data.avatar = input.avatar;
  }
  return data;
}
// Keep old turns immutable. The per-baby primary key allows exactly one
// manually confirmed recovery per turn, even on concurrent submissions.
const recoveryId = turnId => 'recovered-' + turnId.toLowerCase();
async function readBaby(db, id) {
  const baby = await babyData(db,id);
  await attachLibrary(db,baby);
  const ids = new Set(baby.records.map(r => r.id));
  // The original record_id remains a link for older clients. Each member of
  // a batch also carries the turn ID so removing one never orphans the others.
  const groups = new Map();
  for (const record of baby.records) if (record.chatTurnId) {
    if (!groups.has(record.chatTurnId)) groups.set(record.chatTurnId,[]);
    groups.get(record.chatTurnId).push(record.id);
  }
  baby.turns = baby.turns.map(turn => {
    const recordIds = groups.get(turn.id);
    if (recordIds) return {...turn,recordIds,recordId:recordIds.at(-1),reply:currentBatchReply(turn.reply,recordIds.length)};
    if (!turn.recordId) turn.reply = currentBatchReply(turn.reply,0);
    const key = recoveryId(turn.id);
    if (!turn.recordId && ids.has(key)) return {...turn,recordId:key,reply:'已核对并补记。'};
    return reviewTurn(turn);
  });
  return baby;
}

async function save(db, baby, input, id) {
  if (input.type === 'growth') {
    const {rows:[profile]} = await db.query("select profile->>'birthDate' as birth from baby_record.babies where id=$1",[baby]);
    if (!profile || String(input.startAt).slice(0,10) < profile.birth) fail(400,'测量日期不能早于宝宝的生日');
  }
  if (id) {
    const {rows:[previous]} = await db.query('select data from baby_record.records where baby_id=$1 and id=$2 for update',[baby,id]);
    if (!previous) fail(404,'没有找到这条记录');
    const record = normalizeRecord(input,previous.data);
    if (previous.data.chatTurnId) record.chatTurnId = previous.data.chatTurnId;
    await db.query('update baby_record.records set data=$3 where baby_id=$1 and id=$2',[baby,id,record]);
    return record;
  }
  const record = normalizeRecord(input);
  if (input.source === 'manual' && input.recoverTurn) {
    if (!validId(input.recoverTurn)) fail(400,'请从原对话补记');
    const {rows:[turn]} = await db.query(
      'select record_id,question,answer as reply,created_at as time from baby_record.chat_turns where baby_id=$1 and id=$2',[baby,input.recoverTurn]);
    if (!turn) fail(404,'未找到这条对话');
    if (turn.record_id) fail(409,'已经保存过这条记录，请刷新查看');
    if (!reviewTurn(turn).draft) fail(400,'这条对话没有待核对的记录');
    record.id = recoveryId(input.recoverTurn);
    const result = await db.query('insert into baby_record.records(baby_id,id,data) values ($1,$2,$3) on conflict do nothing',[baby,record.id,record]);
    if (!result.rowCount) fail(409,'这条对话已补记，请刷新查看');
    return record;
  }
  await db.query('insert into baby_record.records(baby_id,id,data) values ($1,$2,$3)',[baby,record.id,record]);
  return record;
}

async function chat(session, babyId, body) {
  const now=new Date();
  const text = cleanText(body.text,2000);
  const { threadId, id } = body;
  if (!validId(id) || !validId(threadId) || !text) fail(400, '请输入聊天内容');
  const baby = await session(db => readBaby(db,babyId));
  const existing = baby.turns.find(turn => turn.id === id);
  if (existing) return {
    ...existing, record:baby.records.find(record => record.id === existing.recordId),
    records:existing.recordIds && baby.records.filter(r => existing.recordIds.includes(r.id)),
  };
  // Do not hold an open database transaction while waiting for the model.
  if (body.imageId && !baby.images.some(i=>i.id===body.imageId && i.enabled)) fail(404,'资料不可用，请重新选择');
  const result = await ask(baby,threadId,text,{now,imageId:body.imageId,library:()=>session(db=>readLibrary(db,babyId)),read:(start,end) => session(async db => {
    const {rows} = await db.query(`select data from baby_record.records
      where baby_id=$1 and account_id=baby_record.owner_id()
      and data->>'startAt' >= $2 and data->>'startAt' < $3
      order by data->>'startAt',id`,[babyId,start+'T00:00',end+'T24:00']);
    return rows.map(row=>row.data);
  })});
  if (!result.reply?.trim()) fail(502,'小漪没有返回内容，请再试一次');
  return session(async db => {
    let record = null, records;
    if (result.records) {
      const {rows:[current]} = await db.query("select profile->>'birthDate' as birth from baby_record.babies where id=$1 for update",[babyId]);
      if (current?.birth !== baby.profile.birthDate) fail(409,'宝宝的出生日期已变化，请刷新后重试');
      records = result.records.map(item => {
        if (item.type !== 'growth' || item.startAt.slice(0,10) < current.birth) fail(400,'请核对测量日期');
        return {...normalizeRecord({...item,source:'agent'}),chatTurnId:id.toLowerCase()};
      });
      await db.query(`insert into baby_record.records(baby_id,id,data)
        select $1, item->>'id', item from jsonb_array_elements($2::jsonb) item`,[babyId,JSON.stringify(records)]);
      record = records.at(-1);
    } else if (result.record) {
      record = await save(db,babyId,{...result.record,source:'agent'});
    }
    const {rows:[turn]} = await db.query(`insert into baby_record.chat_turns
      (baby_id,thread_id,id,question,answer,record_id) values ($1,$2,$3,$4,$5,$6)
      returning created_at as time`,[babyId,threadId,id,text,result.reply,record?.id ?? null]);
    await linkSources(db,babyId,id,result.sources);
    return reviewTurn({ ...turn, id, threadId, imageIds:result.sources?.map(i=>i.id), question:text, reply:result.reply, recordId:record?.id, record,
      records,recordIds:records?.map(r => r.id),engine:result.engine });
  });
}

function cookie(res, token) {
  res.setHeader('Set-Cookie', 'baby_record_sid='+token+'; HttpOnly; Path=/api; SameSite=Strict; Max-Age='+(token ? 2592000 : 0)+(hosted ? '; Secure' : ''));
}
// The local Node server and Vercel fetch handler must verify identical raw bytes.
export async function speakerRequest(method,url,headers,stream) {
  const config=trialConfig();
  if (!config || method!=='POST' || url.pathname!=='/api/xiaoai' || url.search) fail(404,'接口未启用');
  const chunks=[];
  let size=0;
  for await (const chunk of stream || []) {
    size+=chunk.length;
    if (size>32768) fail(413,'请求过长');
    chunks.push(Buffer.from(chunk));
  }
  const command=verifiedCommand(headers,Buffer.concat(chunks),config);
  if (command.reply) return command.reply;
  return withSpeakerGrant(grantHash(config),config.account_id,
    db=>recordSpeakerEvent(db,config,command,normalizeRecord));
}

const attempts = [];
async function api(req,res,url) {
  const route = url.pathname;
  const method = req.method;
  if (method === 'GET' && route === '/api/health') return send(res,200,{ok:true, service:'baby-record',storage:'supabase'});
  if (route==='/api/xiaoai') return send(res,200,await speakerRequest(method,url,req.headers,req));
  if (req.headers['x-baby-client'] !== '1') fail(403,'请从成长记打开');
  const image = route.match(/^\/api\/babies\/([^/]+)\/images(?:\/([^/]+)(?:\/(preview|recognize))?)?$/);
  const body = await bodyOf(req,image && !image[2] && method==='POST' ? 2460000 : 32000);
  const token = req.headers.cookie?.match(/(?:^|;\s*)baby_record_sid=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (method === 'POST' && ['/api/register','/api/login'].includes(route)) {
    while (attempts.length && attempts[0] < Date.now()-60000) attempts.shift();
    if (attempts.length >= 20) fail(429,'操作过于频繁，请稍后再试');
    attempts.push(Date.now());
    if (route === '/api/register' && invite &&
        !timingSafeEqual(Buffer.from(digest(cleanText(body.invite,80))),Buffer.from(digest(invite)))) {
      fail(403,'家庭邀请码无效，请重新输入');
    }
    const auth = await authenticate(body,route === '/api/register');
    cookie(res,auth.token);
    return send(res,200,{user:auth.user,model});
  }
  const account = req.headers['x-baby-account'];
  const session = (fn, claim) => withSession(token,account,fn,claim);
  if (hosted && route==='/api/local-speaker') {
    if (!token || !validId(account)) fail(401,'请先登录宝宝成长记');
    const { relayKeys,relayRequest }=await import('./speaker-relay.js');
    return send(res,200,await relayRequest(relayKeys(process.env.SPEAKER_RELAY_KEY),
      session,account,digest(token),method,body));
  }
  if (!hosted && route==='/api/local-speaker') {
    if (!token || !validId(account)) fail(401,'请先登录宝宝成长记');
    return send(res,200,await localSpeaker(session,account,digest(token),method,body));
  }
  if (route === '/api/logout' && method === 'POST') {
    if (token) await session(db => db.query('delete from baby_record.sessions where token_hash=$1',[digest(token)]));
    cookie(res,'');
    return send(res,200,{ok:true});
  }
  if (route === '/api/session' && method === 'GET') {
    if (!token) return send(res,200,{user:null, inviteRequired:!!invite});
    const data = await session(async (db,user) => {
      const {rows:babies} = await db.query('select id,profile from baby_record.babies order by created_at,id');
      const selected = babies.find(b => b.id === url.searchParams.get('baby')) || babies[0];
      const config=trialConfig();
      const speakerBaby=config?.account_id===user.id ? config.baby_id : undefined;
      return { user, babies, speakerBaby, voiceSync:!hosted||!!process.env.SPEAKER_RELAY_KEY, current:selected ? await readBaby(db,selected.id) : null,
        model };
    });
    return send(res,200,data);
  }
  if (!token) fail(401,'请先登录');
  if (!validId(account)) fail(401,'请刷新后重试');
  const speaker=route.match(/^\/api\/babies\/([a-f0-9-]+)\/xiaoai$/);
  if (speaker && ['POST','DELETE'].includes(method)) {
    return send(res,200,await session(db=>authorizeSpeaker(db,trialConfig(),account,speaker[1],method==='POST')));
  }
  if (image) return send(res,200,await imageRequest(session,image[1],image[2],image[3],method,body));
  if (route === '/api/import' && method === 'POST') {
    const code = cleanText(body.code,80);
    if (!code) fail(400,'请填写导入码');
    return send(res,200,await session(claimImport,code));
  }
  if (route === '/api/babies' && method === 'POST') {
    const data = profile(body);
    return send(res,201,await session(async db => (await db.query(
      'insert into baby_record.babies(profile) values ($1) returning id,profile',[data])).rows[0]));
  }
  const match = route.match(/^\/api\/babies\/([^/]+)(?:\/(records|agent)(?:\/([A-Za-z0-9_-]+))?)?$/);
  if (!match || !validId(match[1])) fail(404,'没有找到宝宝或接口');
  const [,baby,resource,id] = match;
  if (resource === 'agent' && method === 'POST' && !id) return send(res,200,await chat(session,baby,body));
  const result = await session(async db => {
    if (!resource && method === 'GET') return readBaby(db,baby);
    const found = await db.query('select id from baby_record.babies where id=$1',[baby]);
    if (!found.rowCount) fail(404,'没有找到这个宝宝');
    if (!resource && method === 'PUT') return (await db.query(
      'update baby_record.babies set profile=profile || $2::jsonb where id=$1 returning id,profile',[baby,profile(body)])).rows[0];
    if (resource === 'records') {
      if (method==='GET' && id==='speaker') {
        const day=url.searchParams.get('day');
        if (!/^\d{4}-\d\d-\d\d$/.test(day)) fail(400,'日期无效');
        const {rows}=await db.query(`select r.data as record, t.id,t.thread_id as "threadId",t.created_at as time,
          t.question,t.answer as reply,t.record_id as "recordId" from baby_record.records r
          left join baby_record.chat_turns t on t.account_id=r.account_id and t.baby_id=r.baby_id and t.record_id=r.id
          where r.account_id=baby_record.owner_id() and r.baby_id=$1 and r.data->>'source'='xiaoai'
          and r.data->>'startAt'>=$2 and r.data->>'startAt'<$3 order by r.data->>'startAt',r.id`,
          [baby,day+'T00:00',day+'T24:00']);
        // Include turns with no record (clarifications and repeats), and naps
        // which started yesterday. Keep legacy rows unchanged for older PWAs.
        const {rows:turns}=await db.query(`select t.id,t.thread_id as "threadId",t.created_at as time,
          t.question,case when t.record_id is null and r.id is not null then '已核对并补记。' else t.answer end as reply,
          r.id as "recordId",r.data as record
          from baby_record.chat_turns t left join baby_record.records r
          on r.account_id=t.account_id and r.baby_id=t.baby_id and r.id=coalesce(t.record_id,'recovered-'||t.id::text)
          where t.account_id=baby_record.owner_id() and t.baby_id=$1 and t.id::text like 'a10a1___-____-8%'
          and t.created_at>=$2::timestamptz and t.created_at<$2::timestamptz+interval '24 hours'
          order by t.created_at`,[baby,day+'T00:00:00+08:00']);
        return {rows,turns};
      }
      if ((!id && method === 'POST') || (id && method === 'PUT')) return save(db,baby,{...body,source:'manual'},id);
      if (id && method === 'DELETE') {
        const removed = await db.query('delete from baby_record.records where baby_id=$1 and id=$2',[baby,id]);
        if (!removed.rowCount) fail(404,'没有找到这条记录');
        return {ok:true};
      }
    }
    fail(404,'接口不存在');
  });
  return send(res,200,result);
}

export async function handler(req,res) {
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
  try {
    const origin = (hosted ? 'https://' : 'http://')+req.headers.host;
    if ((!hosted && !['127.0.0.1:'+PORT,'localhost:'+PORT].includes(req.headers.host)) ||
        (req.headers.origin && req.headers.origin !== origin)) fail(403,'来源无效');
    const url = new URL(req.url,origin);
    if (hosted && url.pathname === '/api/handler' && url.searchParams.has('route')) {
      url.pathname = '/api/' + url.searchParams.get('route');
    }
    if (url.pathname.startsWith('/api/')) await api(req,res,url);
    else if (!hosted) await serveStatic(res,url.pathname);
    else fail(404,'接口不存在');
  } catch (error) {
    if (error.status) return send(res,error.status,{error:error.message});
    console.error('请求未完成',error.code || error.name);
    send(res,503,{error:'云端操作未确认，请刷新后重试'});
  }
}
if (!hosted) http.createServer(handler).listen(PORT,HOST,() => console.log('宝宝成长记已启动 http://'+HOST+':'+PORT));
