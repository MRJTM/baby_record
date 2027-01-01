// Record what the caregiver actually said. No product substitutions,
// inferred strengths, unit conversions, or calculations of a next dose.
import { normalize, timestamp, eventDay, journalPrefix } from './journal.js';
import { ranges } from './harness.js';
import { vaccineTopic } from './vaccine.js';

const answer=(reply,record=null)=>({engine:'records',reply:journalPrefix+reply,record});
const compact=s=>s.normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const key=s=>compact(s).replace(/^(?:维生素|维他命|维|V)(?=[A-EK])/,'').replace(/(?:滴剂|软胶囊|胶囊|口服液)$/,'');
const product=/(?:复合|多种)?(?:维生素|维他命|维(?=[A-EK])|V(?=[A-EK]\d))\s*(?:AD|[A-EK](?:\d{1,2}(?!\d))?)?(?:滴剂|软胶囊|胶囊|片)?|(?<![a-z0-9])(?:AD|[BD]\d{1,2})(?![a-z0-9])(?:滴剂)?|DHA|益生菌(?:粉|滴剂)?|鱼肝油|鱼油|乳铁蛋白|乳糖酶|钙片|钙剂|铁剂|锌剂|叶酸|伊可新|美林|泰诺林|布洛芬|对乙酰氨基酚|蒙脱石散|阿莫西林|头孢[\u4e00-\u9fa5]{0,4}(?=颗粒|胶囊|干混悬剂)|抗生素|退烧药|退热药|感冒药|(?:小儿)?止咳糖浆|消炎药|止咳药|止泻药|抗过敏药/gi;
const unit=/(?:\d+(?:\.\d+)?(?:\/\d+)?|[零一二两三四五六七八九十百千半]+)\s*(?:毫升|毫克|微克|国际单位|单位|滴(?!剂)|片|粒|包|袋|支|丸|颗|勺|克|喷|ml|mg|μg|mcg|iu|g)(?![a-z])/gi;
const generic=/(?:吃|喂|服|喝)(?:了|过|的)?(?:几|半|[一二两三四五六七八九十\d.]+)?(?:毫升|ml|片|粒|包|滴|次)?(?:的)?药|喂了?药|吃了?药|服了?药|服用.{0,3}药|用药|药品|药物|药水|药液|保健品|补充剂|吃的什么药|什么药|哪些药|哪种药|喂过药|吃过药|药吃|药喂|药是|药有没有|药啥时候/i;
const historical=/吃过没有|喂过没有|吃没|喂没|啥时候|哪一次|上次|上一次|上回|最近一次|最后一次|哪天|几号|什么时候|几点|时间|哪次|几次|多少次|吃过没|吃了没|吃没吃|喂了没|喂没喂|有没有|是否|有没|记得|查一下|看看|查查|查询|记录呢|记录吗|药记录|服用记录|用药情况|列出|回顾|哪些|哪种|什么药|多少|几滴|几粒|[?？]|吗|呢/;
const advice=/该吃|应该|可以|能不能|能吃|能喂|要不要|需要|怎么|如何|建议|推荐|适合|用法|副作用|禁忌|安全吗|怎么办|正常吗|过量|中毒|不舒服|能否|过敏|下一次|下次|多久后|还要|再喂吗|能再|吃多少|喂多少|吃几滴|喂几滴/;
const deny=/没有|没吃|没喂|没服|没给|没喝|没用|未吃|未服|未喂|还没|并未|忘了|忘记|拒绝|不吃|不喝|不喂|不记|不要|别记|不用|不确定|不清楚|不是|可能|好像|打算|准备|明天|一会|待会|计划|提醒|应该|想给|想让|如果|比如|假如|假设|建议|需要|改成|更正|撤销|删除|取消|别保存|别帮我|不要保存|买了|开了药|每天|每次|将要|等会|要给|要吃|要喂|没[有能]?把/;
const adult=/(?:我(?!家)|爸爸|妈妈|家长|姐姐|哥哥|爷爷|奶奶|我自己|老婆|老公)(?:自己|今天|昨天|早上|晚上|刚刚|刚才|刚|也|已经|在|上午|下午|\d+点)*(?:吃|喝|服|用了|补了)|别人家|朋友家/;
const taken=/喂(?:了|过|完|好)|吃(?:了|过|完|好)|服(?:了|用|过|完)|口服|喝(?:了|过|完)|用(?:了|过)|补(?:充了|了|过)|滴了|喂药|服药|吃药|用药|(?:吃|喂|喝|服|补).{1,30}了[。!！]?$|记录一下|记一下|记一笔|补记|帮我记|^记录/;
const whenText=r=>r.startAt.slice(0,10)+(r.dateOnly?'（时间未填）':' '+r.startAt.slice(11,16));
const title=r=>[r.medicationName,r.medicationDose].filter(Boolean).join(' · ');

