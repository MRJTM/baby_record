// Private, opt-in trial for one speaker. No cloud conversation history or microphone access.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { spokenNumbers } from './agent.js';
import { calendar } from './harness.js';

const path='/api/xiaoai';
const hash=(algorithm,value,encoding='hex')=>createHash(algorithm).update(value).digest(encoding);
const deny=()=>{throw Object.assign(new Error('音箱请求未通过验证'),{status:403});};
const nonempty=x=>typeof x==='string' && x.trim().length>0 && x.length<=256;
const sha=(key,data)=>createHmac('sha256',key).update(data).digest('hex');
const speak=(text,again=false)=>({version:'1.0',is_session_end:!again,response:{
  to_speak:{type:0,text},open_mic:again,not_understand:false,
}});

export function trialConfig(env=process.env) {
  const keys=['host','app_id','key_id','secret','user_id','device_id','account_id','baby_id'];
  const config=Object.fromEntries(keys.map(k=>[k,env['XIAOAI_'+k.toUpperCase()]]));
  if (!keys.every(k=>nonempty(config[k])) || Buffer.from(config.secret,'base64').length<16) return null;
  return config;
}

// Follow Xiaomi's POST signature example. Require a body digest even when the
// platform treats it as optional. Do not trust a re-serialized JSON object.
export function verifiedCommand(headers,raw,config,now=Date.now()) {
  if (!config || !Buffer.isBuffer(raw) || raw.length>32768) deny();
  const stamp=headers['x-xiaomi-date'] || headers.date;
  const date=Date.parse(stamp);
  const host=headers['x-original-host'] || headers.host;
  const type=headers['content-type'];
  if (!Number.isFinite(date) || Math.abs(now-date)>120000 || host!==config.host ||
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)) deny();
  const md5=hash('md5',raw,'base64');
  if (headers['content-md5'] && headers['content-md5']!==md5) deny();
  const text=['POST',path,'',stamp,host,type,md5,''].join('\n');
  const signature=sha(Buffer.from(config.secret,'base64'),text);
  const expected=Buffer.from('MIAI-HmacSHA256-V1 '+config.key_id+'::'+signature);
  const actual=Buffer.from(headers.authorization||'');
  if (actual.length!==expected.length || !timingSafeEqual(actual,expected)) deny();
  let event;
  try { event=JSON.parse(raw.toString('utf8')); } catch { deny(); }
  const {request:r,session,context,query}=event||{};
  if (event?.version!=='1.0' || session?.application?.app_id!==config.app_id ||
      session?.user?.user_id!==config.user_id || session.user.is_user_login===false ||
      context?.device_id!==config.device_id || !nonempty(r?.request_id) || ![0,1,2].includes(r.type)) deny();
  const timestamp=r.timestamp<1e11 ? r.timestamp*1000 : r.timestamp;
  if (!Number.isSafeInteger(r.timestamp) || Math.abs(timestamp-now)>120000) deny();
  if (r.type===2 || r.no_response || r.event_type) return {reply:speak('已退出。')};
  if (r.type===0 && !query) return {reply:speak('请说，记录宝宝喝了多少毫升奶。',true)};
  const amount=milkAmount(query);
  if (!amount) return {reply:speak('没有记录。请说，例如记录宝宝喝了一百二十毫升奶。')};
  const clock=calendar(new Date(timestamp));
  return {amount,at:clock.today+'T'+clock.time,requestId:r.request_id};
}

export function milkAmount(query) {
  if (typeof query!=='string' || query.length>100) return null;
  const input=query.normalize('NFKC').trim().replace(/[\s，,]/g,'').replace(/[。！!]$/,'')
    .replace(/^(?:小爱同学)?(?:用|让|打开|请)?(?:宝宝成长记)?/,'');
  const text=spokenNumbers(input.replace(/(喝|喂|吃)(奶粉|牛奶|母乳|奶)了/,'$1了$2').replace(/(?<!刚)刚(?=喝|吃|喂|给)/,'刚刚'));
  if (!/奶|乳|瓶喂/.test(text)) return null;
  const match=text.match(/^(?:请)?(?:帮我)?(?:记录一下|记录|记一下|记一笔)?(?:刚才|刚刚|现在)?(?:给)?(?:宝宝|孩子)?(?:刚才|刚刚)?(?:瓶喂了?|喂了?|喝了|喝(?=奶)|吃了)(?:宝宝)?(?:奶粉|牛奶|母乳|奶)?([1-9]\d{0,2})(?:毫升|ml)(?:的)?(?:奶粉|牛奶|母乳|奶)?$/i);
  return match && Number(match[1])<=500 ? Number(match[1]) : null;
}

