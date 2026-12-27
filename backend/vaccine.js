// Match the parent's wording, not a recommended schedule. A disease name
// alone (e.g. 宝宝得了水痘) is not evidence of vaccination.
const names = /(?:十三|二十三|十五|二十|[一二三四五六七八九十]|\d{1,2})价(?:肺炎(?:球菌)?(?:多糖)?(?:结合)?|轮状(?:病毒)?|流感|HPV|人乳头瘤病毒)?|肺炎(?:球菌)?(?:十三价|23价|13价|多糖结合|多糖)?|[三四五六七八九十3-9]联(?:合)?|卡介苗|BCG|百白破|白百破|白破|麻腮风|麻风|麻疹|流行性腮腺炎|脊髓灰质炎|脊灰|小儿麻痹(?:症)?|IPV|OPV|乙型肝炎|甲型肝炎|乙肝|甲肝|乙脑|(?:[AC](?:[+、-]?C)?群?)?流脑|水痘|轮状(?:病毒)?|EV-?71|手足口(?:病)?|新冠(?:病毒)?|流感嗜血杆菌|流感|Hib|狂犬(?:病)?|HPV|人乳头瘤病毒|破伤风|带状疱疹|黄热病|霍乱/gi;
const variants = /^(?:(?:减毒)?活|灭活|结合|多糖|冻干|重组|吸附|口服|鼻喷|联合)*(?:疫苗)?/;
const dose = /第[一二两三四五六七八九十\d]+[针剂次]|首[针剂]|加强[针剂]?/;
const generic = /^(?:其他|其它|一种|这个|那个|一针|一支|一剂|一个|新的?|什么|啥|哪种|哪些|宝宝|小孩|儿童|婴儿|免费|自费|国产|进口|常规|第一针|第二针|不详|未知|不清楚|不知道|不记得|忘了|预防针|接种)?(?:的)?(?:疫苗)?$/;
const action = /打(?:了|完|过|的|的是|上了|(?=乙肝|甲肝|肺炎|流感|水痘|流脑|轮状|麻疹|手足口))|接种|补种|注射|(?:口服|服用|吃了|喝了)(?:了|过)?(?:五价|5价)?(?:轮状|脊灰|糖丸)/;
const illness = /得了|感染|患了|患有|确诊|发病|出[了过]?水痘|长[了过]?水痘|过敏|流感药|查出/;
export const doseFrom = text=>clean(text).match(dose)?.[0] || null;
const stop = /[,。;！!\n](?:下一针|下次|下个?月|医生建议|预约|准备|计划|下周|之后|接下来|明天|还要|建议|需要|以后)/;
export const vaccinePrompt = '请告诉我这次接种的疫苗名称，例如「乙肝疫苗第二针」。补充后我会按原来的时间保存。';

const clean = s => s.normalize('NFKC').replace(/\s+/g,'');
export function validVaccineName(name) {
  return !!name && name.length<=80 && !generic.test(clean(name)) && !/[\r\n]/.test(name);
}
function label(name) {
  if (/^(BCG)$/i.test(name)) return '卡介苗';
  if (/^卡介苗/.test(name)) return '卡介苗';
  return name.replace(/^白百破/,'百白破').replace(/^([3-9])联/,(_,n)=>'三四五六七八九'[n-3]+'联')
    .replace(/疫苗$/,'')+'疫苗';
}
export function vaccineTopic(text) {
  return /疫苗|预防针|接种|补种|卡介苗|百白破|白百破|麻腮风|脊灰|[四五六456]联|打了?(?:什么|哪种|哪些|哪一|第几)针/i.test(text)
    || (!illness.test(text) && !!text.match(names) && (action.test(text) || /第.{1,2}[针剂]|打过|打没打|哪一针|几针/.test(text)));
}

export function vaccineDetails(raw) {
  const text=clean(raw).split(stop)[0];
  const hits=[];
  if (illness.test(text) && !/疫苗|接种|补种|预防针/.test(text)) return hits;
  for (const match of text.matchAll(names)) {
    const start=match.index;
    if (start<(hits.at(-1)?.end||0)) continue;
    const suffix=text.slice(start+match[0].length).match(variants)[0];
    if (!suffix && illness.test(text.slice(0,start).split(/[,。;]/).at(-1))) continue;
    const end=start+match[0].length+suffix.length;
    // An explanatory aside or a symptom following a shot isn't another shot.
    if (hits.length && !/(?:和|与|及|还有|、|,|\+|又打了|接种了|口服了|还打了|同时打了)(?:第.{1,2}[剂针])?$/.test(text.slice(hits.at(-1).end,start))) continue;
    hits.push({start,end,vaccineName:label(text.slice(start,end))});
  }
  // Allow explicitly named products outside the vocabulary without guessing
  // a product from a brand, a price or the infant's age.
  if (!hits.length) {
    const named=text.replace(/^.*?(?=打了|打完|打的是|接种|补种|注射|口服)/,'').match(/(?:打了|打完|打的是|接种了?|补种了?|注射了?|口服了?|疫苗名称[:为是]|^是|^)(?:一针|一剂|第.{1,2}[针剂])?([\p{L}\d-]{2,32}?)疫苗/u);
    if (named && validVaccineName(named[1]) && !/之前|以前|所有|全部|最近|的|一种|这次|其他|其它|宝宝|今天|昨天|时间|打|接种|记录|几|哪|啥|什么|过|了|号|月|日|针|剂|年龄|周岁|忘|不记|不知|不清|种类/.test(named[1]))
      hits.push({start:named.index,end:named.index+named[0].length,vaccineName:label(named[1])});
  }
  const found=hits.map(({start,end,vaccineName},i)=>{
    const after=text.slice(end,hits[i+1]?.start);
    const before=text.slice(hits[i-1]?.end||0,start);
    const vaccineDose=doseFrom(after.split(/[和与及、,]/)[0]) ||
      doseFrom(before.split(/[和与及、,]/).at(-1)) || (hits.length===1?doseFrom(text):null);
    return {vaccineName,vaccineDose};
  });
  return found.filter((v,i)=>found.findIndex(x=>x.vaccineName===v.vaccineName && x.vaccineDose===v.vaccineDose)===i);
}

export function vaccineTitle(record) {
  return [record.vaccineName || '疫苗接种（名称待补充）',record.vaccineDose].filter(Boolean).join(' · ');
}
const key = name=>clean(name).toLowerCase().replace(/疫苗|-/g,'').replace(/二十三价/g,'23价').replace(/十三价/g,'13价')
  .replace(/乙型肝炎/g,'乙肝').replace(/甲型肝炎/g,'甲肝').replace(/脊髓灰质炎/g,'脊灰').replace(/轮状病毒/g,'轮状')
  .replace(/([一二三四五六七八九])价/g,(_,n)=>'零一二三四五六七八九'.indexOf(n)+'价')
  .replace(/肺炎(\d{1,2}价)/g,'$1肺炎');
export function vaccineMatches(record,terms) {
  const name=key(record.vaccineName||'');
  return !terms.length || terms.some(t=>name.includes(key(t.vaccineName)));
}
