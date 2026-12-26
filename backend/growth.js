// Keep units explicit. Neither the model nor a previous measurement supplies
// missing values. Store centimetres and kilograms in the same event.
const labels = /身高|身长|体重|量身|称重|称了|量了.{0,6}高/;
const measure = /身高|身长|体重|量身|称重|称了|量了|测了|测量|宝宝.{0,3}[高重]/;
const units = /厘米|公分|cm|公斤|千克|kg|斤/i;
const pad = n => String(n).padStart(2,'0');
const dateKey = d => [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');

export function growthError(heightCm, weightKg) {
  if (heightCm == null && weightKg == null) return '请填写身高或体重，至少一项';
  if (heightCm != null && (!Number.isFinite(heightCm) || heightCm < 10 || heightCm > 250)) return '请核对身高，单位为厘米';
  if (weightKg != null && (!Number.isFinite(weightKg) || weightKg < 0.1 || weightKg > 200)) return '请核对体重，单位为千克';
  return '';
}

function number(word) {
  if (/^\d+(?:\.\d+)?$/.test(word)) return Number(word);
  const digits = '零一二三四五六七八九';
  const [whole, fraction] = word.replaceAll('两','二').replaceAll('〇','零').split('点');
  let value = 0, part = 0;
  for (const c of whole) {
    const scale = {十:10,百:100,千:1000}[c];
    if (scale) { value += (part || 1) * scale; part = 0; }
    else part = part * 10 + digits.indexOf(c);
  }
  if (/[千百][一二三四五六七八九]$/.test(whole)) return NaN;
  return value + part + (fraction ? Number('0.' + [...fraction].map(c => digits.indexOf(c)).join('')) : 0);
}

// Use calendar months, clamping Jan 31 -> Feb 28/29 instead of rolling into March.
function milestone(marker, birth) {
  let months, days, label;
  if (/出生/.test(marker)) { months = 0; label = '出生'; }
  else if (marker === '满月') { months = 1; label = '满月'; }
  else if (/个月|月龄/.test(marker)) {
    months = number(marker.match(/[零〇一二两三四五六七八九十百\d]+/)[0]);
    label = months === 1 ? '满月' : months+'个月';
  } else if (/周岁|岁/.test(marker)) {
    const years = number(marker.match(/[一二两三四五六七八九十\d]+/)?.[0] || '一');
    months = years*12;
    label = years+'周岁';
  } else if (marker === '百天') { days = 100; label = '百天'; }
  else return null;
  const date = new Date(birth+'T00:00:00');
  if (months != null) {
    const day = date.getDate();
    date.setMonth(date.getMonth()+months,1);
    date.setDate(Math.min(day,new Date(date.getFullYear(),date.getMonth()+1,0).getDate()));
  } else date.setDate(date.getDate()+days);
  return {label, date:dateKey(date)};
}

// Split at changes of age/date, never at a comma between height and weight.
// An introductory "今天补记" isn't a measurement. Keep the first value group
// even when it has no date so it cannot accidentally attach to a later one.
const timeMarker = /(?:\d{4}[年/-])?\d{1,2}[月/-]\d{1,2}[日号]?|刚出生|出生|满月|百天|满?[零〇一二两三四五六七八九十百\d]+(?:个月(?:龄)?|月龄|周?岁)|周岁|昨天|昨日|昨晚|前天|今天|现在/g;
const hasValue = /[零〇一二两三四五六七八九十百千\d](?:厘米|公分|cm|毫米|mm|米|公斤|千克|kg|斤|克|g)/i;
function datedMeasurement(text) {
  return text.search(timeMarker) !== -1 && hasValue.test(text) &&
    (units.test(text) || /出生|满月|百天|月龄|个月|周岁/.test(text));
}
function measurementParts(text) {
  const markers = [...text.matchAll(timeMarker)];
  if (!markers.length) return [{text}];
  const pieces = [];
  let start = 0, marker, previousEnd = 0;
  for (const match of markers) {
    const prefix = text.slice(start,match.index);
    if (hasValue.test(prefix) || (marker && /[\d零〇一二两三四五六七八九十]/.test(text.slice(previousEnd,match.index)))) {
      pieces.push({text:prefix,marker});
      start = match.index;
    } else if (marker) start = match.index;
    marker = match[0];
    previousEnd = match.index + marker.length;
  }
  pieces.push({text:text.slice(start),marker});
  return pieces;
}

function measurementTime(text, now, birth, age, birthTime) {
  const d = age ? new Date(age.date+'T'+(age.label==='出生' && birthTime || '00:00')+':00') : new Date(now);
  const match = text.match(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})[日号]?/);
  if (match) {
    const [,y,m,day] = match;
    d.setFullYear(Number(y || now.getFullYear()),Number(m)-1,Number(day));
    if (d.getMonth()+1 !== +m || d.getDate() !== +day) return null;
  } else if (age) {
    if (!Number.isFinite(d.getTime())) return null;
  } else if (/昨天|昨日|昨晚|前天/.test(text)) {
    d.setDate(d.getDate() - (text.includes('前天') ? 2 : 1));
  } else if (/[年月日号]|上周|上星期|以前|之前|上次|周[一二三四五六日天]|前几天|天前|个月时/.test(text)) return null;
  const clock = text.match(/(\d{1,2})[:点](半|\d{1,2})?(?![\d.]|\s*(?:斤|厘米|公斤|千克|cm|kg))/i);
  if (clock) {
    let hour = Number(clock[1]);
    if (/下午|晚上|昨晚/.test(text) && hour < 12) hour += 12;
    const min = clock[2] === '半' ? 30 : Number(clock[2] || 0);
    if (hour > 23 || min > 59) return null;
    d.setHours(hour,min);
  }
  if (dateKey(d) < birth || dateKey(d) > dateKey(now)) return null;
  return dateKey(d)+'T'+pad(d.getHours())+':'+pad(d.getMinutes())+':00';
}

