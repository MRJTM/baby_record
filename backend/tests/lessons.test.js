import test from 'node:test';
import assert from 'node:assert/strict';
import {ageOn,lessonAnswer} from '../lessons.js';
import {playback} from '../playback.js';
import {ask} from '../agent.js';

const baby={profile:{birthDate:'2026-10-22'},turns:[],records:[]};
const load=async()=>[['024','视觉追踪','追视'],['105','模仿','语言'],['030','打招呼','对视'],['083','抬头','抬头'],['077','握住','抓握']].map(([lesson_no,title,term])=>({
  lesson_no,title,min_month:0,max_month:3,cues:[{at:29,words:[term]}],
  guide:{at:37,terms:[term],focus:title,action:'先停一下。',observe:'等一等。'}
}));
const query=(text,opts={})=>lessonAnswer({baby,thread:'a',text,load,today:'2026-12-31',...opts});

test('按北京时间算自然月龄，跨月末、闰日和未出生',()=>{
  assert.deepEqual(ageOn('2026-10-22','2026-12-31'),{months:2,days:9});
  assert.deepEqual(ageOn('2026-10-31','2026-11-30'),{months:1,days:0});
  assert.deepEqual(ageOn('2024-02-29','2025-02-28'),{months:12,days:0});
  assert.equal(ageOn('2026-12-01','2026-11-30'),null);
});

test('按档案、目标和指定月龄挑选，超龄不套用当前课程',async()=>{
  const a=await ask(baby,'a','现在应该如何跟宝宝互动、做早教？',{lessons:load,now:new Date('2026-12-30T16:01Z')});
  assert.equal(a.engine,'lessons');
  assert.match(a.reply,/2个月9天/);
  assert.match(a.reply,/示范 024 · 00:37/);
  assert(!a.record && !a.records);
  assert.match((await query('三个月怎么练抓握')).reply,/示范 077/);
  assert.match((await query('两个月怎么练追视')).reply,/示范 024/);
  assert.match((await query('四个月怎么早教')).reply,/没有匹配/);
  assert.doesNotMatch((await query('18个月玩什么')).reply,/示范 \d/);
  assert.match((await query('现在应该怎么玩',{today:'2027-02-22'})).reply,/没有匹配/);
  assert.match((await query('播放第112课')).reply,/没有找到/);
});

test('同一聊天里允许换一个游戏，不跨对话，不抢日常记录和医疗问题',async()=>{
  const first=await query('现在适合玩什么早教游戏？');
  const opts={baby:{...baby,turns:[{threadId:'a',question:'现在适合玩什么早教游戏？',reply:first.reply}]}};
  assert.doesNotMatch((await query('换一个',opts)).reply,/示范 (024|105)/);
  assert.equal(await query('换一个',{...opts,thread:'b'}),undefined);
  for(const text of ['那宝宝最近睡得好吗','那我该怎么喂养','今天宝宝玩了追视游戏','记录一下，玩了10分钟','昨天打了疫苗','抬头发育异常怎么办','趴睡安全吗','今天喂了几次奶','宝宝今天第一次会抓握了']) {
    assert.equal(await query(text,opts),undefined,text);
  }
});

test('模糊意图只接受候选编号，模型不能修改指导语',async()=>{
  const input='怎么锻炼他的协调能力';
  assert.match((await query(input,{complete:async()=>({content:'{"id":"077"}'})})).reply,/示范 077/);
  assert.doesNotMatch((await query(input,{complete:async()=>({content:'{"id":"999","url":"https://invalid"}'})})).reply,/999|https|示范 \d/);
});

test('按课程白名单取媒体，短时签名不带目录控制，拒绝无授权和不存在的资源',async()=>{
  const keys=[];
  const signer=async()=>({presign:async(command,opts)=>{
    assert.equal(opts.expiresInSeconds,600);
    keys.push(command.input.key);
    return {url:'example'};
  }});
  const session=async fn=>fn({query:async()=>({rows:[{guide:{at:37},cues:[{at:20},{at:38}]}]})});
  assert.equal(await playback(session,'../001',signer),null);
  assert.equal(await playback(async()=>null,'112',signer),null);
  await assert.rejects(()=>playback(async()=>{throw Error('login');},'024',signer),/login/);
  assert.equal(keys.length,0);
  const r=await playback(session,'024',signer);
  assert.equal(r.start,37);
  assert.deepEqual(keys,['assets/024-1.webp','assets/024-2.webp','videos/024.mp4'].map(path=>'youzao/0-3m/v1/'+path));
});

const numbers=reply=>[...reply.matchAll(/示范 (\d{3}) · /g)].map(m=>m[1]);
function conversation(catalog) {
  const profile={...baby,turns:[]};
  return async (text,thread='a')=>{
    const result=await query(text,{baby:profile,thread,load:async()=>catalog});
    profile.turns.push({threadId:thread,question:text,reply:result?.reply??'普通聊天'});
    return result?.reply;
  };
}
test('连续换课排除本对话全部已推荐项，直到用完，并允许指定重播',async()=>{
  const talk=conversation(await load());
  const seen=[];
  for(const q of ['现在适合跟宝宝玩什么早教游戏？','还有别的互动教程吗？','还有别的互动教程吗？']) {
    const ids=numbers(await talk(q));
    assert.ok(ids.length);
    seen.push(...ids);
  }
  assert.equal(seen.length,5);
  assert.equal(new Set(seen).size,5);
  const end=await talk('再推荐两个');
  assert.match(end,/没有更多|都推荐过/);
  assert.deepEqual(numbers(await talk('换一批')),[]);
  assert.deepEqual(numbers(await talk('再播放第024课')),['024']);
  assert.deepEqual(numbers(await talk('现在适合跟宝宝玩什么早教游戏？','b')),['024','105']);
});
test('换一批和同义问法保留月龄与目标，明确换目标时改选新类别',async()=>{
  const rows=await load();
  const extra=['004','009','049','054','069','014','015'].map(n=>({...rows[0],title:'跟着看'+n,lesson_no:n}));
  const talk=conversation([...rows,...extra]);
  const seen=[];
  for (const q of ['一个月宝宝怎么练追视？','还有其他互动教程吗','换一批','有没有别的？','再来一个']) {
    const reply=await talk(q);
    assert.match(reply,/1个月/);
    const ids=numbers(reply);
    assert.ok(ids.length && ids.every(n=>[...extra.map(r=>r.lesson_no),'024'].includes(n) && !seen.includes(n)));
    seen.push(...ids);
  }
  assert.equal(seen.length,8);
  assert.match(await talk('再来一个追视游戏'),/没有更多/);
  assert.deepEqual(numbers(await talk('那语言呢？')),['105']);
});
test('插入其他话题后，仅明确的教程问题恢复推荐，复述首问也要去重',async()=>{
  const talk=conversation(await load());
  const first=await talk('今天玩什么？');
  assert.deepEqual(numbers(await talk('第二个怎么玩？')),numbers(first).slice(1));
  assert.equal(await talk('今天奶量多少？'),undefined);
  assert.equal(await talk('还有吗？'),undefined);
  assert.equal(await talk('还有别的疫苗吗？'),undefined);
  const more=await talk('能再推荐一些不同的互动游戏吗？');
  assert.equal(numbers(more).length,2);
  assert.ok(numbers(more).every(n=>!numbers(first).includes(n)));
  assert.deepEqual(numbers(await talk('今天玩什么？')),['077']);
});
