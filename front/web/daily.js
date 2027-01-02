// Record timestamps are Beijing wall times without an offset. Do not parse them
// in the viewer's time zone, even if the family travels.
export const offsetDay=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
export function beijing(now=new Date()) {
  const local=new Date(+now+8*3600000).toISOString();
  const today=local.slice(0,10), time=local.slice(11,19);
  return {today,time,yesterday:offsetDay(today,-1),released:offsetDay(today,time<'08:00'?-2:-1)};
}
export function monthAge(birth,day) {
  if (!birth || birth>day) return null;
  const [y,m,d]=day.split('-').map(Number), [by,bm,bd]=birth.split('-').map(Number);
  const last=new Date(Date.UTC(y,m,0)).getUTCDate();
  return (y-by)*12+m-bm-(d<Math.min(last,bd)?1:0);
}
const minute=t=>(Number(t.slice(11,13))*60+Number(t.slice(14,16)))+(Number(t.slice(17,19))||0)/60;
export function summarize(records,date,clock=beijing()) {
  const items=[], sleeps=[];
  const today=date===clock.today;
  const now=clock.today+'T'+clock.time;
  let feedCount=0,breastCount=0,bottleCount=0,measured=0,milk=0,wet=0,diaperCount=0;
  let pending=0,inferred=0,ongoing=null,lastFeed=null;
  for (const r of records) {
    const start=r.startAt, from=start.slice(0,10), until=r.endAt?.slice(0,10);
    const same=from===date, span=!r.dateOnly && (r.type==='sleep'||r.type==='feeding');
    if (from>date || (!same && (!span || (until && until<date)))) continue;
    if (!same && !until && (!today || from!==offsetDay(date,-1))) continue;
    if (date>clock.today || (!r.dateOnly && start>now)) continue;
    const left=same?minute(start):0;
    const live=span && !until && today && Date.parse(now+'Z')-Date.parse(start+'Z')<86400000;
    const end=live || (r.endAt && r.endAt>now)?now:r.endAt;
    const right=span && end ? (end.slice(0,10)>date?1440:minute(end)) : left;
    if (!same && right<=0) continue;
    if (live && (!ongoing || start>ongoing.startAt)) ongoing=r;
    items.push({r,left,right,live});
    if (r.type==='sleep') {
      if (!until || r.dateOnly || right<=left || r.endAt>now) pending++;
      if (r.inferredWake) inferred++;
      if (right>left && !r.dateOnly) sleeps.push([left,right]);
    }
    if (!same) continue; // Count a feed only once even if nursing spans midnight.
    if (r.type==='feeding') {
      feedCount++;
      if (!lastFeed || lastFeed.startAt<start) lastFeed=r;
      if (r.feedingMethod==='breast') breastCount++;
      if (r.feedingMethod==='bottle') {
        bottleCount++;
        if (+r.amountMl>0) { measured++; milk+=Number(r.amountMl); }
      }
    }
    if (r.type==='diaper') {
      diaperCount++;
      if (['wet','mixed'].includes(r.diaperKind)) wet++;
    }
  }
  const merged=[];
  for (const [a,b] of sleeps.sort((a,b)=>a[0]-b[0])) {
    const prev=merged.at(-1);
    if (prev && a<=prev[1]) prev[1]=Math.max(prev[1],b);
    else merged.push([a,b]);
  }
  let total=0,night=0,longest=0;
  for (const [a,b] of merged) {
    total+=b-a;
    longest=Math.max(longest,b-a);
    night+=Math.max(0,Math.min(b,360)-a)+Math.max(0,b-Math.max(a,1140));
  }
  const sleepMinutes=Math.round(total), nightMinutes=Math.round(night);
  return {key:date,items:items.sort((a,b)=>a.left-b.left),feedCount,breastCount,bottleCount,measured,milk,
    wet,diaperCount,lastFeed,ongoing,sleepMinutes,nightMinutes,napMinutes:sleepMinutes-nightMinutes,
    pending,inferred,longest:Math.round(longest),segments:merged.length};
}
export const sources=[
  ['WHO · 5 岁以下睡眠建议','https://www.who.int/news-room/detail/24-04-2019-to-grow-up-healthy-children-need-to-sit-less-and-play-more'],
  ['NHS · 婴儿睡眠与夜醒','https://www.newcastle-hospitals.nhs.uk/services/sleep-service/paediatric-sleep/sleep-infants-0-12-months-2/'],
  ['北京儿童医院 · 月龄奶量参考','https://wjw.beijing.gov.cn/bmfw_20143/jkzs/jksh/202109/t20210926_2502483.html'],
  ['NHS · 亲喂是否充足','https://www.nhs.uk/baby/breastfeeding-and-bottle-feeding/breastfeeding-problems/enough-milk/']
];
const duration=n=>(n>=60?Math.floor(n/60)+'小时':'')+(n%60?n%60+'分':'');
const median=values=>{const a=values.sort((a,b)=>a-b);return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;};
export function evaluation(day,birth,previous=[]) {
  const m=monthAge(birth,day.key);
  const full=m!=null && day.key>birth;
  const band=!full?null:m<4?[14,17]:m<12?[12,16]:m<36?[11,14]:m<60?[10,13]:null;
  const rows=[];
  const add=(label,status,text)=>rows.push({label,status,text});
  const {sleepMinutes:n,segments,feedCount,measured,milk,breastCount,wet}=day;
  if (day.pending) add('睡眠时长','待核对','有睡眠缺少有效的结束时间。补齐后再和全天建议比较。');
  else if (!n) add('睡眠时长','缺少记录','没有可统计的睡眠时段，无法判断睡了多久。');
  else if (!band) add('睡眠时长','已记 '+duration(n),full?'当前年龄不在这份指南范围内。':'出生当天不足一整天，暂不比较。');
  else {
    const [low,high]=band;
    const status=n<low*60?'记录偏短':n>high*60?'记录偏长':'在参考范围内';
    add('睡眠时长',status,'已记 '+duration(n)+'。WHO 建议该月龄全天睡 '+low+'–'+high+' 小时，含小睡。'+
      (status==='在参考范围内'?'可继续观察连续几天的节奏。':'先核对夜间和小睡有无漏记、错记，再看多日变化。'));
  }
  const base=previous.filter(x=>x.sleepMinutes && !x.pending && x.key>birth);
  let rhythm=segments?'共 '+segments+' 段，日内最长 '+duration(day.longest)+'。':'没有完整时段，暂时看不出睡眠节奏。';
  let state='暂不比较';
  if (full && segments && !day.pending && base.length>=3) {
    const count=median(base.map(d=>d.segments)), longest=median(base.map(d=>d.longest));
    rhythm+='前 7 天有 '+base.length+' 天可比，中位数为 '+count+' 段、最长 '+duration(Math.round(longest))+'。';
    state=segments>count && day.longest<longest?'分段更多，长觉更短':segments>count?'分段较多':'分段未增多';
  } else if (segments && !day.pending) rhythm+='近一周至少有 3 天睡眠记录后再比较。';
  if (day.inferred) rhythm+='其中 '+day.inferred+' 条结束时间由活动推算。';
  add('睡眠连续性',state,rhythm+(segments?'分段不等于夜醒次数。'+(m!=null && m<12?'婴儿夜醒很常见。':''):''));
  let facts=feedCount?'喂养 '+feedCount+' 次'+(measured?'，已知瓶喂 '+milk+' ml':'')+(breastCount?'，亲喂 '+breastCount+' 次':'')+'。':'没有喂养记录。';
  const missing=feedCount-measured-breastCount;
  if (missing) facts+='另有 '+missing+' 次奶量未知。';
  // BCH provides approximate totals, not dosing targets. No extrapolation
  // from nursing time, incomplete feeds, newborn days, or other dairy foods.
  let label='信息不足';
  if (full && measured && measured===feedCount && m>=1 && m<=24) {
    const [low,high]=m<3?[500,750]:m<5?[800,1000]:m<7?[750,1000]:m<10?[600,null]:m<13?[600,600]:[400,600];
    const ref=high===null?'600 ml 以上':low===high?'约 600 ml':'约 '+low+'–'+high+' ml';
    label=low===high?'对照参考量':milk<low?'记录低于参考':high && milk>high?'记录高于参考':'已知量在参考内';
    facts+='若全天仅瓶喂且无漏记，北京儿童医院给出的同月龄参考为'+ref+'。先核对有无漏记，按需喂养，不用强求达到某个数字。';
  } else if (breastCount) facts+='亲喂不能按时长换算，无法仅凭瓶喂量判断是否吃够。';
  else if (feedCount) facts+='需结合喂养方式和生长情况判断，单日奶量不能说明是否吃够。';
  if (feedCount || day.diaperCount) facts+=(wet?'含尿的尿布记录 '+wet+' 次。':'')+'留意实际尿量、吃奶表现和体重增长。';
  add('喂养情况',label,facts);
  return rows;
}
