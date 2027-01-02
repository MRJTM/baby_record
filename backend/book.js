import { ageOn, requestedAge, lessonPrefix, fmt } from './lessons.js';

import { educationOverview, overviewScope } from './education.js';

export const bookPrefix='成长手册 · ';
const source='《0～3岁宝宝发育测评与早教启蒙训练》';
const topics=[
  ['精细动作',/精细|手眼|小手|握|拍击|捏|翻书|套碗|画线|涂鸦|折纸|积木/],
  ['大动作',/大动作|大运动|趴|抬头|翻身|侧翻|支撑|爬|坐稳|站立|扶站|迈步|走路|跑步|踢球|跳远|平衡/],
  ['语言',/语言|说话|发声|元音|辅音|发音|咿呀|学叫|儿歌|共读|表达|讲故事/],
  ['社交行为',/社交|认人|逗笑|微笑|表情|情绪|分享|轮流|藏猫猫|捉迷藏/],
  ['生活自理',/自理|穿衣|穿鞋|如厕|便盆|刷牙|勺子|收拾/],
  ['认知',/认知|视觉|听觉|追视|追听|黑白卡|看脸|找声音|找玩具|识物|配对|颜色|分类/],
];
const explicit=/发育测评|早教书|书中|书里|这本书|按书|书上|手册|插图|图文|配图|第\d+页/;
const avoid=/体温|用药|还剩|奶量|奶粉|母乳|喂奶|尿布|大便|小便|记一下|帮我记|记录|补记|睡了|喝了|吃了|第一次|学会了|已经会|玩了|做了|练了|疫苗|体检|发烧|发热|诊断|迟缓|异常|早产|治疗|正常吗|怎么办|还不会|没反应|危险|喂水|趴睡|拉坐|住院|身高|体重|睡眠|几次奶|拍照|上传|资料库|相册|我拍|不喝|不吃|夜醒|哄睡|不睡/;
const next=/还有|其他|其它|别的|换一|再来|再给|更多|继续|下一个/;
const assess=/怎么测|如何测|自测|测评|评测|能力评估|测试能力|发育标准|发育怎么样|怎么判断发育|发育情况|发育水平|哪些能力|什么能力|应该会|应该掌握|要具备/;
const prompt=/玩什么|怎么玩|互动|早教|启蒙|游戏|陪玩|亲子|怎么练|如何练|锻炼|怎么教|如何教|训练|练习/;
const label=n=>n===0?'新生儿':n+'个月';
const result=reply=>({engine:'book',reply:bookPrefix+reply});
const hasAge=(g,n)=>g.min_month<=n && n<=g.max_month;
const formatTitle=g=>g.skill+' · '+g.activity;

export async function readGuides(db,month) {
  return (await db.query(`select g.guide_id,page_no,min_month,max_month,skill,activity,method,observation,m.figure_id,m.lesson_nos
    from baby_record.book_guides g left join baby_record.book_media m on m.guide_id=g.guide_id
    where ($1::integer is null or $1 between g.min_month and g.max_month)
    order by page_no,activity`,[month??null])).rows;
}

export function monthOf(q) {
  const s=q.replace(/个半月/g,'个月').replace(/周岁/g,'岁');
  const years=s.match(/([一二两三123])岁(半|[零一二两三四五六七八九十\d]+个?月)/);
  if (years) return requestedAge(years[1]+'岁')+(years[2]==='半'?6:requestedAge(years[2]));
  if (/半个月/.test(s)) return 0;
  return requestedAge(s);
}

