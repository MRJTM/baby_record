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

function summaryFor(all) {
  const records = all.filter(r => r.startAt.slice(0,10) === dayKey());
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

function parseChineseTimes(text) {
  const matches = [];
  const regex = /([01]?\d|2[0-3])\s*(?:点|时|:|：)\s*([0-5]?\d)?\s*分?/g;
  let match;
  while ((match = regex.exec(text))) matches.push({ hour: Number(match[1]), minute: Number(match[2] || 0) });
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

function parseLocalRecord(text) {
  const lower = text.toLowerCase();
  let type = null;
  if (/尿布|拉臭|大便|小便|尿了|粑粑|便便/.test(text)) type = 'diaper';
  else if (/睡|入睡|醒来/.test(text)) type = 'sleep';
  else if (/母乳|亲喂|瓶喂|喂奶|吃奶|奶粉|\d\s*(?:毫升|ml)/i.test(text)) type = 'feeding';
  if (!type) return null;

  const times = parseChineseTimes(text);
  const now = new Date();
  if (!times.length && !/刚才|刚刚|现在/.test(text) && type !== 'diaper') return { needsTime: true, type };
  const startTime = times[0] || { hour: now.getHours(), minute: now.getMinutes() };
  let startAt = dateTimeFrom(startTime, now);
  let endAt = times[1] ? dateTimeFrom(times[1], now) : null;
  if (endAt && parseDate(endAt) < parseDate(startAt)) endAt = dateTimeFrom(times[1], addDays(now, 1));
  if (times.length === 1) {
    const durationMatch = text.match(/(\d{1,3})\s*分钟/);
    const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*小时/);
    const minutes = durationMatch ? Number(durationMatch[1]) : hourMatch ? Number(hourMatch[1]) * 60 : null;
    if (minutes && !/睡了?\s*\d/.test(text)) {
      const end = new Date(parseDate(startAt).getTime() + minutes * 60000);
      endAt = `${dayKey(end)}T${pad(end.getHours())}:${pad(end.getMinutes())}:00`;
    }
  }
  if (type === 'diaper') endAt = startAt;
  const amountMatch = lower.match(/(\d{1,3})\s*(?:毫升|ml)/i);
  const method = /瓶喂|奶粉/.test(text) || (amountMatch && !/母乳|亲喂/.test(text)) ? 'bottle' : /母乳|亲喂/.test(text) ? 'breast' : null;
  const side = /左侧|左边/.test(text) ? 'left' : /右侧|右边/.test(text) ? 'right' : method === 'breast' ? 'both' : null;
  const diaperKind = /都有|大小便/.test(text) ? 'mixed' : /大便|拉臭|粑粑|便便/.test(text) ? 'dirty' : type === 'diaper' ? 'wet' : null;
  return {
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


function fallback(text, summary, allowRecord = true) {
  const answer = localAnswer(text, summary);
  const parsed = allowRecord && !answer && !/[?？]|怎么|多久|多少|几次|吗|是否|为什么|正常|建议|如何|什么|能不能|应该/.test(text) ? parseLocalRecord(text) : null;
  const record = parsed && !parsed.needsTime ? parsed : null;
  const reply = answer?.content || (parsed?.needsTime ? '请补充开始时间。' : record ? '已经帮你记好了。' : '暂时没有收到有效回答，请稍后再试。本次没有新增记录。');
  return { reply: '本地解析 · ' + reply, record, engine: 'local' };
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

export async function ask(baby, thread, text) {
  const summary = summaryFor(baby.records);
  const ageDays = Math.floor((Date.now() - new Date(baby.profile.birthDate+'T00:00:00'))/86400000) + 1;
  const messages = baby.turns.filter(t => t.threadId === thread && visibleText(t.reply)).slice(-5).flatMap(t => [
    { role: 'user', content: t.question }, { role: 'assistant', content: JSON.stringify({reply:t.reply,record:null}) },
  ]);
  messages.push({ role: 'user', content: text });
  if (!DEEPSEEK_API_KEY) return fallback(text, summary);
  const now = new Date();
  const system = `你是「小漪」，一款宝宝记录 App 里的育儿记录助手。当前本地时间：${now.toString()}。
宝宝资料：${JSON.stringify({ageDays, sex: baby.profile.sex})}。今日记录摘要：${JSON.stringify(summary)}。
你的首要任务是帮助父母快速记录吃奶、睡眠、尿布等事件，并基于记录简明回答。
只输出一个合法 JSON 对象，外层不要代码围栏。格式为 {"reply":"对用户说的话","record":null}。
仅在 reply 字符串内使用简洁的 Markdown 排版，换行必须用 JSON 转义 \\n。第一句直接回答，关键结论用 **加粗**，最重要的数字或注意事项用 ==高亮==，不要整段强调。可在合适处用一两个贴切的表情，如 🍼、🌙。不输出 HTML。
多个要点用逐行的 "- " 列表，步骤用 "1. " 编号列表。对比多项数据或用户要求表格时用带表头和分隔行的 Markdown 表格，优先 2 至 3 列。例子：| 项目 | 汇总 |\\n| --- | --- |\\n| 瓶喂 | 数据 |。表格前后换行。简短确认无需列表或表格。
只使用提供的真实数据。无法从今日摘要或当前对话确定的内容要说明缺失，不编造时间、次数或明细。
如果用户的话包含可确定的宝宝行为，把 record 填成对象并保存：{"type":"feeding|sleep|diaper|other","startAt":"YYYY-MM-DDTHH:mm:ss","endAt":"YYYY-MM-DDTHH:mm:ss或null","feedingMethod":"breast|bottle或null","amountMl":数字或null,"side":"left|right|both或null","diaperKind":"wet|dirty|mixed或null","note":"备注"}。
母乳亲喂对应 breast，瓶喂对应 bottle；用户没说奶量时 amountMl 必须为 null，不得估算。只有开始时间、仍在持续的睡眠，endAt 为 null。
“刚才”“刚刚”“现在”都表示当前本地时间，直接使用 ${dateTimeFrom({hour:now.getHours(),minute:now.getMinutes()},now)} 记录，不追问几点。其他时间含糊时 record 为 null，只追问缺少的信息。只有返回完整 record 时才能确认新增记录，数据库保存成功后界面会显示记录卡片。
普通问答 record 为 null。reply 必须是非空的中文正文，直接回答问题，不要只给确认语。回答温柔、简洁、具体，不替代医生，不做疾病诊断；遇到危险症状应建议及时就医。`;

  async function complete(structured) {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [{ role: 'system', content: system }, ...messages],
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
    if (!answer.record && /^(?:刚才|刚刚|现在)[，,]?\s*瓶喂了?\s*\d{1,3}\s*(?:毫升|ml)[。！!]?$/i.test(text)) {
      const record = parseLocalRecord(text);
      return { ...answer, reply:`🍼 瓶喂 ==${record.amountMl} 毫升==，按当前时间记下了。`, record };
    }
    // A chat-only reply cannot confirm a successful write. Retry inconsistent output.
    if (!answer.record && /(?:已(?:经)?(?:帮你)?(?:记录|记下|保存)(?:了)?(?:这次|这条|本次|刚才|刚刚)|已帮你(?:记好|记录|保存))/.test(answer.reply)) return null;
    return answer;
  }
  let retrying = false;
  try {
    // JSON mode can replace non-JSON output with spaces even when finish_reason is stop.
    // Both attempts precede the single transaction that saves the turn and its record.
    const answer = await complete(true);
    if (answer) return answer;
    retrying = true;
    return await complete(false) ?? fallback(text,summary,false);
  } catch (error) {
    console.warn('模型暂不可用', error.name, error.cause?.code);
    return fallback(text,summary,!retrying);
  }
}
