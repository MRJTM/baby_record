import { growthMessage, growthTopic, latestGrowth } from './growth.js';
import { calendar, ranges, runHarness } from './harness.js';

const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const pad = (number) => String(number).padStart(2, '0');
const dayKey = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDate = (value) => new Date(value);
const addDays = (date, amount) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};
function minutesOf(record, until = new Date()) {
  if (!record.startAt) return 0;
  const end = record.endAt ? parseDate(record.endAt) : until;
  return Math.max(0, Math.round((end - parseDate(record.startAt)) / 60000));
}

function durationText(minutes, compact = false) {
  const value = Math.max(0, Math.round(minutes));
  if (value < 60) return compact ? `${value}分` : `${value} 分钟`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  if (compact) return rest ? `${hours}时${rest}分` : `${hours}小时`;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

function summaryFor(all, day) {
  const records = all.filter(r => r.startAt.slice(0,10) === day);
  const feeds = records.filter((record) => record.type === 'feeding');
  const sleeps = records.filter((record) => record.type === 'sleep');
  return {
    feedCount: feeds.length,
    breastCount: feeds.filter((record) => record.feedingMethod === 'breast').length,
    bottleCount: feeds.filter((record) => record.feedingMethod === 'bottle').length,
    milk: feeds.reduce((sum, record) => sum + (Number(record.amountMl) || 0), 0),
    sleepMinutes: sleeps.reduce((sum, record) => sum + minutesOf(record), 0),
    diaperCount: records.filter((record) => record.type === 'diaper').length,
    sleepingSince: sleeps.find(record => !record.endAt)?.startAt ?? null,
    lastFeedAt: feeds.at(-1)?.startAt ?? null,
  };
}

// The on-device recognizer often spells amounts and times with Chinese numerals.
function spokenNumbers(text) {
  return text.replace(/[零〇一二两三四五六七八九十百]+(?=\s*(?:点|时|分|小时|毫升|ml))|(?<=点)[零〇一二两三四五六七八九十]+/gi, word => {
    const digits = '零一二三四五六七八九';
    word = word.replaceAll('两','二').replaceAll('〇','零');
    if (!/[十百]/.test(word)) return [...word].map(c => digits.indexOf(c)).join('');
    if (/百[一二三四五六七八九]$/.test(word)) return word; // 一百二 is ambiguous.
    let value = 0, digit = 0;
    for (const c of word) {
      if (c === '十' || c === '百') {
        value += (digit || 1) * (c === '百' ? 100 : 10);
        digit = 0;
      } else digit = digits.indexOf(c);
    }
    return String(value + digit);
  });
}

function parseChineseTimes(text) {
  const matches = [];
  const regex = /(?<!\d)([01]?\d|2[0-3])\s*(?:点|时(?!间)|:|：)\s*(半|[0-5]?\d(?!\d|\s*(?:毫升|ml|分钟)))?\s*分?/gi;
  let afternoon = false;
  for (const match of text.matchAll(regex)) {
    const prefix = text.slice(Math.max(0,match.index-5),match.index);
    if (/下午|傍晚|晚上|今晚|昨晚/.test(prefix)) afternoon = true;
    if (/早上|上午|凌晨/.test(prefix)) afternoon = false;
    let hour = Number(match[1]);
    if (hour < 12 && afternoon) hour += 12;
    if (hour === 12 && /凌晨/.test(prefix)) hour = 0;
    matches.push({hour,minute:match[2] === '半' ? 30 : Number(match[2] || 0)});
  }
  return matches;
}

function dateTimeFrom(time, base = new Date()) {
  return `${dayKey(base)}T${pad(time.hour)}:${pad(time.minute)}:00`;
}

function localAnswer(text, summary) {

  if (/睡了?(多久|多长时间)|睡眠(怎么样|如何)|今天.*睡.*(多少|多久)/.test(text)) {
    return { content: `🌙 今天已记录的睡眠共 **${durationText(summary.sleepMinutes)}**，包括正在进行的小睡。` };
  }
  if (/今天.*(吃|喂|奶).*(多少|几次)|奶量.*(多少|怎么样)/.test(text)) {
    return { content: `🍼 今天记录了 **${summary.feedCount} 次喂养**\n- 母乳亲喂 ${summary.breastCount} 次，未折算奶量\n- 瓶喂 ${summary.bottleCount} 次，合计 ==${summary.milk} ml==` };
  }
  if (/喂奶|喂养|奶量/.test(text) && /怎么办|建议|正常吗|规律/.test(text)) {
    return { content: '可以先从记录里看宝宝自己的节奏：每天喂养次数、瓶喂奶量和两次喂养间隔。每个宝宝差异很大，单次偏多或偏少先不用紧张；如果持续明显变化，或伴随精神差、尿量明显减少等情况，建议联系儿保医生。' };
  }
  return null;
}

function parseLocalRecord(text,now) {
  const lower = text.toLowerCase();
  let type = null;
  if (/尿布|拉臭|大便|小便|尿了|粑粑|便便/.test(text)) type = 'diaper';
  else if (/睡|入睡|醒来/.test(text)) type = 'sleep';
  else if (/母乳|亲喂|瓶喂|喂奶|吃奶|奶粉|\d\s*(?:毫升|ml)/i.test(text)) type = 'feeding';
  if (!type) return null;

  const times = parseChineseTimes(text);
  const needsTime = !times.length && !/刚才|刚刚|现在/.test(text);
  const startTime = times[0] || { hour: now.getHours(), minute: now.getMinutes() };
  let startAt = dateTimeFrom(startTime, now);
  let endAt = times[1] ? dateTimeFrom(times[1], now) : null;
  if (endAt && parseDate(endAt) < parseDate(startAt)) endAt = dateTimeFrom(times[1], addDays(now, 1));
  if (times.length === 1) {
    const durationMatch = text.match(/(\d{1,3})\s*分钟/);
    const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*小时/);
    const minutes = durationMatch ? Number(durationMatch[1]) : hourMatch ? Number(hourMatch[1]) * 60 : null;
    if (minutes) {
      const end = new Date(parseDate(startAt).getTime() + minutes * 60000);
      endAt = `${dayKey(end)}T${pad(end.getHours())}:${pad(end.getMinutes())}:00`;
    }
  }
  if (type === 'diaper') endAt = startAt;
  const amountMatch = lower.match(/(?<![\d.])(\d{1,3})\s*(?:毫升|ml)/i);
  const method = /瓶喂|奶粉/.test(text) || (amountMatch && !/母乳|亲喂/.test(text)) ? 'bottle' : /母乳|亲喂/.test(text) ? 'breast' : null;
  const side = /左侧|左边|左胸|左乳/.test(text) ? 'left' : /右侧|右边|右胸|右乳/.test(text) ? 'right' : /双侧|两侧|两边/.test(text) ? 'both' : null;
  const dirty = /大便|拉臭|粑粑|便便/.test(text);
  const wet = /小便|尿了/.test(text);
  const diaperKind = /都有|大小便/.test(text) || (dirty && wet) ? 'mixed' : dirty ? 'dirty' : wet ? 'wet' : null;
  return {
    needsTime,
    type,
    startAt,
    endAt,
    feedingMethod: method,
    amountMl: amountMatch ? Number(amountMatch[1]) : null,
    side,
    diaperKind,
    note: '',
    source: 'agent',
  };
}