function names(raw,known) {
  const found=[];
  const add=name=>{
    if (name && !found.some(n=>key(n)===key(name))) found.push(name);
  };
  for (const m of raw.matchAll(product)) {
    const suffix=raw.slice(m.index+m[0].length).match(/^(?:混悬滴剂|混悬液|干混悬剂|口服液|滴剂|颗粒|胶囊|糖浆|片剂)/)?.[0];
    add((m[0]+(suffix||'')).trim());
  }
  // Accept unfamiliar products with an explicit dosage form, keeping their
  // original wording. Do not turn arbitrary food or liquid into medicine.
  if (!found.length) {
    const named=raw.replace(unit,'').match(/(?:喂了|服用了?|口服了?|吃了|喝了|药名[：:]?)\s*([\u4e00-\u9fa5a-z0-9-]{1,30}(?:口服液|颗粒|混悬液|滴剂|糖浆|胶囊|药水|药片|药液|眼药水|软膏|喷雾剂))/i);
    if (named && !/奶|或者|还是|以及|和|[点时]/.test(named[1])) add(named[1]);
  }
  if (!found.length) {
    const prev=known.map(r=>r.medicationName).filter(n=>n && n.length>1 && compact(raw).includes(compact(n)));
    add(prev.sort((a,b)=>b.length-a.length)[0]);
  }
  return found;
}

function lookup(records,terms,text,clock) {
  const periods=ranges(text,clock);
  const day=eventDay(text,clock);
  if (day && periods.length<2) periods.splice(0,periods.length,{start:day,end:day});
  if (!periods.length && !/之前|以前|上次|上回|上一次/.test(text) && day===null)
    return answer('请告诉我想查的具体日期。');
  const rows=records.filter(r=>(!terms.length || terms.some(t=>key(t)===key(r.medicationName) ||
    /^(维生素|维他命)$/.test(t) && /^(维生素|维他命|维[A-EK]|V?[BD]\d|AD)/i.test(r.medicationName))) &&
    (!periods.length || periods.some(p=>r.startAt.slice(0,10)>=p.start && r.startAt.slice(0,10)<=p.end)))
    .sort((a,b)=>b.startAt.localeCompare(a.startAt));
  const subject=terms.join('、') || '用药与补充剂';
  if (!rows.length) return answer('没查到符合条件的 **'+subject+'** 记录，无法确认是否已服用。');
  const latest=/上次|上回|上一次|最近一次|最后一次|最新/.test(text);
  const shown=rows.slice(0,latest?1:12);
  return answer('💊 '+(latest?'最近一次':'共 **'+rows.length+' 条**用药与补充剂记录'+(rows.length>12?'，显示最近 12 条':''))+
    '\n'+shown.map(r=>'- **'+whenText(r)+'** · '+title(r)+(r.medicationDose?'':'（用量未填）')).join('\n'));
}

function parseTime(raw,clock,birth) {
  const text=normalize(raw);
  const ago=text.match(/(\d{1,3})(分钟|小时)前/);
  if (ago) {
    const delta=Number(ago[1])*(ago[2]==='小时'?60:1);
    if (delta>1440 || /昨天|前天|点|[年月日号]/.test(text)) return null;
    const startAt=new Date(Date.parse(clock.today+'T'+clock.time+'Z')-delta*60000).toISOString().slice(0,19);
    return startAt.slice(0,10)<birth?null:{startAt,dateOnly:false};
  }
  // Keep digits in product names and amounts out of the clock parser.
  const timing=normalize(raw.replace(product,'品').replace(unit,'量'));
  if (/昨天|昨晚|前天|前晚/.test(timing) && /今天|今日/.test(timing)) return null;
  return timestamp(timing.replace(/今天|今日/g,''),clock,birth);
}

