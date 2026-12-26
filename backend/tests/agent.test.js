import test from 'node:test';
import assert from 'node:assert/strict';

// No real model requests or credentials in the regression suite.
process.env.DEEPSEEK_API_KEY = 'test';
const { ask, reviewTurn } = await import('../agent.js');
const baby = { profile:{ birthDate:'2026-01-01' }, records:[], turns:[
  {threadId:'test',question:'无效历史',reply:'   '},
  {threadId:'test',question:'正常历史',reply:'有内容'},
  {threadId:'another',question:'另一会话',reply:'另一会话的内容'},
] };
function model(t,...answers) {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (_,options) => {
    const content = answers[calls.length];
    calls.push(JSON.parse(options.body));
    return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
  });
  return calls;
}

test('空格响应只重试一次，排除无效历史和其他会话',async t => {
  const calls = model(t,' '.repeat(37),'可以按日期查看。');
  const result = await ask(baby,'test','怎样查看记录？');
  assert.equal(result.reply,'可以按日期查看。');
  assert.equal(result.record,null);
  assert.equal(calls.length,2);
  assert.equal(calls[0].response_format.type,'json_object');
  assert.equal(calls[1].response_format,undefined);
  assert.deepEqual(calls[0].messages.filter(m => m.role === 'user').map(m => m.content),['正常历史','怎样查看记录？']);
});

test('空白 reply 不采纳附带的记录，只使用完整的重试结果',async t => {
  const record = {type:'feeding',startAt:'2026-10-01T10:25:00',amountMl:95};
  const calls = model(t,JSON.stringify({reply:'\u200b \n',record:{amountMl:999}}),JSON.stringify({reply:' 已记下 ',record}));
  assert.deepEqual(await ask(baby,'test','刚刚瓶喂95毫升',{now:new Date('2026-10-01T10:25:00+08:00')}),{reply:'已记下',record,engine:'deepseek'});
  assert.equal(calls.length,2);
});

test('两次都无效时显示明确的本地回复，不生成记录',async t => {
  const calls = model(t,'{"reply":null}', '{"reply":"截断');
  const result = await ask(baby,'test','现在应该换尿布吗');
  assert.equal(result.engine,'local');
  assert.ok(result.reply.trim());
  assert.equal(result.record,null);
  assert.equal(calls.length,2);
});

test('正常问答只调用一次，保留多行正文',async t => {
  const reply = '👨‍👩‍👧 **今天**\n- 瓶喂 ==95 ml==\n\n|项目|次数|\n|---|---|\n|瓶喂|1|';
  const calls = model(t,JSON.stringify({reply,record:null}));
  assert.equal((await ask(baby,'test','请总结')).reply,reply);
  assert.equal(calls.length,1);
});

test('明确的刚才瓶喂即使模型遗漏字段也有记录，提问不会触发补记',async t => {
  const response = JSON.stringify({reply:'已记录这次瓶喂',record:null});
  model(t,response,response,response,response,response,JSON.stringify({reply:'今天有 **1 次**瓶喂。',record:null}));
  const event = await ask(baby,'test','刚才瓶喂95毫升');
  assert.equal(event.record.type,'feeding');
  assert.equal(event.record.amountMl,95);
  assert.ok(event.record.startAt);
  assert.equal((await ask(baby,'test','刚才，瓶喂95毫升')).record.amountMl,95);
  const answer = await ask(baby,'test','刚才瓶喂95毫升吗？');
  assert.equal(answer.record,null);
  assert.equal(answer.reply,'今天有 **1 次**瓶喂。');
});

test('模型确认但未返回事件时，明确的事件能在一次重试后本地提取',async t => {
  const claim = JSON.stringify({reply:'好的，**已记录**这次活动。',record:null});
  const calls = model(t,...Array(8).fill(claim));
  const sleep = await ask(baby,'test','九点十分睡到十点，已经醒了');
  assert.equal(sleep.record.type,'sleep');
  assert.equal(sleep.record.startAt.slice(11),'09:10:00');
  assert.equal(sleep.record.endAt.slice(11),'10:00:00');
  const diaper = await ask(baby,'test','10点05换了尿布，有小便');
  assert.equal(diaper.record.diaperKind,'wet');
  assert.equal(diaper.record.startAt.slice(11),'10:05:00');
  const feeding = await ask(baby,'test','宝宝喝了一百二十毫升奶');
  assert.equal(feeding.record.amountMl,120);
  const breast = await ask(baby,'test','早上8点母乳亲喂左边20分钟');
  assert.equal(breast.record.side,'left');
  assert.equal(breast.record.endAt.slice(11),'08:20:00');
  assert.equal(calls.length,8);
});

test('历史只带已保存的事件字段，不让模型模仿没有关联记录的确认语',async t => {
  const calls = model(t,JSON.stringify({reply:'今天已记录 1 次喂养。',record:null}));
  const records = [{id:'r',type:'feeding',startAt:'2026-10-01T10:25:00',amountMl:95,source:'agent'}];
  const turns = [{threadId:'test',question:'瓶喂95毫升',reply:'已保存',recordId:'r'},
    {threadId:'test',question:'刚才换了尿布',reply:'已记录这次换尿布'}];
  const answer = await ask({...baby,records,turns},'test','请解释一下这里的内容？');
  assert.equal(answer.record,null);
  assert.equal(calls.length,1);
  const messages = calls[0].messages.filter(m => m.role === 'assistant').map(m => JSON.parse(m.content));
  assert.equal(messages[0].record.amountMl,95);
  assert.equal(messages[0].record.id,undefined);
  assert.equal(messages[1].record,null);
  assert.doesNotMatch(messages[1].reply,/已记录/);
});

test('不为询问、否定、计划或撤销生成新记录，信息不全时要求核对',async t => {
  const invalid = JSON.stringify({reply:'已记录这次瓶喂',record:{type:'feeding',startAt:'2026-10-01T10:25:00'}});
  const claim = JSON.stringify({reply:'已记录这次瓶喂',record:null});
  model(t,...Array(8).fill(invalid),claim,claim);
  for (const text of ['刚才没有瓶喂95毫升','撤销刚才瓶喂95毫升','准备瓶喂95毫升','刚才瓶喂95毫升吗？']) {
    const result = await ask(baby,'test',text);
    assert.equal(result.record,null);
    assert.doesNotMatch(result.reply,/已记录这次/);
  }
  const ambiguous = await ask(baby,'test','刚才睡醒了');
  assert.equal(ambiguous.record,null);
  assert.match(ambiguous.reply,/没有保存/);
});

test('旧确认仅给出基于原对话时间的草稿，已有记录和统计回答不补记',() => {
  const turn = {time:'2026-10-02T10:30:12',question:'昨天9点10睡到10点',reply:'已记录这段小睡'};
  const review = reviewTurn(turn);
  assert.equal(review.draft.startAt,'2026-10-01T09:10:00');
  assert.equal(review.draft.endAt,'2026-10-01T10:00:00');
  assert.doesNotMatch(review.reply,/已记录/);
  assert.equal(review.record,undefined);
  assert.equal(reviewTurn({...turn,recordId:'r'}).draft,undefined);
  assert.equal(reviewTurn({...turn,question:'今天睡了多久？',reply:'今天已记录2小时'}).draft,undefined);
});
