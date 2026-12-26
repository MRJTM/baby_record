// XiaoAI is an input source for 小漪. Only an opted-in device can enter this
// path. Never pass credentials, profile details or unrelated speech to the model.
import { ask, spokenNumbers, diaperChange, diaperLabel } from './agent.js';
import { calendar } from './harness.js';
import { uuidFor } from './xiaoai.js';

const correction=/不对|说错|记错|纠正|改成|改为|更正|不是.+(?:是|应该)|实际(?:上)?是|应该是|改一下/;
const timeAt=ms=>{
  const c=calendar(new Date(ms));
  return c.today+'T'+c.time;
};
const dateMs=s=>Date.parse(s+'+08:00');
const hm=s=>s.slice(11,16);
const review='这次没改记录。请在小漪里核对时间和内容。';
const repeat='与已有睡眠重叠，已保留原记录，没有重复计时。';
const voiceId=parts=>'a10a1'+uuidFor(parts).slice(5);

export function voiceInput({query,time},start,now=Date.now()) {
  if (!Number.isSafeInteger(time) || time<=start || time>now || now-time>300000 ||
      typeof query!=='string' || query.length>120) return null;
  const text=query.trim().replace(/^(?:[呃嗯啊，, ]*)小爱同学[，,。！! ]*/,'').trim();
  const s=text.normalize('NFKC').replace(/[\s,。!呃嗯啊]/g,'');
  if (!s || /[?？]|吗|多久|多少|几点|怎么|够不够|几次|几小时|为什么|是否|能不能|不要|不用|没[有喝睡醒吃]|还没|打算|假如|如果|明天|准备|计划|提醒|闹钟|播放|音乐|打开|关闭|故事|天气|搜索|电话|密码|验证码|删除|撤销|取消|别记|先不/.test(s)) return null;
  const fix=correction.test(s);
  const subject=/^(?:请|帮我|请帮我)?(?:用宝宝成长记)?(?:记录|记一下|记一笔|刚才|刚刚|现在|刚|今天|给|小宝宝|宝宝|孩子)/.test(s)
    && /宝宝|孩子|记录|记一下|记一笔/.test(s);
  if (!fix && diaperChange(text,new Date(time))) return {text,time,fix:false,inline:false};
  if ((!subject && !fix) || !/睡|入眠|醒|喝奶|喂奶|奶粉|吃奶|瓶喂|尿|便便|大便|毫升|ml|分钟|小时/i.test(s)) return null;
  if (!fix && !/睡|入眠|醒|奶|瓶喂|尿|便便|大便/.test(s)) return null;
  if (!/宝宝|孩子/.test(s) && !fix && /我睡|妈妈|爸爸|会议|开会|定时|工作/.test(s)) return null;
  if (!subject && !/^(?:刚才|刚刚|上一条|刚才那条|我)?(?:不对|说错|记错|纠正|改成|改为|更正|不是|实际|应该是|改一下)/.test(s)) return null;
  if (!subject && !/睡|奶|毫升|ml|小时|分钟/i.test(s)) return null;
  const inline=fix && subject && /(?:睡|奶|瓶喂).*(?:分钟|小时|毫升|ml)$/i.test(s.split(correction)[0]);
  return {text,time,fix:fix&&!inline,inline};
}

// The model proposes an action. Numeric facts must also occur in the utterance.
// A correction keeps the previous wake/feeding time, never the time of the edit.
function facts(text) {
  const s=spokenNumbers(text.normalize('NFKC').replace(/[\s,。!呃嗯啊]/g,'')
    .replace(/个(?=半?小时)/g,'').replace(/半小时/g,'小时半'));
  const durations=[...s.matchAll(/(?:(\d+)小时(?:(\d+)分钟|(?:又)?(半))?|小时半|(\d+)分钟)/g)]
    .map(m=>m[0]==='小时半'?30:Number(m[1]||0)*60+Number(m[2]||m[4]||0)+(m[3]?30:0));
  const amounts=[...s.matchAll(/(\d+)(?:毫升|ml)/ig)].map(m=>Number(m[1]));
  return {s,durations,amounts};
}

