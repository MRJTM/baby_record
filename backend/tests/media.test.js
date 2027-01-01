import test from 'node:test';
import assert from 'node:assert/strict';
import { ask, reviewTurn } from '../agent.js';
import { bookAnswer } from '../book.js';
import { careAnswer } from '../care.js';
import { lessonAnswer } from '../lessons.js';
import { playback } from '../playback.js';

const now=new Date('2027-01-01T04:00:00Z');
const baby={profile:{birthDate:'2026-08-01'},records:[],turns:[]};
const thread='demo',clock={today:'2027-01-01'};
const guide={min_month:5,max_month:5,skill:'认知',activity:'看镜子',method:'看一看',observation:'等回应',page_no:42,figure_id:'42-1',lesson_nos:['420']};
const lesson={lesson_no:'420',min_month:4,max_month:6,title:'测试示范',skill:'认知',guide:{focus:'看镜子',action:'观察',observe:'等待',at:18,terms:['镜子']},cues:[{at:18,words:['镜子']}]};
const tip={topic:'ritual',min_month:0,max_month:12,title:'测试流程',steps:['一','二'],caution:'提醒',reference_url:'https://www.nhs.uk/baby/',source_title:'合成数据',illustrated:true,note_id:'1'.repeat(24)};
const options={now,book:async()=>[guide],lessons:async()=>[lesson],tips:async()=>[tip]};

test('paired media requires approved association, age and available playback',async()=>{
  const text='5个月怎么照镜子？图文加视频';
  const r=await ask(baby,thread,text,options);
  assert.match(r.reply,/书中插图 42-1[\s\S]+示范 420 · 00:18/);
  assert.ok(!r.record && !r.records);
  for(const lessons of [async()=>[],async()=>[{...lesson,max_month:3}],async()=>[{...lesson,guide:null}],async()=>[{...lesson,lesson_no:'421'}],async()=>{throw Error('offline')}]) {
    const a=await bookAnswer({...options,clock,baby,thread,text,lessons});
    assert.match(a.reply,/第42页/);
    assert.doesNotMatch(a.reply,/示范 4/);
  }
});
test('age group disambiguates lesson numbers and OSS keys',async()=>{
  const a=await lessonAnswer({baby,thread,text:'5个月播放第20课',today:clock.today,load:options.lessons});
  assert.match(a.reply,/4～6 月龄[\s\S]+示范 420/);
  const keys=[];
  const data=await playback(fn=>fn({query:async(sql,params)=>{
    assert.deepEqual(params,['youzao-4-6m-v1','420']);
    return {rows:[lesson]};
  }}),'420',()=>({presign:async req=>{keys.push(req.input.key);return {url:'sample'};}}));
  assert.equal(data.start,18);
  assert.deepEqual(keys,['youzao/4-6m/v1/assets/420-1.webp','youzao/4-6m/v1/videos/420.mp4']);
  assert.equal(await lessonAnswer({baby,thread,text:'宝宝第一次翻身是哪天？',today:clock.today,load:options.lessons}),undefined);
});
test('care tips respect reader access and separate questions, urgent cases and logs',async()=>{
  const a=await ask(baby,thread,'宝宝晚上不睡觉怎么办？',options);
  assert.equal(a.engine,'care');
  assert.match(a.reply,/经验配图 ritual/);
  assert.match(a.reply,/www.nhs.uk/);
  assert.ok(!reviewTurn({question:'晚上不睡觉怎么办？',reply:a.reply}).draft);
  const input={...options,baby,clock,thread};
  for (const text of ['宝宝发热不睡觉','宝宝不睡觉呼吸费力','宝宝晚上不睡觉，昨天睡了多久','记录宝宝夜醒','宝宝一岁半怎么哄睡']) {
    assert.equal(await careAnswer({...input,text}),undefined);
  }
  assert.equal(await careAnswer({...input,text:'睡前仪式',tips:async()=>[]}),undefined);
});