export function latestGrowth(records) {
  const result = {};
  for (const r of records) {
    if (r.type !== 'growth') continue;
    for (const key of ['heightCm','weightKg']) {
      if (r[key] != null && (!result[key] || result[key].time <= r.startAt)) {
        result[key] = {value:r[key],time:r.startAt};
      }
    }
  }
  return result;
}

const batchPrefix = '📏 已按测量时间保存 ';
export function currentBatchReply(reply, count) {
  if (!reply.startsWith(batchPrefix)) return reply;
  if (!count) return '这组生长记录已撤销。';
  if (reply.startsWith(batchPrefix+'**'+count+' 条**')) return reply;
  return '已撤销部分测量，这组还保留 **'+count+' 条**记录。';
}

export function growthMessage(raw, baby, now = new Date()) {
  const text = raw.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    .replace(/(\d)点(\d+)(?=公斤|千克|斤|厘米|公分|kg|cm)/g,'$1.$2');
  const respond = (reply,record=null) => ({reply,record,engine:'growth'});
  const dated = datedMeasurement(text);
  if (!dated && !growthTopic(text) && !(/测量|宝宝重|称了|宝宝高/.test(text) && /米|克|\dg/.test(text))) return null;
  if (/怎么|多少|几斤|多高|多重|吗|[?？]|正常|标准|建议|应该|是否|对比|查询|趋势|分析|如何|为什么|查一下/.test(text)) {
    if (/多少|几斤|多高|多重|查询|查一下/.test(text) && !/喂|奶|睡|尿|吃|正常|标准|建议|应该|上次|昨天|趋势|出生|增加|长了|对比|分析/.test(text)) {
      const latest = latestGrowth(baby.records);
      const rows = [['heightCm','身高','cm'],['weightKg','体重','kg']].flatMap(([key,label,unit]) => {
        const item = latest[key];
        return item ? [label+' **'+item.value+' '+unit+'**（'+item.time.slice(0,10)+'）'] : [];
      });
      return respond(rows.length ? '最近一次测量\n- '+rows.join('\n- ') : '还没有测量记录。可以告诉我「身高 60 厘米，体重 9 斤」。');
    }
    return null; // Advice and comparison go to the assistant in read-only mode.
  }
  if (/还没|尚未|未满月|不要|不用|别记|没测|没称|没有|计划|打算|准备|假如|假设|如果|比如|举例|明天|预计|撤销|删除|修改|改成|更正|不是|目标|希望|将来/.test(text)) {
    return respond('没有新增测量。要修改或删除已有数据，请在「记录」里打开对应的生长记录。');
  }
  const clarify = () => respond('这次没有保存。请给每组测量标明时间和单位，例如「出生时身长 50 厘米，满月时体重 8 斤」。');
  if (/头围|胸围|腰围|脚长|衣服|奶粉|辅食|[爸妈]的?(?:体重|身高|重)|增加|增长|重了|长了|减了|胖了|瘦了|大约|大概|左右|不到|超过|差不多|[~～]|\d-\d+(?:kg|斤|厘米|cm)|斤多|斤出头|公斤半|\d+斤\d+(?![\d两]|厘米|公分|cm)/.test(text)) return clarify();
  const single = /^(?:刚才|刚刚|今天|昨天|现在|宝宝|记录|帮我记|记一下|宝宝现在)*[零〇一二两三四五六七八九十百千点\d.]+(?:厘米|公分|cm|公斤|千克|kg|斤)/;
  if (!measure.test(text) && !single.test(text) && !/宝宝.{0,6}\d+(?:斤|厘米|cm|kg)/.test(text) && !dated) return null;
  if (/睡|吃|喝|喂|换尿布|毫升|\dml/.test(text)) return clarify();
  const parts = measurementParts(text);
  if (parts.length > 20) return respond('这次没有保存。每次最多补记 20 组测量，请分开发送。');
  const byTime = new Map();
  for (const part of parts) {
    const values = readValues(part.text,parts.length > 1);
    if (!values) return clarify();
    const age = part.marker && milestone(part.marker,baby.profile.birthDate);
    const startAt = measurementTime(part.text,now,baby.profile.birthDate,age,baby.profile.birthTime);
    if (!startAt) return respond('这次没有保存。请核对测量日期，不能早于出生或晚于今天。');
    const entry = byTime.get(startAt) || {type:'growth',startAt,endAt:startAt,heightCm:null,weightKg:null};
    if (age) entry.note = age.label;
    for (const key of ['heightCm','weightKg']) {
      if (values[key] == null) continue;
      if (entry[key] != null && entry[key] !== values[key]) return clarify();
      entry[key] = values[key];
    }
    byTime.set(startAt,entry);
  }
  const ordered = [...byTime.values()].sort((a,b) => a.startAt.localeCompare(b.startAt));
  const records = ordered.filter(r => !baby.records.some(old => old.type === 'growth' &&
    old.startAt === r.startAt && old.heightCm === r.heightCm && old.weightKg === r.weightKg));
  if (!records.length) return respond('这组测量已经记过了，没有重复添加。');
  const skipped = ordered.length-records.length;
  const suffix = skipped ? '已跳过 '+skipped+' 条相同测量。' : '';
  if (ordered.length > 1) {
    return {engine:'growth',records,record:records.at(-1),
      reply:batchPrefix+'**'+records.length+' 条**生长记录。'+suffix+'每张卡片都可以单独查看或撤销。'};
  }
  const record = records[0];
  const {heightCm,weightKg} = record;
  const items = [heightCm != null && '身高 **'+heightCm+' cm**',
    weightKg != null && '体重 **'+weightKg+' kg**'+(/(?<!公)斤/.test(text) ? '（'+Number((weightKg*2).toFixed(3))+' 斤）' : '')].filter(Boolean);
  return respond('📏 已记下 '+items.join('，')+'。可在「分析」查看生长曲线。',record);
}

