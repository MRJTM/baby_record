import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize,beijing,monthAge,evaluation} from '../../front/web/daily.js';
import {stats} from '../harness.js';
import {ask} from '../agent.js';
const now=new Date('2027-01-02T00:00:00Z'), clock=beijing(now), day=clock.yesterday;
const birth='2026-10-31';
const sleep=(startAt,endAt)=>({type:'sleep',startAt,endAt});
const feed=(amountMl,feedingMethod='bottle')=>({type:'feeding',startAt:day+'T09:00',feedingMethod,amountMl});
const sum=rows=>summarize(rows,day,clock);
test('Beijing release, leap day and month-end age',()=>{
  assert.equal(clock.released,'2027-01-01');
  assert.equal(beijing(new Date(+now-1)).released,'2026-12-31');
  assert.equal(beijing(new Date('2024-03-01T00:00Z')).released,'2024-02-29');
  assert.equal(monthAge('2026-10-31','2027-02-28'),4);
  assert.equal(monthAge('2026-10-31','2027-02-27'),3);
});
test('midnight, overlaps, gaps and day/night boundaries agree with assistant',async()=>{
  const records=[sleep('2026-12-31T23:00',day+'T02:00'),sleep(day+'T01:00',day+'T07:00'),
    sleep(day+'T18:00','2027-01-02T00:00'),sleep('2027-01-02T00:00','2027-01-02T01:00')];
  const d=sum(records);
  assert.deepEqual([d.sleepMinutes,d.nightMinutes,d.napMinutes,d.longest,d.segments],[780,660,120,420,2]);
  assert.equal(stats(records,day,day,clock).totals.sleepMinutes,780);
  assert.equal(summarize(records,clock.today,clock).sleepMinutes,60);
  const result=await ask({records,turns:[],profile:{birthDate:birth}},'t','昨天的日报',{now});
  assert.match(result.reply,/13小时.*14–17/);
  assert.equal(result.record,null);
});
test('open sleep is provisional today and never added to a completed report',()=>{
  const records=[sleep(day+'T23:20',null)];
  assert.equal(sum(records).sleepMinutes,0);
  assert.equal(evaluation(sum(records),birth)[0].status,'待核对');
  assert.equal(summarize(records,clock.today,clock).sleepMinutes,480);
  assert.equal(sum([sleep(day+'T00:00',day+'T00:00')]).segments,0);
  assert.equal(summarize([sleep('2026-12-31T23:00',null)],clock.today,clock).sleepMinutes,0);
});
test('mixed, unmeasured, empty, birth day and measured feeds',()=>{
  const bottle=feed(600);
  assert.match(evaluation(sum([bottle]),birth)[2].text,/500–750/);
  for (const rows of [[],[bottle,feed(null)],[feed(80,'breast')],[bottle,feed(50,'breast')]]) {
    assert.equal(evaluation(sum(rows),birth)[2].status,'信息不足');
  }
  assert.equal(sum([bottle,feed(50,'breast')]).milk,600);
  assert.equal(evaluation(sum([bottle]),day)[2].status,'信息不足');
  assert.equal(sum([feed(0)]).measured,0);
  assert.equal(sum(['wet','dirty','mixed'].map(diaperKind=>({type:'diaper',diaperKind,startAt:day+'T07:00'}))).wet,2);
});
test('sleep age bands, incomplete baselines, inferred wakes',()=>{
  const d=sum([sleep(day+'T00:00',day+'T14:00')]);
  for (const [dob,band] of [['2026-09-02','14–17'],['2026-09-01','12–16'],['2026-01-01','11–14'],['2024-01-01','10–13']])
    assert.ok(evaluation(d,dob)[0].text.includes(band));
  const prior=Array.from({length:3},()=>({...d,segments:3,longest:280}));
  const today={...d,segments:6,longest:160,inferred:1};
  assert.match(evaluation(today,birth,prior)[1].status,/分段更多/);
  assert.match(evaluation(today,birth,prior)[1].text,/推算/);
  assert.equal(evaluation(today,birth,prior.slice(1))[1].status,'暂不比较');
});
