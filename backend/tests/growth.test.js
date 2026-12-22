import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { growthError, growthMessage, latestGrowth } from '../growth.js';
import { ask } from '../agent.js';

const baby = {profile:{birthDate:'2026-09-04',sex:'女'},records:[],turns:[]};
const now = new Date(2026,11,22,12,30);
const parse = text => growthMessage(text,baby,now)?.record;

test('生长数据作为一项测量保存，口语单位和小数换算不靠模型猜测',async () => {
  const event = await ask(baby,'thread','今天测量了一下宝宝的身高是 60cm，体重是 9 斤');
  assert.equal(event.engine,'growth');
  assert.equal(event.record.type,'growth');
  assert.equal(event.record.heightCm,60);
  assert.equal(event.record.weightKg,4.5);
  assert.equal(event.record.startAt,event.record.endAt);
  for (const [text,height,weight] of [
    ['身长六十点五厘米体重九斤半',60.5,4.75],
    ['体重 9 斤 5 两',null,4.75],
    ['身高0.6米，体重4.5公斤',60,4.5],
    ['宝宝身长六十公分',60,null],
    ['体重四千五百克',null,4.5],
    ['今天体重 4550 g',null,4.55],
    ['身高 61.2 CM 体重 4.56 KG',61.2,4.56],
    ['体重四点五千克',null,4.5],
    ['宝宝身高体重分别是60厘米和9斤',60,4.5],
    ['体重4点5公斤',null,4.5],
  ]) {
    const r = parse(text);
    assert.equal(r?.heightCm,height,text);
    assert.equal(r?.weightKg,weight,text);
  }
});

test('相对日期、补录及两项最新值分别按测量时间计算',() => {
  const yesterday = parse('昨天上午8点30体重9斤');
  assert.equal(yesterday.startAt,'2026-12-21T08:30:00');
  const birth = parse('出生时身长50cm，体重3.5kg');
  assert.equal(birth.startAt,'2026-09-04T00:00:00');
  const older = parse('2026年10月4日体重3.9kg');
  assert.equal(older.startAt.slice(0,10),'2026-10-04');
  const records = [yesterday,parse('今天身高60cm'),birth,older];
  const latest = latestGrowth(records);
  assert.equal(latest.heightCm.value,60);
  assert.equal(latest.weightKg.value,4.5);
  const reply = growthMessage('宝宝现在多重？',{...baby,records},now);
  assert.equal(reply.record,null);
  assert.match(reply.reply,/4.5 kg/);
  assert.match(reply.reply,/2026-12-21/);
});

test('询问、否定、歧义、无单位、超范围、其他物品均不会自动记为测量',() => {
  for (const text of ['9斤正常吗？','假如身高60厘米','准备量体重9斤','不要记录体重9斤',
    '体重9','身高60体重9斤','体重9斤或者10斤','奶粉有9斤','宝宝头围40厘米',
    '今天身高90斤','宝宝体重-9斤','身高0厘米','2026年2月30日体重9斤',
    '2026-08-01身高50cm','明天体重9斤','刚才瓶喂95毫升']) assert.ok(!parse(text),text);
  for (const pair of [[null,null],[0,null],[NaN,4],['60',4],[60,-1],[60,Infinity]]) assert.ok(growthError(...pair));
});

test('WHO 标准表按出生当日为第 0 日，保留切换站高的分界，不外推',() => {
  const source = file => readFileSync(new URL('../../front/web/'+file,import.meta.url),'utf8');
  const {table,day} = runInNewContext(source('who-growth.js')+'\n'+source('growth-chart.js')+'\n({table:whoGrowth,day:growthDay})');
  assert.equal(day('2026-09-04T23:59:00','2026-09-04'),0);
  assert.equal(day('2024-03-01','2024-02-28'),2);
  for (const sex of ['男','女']) {
    for (const key of ['heightCm','weightKg']) {
      const rows = table[sex][key];
      assert.equal(rows.length,1857);
      assert.ok(rows.every(([a,b,c])=>a>0 && a<b && b<c));
      assert.equal(rows[1857],undefined);
    }
  }
  assert.deepEqual([...table.女.weightKg[0]],[2.44,3.232,4.166]);
  assert.deepEqual([...table.男.heightCm[0]],[46.324,49.884,53.445]);
  assert.equal(table.女.heightCm[730][1],86.401);
  assert.equal(table.女.heightCm[731][1],85.73);
});