const question = /[?？]|怎么|多久|多少|几次|几回|几小时|几分钟|几点|吗|是否|为什么|正常|建议|如何|什么|能不能|应该|总结|统计|分析|对比|查询|帮我看|上次|有没有/;
const notNew = /不要|不用|别记|先不|没[有吃喝喂睡拉尿]|还没|并未|不是|取消|撤销|删除|打算|计划|准备|如果|假如|明天|预计|一会儿|改[为成一下]|修改|更正|重复|假设|比如|示例|举例/;
const writeRequest = /帮我记|请记|记一笔|记录一下|补记/;
const behavior = /睡|入眠|醒|母乳|亲喂|瓶喂|喂奶|吃奶|喝奶|奶粉|毫升|\d\s*ml|尿|大便|拉臭|粑粑|便便|喂了|喝了|吃了/i;
function eventIntent(text) {
  return !question.test(text) && !notNew.test(text) &&
    ((behavior.test(text) && /\d|刚|现在|开始|结束|便便|大便|小便|睡着|醒来|亲喂|瓶喂|毫升|[点分时]|[吃喝睡醒拉换尿喂]了/.test(text)) || writeRequest.test(text));
}

function claimsWrite(reply) {
  // Summaries such as “今天已记录 3 次喂养” are different from a new save.
  return /已(?:经)?(?:[为帮给][你您]|成功|自动){0,2}(?:记录|记下|保存|记好|添加|登记|记入|更新)|记[好下上]了|记录成功|保存成功|记录好了/.test(
    reply.replace(/[\s*_=`]/g,''));
}

function localEvent(text, now) {
  if (!eventIntent(text) || /昨天|昨晚|前天|上周|[年月日号]|之前|分钟前|小时前|稍早|大约|差不多/.test(text)) return null;
  const clean = spokenNumbers(text);
  const draft = parseLocalRecord(clean,now);
  if (!draft || /要|将|可能|下次|以后|最近|不想|不肯|次|每|[~～]|半小时|个小时/.test(clean)) return null;
  const {needsTime,...parsed} = draft;
  if (needsTime && !/^(?:宝宝)?(?:瓶喂|喝了|喂了|吃了)\s*\d{1,3}\s*(?:毫升|ml)(?:奶粉|奶)?[。！!]?$/i.test(clean) && parsed.type !== 'diaper') return null;
  const kinds = [/母乳|亲喂|瓶喂|奶|毫升|\d\s*ml/i, /睡|醒/, /尿|大便|便便|粑粑|拉臭/];
  if (kinds.filter(pattern => pattern.test(text)).length !== 1) return null;
  if (parsed.type === 'feeding' && (!parsed.feedingMethod || (/毫升|ml/i.test(text) && (!parsed.amountMl || parsed.feedingMethod !== 'bottle')))) return null;
  if (parsed.type === 'sleep' && !parsed.endAt && (!/睡着|入睡|开始睡/.test(text) || /醒|结束/.test(text))) return null;
  if (parsed.type === 'diaper' && (!parsed.diaperKind || !/换了|换过|拉了|尿了|刚才|现在|刚刚|\d[点时:：]/.test(clean))) return null;
  return parsed;
}

const needsReview = '这次还没有保存事件。请核对时间和内容后再补记。';
function fallback(text, summary, now) {
  const answer = localAnswer(text, summary);
  const record = localEvent(text,now);
  const reply = record ? '已记下这次活动。' : answer?.content || (eventIntent(text) ? needsReview : '暂时没有收到有效回答，请稍后再试。本次没有新增记录。');
  return { reply: '本地解析 · ' + reply, record, engine: 'local' };
}

// A deleted entry also loses its link. Offer review only, never replay history.
export function reviewTurn(turn) {
  if (turn.recordId || !turn.reply) return turn;
  const unlinked = claimsWrite(turn.reply) && eventIntent(turn.question);
  if (!unlinked && !turn.reply.includes(needsReview)) return turn;
  let when = new Date(turn.time);
  if (/昨天|昨晚/.test(turn.question)) when = addDays(when,-1);
  if (/前天/.test(turn.question)) when = addDays(when,-2);
  const draft = parseLocalRecord(spokenNumbers(turn.question),when);
  const date = dateTimeFrom({hour:when.getHours(), minute:when.getMinutes()},when);
  return {
    ...turn,
    reply: unlinked ? '这条对话当前没有关联记录，可能未保存或已撤销。请先核对，避免重复补记。' : turn.reply,
    draft: {type:'other', startAt:date, ...draft},
  };
}

function visibleText(value) {
  // Reject all-invisible replies without stripping joiners inside emoji sequences.
  return typeof value === 'string' && /[^\s\u200b-\u200d\u2060\ufeff]/u.test(value) ? value.trim() : '';
}

function parseAnswer(content, allowPlain) {
  const raw = visibleText(content).replace(/^```(?:json)?\s*|\s*```$/gi,'').trim();
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch {
    // Never show a truncated JSON object or the model's internal fields as a reply.
    if (!allowPlain || /^[{\[]|^<think>/i.test(raw)) return null;
    parsed = { reply:raw };
  }
  const reply = visibleText(typeof parsed === 'string' ? parsed : parsed?.reply).slice(0,6000);
  if (!reply || reply === '已处理。') return null;
  return { reply, record:parsed?.record ?? null, engine:'deepseek' };
}

export async function ask(baby, thread, text, {now=new Date(),read=async()=>baby.records}={}) {
  const clock = calendar(now);
  const deadline = Date.now()+39000;
  async function toolCompletion(messages,tools) {
    const remaining=deadline-Date.now();
    if (!DEEPSEEK_API_KEY || remaining<500) throw new Error('Tool unavailable');
    const response=await fetch('https://api.deepseek.com/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+DEEPSEEK_API_KEY},
      body:JSON.stringify({model:DEEPSEEK_MODEL,thinking:{type:'disabled'},temperature:0.1,max_tokens:1200,
        messages,...(tools.length?{tools}:{})}),signal:AbortSignal.timeout(Math.min(24000,remaining)),
    });
    if (!response.ok) throw new Error('Tool HTTP '+response.status);
    const choice=(await response.json()).choices?.[0];
    if (!choice?.message || !['stop','tool_calls'].includes(choice.finish_reason)) throw new Error('Tool response incomplete');
    return choice.message;
  }
  const answer=await runHarness({baby,thread,text,clock,read,complete:toolCompletion});
  if (answer) return answer;
  const measurement = growthMessage(text,baby,now);
  if (measurement) return measurement;
  const growthQuestion = growthTopic(text);
  const summary = summaryFor(baby.records,clock.today);
  if (growthQuestion) summary.latestGrowth = latestGrowth(baby.records);
  const ageDays = (Date.parse(clock.today)-Date.parse(baby.profile.birthDate))/86400000+1;
  const intent = !growthQuestion && eventIntent(text);
  const dates = ranges(text,clock);
  const target = dates.length===1 && dates[0].start===dates[0].end ? dates[0].start : null;
  if (intent && target && /昨天|昨日|昨晚|前天|前晚/.test(text)) {
    const event = localEvent(text.replace(/昨天|昨日|前天/g,'').replace(/昨晚|前晚/g,'晚上'),new Date(target+'T'+clock.time));
    if (event && parseChineseTimes(spokenNumbers(text)).length) {
      return {record:event,reply:'已记下 **'+target+' '+event.startAt.slice(11,16)+'** 的活动。',engine:'records'};
    }
  }
  const history = baby.turns.filter(t => t.threadId === thread && visibleText(t.reply) && !t.reply.includes('[来源 · ')).slice(-5);
  const recordsById = new Map(baby.records.map(r => [r.id,r]));
  const messages = history.flatMap(t => {
    const saved = (t.recordIds || [t.recordId]).map(id => recordsById.get(id)).filter(Boolean);
    // Never teach the model that a successful confirmation has record:null.
    const reply = !saved.length && claimsWrite(t.reply) && !question.test(t.question) ? '此轮没有关联记录。' : t.reply;
    const events = saved.map(r => Object.fromEntries(['type','startAt','endAt','feedingMethod','amountMl','side','diaperKind','heightCm','weightKg','note']
      .filter(key => r[key] != null).map(key => [key,r[key]])));
    const payload = {record:events.at(-1) || null,reply};
    if (events.length > 1) payload.records = events;
    const stamp=t.time ? '［历史消息 '+calendar(new Date(t.time)).today+'］' : '';
    return [{role:'user',content:stamp+t.question},{role:'assistant',content:JSON.stringify(payload)}];
  });
  messages.push({ role: 'user', content: text });
  const unavailable = () => growthQuestion
    ? {reply:'可以在「分析」查看已测身高、体重和 WHO 生长曲线。单次测量无法判断生长是否正常。',record:null,engine:'growth'}
    : fallback(text,summary,now);
  if (!DEEPSEEK_API_KEY) return unavailable();
  const system = `你是「小漪」，一款宝宝记录 App 里的育儿记录助手。北京时间 ${clock.today} ${clock.time}，昨天 ${clock.yesterday}，前天 ${clock.before}。历史消息只用于理解指代，不用于计数。最后一条消息的日期为 ${target||'根据原话确定'}。
宝宝资料：${JSON.stringify({ageDays, sex: baby.profile.sex})}。今日记录摘要：${JSON.stringify(summary)}。
你的首要任务是帮助父母快速记录吃奶、睡眠、尿布等事件，并基于记录简明回答。
身高体重测量由系统单独保存。关于生长的提问只回答，不新增记录。latestGrowth 包含各项最近的测量值和日期，heightCm 是厘米，weightKg 是千克。引导用户查看「分析」中的 WHO 生长曲线，不推测百分位或仅凭单次测量判断正常与否。
只输出一个合法 JSON 对象，外层不要代码围栏。先写 record，再写 reply。事件示例 {"record":{"type":"diaper","startAt":"${dateTimeFrom({hour:now.getHours(),minute:now.getMinutes()},now)}","endAt":null,"diaperKind":"wet"},"reply":"小便一次。"}。普通问答才使用 {"record":null,"reply":"对用户说的话"}。
仅在 reply 字符串内使用简洁的 Markdown 排版，换行必须用 JSON 转义 \\n。第一句直接回答，关键结论用 **加粗**，最重要的数字或注意事项用 ==高亮==，不要整段强调。可在合适处用一两个贴切的表情，如 🍼、🌙。不输出 HTML。
多个要点用逐行的 "- " 列表，步骤用 "1. " 编号列表。对比多项数据或用户要求表格时用带表头和分隔行的 Markdown 表格，优先 2 至 3 列。例子：| 项目 | 汇总 |\\n| --- | --- |\\n| 瓶喂 | 数据 |。表格前后换行。简短确认无需列表或表格。
只使用提供的真实数据。无法从今日摘要或当前对话确定的内容要说明缺失，不编造时间、次数或明细。
如果用户的话包含可确定的宝宝行为，把 record 填成对象并保存：{"type":"feeding|sleep|diaper|other","startAt":"YYYY-MM-DDTHH:mm:ss","endAt":"YYYY-MM-DDTHH:mm:ss或null","feedingMethod":"breast|bottle或null","amountMl":数字或null,"side":"left|right|both或null","diaperKind":"wet|dirty|mixed或null","note":"备注"}。
母乳亲喂对应 breast，瓶喂对应 bottle；用户没说奶量时 amountMl 必须为 null，不得估算。只有开始时间、仍在持续的睡眠，endAt 为 null。
“刚才”“刚刚”“现在”都表示当前本地时间，直接使用 ${dateTimeFrom({hour:now.getHours(),minute:now.getMinutes()},now)} 记录，不追问几点。其他时间含糊时 record 为 null，只追问缺少的信息。只有返回完整 record 时才能确认新增记录，数据库保存成功后界面会显示记录卡片。
用户简短陈述已经发生的吃奶、睡眠、换尿布等就是记账请求，不需要说“帮我记录”。没有明确时间但描述当下或刚完成的事件，使用当前本地时间，并在回复中说明。说了持续时长和开始时间时要算出结束时间。中文数字和阿拉伯数字同样处理。
只处理最后一条消息中的新事件，不能重记历史。是否保存以系统返回的记录卡片为准。不允许只在文字中写“已记录”却返回空 record。普通问答 record 为 null。reply 必须是非空的中文正文，直接回答问题，不要只给确认语。回答温柔、简洁、具体，不替代医生，不做疾病诊断；遇到危险症状应建议及时就医。`;

  const validTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value) && Number.isFinite(Date.parse(value));
  async function complete(structured) {
    const instructions = !structured && intent
      ? system + '\n上一次提取未成功。请重新提取最后一句中的宝宝事件，返回含有 type 和 startAt 的 record 对象。信息不足时明确追问，不要声称已经保存。'
      : system;
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [{ role: 'system', content: instructions }, ...messages],
        temperature: 0.2,
        thinking: { type:'disabled' },
        max_tokens: 1500,
        ...(structured ? {response_format:{type:'json_object'}} : {}),
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) {
      throw new Error('DeepSeek HTTP '+response.status);
    }
    const result = await response.json();
    const choice = result.choices?.[0];
    if (choice?.finish_reason === 'length') return null;
    const answer = parseAnswer(choice?.message?.content,!structured);
    if (!answer) return null;
    if (answer.record) {
      if (growthQuestion) return null;
      const r = answer.record;
      if (!['feeding','diaper','sleep','other'].includes(r.type) || !validTime(r.startAt) ||
          (r.endAt != null && (!validTime(r.endAt) || Date.parse(r.endAt) < Date.parse(r.startAt)))) return null;
      if (notNew.test(text) || (question.test(text) && !writeRequest.test(text))) return null;
      if (target && r.startAt.slice(0,10)!==target) return null;
      return answer;
    }
    // A model reply is not proof of a write. Give explicit events one more
    // extraction pass, even for acknowledgements with unfamiliar wording.
    if (claimsWrite(answer.reply) && (!question.test(text) || /这次|这条|帮你|刚才|刚刚/.test(answer.reply))) return null;
    if (intent && (structured || !/[?？]|请补充|请提供|还需要|未保存/.test(answer.reply))) return null;
    return answer;
  }
  try {
    const first = await complete(true);
    if (first) return first;
    // Both attempts precede the single transaction saving the turn and record.
    const second = await complete(false);
    if (second) return second;
  } catch (error) {
    console.warn('模型暂不可用', error.name, error.cause?.code);
  }
  return unavailable();
}
