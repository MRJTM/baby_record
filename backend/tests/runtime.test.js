import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime } from '../runtime.js';
import { calendar, createAssistant, runHarness } from '../harness.js';
import { coach } from '../coach.js';
import { ask } from '../agent.js';

const now=new Date('2026-12-31T01:00:00Z');
const clock=calendar(now);
const baby={profile:{name:'测试昵称',birthDate:'2026-10-22'},turns:[],records:[
  {type:'feeding',startAt:'2026-12-30T20:00:00',feedingMethod:'bottle',amountMl:185},
  {type:'feeding',startAt:'2026-12-31T08:00:00',feedingMethod:'bottle',amountMl:95},
  {type:'sleep',startAt:'2026-12-31T06:00:00',endAt:'2026-12-31T06:50:00'},
  {type:'growth',startAt:'2026-12-28T12:00:00',heightCm:55,weightKg:4.5},
  {type:'growth',startAt:'2026-12-29T12:00:00',weightKg:4.6},
  {type:'vaccine',startAt:'2026-12-01T10:00:00',vaccineName:'乙肝疫苗',vaccineDose:'第2剂'},
  {type:'checkup',startAt:'2026-12-15T10:00:00',note:'私人描述'},
  {type:'other',startAt:'2026-12-29T10:00:00',note:'宝宝喜欢听儿歌。私人描述。不喜欢看黑白卡。'},
]};
const lessons=async()=>['024','105','030','006','101','025'].map(lesson_no=>({
  lesson_no,title:'演示'+lesson_no,min_month:0,max_month:3,skill:'语言',cues:[{at:27,words:[]}],
  guide:{at:27,terms:[],focus:'课程'+lesson_no,action:'已核对的内容',observe:'观察'}
}));
const invoke=(name,args={},id='call')=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const plan=(...tool_calls)=>({tool_calls});
const numbers=reply=>[...reply.matchAll(/示范 (\d{3}) · /g)].map(m=>m[1]);
const execute=(text,complete,overrides={})=>{
  const options={thread:'t',clock,text,baby,lessons,read:async()=>baby.records,complete,...overrides};
  return coach({...options,tools:createAssistant(options)});
};

test('模型只看得到授权工具，未知字段、无权限调用、错误格式不能执行，循环有上限',async()=>{
  const tools=createRuntime();
  let rounds=0,executed=0;
  tools.add('write',()=>executed++);
  tools.add('read',()=>executed++,{description:'只读'});
  await tools.plan({messages:[{role:'system',content:'test'}],names:['write','read'],complete:async(messages,specs)=>{
    assert.deepEqual(specs.map(s=>s.function.name),rounds===2?[]:['read']);
    rounds++;
    return plan(invoke('write'),invoke('read',{babyId:'other'}),invoke('read',null),invoke('constructor'));
  }});
  assert.equal(rounds,3);
  assert.equal(executed,0);
  const malformed=invoke('read');
  malformed.function.arguments='{';
  await tools.plan({messages:[],names:['read'],complete:async()=>plan(malformed)});
  assert.equal(executed,0);
});

test('同一请求并发或换参数顺序只读一次，不跨请求缓存，拒绝越界日期',async()=>{
  let reads=0;
  const build=()=>createAssistant({baby,clock,text:'昨天睡了多久',read:async()=>{reads++;return baby.records;}});
  const tools=build(),start=clock.yesterday,end=start;
  await Promise.all([tools.call('read_records',{start,end}),tools.call('read_records',{end,start})]);
  assert.equal(reads,1);
  await assert.rejects(tools.call('read_records',{start:clock.today,end:clock.today}),RangeError);
  await assert.rejects(tools.call('read_records',{start,end,accountId:'x'}));
  await build().call('read_records',{start,end});
  assert.equal(reads,2);
});

test('复合问题按日汇总，真实候选内选课，不透出原始备注、昵称或写入能力',async()=>{
  let menu,messages,reads=0;
  const a=await execute('今天喂养了几次，睡了多久？结合宝宝的兴趣推荐两个不用道具的互动游戏',async(m,t)=>{
    messages=structuredClone(m);
    menu=t;
    return plan(invoke('select_lesson',{id:'101'}),invoke('select_lesson',{id:'030'},'call2'));
  },{read:async()=>{reads++;return baby.records;}});
  assert.equal(reads,1);
  assert.deepEqual(menu.map(t=>t.function.name),['select_lesson']);
  assert.ok(!menu[0].function.parameters.properties.id.enum.includes('024'));
  assert.doesNotMatch(JSON.stringify(messages),/私人描述|测试昵称|视觉追踪|185/);
  assert.match(a.reply,/95 ml[\s\S]*50 分钟[\s\S]*音乐和儿歌/);
  assert.deepEqual(numbers(a.reply),['101','030']);
  assert.ok(!a.record && !a.records);
  const again=await execute('还有别的互动教程吗？',undefined,{baby:{...baby,turns:[{threadId:'t',question:'推荐两个不用道具的互动游戏',reply:a.reply}]}});
  assert.ok(numbers(again.reply).every(id=>!['024','101','030'].includes(id)));
});

test('选课接口超时、无效编号、重复及夹带文本均不能伪造视频，保留真实统计',async()=>{
  for (const complete of [
    async()=>{throw Error('timeout');},
    async()=>plan(invoke('select_lesson',{id:'999'})),
    async()=>({content:'示范 999 · https://invalid'}),
    async()=>plan(invoke('select_lesson',{id:'105'}),invoke('select_lesson',{id:'105'},'call2')),
  ]) {
    const a=await execute('今天睡了多久？推荐两个不用道具的互动游戏',complete);
    assert.match(a.reply,/50 分钟/);
    assert.doesNotMatch(a.reply,/999|https|示范 024/);
    assert.equal(new Set(numbers(a.reply)).size,2);
  }
});

test('组合查询月龄、最新身长体重、接种和体检，查询不会产生日志',async()=>{
  const a=await ask(baby,'t','汇总宝宝现在多大了，最近身长体重、疫苗接种和体检，以及今天的喂养记录',{now,lessons});
  for (const part of ['2 个月 9 天','55 cm','4.6 kg','乙肝疫苗','第2剂','2026-12-15','95 ml']) assert.ok(a.reply.includes(part),part);
  assert.doesNotMatch(a.reply,/私人描述|185/);
  assert.equal(a.record,null);
  assert.equal((await ask(baby,'t','宝宝几天大了？',{now})).reply.includes('70 天'),true);
});

test('多轮工具规划可组合读月龄和测量，敏感详情不出现在工具结果',async()=>{
  let final;
  const a=await runHarness({baby,thread:'t',clock,text:'按月龄分析最近的体重变化',read:async()=>baby.records,
    complete:async m=>{
      if (m.at(-1).role!=='tool') return plan(invoke('baby_profile'),invoke('latest_growth',{},'g'));
      final=structuredClone(m);
      return {content:'已核对最新体重'};
    }});
  assert.equal(a.reply,'已核对最新体重');
  assert.match(JSON.stringify(final),/months.*weightKg/);
  assert.doesNotMatch(JSON.stringify(final),/私人描述|测试昵称|2026-10-22/);
});
