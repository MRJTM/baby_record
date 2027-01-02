// The morning digest is separate from chat and never creates an event.
const diary=(()=>{
  const palette={sleep:['睡眠','#8674dc'],breast:['亲喂','#e9789b'],bottle:['瓶喂','#e89a3d'],diaper:['尿布','#39a68b'],
    medication:['用药','#4483ce'],vaccine:['疫苗','#ba70ba'],checkup:['体检','#b67558'],growth:['生长','#519aac'],other:['其他','#657285']};
  const key=r=>r.type==='feeding'?(r.feedingMethod==='breast'?'breast':'bottle'):Object.hasOwn(palette,r.type)?r.type:'other';
  const stamp=m=>pad(Math.floor(m/60))+':'+pad(Math.floor(m%60));
  const formatDate=date=>date.slice(0,4)===daily.beijing().today.slice(0,4)?
    Number(date.slice(5,7))+'月'+Number(date.slice(-2))+'日':date.replaceAll('-','/');
  const title=item=>{
    const r=item.r, display=recordDisplay(r);
    const label=r.type==='sleep'?'睡眠':r.type==='other'?r.note:display.title;
    return (label||palette[key(r)][0])+(r.amountMl && r.type==='feeding'?' '+r.amountMl+' ml':'')+
      (r.inferredWake?' · '+wakeReason(r):item.live?' · 进行中':!r.endAt && r.type==='sleep'?' · 待补结束时间':'');
  };
  function detail(items) {
    return items.map(item=>{
      const {r,left,right}=item;
      const time=r.dateOnly?'未填时间':stamp(left)+(right>left?'–'+stamp(right):'');
      return '<button data-open-record="'+escapeHtml(r.id)+'"><time>'+time+'</time><i style="background:'+palette[key(r)][1]+'"></i><span>'+escapeHtml(title(item))+'</span><b>›</b></button>';
    }).join('');
  }
  function timeline(day) {
    const timed=day.items.filter(i=>!i.r.dateOnly), undated=day.items.filter(i=>i.r.dateOnly);
    const kinds=new Set(['sleep','breast','bottle','diaper',...timed.map(i=>key(i.r))]);
    let html='<div class="daily-key">'+[...kinds].map(k=>'<span><i style="background:'+palette[k][1]+'"></i>'+palette[k][0]+'</span>').join('')+
      '<span><i></i>未记录</span></div>';
    for (let i=0;i<4;i++) {
      const a=i*360,b=a+360;
      const items=timed.filter(t=>t.left<b && (t.left>=a || t.right>a));
      const spans=[],dots=[];
      for (const item of items) {
        const {left,right,r}=item;
        const pos=(Math.max(left,a)-a)/3.6;
        const color=palette[key(r)][1];
        if (right>left) {
          const w=(Math.min(right,b)-Math.max(left,a))/3.6;
          spans.push('<span class="'+(r.type==='sleep'?'rest':'nurse')+'" style="left:'+pos+'%;width:'+w+'%;background:'+color+'"></span>');
        } else dots.push('<i class="pin '+(r.type==='feeding'?'feed':'event')+'" style="left:'+pos+'%;background:'+color+'"></i>');
      }
      const ticks=Array.from({length:7},(_,j)=>'<span>'+pad(i*6+j)+'</span>').join('');
      html+='<details class="daily-row" data-block="'+i+'"><summary aria-label="'+(i*6)+'点到'+(i*6+6)+'点，'+items.length+'项，查看详情">'+
        '<span class="time-axis">'+ticks+'</span><span class="daily-track">'+spans.join('')+dots.join('')+'</span></summary>'+
        '<div class="daily-list">'+(detail(items)||'这个时段没有记录')+'</div></details>';
    }
    if (undated.length) html+='<details class="daily-untimed"><summary>只记了日期 · '+undated.length+' 项</summary><div class="daily-list">'+detail(undated)+'</div></details>';
    return html;
  }
  function report(day,clock,history) {
    if (day.key>clock.released) return '<p class="pending-report">全天评价将在'+(day.key===clock.today?'明天':'今天')+'北京时间 08:00 更新。</p>';
    const saved=state.morning?.date===day.key?state.morning:null;
    const changed=saved && Object.entries(saved.metrics).some(([k,v])=>day[k]!==v);
    const status=changed?'已按最新记录更新':saved?'云端已生成':'按现有记录汇总';
    const age=daily.monthAge(state.profile.birthDate,day.key);
    const rows=daily.evaluation(day,state.profile.birthDate,history);
    return '<section class="daily-review"><div class="daily-title"><h3>小漪的日报</h3><span>'+(age===null?'':age===0?'未满月 · ':age+' 月龄 · ')+status+'</span></div>'+
      rows.map(({label,status,text})=>'<article><h4>'+label+'<span>'+escapeHtml(status)+'</span></h4><p>'+escapeHtml(text)+'</p></article>').join('')+
      '<details class="evidence"><summary>判断依据与统计方法</summary><p>按北京时间 0–24 时统计。跨日睡眠按天分摊，重叠时段只算一次。喂养次数和奶量按开始日统计。分段仅与宝宝自己的记录比较，3 天是显示比较所需的最少样本，没有医学分界含义。</p>'+
      '<p>适用于一般健康足月宝宝。只靠日志不能确定营养是否充足或诊断睡眠问题。若实际尿量明显减少、吃奶困难或担心生长，请及时咨询儿科医生。</p>'+
      daily.sources.map(([label,url])=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>').join('')+'</details></section>';
  }
  function render(clock,getDay) {
    const panel=$('#daily-panel'), birth=state.profile.birthDate;
    const date=state.analysisDay || (clock.released>=birth?clock.released:clock.today);
    const day=getDay(date), previous=Array.from({length:7},(_,i)=>getDay(daily.offsetDay(date,-i-1)));
    const opened=panel.dataset.date===date && panel.dataset.baby===state.babyId?
      $$('details',panel).map(d=>d.open):[];
    panel.dataset.date=date;
    panel.dataset.baby=state.babyId;
    const quick=(d,text)=>'<button data-daily-date="'+d+'" aria-pressed="'+(d===date)+'" '+(d<birth?'disabled':'')+'>'+text+'</button>';
    const link=clock.released===clock.yesterday?'昨日':'上期';
    const stat=(name,value,unit,note)=>'<div><small>'+name+'</small><strong>'+value+'<em>'+unit+'</em></strong><small>'+note+'</small></div>';
    panel.innerHTML='<div class="day-controls"><button data-daily-date="'+daily.offsetDay(date,-1)+'" aria-label="前一天" '+(date<=birth?'disabled':'')+'>‹</button>'+
      '<label><strong>'+formatDate(date)+'</strong> ▾<input type="date" aria-label="选择分析日期" value="'+date+'" min="'+escapeHtml(birth)+'" max="'+clock.today+'"></label>'+
      '<button data-daily-date="'+daily.offsetDay(date,1)+'" aria-label="后一天" '+(date>=clock.today?'disabled':'')+'>›</button>'+
      '<div>'+quick(clock.released,link+'日报')+quick(clock.today,'今天')+'</div></div>'+
      '<div class="day-layout"><div class="daily-strip">'+
      stat('已知瓶喂',day.measured?day.milk:'—','ml',day.bottleCount+' 次瓶喂')+
      stat('睡眠',day.segments?durationText(day.sleepMinutes,true):'—','',day.segments+' 段'+(day.pending?' · 待核对':''))+
      stat('喂养',day.feedCount||'—','次','亲喂 '+day.breastCount+' 次')+
      stat('尿布',day.diaperCount||'—','次','含尿 '+day.wet+' 次')+'</div>'+
      '<section class="day-clock"><div class="daily-title"><h3>24 小时时间轴</h3><span>点时间条看详情</span></div>'+timeline(day)+
      '<p>色块表示时长，圆点表示单次事件。灰色时段没有时长记录。</p></section>'+report(day,clock,previous)+'</div>'+
      '<p class="daily-schedule">北京时间每天 08:00 更新前一天的日报</p>';
    $$('details',panel).forEach((d,i)=>{if (opened[i]) d.open=true;});
    if (date===clock.released && state.view==='analytics') state.seenReport=date;
    badge(clock);
  }
  function badge(clock) {
    const fresh=clock.released>=state.profile.birthDate && state.seenReport!==clock.released;
    for (const nav of $$('[data-view="analytics"]')) nav.classList.toggle('report-new',fresh);
  }
  function select(date) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || date<state.profile.birthDate || date>daily.beijing().today) return;
    state.analysisDay=date===daily.beijing().released?null:date;
    renderAnalytics();
  }
  function bind(){
    $('#daily-panel').addEventListener('click',e=>{
      const button=e.target.closest('[data-daily-date]');
      if (button) select(button.dataset.dailyDate);
    });
    $('#daily-panel').addEventListener('change',e=>{if (e.target.type==='date') select(e.target.value);});
    $('#trend-chart').addEventListener('click',e=>{
      const date=e.target.closest('[data-trend-date]')?.dataset.trendDate;
      if (date) { select(date); $('#view-analytics').scrollTop=0; }
    });
  }
  return {render,bind,badge};
})();