function rank(g,q) {
  let score=g.figure_id?1:0;
  const words=new Set();
  for (let i=1;i<q.length;i++) words.add(q.slice(i-1,i+1));
  for (const w of words) {
    if (w.length!==2 || /宝宝|怎么|如何|个月|什么|可以|练习|游戏|家长|一下/.test(w)) continue;
    if (g.activity.includes(w)) score+=15;
    else if ((g.observation+g.method).includes(w)) score+=2;
  }
  if (q.includes(g.activity)) score+=90;
  if (/爬/.test(q) && /爬行/.test(g.activity)) score+=25;
  if (/翻身|侧翻/.test(q) && /翻/.test(g.activity)) score+=25;
  if (/走路|走步/.test(q) && /走路/.test(g.activity)) score+=25;
  if (/追视|视觉/.test(q) && /追视|看运动/.test(g.activity)) score+=20;
  if (/说话|发声/.test(q) && /发音|模仿|语音|回应|对话/.test(g.activity)) score+=12;
  if (/折纸/.test(q) && /折/.test(g.activity)) score+=25;
  if (/抓握/.test(q) && /抓|手/.test(g.activity)) score+=15;
  return score;
}

// Only the reviewed, age-matched notes may enter a summary. Media stays server-selected.
export async function bookAnswer({baby,thread,text,clock,book,lessons,complete}) {
  if (!book) return;
  const q=text.normalize('NFKC').replace(/\s/g,'');
  if (avoid.test(q) || /第\d{1,3}课|课程目录|课程列表|视频列表|课表/.test(q)) return;
  const history=(baby.turns||[]).filter(t=>t.threadId===thread);
  const last=history.at(-1)?.reply||'';
  const previous=last.startsWith(bookPrefix);
  const priorOverview=/^(?:成长手册|亲子时光) · [^\n]+ · 早教指南/.test(last);
  const media=/视频|课程/.test(q);
  const replay=previous && /^(?:有没有|有|看|来|给我|我想看)?(?:对应的|这个|配套的|相关的)?(?:视频|示范)(?:呢|吗|可以看吗)?[?。!]*$/.test(q);
  if (/第一次|哪天|上次|几号|日期|学会的|统计|记录/.test(q)) return;
  const more=previous && next.test(q) && !/多少|几次|多久|什么问题/.test(q);
  const detail=replay || previous && /第[一二三四五六七八九1-9](?:个|项|条|点|部分)|这[个项]|怎么做|怎么测|看图|图片呢|配图|详细|具体|怎么判断/.test(q);
  const skills=topics.filter(([,re])=>re.test(q.replaceAll('掌握',''))).map(([skill])=>skill);
  const topic=skills[0];
  const byAge=/几个月|多大|什么时候|几月龄/.test(q) && topic && !/现在几个月|现在多大/.test(q);
  const named=explicit.test(q);
  const page=Number(q.match(/第(\d+)页/)?.[1]);
  const test=assess.test(q) || /发育评估|怎么做评估|如何评估宝宝/.test(q) || (!!topic && /评估|测试|判断|发育|标准|怎么观察|怎样看/.test(q));
  const requested=monthOf(q);
  const profile=ageOn(baby.profile.birthDate,clock.today)?.months;
  const scope=overviewScope(q,skills,last);
  const continueAge=previous && (detail || more || /呢/.test(q)) ||
    priorOverview && scope && !/现在|当前|我家|今天/.test(q);
  const age=requested??(continueAge ? monthOf(last.split('\n')[0]) : undefined)??profile;
  if (scope && !byAge && !page && age!=null && age>=0 && age<=36) {
    const [items,clips]=await Promise.all([
      book(age), lessons && age<=6 ? Promise.resolve().then(()=>lessons(age)).catch(()=>[]) : []
    ]);
    if (items.length || !/书中|书里|这本书|按书|书上|手册|早教书/.test(q)) {
      const answer=await educationOverview({age,question:text,rows:items,scope,clips,complete,bookPrefix,source});
      if (answer) return answer;
    }
  }
  if (media && !explicit.test(q) && !replay) return;
  if (!named && !topic && !previous && requested==null && !prompt.test(q) && !/发育|启蒙|早教|月龄|几个月|能力|宝宝|测评|评测|应该会/.test(q)) return;
  if (!named && !test && !byAge && !detail && !more &&
      !(previous && (topic || requested!=null) && /呢|那|换/.test(q)) &&
      !(prompt.test(q) && /怎么|如何|什么|哪些|想|可以|推荐|适合|陪玩|来一|给我|教我|吗|\?/.test(q))) return;
  if (!named && !test && (last.startsWith(lessonPrefix) && next.test(q) || /结合|爱好|偏好|喜欢|几次|多久|奶量/.test(q))) return;
  if (!named && /身长|体检|体格|生长曲线|头围|牙齿|营养|配方奶/.test(q)) return;
  const rows=await book();
  if (!rows.length) return;
  if (byAge && /说话/.test(q)) {
    const speech=rows.filter(g=>g.skill==='阶段概览' && [20,88,108].includes(g.page_no));
    if (!speech.length) return;
    return result(['从发声到表达',...speech.map(g=>'- **'+g.activity+'**　'+g.method+g.observation+'（第'+g.page_no+'页）'),
      '> 据'+source+'整理。不同宝宝开口时间有差异。'].join('\n'));
  }
  const prior=previous?rows.filter(g=>last.includes(formatTitle(g)+'\n')).sort((a,b)=>last.indexOf(formatTitle(a))-last.indexOf(formatTitle(b))):[];
  const ordinal=q.match(/第([一二三四五六七八九1-9])(?:个|项|条|点|部分)/)?.[1];
  const index=ordinal ? Number(ordinal)||'零一二三四五六七八九'.indexOf(ordinal) : 1;
  const target=detail?prior[index-1]:undefined;
  const same=target && (!topic || topic===target.skill) && requested==null && !more && !page;
  if (age==null && !page && !byAge) return result('请告诉我宝宝现在几个月，我再按月龄找玩法。');
  const stage=rows.find(g=>g.skill==='阶段概览' && (page?g.page_no===page:hasAge(g,age)));
  const about=/测评|评测|评估/.test(q);
  const intro=about && /作用|意义|为什么|必要/.test(q)?2:
    about && /一次|做完|结果|下结论/.test(q)?6:
    about && !topic && /注意|准备|准确|环境/.test(q)?7:null;
  const note=rows.find(g=>g.skill==='测评方法' && g.page_no===(page||intro)) || (page && stage);
  if (note) return result([note.activity,'**'+note.skill+'**　'+note.method,note.observation,
    '> 据'+source+'第'+note.page_no+'页整理'].join('\n'));
  let choices=rows.filter(g=>!['测评方法','阶段概览'].includes(g.skill) &&
    (page?g.page_no===page:byAge || hasAge(g,age)));
  if (topic) choices=choices.filter(g=>g.skill===topic);
  if (!page && !byAge && !same && !test && !named && /抬头|翻身|换手|镜子|积木|抓握|追视/.test(q) &&
      !choices.some(g=>rank(g,q)>=10)) return;
  if (same && !byAge) choices=[target];
  const seen=g=>history.some(t=>t.reply?.startsWith(bookPrefix)&&t.reply.includes(formatTitle(g)+'\n'));
  if (more) choices=choices.filter(g=>!seen(g));
  const sorted=choices.map(g=>[g,rank(g,q)]).sort((a,b)=>b[1]-a[1]||a[0].page_no-b[0].page_no);
  if (byAge && !page) {
    const matched=sorted.filter(([,score])=>score>=12);
    if (!matched.length) return result('现有书页还不能确认这项能力对应的月龄。');
    sorted.splice(0,sorted.length,...matched.sort((a,b)=>a[0].page_no-b[0].page_no));
  }
  if (!sorted.length && more && lessons && last.includes(' · 早教指南') && /示范 \d{3} · /.test(last)) return;
  if (!sorted.length) {
    if (!named && !test && !previous) return;
    return result((page?'第'+page+'页':label(age)+(topic?'的'+topic:''))+
      (more?'暂时没有更多不同的玩法了。':'暂时没有核对过的图文条目。')+'可以换个能力或月龄试试。');
  }
  const first=sorted[0][0];
  const focus=q.match(/爬行|爬|翻身|侧翻|走路|抬头|追视|抓握|捉迷藏|折纸|刷牙|套碗|穿鞋|踢球|说话/);
  if (focus && !page && !same && !byAge && sorted[0][1]<10) {
    if (!test && !named && !previous) return;
    return result(label(age)+'的现有条目里没有匹配到“'+focus[0]+'”。可以问我书中哪个月龄介绍了这个游戏。');
  }
  const heading=(page||byAge?label(first.min_month)+(first.max_month!==first.min_month?'至'+label(first.max_month):''):label(age));
  const overview=test && !topic && !page && !same && !more && !byAge;
  const amount=q.match(/(\d+|[一二两三四五六七八九十])(?:个|种|项|条)(?!月|方面|方向|能力|部分)/)?.[1];
  const requestedCount=Number(amount)||'零一二三四五六七八九十'.indexOf(amount?.replace('两','二'));
  const chosen=[first];
  if (!same && !page && !byAge && !overview && requestedCount>1) {
    const pool=sorted.slice(1).map(([g])=>g);
    while (pool.length && chosen.length<requestedCount) {
      const fresh=pool.findIndex(g=>!chosen.some(a=>a.skill===g.skill));
      chosen.push(pool.splice(Math.max(fresh,0),1)[0]);
    }
  } else if (!same && !page && !byAge && requestedCount<0 && sorted[0][1]<12) {
    const second=sorted.find(([g])=>g.skill!==first.skill && g.figure_id)?.[0];
    if (second && !topic && !overview) chosen.push(second);
  }
  const parts=[heading];
  if (byAge) parts.push('这是书里介绍相关练习的月龄，宝宝不一定在这时就能独立完成。');
  if (overview && stage) {
    parts.push('**这个阶段可以观察什么**',stage.method,stage.observation,
      '> 据'+source+'第'+stage.page_no+'页整理');
  } else if (overview) {
    const skills=new Map();
    for (const [g] of sorted) if (!skills.has(g.skill)) skills.set(g.skill,g);
    parts.push('**这个阶段可以观察什么**',...[...skills.values()].map(g=>'- **'+g.skill+'**　'+g.observation+'（第'+g.page_no+'页）'));
  }
  const eligible=lessons && !byAge && !/不要视频|不用视频|只看图|纯文字/.test(q)
    && chosen.some(g=>g.lesson_nos?.length);
  let clips=[];
  if (eligible) {
    // A missing video index must not hide an otherwise complete book response.
    try { clips=await lessons(); } catch { clips=[]; }
  }
  const used=new Set(more ? history.flatMap(t=>Array.from((t.reply||'').matchAll(/示范 (\d{3}) · /g),m=>m[1])) : []);
  let attached=false;
  for (const g of chosen) {
    parts.push('### '+formatTitle(g),'**可以这样做**　'+g.method);
    if (!overview || stage) parts.push('**观察反应**　'+g.observation);
    if (g.figure_id && !/纯文字|只要文字|不要图|不用图/.test(q)) parts.push('书中插图 '+g.figure_id+' · '+g.activity);
    parts.push('> 据'+source+'第'+g.page_no+'页整理');
    const clip=(g.lesson_nos||[]).map(id=>clips.find(r=>r.lesson_no===id && !used.has(id) &&
      !r.guide?.reference && Number.isInteger(r.guide?.at) && r.guide.at>=0 && hasAge(r,page?g.min_month:age) && r.cues?.length))
      .find(Boolean);
    if (clip) {
      used.add(clip.lesson_no);
      attached=true;
      parts.push('**配套示范**　'+clip.guide.observe+(clip.guide.silent?'原片无声，请看字幕。':''),'示范 '+clip.lesson_no+' · '+fmt(clip.guide.at)+' · '+clip.title);
    }
  }
  if (!attached && (media || replay)) parts.push('这项活动暂时没有核对过的配套视频。');
  parts.push('这些是家庭观察的参考。宝宝不愿意就暂停，单次表现不能判断发育是否正常。');
  return result(parts.join('\n'));
}
