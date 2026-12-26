// Unofficial MiNA client. Only interactive Xiaomi QR approval. Never persist
// passport responses or fetch audio. Keep service cookies on this machine.
import { randomUUID } from 'node:crypto';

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
  if (!r.ok && !(allowRedirect && [301,302,303,307,308].includes(r.status))) unavailable();
  return r;
}
async function json(response) {
  return JSON.parse((await response.text()).replace(/^&&&START&&&/,''));
}
export async function loginCode(signal) {
  const init=await json(await get(passport+'/pass/serviceLogin?_json=true&sid=micoapi',signal));
  const p=check(init.location,[passport]).searchParams;
  if (p.get('sid')!=='micoapi' || p.get('callback')!==mina+'/sts') unavailable();
  p.set('_qrsize','240');
  p.set('_hasLogo','false');
  p.set('_dc',Date.now());
  const data=await json(await get(passport+'/longPolling/loginUrl?'+p,signal));
  if (data.code!==0) unavailable();
  const lp=new URL(data.lp);
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?lp\.account\.xiaomi\.com$/.test(lp.origin) ||
      lp.username || lp.password || !lp.pathname.startsWith('/lp/')) unavailable();
  const png=await get(check(data.qr,[passport]),signal);
  if (!png.headers.get('content-type')?.startsWith('image/png')) unavailable();
  const bytes=Buffer.from(await png.arrayBuffer());
  if (bytes.length>100000 || bytes.toString('hex',0,8)!=='89504e470d0a1a0a') unavailable();
  return {image:'data:image/png;base64,'+bytes.toString('base64'),lp};
}
export async function scan(lp,signal) {
  const result=await json(await get(lp,signal,'',300000));
  if (result.code!==0 || !/^\d+$/.test(String(result.userId))) unavailable();
  const callback=check(result.location,[mina]);
  if (callback.pathname!=='/sts') unavailable();
  // Some service callbacks set the service cookie on a redirect. Never follow it.
  const response=await get(callback,signal,'',12000,true);
  const token=response.headers.getSetCookie().map(line=>line.match(/^serviceToken=([^;\s]+)/i)?.[1]).find(Boolean);
  if (!token) unavailable();
  const cookie='userId='+result.userId+'; serviceToken='+token;
  const list=await json(await get(mina+'/admin/v2/device_list?master=0&requestId='+randomUUID(),signal,cookie));
  if (list.code!==0 || !Array.isArray(list.data)) unavailable();
  const devices=[];
  for (const d of list.data) {
    const id=d.deviceID;
    if (typeof id!=='string' || !/^[\w:.-]{1,160}$/.test(id) || !d.hardware ||
        d.isShared || d.isShare || d.isMaster===false || devices.some(v=>v.id===id)) continue;
    devices.push({key:randomUUID(),id,hardware:d.hardware,name:String(d.alias||d.name||d.hardware).slice(0,60)});
  }
  return {uid:String(result.userId),cookie,devices};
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
