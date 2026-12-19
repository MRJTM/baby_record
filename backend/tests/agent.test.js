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
  const calls = model(t,JSON.stringify({reply:'第一行\n第二行',record:null}));
  assert.equal((await ask(baby,'test','请总结')).reply,'第一行\n第二行');
  assert.equal(calls.length,1);
});