function decide(input,parsed,plan,previous) {
  const {text,time,fix}=input, at=timeAt(time);
  const change=!fix && !input.inline && diaperChange(text,new Date(time));
  if (change) return change;
  const {s,durations,amounts}=facts(text);
  if (/昨天|前天|昨晚|之前|[点时]:?\d|\d点|\d:|小时前|分钟前|以后|一会|可能|应该喝|要睡|要喝|[.～~]|[至到]少/.test(s) && !parsed) return null;
  if (plan?.action==='clarify' || plan?.action==='ignore') return null;
  if (input.inline) {
    if (!['add','correct'].includes(plan?.action)) return null;
    if (plan.kind==='sleep' && durations.length===2 && !amounts.length && plan.value===durations[1] &&
        plan.value>0 && plan.value<=1440) return {type:'sleep',startAt:timeAt(time-plan.value*60000),endAt:at};
    if (plan.kind==='bottle' && amounts.length===2 && !durations.length && plan.value===amounts[1] &&
        plan.value>0 && plan.value<=500) return {type:'feeding',feedingMethod:'bottle',amountMl:plan.value,startAt:at,endAt:at};
    return null;
  }
  if (fix) {
    if (!plan && !/^(?:刚才|刚刚|上一条|刚才那条|我)?(?:不对|说错了?|记错了?|改成|改为|更正)(?:是|应该是|实际是|只睡了|睡了|喝了)?(?:\d+(?:小时半?|分钟|毫升|ml)|小时半)$/i.test(s)) return null;
    if (!previous || (plan && plan.action!=='correct')) return null;
    if (/不是/.test(s) && !/不是.+(?:是|改成)/.test(s)) return null;
    if (previous.type==='sleep' && previous.endAt && !amounts.length && !/奶|尿|便便/.test(s)) {
      const minutes=durations.at(-1);
      if (!(minutes>0 && minutes<=1440) || (plan && (plan.kind!=='sleep' || plan.value!==minutes))) return null;
      return {type:'sleep',startAt:timeAt(dateMs(previous.endAt)-minutes*60000),endAt:previous.endAt};
    }
    if (previous.type==='feeding' && !durations.length && !/睡|尿|便便/.test(s)) {
      const amountMl=amounts.at(-1);
      if (!(amountMl>0 && amountMl<=500) || (plan && (plan.kind!=='bottle' || plan.value!==amountMl))) return null;
      return {type:'feeding',feedingMethod:'bottle',amountMl,startAt:previous.startAt,endAt:previous.startAt};
    }
    return null;
  }
  if (plan?.action==='correct' || /不是|不想|没|不要|别|可能|还要/.test(s)) return null;
  if (parsed?.kind==='wake') return {type:'wake',at};
  if (parsed?.kind==='sleep') return {type:'sleep',startAt:parsed.at,endAt:parsed.endAt};
  if (parsed?.amount) return {type:'feeding',feedingMethod:'bottle',amountMl:parsed.amount,startAt:at,endAt:at};
  if (!plan || !['add','repeat'].includes(plan.action)) return null;
  if (/睡|醒/.test(s) && !/奶|尿|便便/.test(s) && plan.kind==='sleep' &&
      durations.length===1 && durations[0]===plan.value && plan.value>0 && plan.value<=1440)
    return {type:'sleep',startAt:timeAt(time-plan.value*60000),endAt:at};
  if (/奶|瓶喂/.test(s) && !/睡|醒|尿|便便/.test(s) && plan.kind==='bottle' &&
      amounts.length===1 && amounts[0]===plan.value && plan.value>0 && plan.value<=500)
    return {type:'feeding',feedingMethod:'bottle',amountMl:plan.value,startAt:at,endAt:at};
  if (!/睡|醒|奶|瓶喂/.test(s) && /尿了|拉了|换了|便便了/.test(s) &&
      ((plan.kind==='wet' && /小便|尿了/.test(s)) || (plan.kind==='dirty' && /便便|大便/.test(s))))
    return {type:'diaper',diaperKind:plan.kind,startAt:at,endAt:at};
  return null;
}

function describe(r) {
  if (!r) return null;
  const {type,startAt,endAt,amountMl,diaperKind}=r;
  return {type,startAt,endAt,amountMl,diaperKind};
}

