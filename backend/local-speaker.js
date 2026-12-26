import { spokenNumbers } from './agent.js';
import { calendar } from './harness.js';
import { milkAmount, recordSpeakerEvent, authorizeSpeaker, grantHash } from './xiaoai.js';
import { randomUUID, randomBytes } from 'node:crypto';
import { voiceInput, speakerChat } from './speaker-chat.js';
import * as mi from './mi-cloud.js';

function fail(status,message) { throw Object.assign(new Error(message),{status}); }
const recentPrefix=/^(?:刚刚|刚才|现在|刚)?(?:宝宝|孩子)(?:刚刚|刚才|现在|刚)?/;
const intent=/^(?:用)?(?:宝宝成长记)?(?:请)?(?:帮我)?(?:记录一下|记录|记一下|记一笔)/;
function atShanghai(time) {
  const date=calendar(new Date(time));
  return date.today+'T'+date.time;
}
function sleepMinutes(words) {
  if (/^半个?小时$/.test(words)) return 30;
  const duration=spokenNumbers(words.replace(/个(?=半?小时)/,'').replace(/半小时$/,'小时半'));
  const m=duration.match(/^(?:(\d{1,2})小时)?(?:(\d{1,3})分钟|(?:又)?(半))?$/);
  if (!m || (m[3] && !m[1]) || (m[1] && Number(m[2])>=60)) return null;
  const mins=Number(m[1]||0)*60+Number(m[2]||0)+(m[3]?30:0);
  return mins>0 && mins<=24*60?mins:null;
}

export function parseSpeakerEvent({query,time},start,now=Date.now()) {
  if (!Number.isSafeInteger(time) || time<=start || time>now || now-time>300000 ||
      typeof query!=='string' || query.length>100) return null;
  const text=query.normalize('NFKC').replace(/[\s,，]/g,'').replace(/^小爱同学/,'').replace(/[。!]$/,'');
  const explicit=intent.test(text);
  const phrase=text.replace(intent,'').replace(/小宝宝/g,'宝宝');
  // Allow complete, baby-specific statements without a command verb. Retain
  // the stricter intent requirement for abbreviated or ambiguous phrases.
  if (!explicit && !recentPrefix.test(phrase) && !/^(?:刚刚|刚才|刚)?给宝宝喂/.test(phrase)) return null;
  const at=atShanghai(time),requestId=String(time);
  const amount=milkAmount(phrase);
  if (amount && (explicit || /了|刚才|刚刚|刚|现在/.test(phrase))) return {amount,at,requestId};
  const action=phrase.replace(recentPrefix,'').replace(/^(?:刚刚|刚才|现在|刚)/,'');
  if (/^(?:睡着了|入睡了|睡了|开始睡觉了?|开始睡眠|睡觉了)$/.test(action))
    return {kind:'sleep',at,endAt:null,requestId};
  if (/^(?:醒了|睡醒了|醒来了|结束睡眠)$/.test(action))
    return {kind:'wake',at,requestId};
  const match=action.match(/^(?:睡了|睡觉了|小睡了|睡眠(?:时长)?)(.+?)(?:了)?$/);
  const minutes=match && sleepMinutes(match[1]);
  return minutes?{kind:'sleep',at:atShanghai(time-minutes*60000),endAt:at,minutes,requestId}:null;
}