export function medicationMessage(baby,thread,raw,clock,modelName) {
  const text=normalize(raw);
  if (vaccineTopic(text) || /疫苗|预防针|体检|接种/.test(text)) return;
  const records=baby.records.filter(r=>r.type==='medication' && r.medicationName);
  // Keep a separated quantity distinct from the product code. In particular
  // “维生素 D 1滴” has no numeric suffix, unlike “维生素 D4 一滴”.
  const source=raw.normalize('NFKC').replace(/((?:维生素|维他命|维)\s*[A-EK])\s+(\d{1,2})(?!\d)/gi,
    (all,letter,digits,index,input)=>new RegExp('^(?:'+unit.source+')','i').test(input.slice(index+all.length-digits.length))?all:letter+digits);
  let terms=names(source,records);
  const last=baby.turns?.findLast(t=>t.threadId===thread);
  const follow=last?.reply?.startsWith(journalPrefix) && /^(?:那|还有)?(?:昨天|前天|今天|上次|几点|什么时候|吃了多少|喂了多少|多少|几滴|几粒|几次)(?:呢|吗|[?？。])*$/.test(text) &&
    (records.some(r=>r.id && r.id===last.recordId) || last.reply.includes('💊'));
  if (follow && !terms.length) terms=names(last.question,records);
  if (!terms.length && typeof modelName==='string' && modelName.length>=2 && modelName.length<=80 &&
      source.includes(modelName) && !/奶|母乳|辅食|水果|米粉|水$|[\n\r]/.test(modelName)) terms=[modelName];
  if (!terms.length && !generic.test(text) && !follow) return;
  if (terms.length>8) return answer('请分几次提供药品或补充剂名称，方便核对。');
  if (adult.test(text)) return answer('这次没有添加宝宝的用药记录。');
  if (advice.test(text) && !/吃了多少|喂了多少|上次|上一次|之前吃了/.test(text))
    return answer('这次没有新增用药记录。我可以帮你核对之前的服用时间和用量。涉及宝宝用药或补充剂的选择、剂量和间隔，请向儿科医生或药师确认。');
  if (follow || historical.test(text) || /^(?:宝宝)?(?:用药|保健品|补充剂|维生素)记录$/.test(text))
    return lookup(records,terms,text,clock);
  if (deny.test(text) || !taken.test(text)) return answer('这次没有保存。请告诉我宝宝实际服用了什么，或说“查看用药记录”。');
  if (/还是|或/.test(text)) return answer('这次没有保存。请确认宝宝实际服用的是哪一种。');
  if (/(?:奶粉|母乳|喂奶|喝奶|瓶喂).*(?:喂了|吃了|又喂|还喂)|(?:吃了|服了).*(?:又喝|喝了|还喝).*奶/.test(text))
    return answer('这次没有保存。请将用药和喂奶分两条发送，方便分别核对。');
  if (!terms.length) terms=[/保健品|补充剂/.test(text)?'补充剂（名称未填）':'药品（名称未填）'];
  if (/[BD]\d+\s*(?:滴(?!剂)|粒|片|包|颗|毫升|毫克|mg|ml|iu)/i.test(source))
    return answer('这次没有保存。名称和用量的数字连在一起了，请把完整名称和单次用量用逗号隔开。');
  const when=parseTime(source,clock,baby.profile.birthDate);
  if (!when) return answer('这次没有保存。请核对服用时间，不同时间的用药请分开记录。');
  const doses=[...source.replace(product,'品').matchAll(unit)].map(m=>m[0]);
  if (terms.length>1 && doses.length===1 && /各/.test(text)) {
    while (doses.length<terms.length) doses.push(doses[0]);
  }
  if (doses.length && (doses.length!==terms.length || /母乳|瓶喂|奶粉|喝奶|喂奶/.test(text))) {
    return answer('这次没有保存。请把每种药品或补充剂的名称和用量分开说，奶量请单独记录。');
  }
  const items=terms.map((medicationName,i)=>({type:'medication',...when,endAt:when.startAt,
    medicationName,medicationDose:doses[i]||null,note:raw.trim()}));
  if (items.some(item=>records.some(r=>key(r.medicationName)===key(item.medicationName) &&
      !r.dateOnly && !item.dateOnly && r.startAt.slice(0,16)===item.startAt.slice(0,16)))) {
    return answer('同一分钟已有同名记录，本次未重复添加。可以在「用药」里核对或修改。');
  }
  const out=answer('已保存 **💊 '+items.map(title).join('、')+'** · '+whenText(items[0])+'。',items.at(-1));
  if (items.length>1) out.records=items;
  return out;
}
