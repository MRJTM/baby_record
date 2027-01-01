import test from 'node:test';
import assert from 'node:assert/strict';
import { ask } from '../agent.js';
import { medicationMessage } from '../medication.js';
import { calendar,stats } from '../harness.js';
import { sleepChanges } from '../sleep.js';

const now=new Date('2027-01-01T08:13:15Z');
const clock=calendar(now);
const base={profile:{birthDate:'2026-10-22'},turns:[],records:[]};
const say=(q,baby=base,thread='t')=>ask(baby,thread,q,{now});

test('保留家长说的维生素编号、明确用量和时间，未提用量留空',async()=>{
  const first=await say('宝宝吃了维生素 B3');
  assert.equal(first.record.type,'medication');
  assert.equal(first.record.medicationName,'维生素 B3');
  assert.equal(first.record.startAt,'2027-01-01T16:13:15');
  assert.equal(first.record.medicationDose,null);
  const second=await say('昨天晚上八点半给宝宝喂了一粒维生素D4');
  assert.equal(second.record.startAt,'2026-12-31T20:30:00');
  assert.equal(second.record.medicationName,'维生素D4');
  assert.equal(second.record.medicationDose,'一粒');
  assert.equal(second.record.endAt,second.record.startAt);
  assert.equal((await say('宝宝今天吃了维生素 B3')).record.startAt,first.record.startAt);
  assert.equal((await say('昨天吃了维生素 D4')).record.dateOnly,true);
  assert.equal((await say('10分钟前喂了益生菌一包')).record.startAt,'2027-01-01T16:03:15');
});

test('液体药不计入奶量、亲喂或醒来，疫苗继续单独记录',async()=>{
  const medicine=(await say('上午9点给宝宝喂了2.5ml布洛芬混悬液')).record;
  assert.equal(medicine.medicationName,'布洛芬混悬液');
  assert.equal(medicine.medicationDose,'2.5ml');
  assert.equal(medicine.startAt,'2027-01-01T09:00:00');
  const totals=stats([medicine],clock.today,clock.today,clock).totals;
  assert.equal(totals.feeds,0);
  assert.equal(totals.ml,0);
  assert.deepEqual(sleepChanges([{id:'s',type:'sleep',startAt:clock.today+'T08:00:00'},medicine],{saved:medicine}).updates,[]);
  assert.equal((await say('宝宝口服了轮状病毒疫苗')).record.type,'vaccine');
  assert.equal((await say('上午10点喝了100ml奶粉')).record.type,'feeding');
  assert.equal((await say('刚刚喂了药')).record.type,'medication');
});

test('同一天多次服用可查，区分B3和D4，追问按对话及宝宝隔离',async()=>{
  const records=[];
  for (const q of ['昨天8点吃了维生素B3','今天9点吃了维生素 B3','下午三点喂了维生素B3','早上8点宝宝吃了D4']) {
    const a=await say(q,{...base,records});
    assert.ok(a.record,q);
    records.push(a.record);
  }
  const baby={...base,records};
  const q='宝宝今天吃了几次B3？';
  const result=await say(q,baby);
  assert.equal(result.record,null);
  assert.match(result.reply,/2 条.*\n.*15:00.*\n.*09:00/);
  assert.doesNotMatch(result.reply,/D4|2026/);
  const turns=[{question:q,reply:result.reply,threadId:'t'}];
  const yesterday=await say('那昨天呢？',{...baby,turns});
  assert.match(yesterday.reply,/2026-12-31 08:00/);
  assert.doesNotMatch(yesterday.reply,/D4|2027/);
  assert.doesNotMatch((await say('那昨天呢？',{...baby,turns},'other')).reply,/B3/);
  assert.match((await say('上次什么时候吃的维生素D4？',baby)).reply,/08:00.*D4/);
  assert.match((await say('宝宝吃过D4吗？')).reply,/没查到/);
  assert.equal((await say('今天9点吃了维生素 B3',baby)).record,null);
});

test('两种分开建卡，问句、计划、否定、成人和不确定的名称不能写入',async()=>{
  const both=await say('今天8点宝宝吃了维生素 B3 一粒和维生素 D4 两滴');
  assert.deepEqual(both.records.map(r=>[r.medicationName,r.medicationDose]),[['维生素 B3','一粒'],['维生素 D4','两滴']]);
  for (const q of ['宝宝什么时候吃了维生素 B3 或者是 D4','宝宝吃了B3或者D4','还没喂药','明天给宝宝喂药','妈妈吃了维生素B3','我吃了D4','今天要吃益生菌吗','宝宝能吃维生素D4吗','今晚提醒我给宝宝喂药','不要记录宝宝吃了维生素B3','宝宝吃了益生菌吗','今天晚上十一点吃了益生菌','今天八点吃了益生菌，下午三点又吃了维生素D4']) {
    const a=await say(q);
    assert.ok(!a.record && !a.records,q);
  }
});

test('模型补充药名必须逐字来自原话，手填的名称也能找回',()=>{
  const q='刚刚吃了测试牌甲乙半包';
  assert.equal(medicationMessage(base,'t',q,clock,'捏造名称'),undefined);
  const r=medicationMessage(base,'t',q,clock,'测试牌甲乙').record;
  assert.equal(r.medicationDose,'半包');
  assert.match(medicationMessage({...base,records:[r]},'t','测试牌甲乙吃过了吗',clock).reply,/测试牌甲乙 · 半包/);
});

test('名称、数字编号和用量有明确分隔，歧义时不推断',async()=>{
  for (const [input,name,dose] of [
    ['维生素D 400IU','维生素D','400IU'],['维生素 D 1滴','维生素 D','1滴'],
    ['维生素 D3 1滴','维生素 D3','1滴'],['维生素 B 3','维生素 B3',null],
    ['维生素 D4 滴剂，两滴','维生素 D4','两滴'],['2ml药','药品（名称未填）','2ml']
  ]) {
    const a=await say('刚才给宝宝喂了'+input);
    assert.equal(a.record?.medicationName,name,input);
    assert.equal(a.record?.medicationDose,dose,input);
  }
  assert.equal((await say('刚才吃了维生素D31滴')).record,null);
  assert.equal((await say('给宝宝喂维生素B3了')).record.type,'medication');
  assert.equal((await say('宝宝什么时候吃的药')).record,null);
  assert.deepEqual((await say('宝宝吃了维生素B3和D4各一粒')).records.map(r=>r.medicationDose),['一粒','一粒']);
});

test('不在常用名称中的口服液按原话识别，以毫升记录也不走喂养',async()=>{
  const a=await say('刚刚给宝宝喂了2毫升测试牌口服液');
  assert.equal(a.record.type,'medication');
  assert.equal(a.record.medicationName,'测试牌口服液');
  assert.equal(a.record.medicationDose,'2毫升');
});
