import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DEEPSEEK_API_KEY='fixture';
const {ask,reviewTurn}=await import('../agent.js');
const now=new Date('2026-12-26T17:02:03Z');
const run=(text,records=[],turns=[])=>ask({profile:{birthDate:'2026-01-01'},records,turns},'new',text,{now});
const stub=(t,content)=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push(JSON.parse(opts.body));
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});
  });
  return calls;
};

test('接种时间、剂次与原文，跨会话只读查询，防止同日重复',async t=>{
  const calls=stub(t,{});
  const text='宝宝十月三号下午两点半打了乙肝疫苗第二针';
  const {record}=await run(text);
  assert.equal(record.type,'vaccine');
  assert.equal(record.startAt,'2026-10-03T14:30:00');
  assert.equal(record.endAt,record.startAt);
  assert.equal(record.note,text);
  const other=(await run('11月1号接种了五联疫苗')).record;
  assert.equal(other.dateOnly,true);
  const r=await run('宝宝乙肝疫苗哪天打的？',[record,other]);
  assert.equal(r.record,null);
  assert.match(r.reply,/2026-10-03 14:30/);
  assert.doesNotMatch(r.reply,/五联/);
  assert.match((await run('上次打的是什么疫苗？',[other,record])).reply,/五联/);
  assert.doesNotMatch((await run('昨天打了什么疫苗？',[other,record])).reply,/乙肝|五联/);
  assert.equal((await run(text,[record])).record,null);
  assert.equal(calls.length,0);
});

test('体检保存文字，日期精度、医嘱和更正后的数据都能回查',async t=>{
  const calls=stub(t,{});
  const text='昨天宝宝体检了，身高：60cm，体重9斤，头围39cm，医生说发育正常，建议下个月复查';
  const {record}=await run(text);
  assert.equal(record.type,'checkup');
  assert.equal(record.note,text);
  assert.equal(record.dateOnly,true);
  assert.equal(record.startAt,'2026-12-26T00:00:00');
  assert.equal(record.heightCm,undefined);
  const modified={...record,note:'头围改为40cm'};
  const question='宝宝上次体检数据怎么样？';
  const r=await run(question,[modified]);
  assert.match(r.reply,/40cm/);
  assert.doesNotMatch(r.reply,/00:00|39cm/);
  const turns=[{question,reply:r.reply,threadId:'new'}];
  assert.match((await run('那头围是多少呢？',[modified],turns)).reply,/40cm/);
  assert.doesNotMatch((await run(question,[],turns)).reply,/40cm/);
  assert.equal(calls.length,0);
});

test('同条消息可分开接种和体检，严格保留各自日期；不把随访当体检',async t=>{
  stub(t,{});
  const r=await run('10月3日上午9:15打了五联疫苗，10月10日做了体检，头围40厘米，血红蛋白105');
  assert.deepEqual(r.records.map(x=>x.type),['vaccine','checkup']);
  assert.equal(r.records[0].startAt,'2026-10-03T09:15:00');
  assert.doesNotMatch(r.records[0].note,/头围/);
  assert.match(r.records[1].note,/头围40厘米，血红蛋白105/);
  assert.equal(r.records[1].startAt.slice(0,10),'2026-10-10');
  assert.equal((await run('10月3日打了五联疫苗，2月30日体检了')).record,null);
  const same=await run('昨天上午10点做了体检，下午两点打了乙肝疫苗');
  assert.equal(same.records[1].startAt,'2026-12-26T14:00:00');
});

test('拒绝把预约、否定、问题、他人事件和无效日期写成已发生的事项',async t=>{
  stub(t,{reply:'已记录',record:{type:'other',startAt:'2026-10-01T10:00:00'}});
  for (const text of ['还没打疫苗','宝宝12月2号没打乙肝疫苗','预约了明天去体检','下次什么时候打疫苗？','宝宝打过哪些疫苗？',
    '不要记录刚才的体检','宝宝还不会翻身','妈妈今天打了流感疫苗','2025-10-10体检了','2月30号打了疫苗','2027年1月1日体检了',
    '今天24点20打了疫苗','如果宝宝第一次翻身了','上周有体检吗','宝宝打疫苗要注意什么？','昨天宝宝没去体检','体检时间是什么时候']) {
    const r=await run(text);
    assert.ok(!r.record && !r.records,text);
  }
});

test('里程碑与重要事实按消息时间保存，撤销后不从聊天中恢复',async t=>{
  stub(t,{});
  const {record,reply}=await run('宝宝刚刚第一次翻身了');
  assert.equal(record.type,'other');
  assert.equal(record.startAt,'2026-12-27T01:02:03');
  assert.match((await run('宝宝第一次翻身是什么时候？',[record])).reply,/2026-12-27 01:02/);
  const turn=reviewTurn({threadId:'new',question:record.note,reply});
  assert.match(turn.reply,/删除/);
  assert.doesNotMatch((await run('宝宝第一次翻身是什么时候？',[],[turn])).reply,/01:02/);
});

test('模型可选择保存其他事项，不能伪造原话或时间，也不能以检索为由写入',async t=>{
  const calls=stub(t,{reply:'记下了',record:{type:'other',note:'编造的偏好',startAt:'2026-01-01T12:10:00'},matches:[1,99]});
  const text='宝宝每次听到海浪声就安静下来';
  const {record}=await run(text);
  assert.deepEqual([record.type,record.note,record.startAt],['other',text,'2026-12-27T01:02:03']);
  const r=await run('我家孩子烦躁时哪种办法有用？',[record,{type:'feeding',note:'私有喂养详情'}]);
  assert.equal(r.record,null);
  assert.match(r.reply,/海浪声/);
  assert.doesNotMatch(JSON.stringify(calls[1]),/私有喂养详情/);
  assert.equal(calls[1].tools,undefined);
  assert.ok(!(await run('不要保存宝宝喜欢蓝色')).record);
});
