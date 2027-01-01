import test from 'node:test';
import assert from 'node:assert/strict';
import { ask } from '../agent.js';
import { sleepChanges, preserveSleepEdit, wakeReply } from '../sleep.js';
import { stats,calendar } from '../harness.js';

const now=new Date('2026-12-31T08:00:00Z');
const at=time=>'2026-12-31T'+time+':00';
const sleep={id:'s',type:'sleep',startAt:at('01:00'),endAt:null};
const feed={id:'f',type:'feeding',feedingMethod:'bottle',startAt:at('02:00'),amountMl:20};
const baby={profile:{birthDate:'2026-10-22'},records:[sleep],turns:[]};
const say=text=>ask(baby,'t',text,{now});
const close=(saved,initial=sleep)=>sleepChanges([initial,saved],{saved}).updates[0];

test('入睡、奶粉、稍后醒来只保留原睡眠的一段，统计为60分钟',async()=>{
  const start=await say('他 1 点开始睡');
  assert.equal(start.record.startAt,sleep.startAt);
  const bottle=await say('2 点的时候给他喂了 20ml 奶粉');
  assert.equal(bottle.record.amountMl,20);
  assert.equal(bottle.record.startAt,feed.startAt);
  const finished=close(feed);
  const wake=await say('宝宝四点醒了');
  assert.equal(wake.wakeAt,at('04:00'));
  assert.equal(wake.record,null);
  const result=sleepChanges([finished,feed],wake);
  assert.deepEqual(result.updates,[]);
  assert.match(wakeReply(result.wakeSleep),/01:00–02:00.*60 分钟/);
  assert.equal(stats([finished,feed],'2026-12-31','2026-12-31',calendar(now)).totals.sleepMinutes,60);
});

test('亲喂、明确清醒的活动可结束睡眠，梦奶、仅换尿布、日期不详或普通事项不推断',async()=>{
  for (const note of ['梦奶','没醒','边睡边喝','睡着喂的','睡梦中喝奶']) assert.equal(close({...feed,note}),undefined);
  assert.equal(close({...feed,feedingMethod:'breast',endAt:at('02:20')}).endAt,feed.startAt);
  const other={id:'a',type:'other',startAt:feed.startAt,note:'宝宝开始洗澡'};
  assert.equal(close(other).inferredWake.kind,'activity');
  assert.equal(close({...other,dateOnly:true}),undefined);
  assert.equal(close({...other,note:'宝宝喜欢看人脸'}),undefined);
  assert.equal(close({...other,type:'diaper',note:'换了尿布'}),undefined);
  assert.equal(close({...other,type:'diaper',note:'宝宝醒了换的'}).endAt,feed.startAt);
  const dream=await say('凌晨两点喂了20毫升梦奶，宝宝没醒');
  assert.equal(dream.record.type,'feeding');
  assert.equal(close({...dream.record,id:'d'}),undefined);
});

test('跨日补录、后补更早的喂奶以及删除和修改都按事件时间重算',()=>{
  const night={...sleep,startAt:'2026-12-30T23:00:00'};
  const late={...feed,id:'l',startAt:at('03:00')};
  const first=sleepChanges([late,night],{saved:night}).updates[0];
  const earlier=sleepChanges([first,late,feed],{saved:feed}).updates[0];
  assert.equal(earlier.endAt,at('02:00'));
  assert.match(wakeReply(earlier),/12-31 02:00.*180 分钟/);
  const edited={...feed,startAt:at('02:30')};
  const revised=sleepChanges([earlier,late,edited],{saved:edited,removed:feed}).updates[0];
  assert.equal(revised.endAt,edited.startAt);
  const undone=sleepChanges([revised,late],{removed:edited}).updates[0];
  assert.equal(undone.endAt,late.startAt);
  assert.equal(sleepChanges([undone],{removed:late}).updates[0].endAt,null);
});

test('碎片睡眠只结束最近一次入睡，手动确认的区间不改，能主动清空推算',()=>{
  const finished=close(feed);
  const second={...sleep,id:'s2',startAt:at('02:20')};
  const next=sleepChanges([finished,feed,second],{wakeAt:at('04:00')}).updates;
  assert.equal(next.length,1);
  assert.equal(next[0].id,'s2');
  assert.equal(next[0].endAt,at('04:00'));
  assert.equal(close(feed,{...sleep,endAt:at('04:00')}),undefined);
  const edited={...sleep,endAt:at('03:00')};
  preserveSleepEdit(edited,finished);
  assert.ok(!edited.inferredWake);
  const open={...sleep};
  preserveSleepEdit(open,finished);
  assert.equal(close(feed,open),undefined);
  assert.equal(close({...feed,id:'f2',startAt:at('03:30')},open).endAt,at('03:30'));
});

test('先说醒了再补喂奶，删除补记后恢复醒来时刻；不制造同一时刻的零时长睡眠',()=>{
  const actual=sleepChanges([sleep],{wakeAt:at('04:00')}).updates[0];
  assert.equal(actual.endAt,at('04:00'));
  const short=close(feed,actual);
  assert.equal(short.endAt,feed.startAt);
  assert.equal(sleepChanges([short],{removed:feed}).updates[0].endAt,at('04:00'));
  assert.equal(close({...feed,startAt:sleep.startAt}),undefined);
  assert.equal(close({...feed,startAt:at('00:30')}),undefined);
});

test('相邻的奶量不当分钟，醒来可以省略时间，下午和凌晨使用北京时间',async()=>{
  const milk=await say('下午两点20ml奶粉');
  assert.equal(milk.record.startAt,at('14:00'));
  assert.equal(milk.record.amountMl,20);
  assert.equal((await say('给他喂了20ml奶粉')).record.startAt,at('16:00'));
  assert.equal((await say('宝宝刚刚睡醒了')).wakeAt,at('16:00'));
  assert.equal((await say('凌晨4点才醒了')).wakeAt,at('04:00'));
  assert.equal((await say('宝宝睡到下午4点醒了')).wakeAt,at('16:00'));
  assert.equal((await say('昨晚十一点半睡着了')).record.startAt,'2026-12-30T23:30:00');
});
