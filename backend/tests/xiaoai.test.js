import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { milkAmount, trialConfig, verifiedCommand, grantHash } from '../xiaoai.js';

const secret=randomBytes(32);
const cfg={host:'example.test',app_id:'app',key_id:'key',secret:secret.toString('base64'),
  user_id:'user',device_id:'device',baby_id:'baby',account_id:'owner'};
const now=Date.parse('2026-12-30T16:04:00.000Z');
function signed(query='记录宝宝喝了120毫升奶',device='device',user='user') {
  const raw=Buffer.from(JSON.stringify({version:'1.0',query,session:{user:{user_id:user},application:{app_id:'app'}},
    context:{device_id:device},request:{request_id:'id',type:1,timestamp:now}}));
  const date=new Date(now).toUTCString();
  const md5=createHash('md5').update(raw).digest('base64');
  const input=['POST','/api/xiaoai','',date,cfg.host,'application/json',md5,''].join('\n');
  const signature=createHmac('sha256',secret).update(input).digest('hex');
  return [{authorization:'MIAI-HmacSHA256-V1 key::'+signature,'x-xiaomi-date':date,
    'x-original-host':cfg.host,'content-type':'application/json'},raw];
}

test('音箱只接收有具体奶量的单次瓶喂，拒绝否定、提问、计划和含糊单位',()=>{
  assert.equal(milkAmount('小爱同学，用宝宝成长记记录宝宝刚刚喝了一百二十毫升奶。'),120);
  assert.equal(milkAmount('帮我记录瓶喂 90ml'),90);
  for (const text of ['没喝120毫升奶','喝了100毫升奶吗','刚刚喝了100毫升','吃了120毫升药','昨天瓶喂60毫升','计划瓶喂50毫升','瓶喂一百二毫升','瓶喂0毫升','瓶喂100毫升和80毫升','瓶喂100毫升？']) {
    assert.equal(milkAmount(text),null,text);
  }
});

test('小爱音箱的喝奶口令支持省略“了”，保留提问、否定和缺单位保护',()=>{
  for (const text of ['记录宝宝喝奶一百二十毫升','记录宝宝喝奶 120ml','记录宝宝喝了奶120毫升']) {
    assert.equal(milkAmount(text),120);
    assert.equal(verifiedCommand(...signed(text),cfg,now).amount,120);
  }
  for (const text of ['宝宝喝奶一百二十毫升吗','宝宝没喝奶120ml','记录宝宝喝奶120','记录宝宝喝120毫升','宝宝喝水120毫升']) {
    assert.equal(milkAmount(text),null);
  }
});

test('小爱回调必须匹配签名、时效、指定账号和设备，跨日采用北京时间',()=>{
  const [headers,raw]=signed();
  const read=(h=headers,data=raw,t=now)=>verifiedCommand(h,data,cfg,t);
  assert.deepEqual(read(),{amount:120,requestId:'id',at:'2026-12-31T00:04:00'});
  assert.equal(trialConfig({}),null);
  assert.notEqual(grantHash(cfg),grantHash({...cfg,baby_id:'other'}));
  assert.throws(()=>read({...headers,authorization:''}),{status:403});
  assert.throws(()=>read(headers,Buffer.concat([raw,Buffer.from(' ')])),{status:403});
  assert.throws(()=>read(headers,raw,now+121000),{status:403});
  assert.throws(()=>read(...signed(undefined,'other')),{status:403});
  assert.throws(()=>read(...signed(undefined,'device','other')),{status:403});
  const {reply}=read(...signed('今天喝了多少奶？'));
  assert.equal(reply.response.open_mic,false);
  assert.match(reply.response.to_speak.text,/没有记录/);
});