function readValues(text, multiple) {
  // Read measurements only when a number is paired with an explicit unit.
  const pattern = /(?<![.\d-])(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千]+(?:点[零〇一二两三四五六七八九]+)?)(厘米|公分|cm|毫米|mm|米|公斤|千克|kg|斤|克|g)(半|[一二两三四五六七八九\d]两)?/g;
  if (multiple) {
    const rest = text.replace(timeMarker,'').replace(pattern,'').replace(/\d{1,2}[:点](?:半|\d{1,2}分?)?/g,'');
    if (/\d|[二三四五六七八九十百千]|或者|还是|可能/.test(rest)) return null;
  }
  let heightCm = null, weightKg = null;
  for (const [,word,unit,tail] of text.matchAll(pattern)) {
    const value = number(word);
    if (['厘米','公分','cm','米','mm','毫米'].includes(unit)) {
      if (heightCm != null || tail) return null;
      heightCm = +(value * (unit === '米' ? 100 : ['毫米','mm'].includes(unit) ? 0.1 : 1)).toFixed(2);
    } else {
      if (weightKg != null || (tail && unit !== '斤')) return null;
      const kg = unit === '斤' ? value/2 + (tail === '半' ? 0.25 : tail ? number(tail[0])/20 : 0)
        : ['克','g'].includes(unit) ? value/1000 : value;
      weightKg = +kg.toFixed(3);
    }
  }
  if ((/身高|身长/.test(text) && heightCm == null) || (/体重/.test(text) && weightKg == null) ||
      growthError(heightCm,weightKg)) return null;
  return {heightCm, weightKg};
}

export const growthTopic = text => labels.test(text) || units.test(text) || /多重|多高|几斤|生长曲线/.test(text) || datedMeasurement(text.replace(/\s+/g,''));