// A short-lived, separate RLS context. Its hash cannot be supplied as a web
// session cookie. The browser never receives the speaker credential.
export function grantHash(c) {
  return sha(Buffer.from(c.secret,'base64'),JSON.stringify(['speaker-v1',c.app_id,c.user_id,c.device_id,c.account_id,c.baby_id]));
}

export async function authorizeSpeaker(db,c,account,baby,enable,hours=1) {
  if (![1,168].includes(hours)) deny();
  if (!c || account!==c.account_id || baby!==c.baby_id) deny();
  const found=await db.query('select id from baby_record.babies where id=$1',[baby]);
  if (!found.rowCount) deny();
  const key=grantHash(c);
  await db.query("select set_config('baby_record.token_hash',$1,true)",[key]);
  await db.query('delete from baby_record.sessions where token_hash=$1 and account_id=$2',[key,account]);
  if (!enable) return {enabled:false};
  const {rows:[row]}=await db.query(`insert into baby_record.sessions(token_hash,account_id,expires_at)
    values($1,$2,now()+$3::int*interval '1 hour') returning expires_at as "expiresAt"`,[key,account,hours]);
  return {enabled:true,...row};
}

export function uuidFor(value) {
  const hex=hash('sha256',JSON.stringify(value)).slice(0,32);
  return [hex.slice(0,8),hex.slice(8,12),'8'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20)].join('-');
}

// Serialize retries and maintain a durable receipt even when a record is removed.
export async function recordSpeakerEvent(db,c,command,normalize) {
  const {amount,at,endAt,requestId,kind,minutes}=command;
  const scope=['speaker-v1',c.app_id,c.user_id,c.device_id];
  const turn=uuidFor([...scope,requestId]);
  const thread=uuidFor([...scope,at.slice(0,10)]);
  const sleep=kind==='sleep'||kind==='wake';
  const label=!sleep?'瓶喂 '+amount+' 毫升':kind==='wake'?'宝宝醒了':
    endAt?'睡眠 '+minutes+' 分钟':'宝宝睡着了';
  const question='小爱音箱 · '+label;
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[sleep?'speaker-sleep:'+c.baby_id:turn]);
  const old=(await db.query('select record_id,question from baby_record.chat_turns where baby_id=$1 and id=$2',[c.baby_id,turn])).rows[0];
  if (old) return speak(old.record_id && old.question===question?'这条已经记过了。':'这条指令已处理，没有重复记录。');

  let record,answer='已记录'+label+'。';
  if (sleep) {
    const {rows}=await db.query(`select data from baby_record.records
      where baby_id=$1 and data->>'type'='sleep' and data->>'startAt'<$2
        and (data->>'endAt' is null or data->>'endAt'>$3)
      order by data->>'startAt' desc limit 2 for update`,
      [c.baby_id,endAt || (kind==='wake'?at:'9999-12-31T23:59:59'),at]);
    const ongoing=rows[0]?.data;
    if (kind==='wake') {
      if (rows.length!==1 || ongoing.endAt || ongoing.source!=='xiaoai' ||
          Date.parse(at+'+08:00')-Date.parse(ongoing.startAt+'+08:00')>86400000) {
        answer='没有匹配的音箱入睡记录，请在记录页核对。';
      } else {
        record=normalize({endAt:at},ongoing);
        await db.query('update baby_record.records set data=$3 where baby_id=$1 and id=$2',[c.baby_id,record.id,record]);
        answer='已结束睡眠，'+ongoing.startAt.slice(11,16)+' 入睡，'+at.slice(11,16)+' 醒来。';
      }
    } else if (rows.length) {
      answer='与已有睡眠重叠，未重复记录，请在记录页核对。';
    } else {
      record=normalize({type:'sleep',source:'xiaoai',startAt:at,endAt,note:''});
      answer=endAt?'已记录睡眠 '+minutes+' 分钟（'+at.slice(11,16)+'–'+endAt.slice(11,16)+'）。':'已记录 '+at.slice(11,16)+' 入睡。';
    }
  } else {
    record=normalize({type:'feeding',source:'xiaoai',feedingMethod:'bottle',amountMl:amount,
      startAt:at,note:'小爱音箱'});
  }
  if (record && kind!=='wake')
    await db.query('insert into baby_record.records(baby_id,id,data) values ($1,$2,$3)',[c.baby_id,record.id,record]);
  await db.query(`insert into baby_record.chat_turns(baby_id,id,thread_id,question,answer,record_id)
    values ($1,$2,$3,$4,$5,$6)`,[c.baby_id,turn,thread,question,answer,record?.id??null]);
  return speak(answer);
}
