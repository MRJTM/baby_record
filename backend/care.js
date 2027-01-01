import { ageOn } from './lessons.js';
import { monthOf } from './book.js';

export const carePrefix='育儿经验 · ';
const topics=[
  [/厌奶|不爱喝奶|喝奶.{0,5}(转头|闭嘴)|不想喝奶/,['feed']],
  [/小睡|短觉|接觉|白天.{0,4}(小觉|睡不久|睡得短)/,['nap','daynap']],
  [/夜醒|夜里醒|半夜醒|晚上.{0,6}醒|频繁醒/,['wake','night']],
  [/困意|困了|犯困|睡眠信号/,['cues']],
  [/睡前仪式|睡前流程|睡前做什么/,['ritual']],
  [/不肯睡|睡不着|入睡难|难入睡|晚上不睡|哄睡|不睡觉|不愿睡|哄不睡|不肯入睡/,['settle','ritual']],
];
const caution=/不吃奶|只喝|哭不停|不对劲|没力气|不舒服|没有尿|尿布.{0,4}少|喘|发热|发烧|呼吸|喘|抽搐|紫|窒息|不醒|嗜睡|精神差|没精神|呛|吐|疼|痛|哭闹不止|一直哭|不吃|拒奶|不喝奶|尿少|尿量|脱水|便血|过敏|药|生病|就医|医院|早产|诊断|疫苗|正常吗|趴睡|侧睡|同床|睡眠训练|断夜奶/;
const records=/记录|记下|记一下|补记|睡了|喝了|喂了|统计|几次|多少|多久|昨天|上周|哪天|几点|毫升|ml|我上传|资料库|照片里/i;

export async function readTips(db) {
  return (await db.query(`select topic,title,steps,caution,note_id,source_title,reference_url,
    min_month,max_month,image_webp is not null as illustrated from baby_record.care_tips`)).rows;
}

// Only editor-selected steps are rendered. A post cannot supply markup, tools or a media URL.
export async function careAnswer({text,baby,thread,clock,tips}) {
  if (!tips) return;
  const q=text.normalize('NFKC').replace(/\s/g,'');
  if (caution.test(q) || records.test(q)) return;
  const turns=(baby.turns||[]).filter(t=>t.threadId===thread);
  const last=turns.at(-1)?.reply||'';
  const follow=last.startsWith(carePrefix) && /^(?:那|还有|再来|换|继续|另).{0,9}(?:呢|办法|方法|试试|一个|吗|其他|别的|建议|继续)[?。!]*$/.test(q);
  const topic=topics.find(([pattern])=>pattern.test(q));
  if (!topic && !follow) return;
  const age=monthOf(q)??(follow?monthOf(last.split('\n')[0]):undefined)??ageOn(baby.profile.birthDate,clock.today)?.months;
  if (age==null || age<0 || age>36) return;
  const rows=await tips();
  const prior=rows.find(r=>last.startsWith(carePrefix) && last.split('\n')[1]==='### '+r.title);
  const keys=topic?.[1] || (prior && prior.topic!=='feed'?['ritual','cues','settle']:[]);
  const row=keys.map(k=>rows.find(r=>r.topic===k && r.min_month<=age && age<=r.max_month))
    .find(r=>r && !(follow && turns.some(t=>t.reply?.startsWith(carePrefix) && t.reply.includes(r.title))));
  if (!row) return;
  const lines=[carePrefix+age+'个月','### '+row.title,...row.steps.map((step,i)=>(i+1)+'. '+step)];
  lines.push('**请留意**　'+row.caution);
  if (row.illustrated) lines.push('经验配图 '+row.topic+' · '+row.title);
  lines.push('> 小红书参考《'+row.source_title+'》。家长经验仅供参考，不能替代医疗判断。',
    '[来源 · www.xiaohongshu.com](https://www.xiaohongshu.com/explore/'+row.note_id+')',
    '[来源 · '+new URL(row.reference_url).hostname+']('+row.reference_url+')');
  if(row.topic!=='feed' && age<12) lines.push('[来源 · safetosleep.nichd.nih.gov](https://safetosleep.nichd.nih.gov/reduce-risk/safe-sleep-environment)');
  return {engine:'care',reply:lines.join('\n')};
}
