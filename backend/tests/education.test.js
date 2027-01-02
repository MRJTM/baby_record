import test from 'node:test';
import assert from 'node:assert/strict';
import {bookAnswer} from '../book.js';
process.env.DEEPSEEK_API_KEY='test';
const {ask}=await import('../agent.js');
const skills=['认知','精细动作','语言','大动作','社交行为','生活自理'];
const guide=(skill,i)=>({skill,min_month:2,max_month:2,page_no:20+i,activity:'活动'+i,method:'方法'+i,observation:'观察'+i,figure_id:i%2?'2'+i+'-1':null,lesson_nos:['00'+i]});
const rows=[guide('阶段概览',0),...skills.map((s,i)=>guide(s,i+1)),{...guide('大动作',7),figure_id:null},
  {...guide('语言',8),min_month:3,max_month:3,method:'不适龄内容'}];
const videos=Array.from({length:46},(_,i)=>({lesson_no:String(i+1).padStart(3,'0'),min_month:0,max_month:3,skill:'沟通能力',
  title:'教程'+i,cues:[{at:11}],guide:{at:11,focus:'方向'+i,action:'互动'+i,observe:'回应'+i}}));
const clips=[...videos,{...videos[0],lesson_no:'047',guide:{...videos[0].guide,action:'不可推荐',reference:'只供查阅'}},
  {...videos[0],lesson_no:'420',min_month:4,max_month:6,title:'不适龄课程'}];
const baby={profile:{name:'私有昵称',birthDate:'2026-10-22'},turns:[{threadId:'x',reply:'私密历史'}],records:[]};
const now=new Date('2027-01-02T00:00Z');
const options={baby,thread:'x',book:async()=>rows,lessons:async()=>clips,clock:{today:'2027-01-02'},now};
const query=(text,opts)=>bookAnswer({...options,text,...opts});

test('短问和完整提问检索同月全部活动和可推荐课程，模型只接收必要文本，遗漏的方向仍有依据',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (_,init)=>{
    const payload=JSON.parse(init.body);
    calls.push(payload);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
      intro:'按宝宝兴趣来',sections:[{skill:'语言',brief:'轮流说话',how:'和宝宝说句话',watch:'等他回应'},
        {skill:'错误领域',how:'错误',watch:'错误'},{skill:'认知',how:'示范 999 · 01:00 · 错误',watch:'错误'}]
    })}}]});
  });
  for (const text of ['2 月龄早教','两个月的宝宝应该怎么早教？','宝宝早教分为几个方面？怎么做，怎样算好？给参考图和视频']) {
    const result=await ask(baby,'x',text,options);
    const {reply}=result;
    assert.equal(result.engine,'book');
    assert(!result.record && !result.records);
    assert.equal((reply.match(/^### /gm)||[]).length,6);
    assert.equal((reply.match(/书中插图/g)||[]).length,3);
    assert.match(reply,/按宝宝兴趣来[\s\S]*和宝宝说句话[\s\S]*方法7/);
    assert.match(reply,/\*\*一句话\*\*　轮流说话/);
    assert.doesNotMatch(reply,/错误|999|不适龄|第\d+页|《/);
  }
  assert.equal(calls.length,3);
  for (const request of calls) {
    const raw=request.messages.at(-1).content;
    const info=JSON.parse(raw);
    assert.equal(info.activities.length,7);
    assert.equal(info.courses.length,46);
    assert.equal(info.stage[0],'活动0');
    assert.deepEqual(info.skills,skills);
    assert.doesNotMatch(raw,/私密历史|私有昵称|2026-10|不适龄|不可推荐|figure_id|lesson_no/);
    assert.ok(request.max_tokens>1200);
    assert.equal(request.tools,undefined);
  }
});
test('超时、空回答或超长时仍覆盖所有方向，不切断段落或捏造媒体',async()=>{
  for (const complete of [async()=>{throw Error('timeout')},async()=>({content:''}),async()=>({content:JSON.stringify({intro:'长'.repeat(7000),sections:[]})})]) {
    const {reply}=await query('两个月的宝宝怎么早教',{complete});
    for(const skill of skills)assert.ok(reply.includes('### '+skill));
    assert.ok(reply.length<=6000 && reply.endsWith('不用逐项达标。'));
    assert.doesNotMatch(reply,/不可推荐|不适龄内容/);
  }
  const {reply}=await query('两个月的宝宝怎么早教',{lessons:async()=>{throw Error('offline')}});
  assert.equal(reply.match(/^### /gm).length,6);
  assert.doesNotMatch(reply,/示范 \d/);
});
test('指定玩法、限定方面、表格和纯文字分别处理，追问以实际回复中的顺序为准',async()=>{
  const r=await query('2个月怎么早教？');
  const turns=[{threadId:'x',reply:r.reply}];
  assert.match((await query('第四项具体怎么做？',{baby:{...baby,turns}})).reply,/大动作 · 活动4/);
  assert.equal((await query('2个月宝宝的语言和社交如何锻炼？')).reply.match(/^### /gm).length,2);
  assert.equal((await query('2月龄宝宝怎么早教，不要只给两个例子')).reply.match(/^### /gm).length,6);
  assert.equal((await query('给我一个2个月宝宝的早教游戏')).reply.match(/^### /gm).length,1);
  assert.equal((await query('给我3个2月龄早教游戏')).reply.match(/^### /gm).length,3);
  const table=await query('2月龄早教，表格，纯文字');
  assert.equal(table.reply.match(/^\| /gm).length,8);
  assert.doesNotMatch(table.reply,/示范 \d|书中插图/);
  assert.equal(await query('宝宝今天第一次练习了早教游戏'),undefined);
  const shared=await query('2月龄早教',{book:async()=>[]});
  assert.equal(shared.engine,'lessons');
  assert.doesNotMatch(shared.reply,/成长手册|书中插图|第\d+页/);
});

test('早教图文优先展示带图活动，两种问法均不产生记录或补记',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  const noFirstImage=rows.map(g=>g.skill==='认知'?{...g,figure_id:null}:g);
  for (const text of ['二月龄宝宝应该早教什么','2 月龄宝宝可以做什么早教']) {
    const result=await ask(baby,'x',text,{...options,book:async()=>noFirstImage,complete:undefined});
    assert.equal(result.engine,'book');
    assert.match(result.reply.split('### ')[1],/书中插图/);
    assert.doesNotMatch(result.reply,/第\d+页|《|瓶喂 120/);
    assert.ok(!result.record && !result.records && !result.wakeAt && !result.draft);
  }
});
