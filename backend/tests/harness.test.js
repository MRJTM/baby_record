import test from 'node:test';
import assert from 'node:assert/strict';
import { calendar, ranges, runHarness } from '../harness.js';
import { ask } from '../agent.js';
const now=new Date('2026-12-31T16:05:00Z');
const clock=calendar(now);
const baby={profile:{name:'测试昵称',birthDate:'2026-01-01'},turns:[],records:[]};
const feed=(startAt,amountMl)=>({type:'feeding',startAt,amountMl,feedingMethod:amountMl?'bottle':'breast',note:'私人备注'});
const records=[feed('2026-12-31T23:59:59',100),feed('2027-01-01T00:00:00',80),feed('2027-01-01T00:04:00',null)];
const history=[{question:'昨天我们喂养了几次？',reply:'历史上一共999次',threadId:'a'}];
const run=(text,opts={})=>runHarness({baby:{...baby,turns:history},thread:'a',clock,text,
  read:async()=>records,complete:async()=>{throw Error('no model')},...opts});

test('北京时间跨年，统计按开始日切分，追问不沿用历史数值',async()=>{
  assert.equal(clock.today,'2027-01-01');
  assert.equal(clock.yesterday,'2026-12-31');
  assert.equal(calendar(new Date('2024-02-29T16:00:00Z')).yesterday,'2024-02-29');
  assert.equal(ranges('上周',clock)[0].start,'2026-12-21');
  assert.equal(ranges('近7天',clock)[0].start,'2026-12-26');
  for (const [q,n,ml] of [['今天我们喂养了几次',2,80],['昨天呢？',1,100],['前天喂养次数',0,0],['最近两天喂了几次？',3,180]]) {
    const result=await run(q);
    assert.equal(result.record,null);
    assert.ok(result.reply.includes(n+' 次喂养'),q);
    if(ml) assert.ok(result.reply.includes(ml+' ml'));
    assert.doesNotMatch(result.reply,/999/);
  }
  assert.match((await run('今天和昨天一共分别喂了几次')).reply,/2 次喂养[\s\S]*1 次喂养/);
  assert.equal((await ask(baby,'a','昨天上午8点瓶喂80毫升',{now})).record.startAt,'2026-12-31T08:00:00');
});

const call=(name,args)=>({tool_calls:[{id:'tool-1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
test('模型可按需查记录，工具只返回结构化数据，不采纳模型指定的宝宝或写操作',async()=>{
  const seen=[],reads=[];
  const result=await run('最近两次喂奶间隔多久？',{read:async(...args)=>{reads.push(args);return records;},
    complete:async messages=>{
      seen.push(structuredClone(messages));
      if(seen.length===1) return call('read_records',{start:clock.today,end:clock.today});
      return {content:'间隔四分钟'};
    }});
  assert.equal(result.reply,'间隔四分钟');
  assert.equal(result.record,null);
  assert.equal(JSON.parse(seen[1].at(-1).content).totals.feeds,2);
  assert.doesNotMatch(JSON.stringify(seen),/私人备注|测试昵称|999/);
  for (const illegal of [call('delete_records',{}),call('read_records',{start:clock.today,end:clock.today,babyId:'other'}),call('read_records',{start:'2020-01-01',end:clock.today})]) {
    await run('最近两次喂奶间隔多久？',{read:async()=>{reads.push('bad');return [];},complete:async()=>illegal});
  }
  assert.deepEqual(reads,[[clock.today,clock.today]]);
});

test('公开搜索与私人数据分开，只有搜索成功才可引用 HTTPS 来源',async()=>{
  const complete=async(messages,tools)=>{
    if(tools[0]?.type==='deepseek_web_search'){
      assert.doesNotMatch(JSON.stringify(messages),/私人备注|测试昵称|2027|喂养了几次/);
      return {content:'公开信息',server_tool_calls:[{calls:[{status:'completed',type:'deepseek_web_search'}]}],
        annotations:[{url_citation:{url:'https://www.who.int/example'}},{url_citation:{url:'javascript:bad'}}]};
    }
    return messages.at(-1).role==='tool'?{content:'已核对公开资料'}:call('public_guidance',{topic:'feeding'});
  };
  for (const q of ['请搜索官方喂养指南','请结合我们今天的喂养记录联网查一下指南']) {
    const answer=await run(q,{complete});
    assert.equal(answer.engine,'web');
    assert.match(answer.reply,/www.who.int/);
    assert.doesNotMatch(answer.reply,/javascript/);
    assert.equal(answer.record,null);
  }
  const offline=await run('请联网搜索最新指南',{complete:async()=>({content:'模型猜的'})});
  assert.match(offline.reply,/没有取得/);
  assert.doesNotMatch(offline.reply,/模型猜的/);
});
