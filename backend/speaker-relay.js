// Mobile requests go to the user's Mac. Xiaomi authentication stays there.
// Only relay an allowlisted operation. Never forward a browser cookie or URL.
import {createHmac,randomUUID,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {digest, fail} from './database.js';

export function relayKeys(secret) {
  if (!/^[a-f0-9]{64}$/.test(secret||'')) fail(503,'音箱服务尚未配置');
  const derive=(purpose,...values)=>createHmac('sha256',Buffer.from(secret,'hex'))
    .update(JSON.stringify([purpose,...values])).digest('hex');
  const access=derive('worker');
  const key=Buffer.from(derive('transport'),'hex');
  function cipher(data,id,account,type,open=false) {
    const bytes=open?Buffer.from(data,'base64'):null;
    const iv=open?bytes.subarray(0,12):randomBytes(12);
    const ctx=(open?createDecipheriv:createCipheriv)('aes-256-gcm',key,iv);
    ctx.setAAD(Buffer.from(JSON.stringify([id,account,type])));
    if (open) {
      ctx.setAuthTag(bytes.subarray(12,28));
      return JSON.parse(Buffer.concat([ctx.update(bytes.subarray(28)),ctx.final()]).toString());
    }
    const out=Buffer.concat([ctx.update(JSON.stringify(data)),ctx.final()]);
    return Buffer.concat([iv,ctx.getAuthTag(),out]).toString('base64');
  }
  return {access,destination:digest(access),derive,cipher};
}

function operation(method,body) {
  if (method==='GET') return {};
  const {id,baby,action,devices}=body;
  const uuid=v=>typeof v==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
  if (method==='DELETE' && uuid(id)) return {id};
  if (method!=='POST'|| !uuid(baby) || !['login','bind','retryList'].includes(action) ||
    (action==='login' && id==null ? false : !uuid(id))) fail(400,'音箱操作无效');
  if (action==='bind' && (!Array.isArray(devices) || !devices.length || devices.length>20 || !devices.every(uuid)))
    fail(400,'请选择音箱');
  return {action,id,baby,devices:action==='bind'?devices:undefined,voiceChat:action==='bind' && body.voiceChat===true};
}

export async function relayRequest(keys,session,account,sessionKey,method,input) {
  const body=operation(method,input);
  const id=randomUUID();
  const browser=keys.derive('browser',account,sessionKey);
  const expires=Date.now()+32000;
  const box=keys.cipher({browser,expires,method,body},id,account,'request');
  await session(async(db,user)=>{
    if (user.id!==account) fail(403,'账号已切换');
    if (body.baby && !(await db.query('select id from baby_record.babies where id=$1 and account_id=$2',[body.baby,account])).rowCount)
      fail(403,'请先选择当前账号的宝宝');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['relay:'+account]);
    const {rows:[{count}]}=await db.query('select count(*) from baby_record.speaker_relay where account_id=$1 and expires_at>now()',[account]);
    if (+count>=4) fail(429,'请求较多，请稍后重试。');
    await db.query('insert into baby_record.speaker_relay(id,destination,request) values($1,$2,$3)',[id,keys.destination,box]);
    // Short-lived server-to-server session for the loopback endpoint. Stable per
    // browser so that only the phone that initiated the QR can finish setup.
    const lease=digest(keys.derive('loopback',account,browser));
    await db.query("select set_config('baby_record.token_hash',$1,true)",[lease]);
    await db.query('delete from baby_record.sessions where token_hash=$1 and account_id=$2',[lease,account]);
    await db.query("insert into baby_record.sessions(token_hash,account_id,expires_at) values($1,$2,now()+interval '45 seconds')",[lease,account]);
  });
  const deadline=Date.now()+(method==='GET'?12500:30000);
  let result;
  do {
    await delay(460);
    result=await session(async db=>{
      const {rows:[row]}=await db.query('delete from baby_record.speaker_relay where id=$1 and response is not null returning response',[id]);
      return row?.response;
    });
  } while (!result && Date.now()<deadline);
  if (!result) {
    await session(db=>db.query('delete from baby_record.speaker_relay where id=$1',[id]));
    fail(503,'暂时连不上家庭 Mac。请确认电脑已唤醒并联网，再重试。');
  }
  const reply=keys.cipher(result,id,account,'response',true);
  if (reply.status!==200) fail(reply.status===401?503:reply.status,reply.body.error||'音箱操作未完成');
  return reply.body;
}

export async function handleEnvelope(keys,row,send=fetch) {
  const {id,account_id:account}=row;
  const data=keys.cipher(row.request,id,account,'request',true);
  if (data.expires<=Date.now() || data.expires>Date.now()+35000) throw new Error('expired');
  const body=operation(data.method,data.body);
  const token=keys.derive('loopback',account,data.browser);
  const response=await send('http://127.0.0.1:18787/api/local-speaker',{
    method:data.method,redirect:'error',signal:AbortSignal.timeout(24000),
    headers:{'content-type':'application/json','x-baby-client':'1','x-baby-account':account,cookie:'baby_record_sid='+token},
    body:data.method==='GET'?undefined:JSON.stringify(body)
  });
  const reply=await response.json();
  return keys.cipher({status:response.status,body:reply},id,account,'response');
}
