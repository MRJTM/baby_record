import test from 'node:test';
import assert from 'node:assert/strict';

// No real model requests or credentials in the regression suite.
process.env.DEEPSEEK_API_KEY = 'test';
const { ask } = await import('../agent.js');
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
  const record = {type:'feeding',amountMl:95};
  const calls = model(t,JSON.stringify({reply:'\u200b \n',record:{amountMl:999}}),JSON.stringify({reply:' 已记下 ',record}));
  assert.deepEqual(await ask(baby,'test','刚刚瓶喂95毫升'),{reply:'已记下',record,engine:'deepseek'});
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
  model(t,response,response,response,JSON.stringify({reply:'今天有 **1 次**瓶喂。',record:null}));
  const event = await ask(baby,'test','刚才瓶喂95毫升');
  assert.equal(event.record.type,'feeding');
  assert.equal(event.record.amountMl,95);
  assert.ok(event.record.startAt);
  assert.equal((await ask(baby,'test','刚才，瓶喂95毫升')).record.amountMl,95);
  const answer = await ask(baby,'test','刚才瓶喂95毫升吗？');
  assert.equal(answer.record,null);
  assert.equal(answer.reply,'今天有 **1 次**瓶喂。');
});
