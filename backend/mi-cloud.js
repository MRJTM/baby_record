// Unofficial MiNA client. Only interactive Xiaomi QR approval. Never persist
// passport responses or fetch audio. Keep service cookies on this machine.
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID,createHash } from 'node:crypto';

const passport='https://account.xiaomi.com';
const mina='https://api2.mina.mi.com';
const unavailable=()=>{throw new Error('小米服务未返回有效数据');};
function check(url,hosts) {
  const u=new URL(url);
  if (!hosts.includes(u.origin) || u.username || u.password) unavailable();
  return u;
}
async function get(url,signal,cookie='',timeout=12000,allowRedirect=false) {
  const headers={accept:'*/*','accept-language':'zh-CN'};
  if (cookie) headers.cookie=cookie;
  const r=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)])});
  if (!r.ok && !(allowRedirect && [301,302,303,307,308].includes(r.status))) throw Object.assign(new Error('小米请求失败'),{http:r.status});
  return r;
}
async function json(response) {
  return JSON.parse((await response.text()).replace(/^&&&START&&&/,''),
    (k,v,ctx)=>k==='nonce' && typeof v==='number'?ctx.source:v);
}
export async function loginCode(signal) {
  const init=await json(await get(passport+'/pass/serviceLogin?_json=true&sid=micoapi',signal));
  const p=check(init.location,[passport]).searchParams;
  if (p.get('sid')!=='micoapi' || p.get('callback')!==mina+'/sts') unavailable();
  p.set('_qrsize','240');
  p.set('_hasLogo','false');
  p.set('_dc',Date.now());
  const requested=Date.now();
  const data=await json(await get(passport+'/longPolling/loginUrl?'+p,signal));
  if (data.code!==0) unavailable();
  const lp=new URL(data.lp);
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?lp\.account\.xiaomi\.com$/.test(lp.origin) ||
      lp.username || lp.password || !lp.pathname.startsWith('/lp/')) unavailable();
  const png=await get(check(data.qr,[passport]),signal);
  if (!png.headers.get('content-type')?.startsWith('image/png')) unavailable();
  const bytes=Buffer.from(await png.arrayBuffer());
  if (bytes.length>100000 || bytes.toString('hex',0,8)!=='89504e470d0a1a0a') unavailable();
  return {image:'data:image/png;base64,'+bytes.toString('base64'),lp,until:requested+Math.min(300,Number(data.timeout)||300)*1000};
}
// Only surface fixed stage labels and numeric result codes to the browser.
// Never expose passport data, callback URLs or service cookies.
function problem(label,code) {
  const suffix=/^-?\d{1,9}$/.test(String(code))?'（'+code+'）':'';
  throw Object.assign(new Error(label+suffix),{miLogin:true});
}
async function waitForPhone(lp,signal) {
  for (let attempt=0; ; attempt++) {
    try {
      const response=await get(lp,signal,'',300000);
      return await json(response);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt>=2 || error instanceof SyntaxError || (error.http && error.http<500))
        problem('电脑未收到小米登录确认，请刷新二维码。',error.http);
      await delay(1000*(attempt+1),undefined,{signal});
    }
  }
}
export async function scan(lp,signal,progress=()=>{}) {
  const result=await waitForPhone(lp,signal);
  if (result.code!=null && Number(result.code)!==0) problem('小米未确认本次扫码，请重新扫码。',result.code);
  if (!/^\d+$/.test(String(result.userId)) || !result.location)
    problem('小米登录确认缺少账号或服务地址，请在手机上核对登录结果。');
  progress('authorizing');
  let callback;
  try {callback=check(result.location,[mina]);} catch {problem('小米返回的音箱授权地址无法验证。');}
  if (callback.pathname!=='/sts') problem('音箱授权地址不匹配。');
  // Standard MiNA STS exchange. Numeric nonces may exceed JS safe integer precision.
  if (result.nonce!=null && result.ssecurity && !callback.searchParams.has('clientSign')) {
    const sign=createHash('sha1').update('nonce='+result.nonce+'&'+result.ssecurity).digest('base64');
    callback.searchParams.append('clientSign',sign);
  }
  let response;
  try {
    response=await get(callback,signal,'',12000,true);
  } catch (error) {problem('已收到手机确认，但小爱音箱服务授权失败。',error.http);}
  const token=response.headers.getSetCookie().map(line=>line.match(/^(?:micoapi_)?serviceToken=([^;\s]+)/i)?.[1]).find(Boolean);
  if (!token) problem('已收到手机确认，但小米没有授予音箱访问权限。',response.status);
  const auth={uid:String(result.userId),cookie:'userId='+result.userId+'; serviceToken='+token};
  progress('listing',auth);
  return listDevices(auth,signal);
}

export async function listDevices(auth,signal) {
  let list;
  try {
    list=await json(await get(mina+'/admin/v2/device_list?master=0&requestId='+randomUUID(),signal,auth.cookie));
  } catch (error) {problem('小米账号已登录，读取音箱列表失败。',error.http);}
  if (Number(list?.code)!==0 || !Array.isArray(list.data)) problem('小米账号已登录，音箱列表不可用。',list?.code);
  const devices=[];
  for (const d of list.data) {
    const id=d.deviceID??d.deviceId;
    if (typeof id!=='string' || !/^[\w:.-]{1,160}$/.test(id) || !d.hardware ||
        d.isShared || d.isShare || d.isMaster===false || devices.some(v=>v.id===id)) continue;
    devices.push({key:randomUUID(),id,hardware:d.hardware,name:String(d.alias||d.name||d.hardware).slice(0,60)});
  }
  return {...auth,devices};
}

export async function recent(auth,device,signal) {
  const p=new URLSearchParams({source:'dialogu',hardware:device.hardware,timestamp:Date.now(),limit:5});
  const r=await get('https://userprofile.mina.mi.com/device_profile/v2/conversation?'+p,signal,
    auth.cookie+'; deviceId='+device.id);
  const result=await json(r);
  if (result.code!=null && Number(result.code)!==0) unavailable();
  const data=typeof result.data==='string'?JSON.parse(result.data):result.data;
  if (!Array.isArray(data?.records)) unavailable();
  return data.records.filter(row=>{
    const id=row.deviceId??row.deviceID;
    return id==null || String(id)===device.id;
  }).map(({query,time})=>({query,time:Number(time)}));
}
