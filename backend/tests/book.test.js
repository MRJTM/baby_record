import test from 'node:test';
import assert from 'node:assert/strict';
import { ask, reviewTurn } from '../agent.js';
import { bookAnswer, bookPrefix } from '../book.js';

// Synthetic guides only. No family or scanned data is needed to run this suite.
const make=(month,page,skill,activity,figure=true)=>({
  min_month:month,max_month:month,skill,activity,method:'示范步骤',observation:'比较表现',
  page_no:page,figure_id:figure?page+'-1':null,
});
const rows=[make(1,8,'大动作','观察抬头'),make(2,11,'精细动作','抓握游戏'),make(2,12,'语言','发音游戏'),
  make(2,13,'认知','追视游戏',false),make(2,14,'社交行为','轮流游戏'),
  make(6,30,'大动作','爬行练习'),make(18,88,'语言','词语游戏')];
const now=new Date('2027-01-01T10:00Z');
function family() { return {profile:{birthDate:'2026-10-22'},turns:[],records:[]}; }
function query(text,baby=family(),book=async()=>rows) {
  return bookAnswer({text,baby,thread:'a',clock:{today:'2027-01-01'},book});
}
test('book tool uses calendar age, shows matched activities without page citations, never drafts a record', async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  const baby=family();
  const answer=await ask(baby,'a','现在如何和宝宝互动、做早教？',{book:async()=>rows,now});
  assert.equal(answer.engine,'book');
  assert.match(answer.reply,/2个月/);
  assert.match(answer.reply,/书中插图 11-1/);
  assert.doesNotMatch(answer.reply,/第\d+页|《|参考　/);
  assert.ok(!answer.record && !answer.records);
  assert.ok(!reviewTurn({question:'宝宝今天练了抓握',reply:answer.reply}).draft);
  baby.turns.push({threadId:'a',reply:answer.reply});
  assert.match((await query('第二个具体怎么做？',baby)).reply,/语言 · 发音游戏/);
  assert.doesNotMatch((await query('还有别的互动教程吗',baby)).reply,/抓握游戏|发音游戏/);
  baby.turns[0].threadId='b';
  assert.equal(await query('还有别的吗',baby),undefined);
});
test('explicit age, assessment, page gaps, and topics are grounded in indexed guides',async()=>{
  const a=await query('两个月如何测追视');
  assert.match(a.reply,/认知 · 追视游戏/);
  assert.doesNotMatch(a.reply,/书中插图/);
  assert.match((await query('宝宝几个月会爬？')).reply,/6个月.*\n.*不一定/);
  assert.match((await query('一岁半怎么练语言')).reply,/语言 · 词语游戏/);
  assert.match((await query('书里第99页是什么')).reply,/暂时没有/);
  assert.match((await query('宝宝现在应该具备哪些能力')).reply,/比较表现/);
  assert.ok((await query('一个月如何练抬头，看下配图')).reply.startsWith(bookPrefix));
});
test('unapproved or unrelated questions cannot expose book material', async()=>{
  assert.equal(await query('书里有什么游戏',family(),async()=>[]),undefined);
  for(const q of ['今天喂了几次奶','宝宝今天第一次会翻身','记录睡了半小时','抬头发育异常怎么办','早教视频推荐','上传的照片写了什么','三个月身高发育标准','怎么测体温']) {
    assert.equal(await query(q,family(),async()=>{throw Error(q)}),undefined);
  }
});
test('stage and assessment guidance stay separate from activities',async()=>{
  const load=async()=>[...rows,make(2,10,'阶段概览','2月龄',false),make(2,6,'测评方法','一次测评',false)];
  assert.match((await query('两个月应该会什么',family(),load)).reply,/比较表现\n### 精细动作/);
  assert.match((await query('发育测评做一次就够了吗',family(),load)).reply,/一次测评/);
  assert.doesNotMatch((await query('两个月怎么早教',family(),load)).reply,/阶段概览|测评方法/);
});