// One in-memory binding per application account. Setup belongs to the exact
// browser session. Restarting the Mac service discards all Mi credentials.
export function createBridge(withGrant,normalize,cloud=mi,interval=2000,assistant) {
  const links=new Map();
  function remove(link) {
    clearTimeout(link.expiry);
    clearTimeout(link.next);
    link.controller.abort();
    links.delete(link.account);
    link.auth=null;
  }
  function expire(link,ms) {
    clearTimeout(link.expiry);
    link.expiry=setTimeout(()=>remove(link),ms);
    link.expiry.unref();
  }
  function status(link,key) {
    if (!link) return {state:'idle',supportsSleep:true,voiceChat:true};
    if (!link.scope && link.key!==key) return {state:'other'};
    const {id,state,baby,until,checked,last,error}=link;
    const devices=(link.devices||[]).map(({name,key,hardware})=>({name,key,hardware}));
    return {id,state,baby,until,checked,last,error,devices,image:link.image,supportsSleep:true,voiceChat:state!=='active'||link.voiceChat};
  }
  async function poll(link) {
    const {signal}=link.controller;
    let failed=false,writeFailed=false;
    for (const device of link.devices) {
      if (signal.aborted) return;
      try {
        const rows=await cloud.recent(link.auth,device,signal);
        for (const row of rows.sort((a,b)=>a.time-b.time)) {
          if (signal.aborted || Date.now()>=link.until) return;
          const eventKey=device.key+'|'+row.time;
          if (link.seen.has(eventKey)) continue;
          const command=parseSpeakerEvent(row,link.start);
          const voice=link.voiceChat && voiceInput(row,link.start);
          if (link.voiceChat && !voice) {
            if (row.time>link.start && row.time<=Date.now()) link.seen.set(eventKey,row.time);
            continue;
          }
          if (!voice && !command) {
            if (Number.isSafeInteger(row.time) && row.time>link.start && row.time<=Date.now() &&
                Date.now()-row.time<=300000 && /^(?:小爱同学[，, ]*)?(?:请)?(?:帮我)?(?:记录|记一下|记一笔).*(?:奶|睡|醒|瓶喂)/.test(row.query)) {
              link.last={at:atShanghai(row.time),summary:'未识别这次口令，请说明奶量、睡眠时长或入睡和醒来状态。'};
              link.seen.set(eventKey,row.time);
            }
            continue;
          }
          const scope={...link.scope,device_id:device.id};
          try {
            const session=fn=>withGrant(grantHash(link.scope),link.account,async db=>{
              if (signal.aborted || Date.now()>=link.until) fail(403,'授权失效');
              return fn(db);
            });
            const summary=voice?await speakerChat(session,scope,voice,command,normalize,assistant):
              (await session(db=>recordSpeakerEvent(db,scope,command,normalize))).response.to_speak.text;
            if (summary) link.last={amount:command?.amount,at:atShanghai(row.time),summary};
            link.seen.set(eventKey,row.time);
          } catch {
            // Keep the event retryable. Preserve ordering for a sleep/wake pair.
            writeFailed=true;
            break;
          }
        }
        link.checked=Date.now();
      } catch {
        failed=true;
      }
    }
    if (signal.aborted) return;
    for (const [id,time] of link.seen) if (time<Date.now()-300000) link.seen.delete(id);
    link.failures=failed||writeFailed?link.failures+1:0;
    link.error=writeFailed?'已收到音箱口令，数据暂未保存，正在重试。':
      failed?'暂时无法读取音箱，正在重试。持续失败请重新扫码。':null;
    link.next=setTimeout(()=>{link.task=poll(link);},Math.min(60000,interval*2**Math.min(4,link.failures)));
    link.next.unref();
  }
  function finishLogin(link,promise) {
    const {signal}=link.controller;
    promise.then(auth=>{
      if (signal.aborted) return;
      if (!auth.devices.length) fail(409,'没有找到可用音箱，请确认登录的是音箱所属的小米账号。');
      link.auth=auth;
      link.devices=auth.devices;
      link.state='choose';
      expire(link,180000);
    }).catch(error=>{
      if (signal.aborted) return;
      link.state=link.auth?'retryList':'failed';
      link.error=error.status===409 || error.miLogin ? error.message:'小米登录未完成，请重新扫码。';
      expire(link,180000);
    }).finally(()=>{delete link.image;delete link.until;});
  }
  async function start(link) {
    const {signal}=link.controller;
    try {
      const {image,lp,until=Date.now()+300000}=await cloud.loginCode(signal);
      signal.throwIfAborted();
      Object.assign(link,{state:'scan',image,until});
      expire(link,until-Date.now());
      finishLogin(link,cloud.scan(lp,signal,(state,auth)=>{
        if (signal.aborted) return;
        link.state=state;
        delete link.image;
        delete link.until;
        if (auth) link.auth=auth;
        expire(link,180000);
      }));
      return status(link,link.key);
    } catch {
      if (!signal.aborted) remove(link);
      fail(502,'无法获取小米登录二维码，请稍后重试。');
    }
  }

  return async function handle(session,account,key,method,body) {
    const baby=body.baby;
    await session(async (db,user)=>{
      if (user.id!==account) fail(403,'请核对成长记账号');
      if (method==='POST' && (typeof baby!=='string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(baby) ||
        !(await db.query('select id from baby_record.babies where id=$1 and account_id=$2',[baby,account])).rowCount))
        fail(403,'请先选择当前账号的宝宝');
    });
    const link=links.get(account);
    if (method==='GET') return status(link,key);
    if (method==='POST' && body.action==='login') {
      if (link) {
        // A late refresh must never tear down a successful login or a newer scan.
        if (link.id!==body.id || link.key!==key || link.busy || link.baby!==baby ||
            !['scan','failed'].includes(link.state)) fail(409,'登录进度已更新，正在重新检查。');
        remove(link);
      }
      const current={id:randomUUID(),key,account,baby,controller:new AbortController(),state:'starting'};
      links.set(account,current);
      expire(current,300000);
      return start(current);
    }
    if (!link || link.id!==body.id || (!link.scope && link.key!==key)) fail(409,'绑定已变化，请重新打开配置。');
    if (link.busy) fail(409,'正在更新，请稍候');
    if (method==='POST' && body.action==='retryList' && link.state==='retryList' && baby===link.baby) {
      link.state='listing';
      delete link.error;
      finishLogin(link,cloud.listDevices(link.auth,link.controller.signal));
      return status(link,key);
    }
    if (method==='DELETE') {
      link.busy=true;
      remove(link);
      await link.task;
      if (link.scope) await session(db=>authorizeSpeaker(db,link.scope,account,link.baby,false));
      return {state:'idle'};
    }
    if (method!=='POST' || body.action!=='bind' || link.state!=='choose' || baby!==link.baby ||
        !Array.isArray(body.devices) || !body.devices.length) fail(409,'请选择需要同步的音箱');
    const selected=link.devices.filter(d=>body.devices.includes(d.key));
    if (selected.length!==body.devices.length) fail(403,'音箱不属于当前登录');
    if ([...links.values()].some(other=>other!==link && (other.scope||other.busy) && other.auth?.uid===link.auth.uid))
      fail(409,'该小米账号已绑定，请在原成长记账号解除后再试。');
    link.busy=true;
    clearTimeout(link.expiry);
    try {
      const scope={app_id:'mac-mina-v1',user_id:link.auth.uid,device_id:'selected',account_id:account,
        baby_id:baby,secret:randomBytes(32).toString('base64')};
      const grant=await session(db=>authorizeSpeaker(db,scope,account,baby,true,168));
      Object.assign(link,{state:'active',scope,voiceChat:body.voiceChat===true,devices:selected,until:+new Date(grant.expiresAt),
        start:Date.now(),seen:new Map(),failures:0});
      expire(link,link.until-link.start);
      link.task=poll(link);
      return status(link,key);
    } catch (error) {
      remove(link);
      throw error;
    } finally {link.busy=false;}
  };
}