export async function speakerChat(session,scope,input,parsed,normalize,assistant=ask) {
  const {time,text,fix}=input, baby=scope.baby_id;
  const key=['xiaoyi-voice',scope.app_id,scope.user_id,scope.device_id,baby];
  const at=timeAt(time), id=voiceId([...key,time]), thread=voiceId([...key,at.slice(0,10)]);
  const stamp=new Date(time);
  const context=await session(async db=>{
    const {rows}=await db.query(`select t.id,t.question,t.created_at,r.data from baby_record.chat_turns t
      left join baby_record.records r on r.baby_id=t.baby_id and r.account_id=t.account_id and r.id=t.record_id
      where t.baby_id=$1 and t.thread_id=$2 and t.id::text like 'a10a1___-____-8%'
      and t.created_at between $3::timestamptz-interval '5 minutes' and $3::timestamptz
      order by t.created_at desc limit 5`,[baby,thread,stamp]);
    if (rows.some(t=>t.id===id)) return {done:true};
    const {rows:events}=await db.query(`select data from baby_record.records where baby_id=$1
      and data->>'type' in ('sleep','feeding','diaper') and data->>'startAt'<=$2
      and (data->>'startAt'>=$3 or (data->>'type'='sleep' and data->>'endAt' is null))
      order by data->>'startAt' desc limit 8`,[baby,at,timeAt(time-86400000)]);
    return {rows,events};
  });
  if (context.done) return '这句话已处理。';
  if (fix && !context.rows.length && !/宝宝|孩子/.test(text)) return null;
  const previous=context.rows.find(t=>t.data)?.data;
  const speaker={recent:context.rows.map(t=>({text:t.question,record:describe(t.data)})).reverse(),
    events:context.events.map(r=>describe(r.data)),fix};
  const plan=await assistant(null,thread,text,{now:stamp,speaker});
  const item=decide(input,parsed,plan,previous);
  return session(async db=>{
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['speaker-sleep:'+baby]);
    if ((await db.query('select id from baby_record.chat_turns where baby_id=$1 and id=$2',[baby,id])).rowCount) return '这句话已处理。';
    async function save() {
      if (!item) return {reply:review};
      let old;
      if (fix) {
        const {rows:[latest]}=await db.query('select data from baby_record.records where baby_id=$1 and id=$2 for update',[baby,previous.id]);
        if (!latest || latest.data.source!=='xiaoai' || latest.data.voiceThread!==thread ||
            latest.data.updatedAt!==previous.updatedAt) return {reply:review};
        old=latest.data;
      }
      if (item.type==='sleep' || item.type==='wake') {
        const wake=item.type==='wake';
        const {rows}=await db.query(`select data from baby_record.records where baby_id=$1 and data->>'type'='sleep'
          and id<>$2 and data->>'startAt'<$3 and (data->>'endAt' is null or data->>'endAt'>$4)
          order by data->>'startAt' desc limit 2 for update`,[baby,old?.id||'',wake?at:item.endAt||'9999-12-31',wake?at:item.startAt]);
        if (wake) {
          old=rows[0]?.data;
          if (rows.length!==1 || old.endAt || old.source!=='xiaoai' || time-dateMs(old.startAt)>86400000)
            return {reply:'没有找到对应的音箱入睡记录，请核对入睡时间。'};
        } else if (rows.length) return {reply:fix?'更正后会与另一段睡眠重叠，原记录未改，请核对。':repeat};
      }
      if (!fix && plan?.action==='repeat') return {reply:'这句话可能和上一条重复，未新增记录，请核对。'};
      const record=normalize(item.type==='wake'?{endAt:at}:{...item,source:'xiaoai'},old);
      record.voiceThread=thread;
      if (old) await db.query('update baby_record.records set data=$3 where baby_id=$1 and id=$2',[baby,old.id,record]);
      else await db.query('insert into baby_record.records(baby_id,id,data) values ($1,$2,$3)',[baby,record.id,record]);
      const label=record.type==='feeding'?'瓶喂 '+record.amountMl+' 毫升':record.type==='diaper'?
        diaperLabel(record):record.endAt?
        '睡眠 '+Math.round((dateMs(record.endAt)-dateMs(record.startAt))/60000)+' 分钟（'+hm(record.startAt)+'–'+hm(record.endAt)+'）':hm(record.startAt)+' 入睡';
      return {record,reply:(fix?'已更正为':'已记录')+label+'。'};
    }
    const {record,reply}=await save();
    await db.query(`insert into baby_record.chat_turns(baby_id,thread_id,id,question,answer,record_id,created_at)
      values($1,$2,$3,$4,$5,$6,$7)`,[baby,thread,id,text,reply,record?.id??null,stamp]);
    return reply;
  });
}
