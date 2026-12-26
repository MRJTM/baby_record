// Display the WHO daily rows at the child's age when measured, not age today.
// UTC date-only arithmetic avoids daylight-saving offsets between calendar days.
function growthDay(date, birth) {
  return (Date.parse(date.slice(0,10)) - Date.parse(birth)) / 86400000;
}

function bindGrowthWindow(panel,series,rows,unit,label,birth) {
  const base=Date.parse(birth);
  const date = day => new Date(base+day*86400000).toISOString().slice(0,10);
  const first=series[0].day, last=series.at(-1).day;
  const padding=Math.max(2,Math.ceil((last-first)*0.05));
  const minDay=Math.min(0,first), maxDay=Math.max(last,2,growthDay(dayKey(),birth));
  const autoStart=Math.max(minDay,Math.min(first-padding,maxDay-7));
  const autoEnd=Math.min(maxDay,Math.max(last+padding,autoStart+7));
  const full=maxDay-minDay;
  const plot=panel.querySelector('.growth-plot');
  const rail=panel.querySelector('.growth-rail');
  const [left,right]=rail.querySelectorAll('input');
  for(const input of [left,right]) { input.min=minDay; input.max=maxDay; }
  let start,end;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
  function draw(from,to) {
    const size=clamp(Math.round(to-from),2,full);
    start=clamp(Math.round(from),minDay,maxDay-size);
    end=start+size;
    state.growthWindow=[start,end];
    const visible=series.filter(p=>p.day>=start && p.day<=end);
    plot.innerHTML=growthPlot(visible,rows,unit,label,start,end,date);
    for (const el of panel.querySelectorAll('.growth-legend .median,.growth-legend .band')) {
      el.hidden = !plot.querySelector('.growth-median');
    }
    panel.querySelector('.growth-dates').textContent=date(start)+' 至 '+date(end);
    panel.querySelector('.growth-visible').textContent=visible.length ? '区间内 '+visible.length+' 次测量' : '区间内暂无测量';
    left.value=start;right.value=end;
    left.setAttribute('aria-valuetext',date(start));right.setAttribute('aria-valuetext',date(end));
    rail.style.setProperty('--from',(start-minDay)*100/full+'%');
    rail.style.setProperty('--to',(end-minDay)*100/full+'%');
    panel.querySelector('[data-zoom="in"]').disabled=size<=2;
    panel.querySelector('[data-zoom="out"]').disabled=size>=full;
  }
  function zoom(factor) {
    const center=(start+end)/2;
    const half=(end-start)*factor/2;
    draw(center-half,center+half);
  }
  left.oninput=()=>draw(Math.min(+left.value,end-2),end);
  right.oninput=()=>draw(start,Math.max(+right.value,start+2));
  panel.querySelector('[data-zoom="in"]').onclick=()=>zoom(.6);
  panel.querySelector('[data-zoom="out"]').onclick=()=>zoom(1.65);
  panel.querySelector('[data-zoom="fit"]').onclick=()=>draw(autoStart,autoEnd);
  panel.querySelector('[data-zoom="all"]').onclick=()=>draw(minDay,maxDay);
  const pointers=new Map();
  let anchor;
  const gesture=()=>{
    const [a,b=a]=pointers.values();
    const rect=plot.getBoundingClientRect();
    return {mid:clamp(((a+b)/2-rect.left)/rect.width,0,1),width:Math.max(12,Math.abs(a-b))};
  };
  function reset() {
    if (!pointers.size) { anchor=null;return; }
    const {mid,width}=gesture();
    anchor={day:start+mid*(end-start),span:end-start,width};
  }
  plot.onpointerdown=e=>{
    if (pointers.size===2 || e.button!==0) return;
    plot.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,e.clientX);reset();
  };
  plot.onpointermove=e=>{
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId,e.clientX);
    const {mid,width}=gesture();
    const span=clamp(anchor.span*anchor.width/width,2,full);
    const from=anchor.day-mid*span;
    draw(from,from+span);
  };
  plot.onpointerup=plot.onpointercancel=plot.onlostpointercapture=e=>{
    if (pointers.delete(e.pointerId)) reset();
  };
  draw(...(state.growthWindow || [autoStart,autoEnd]));
}

function growthPlot(series, rows, unit, label, minDay, end, date) {
  const last = series.at(-1);
  // Downsample only the drawn paths. Comparisons always use the exact day.
  const sampleDays = new Set(series.map(item => item.day));
  const limit = Math.min(end, rows.length - 1);
  for (let day = Math.max(0,minDay); day <= limit; day += Math.max(1,Math.ceil((limit-minDay)/150))) sampleDays.add(day);
  for (const day of [730,731,limit]) if (day >= minDay && day <= limit) sampleDays.add(day);
  const band = [...sampleDays].filter(d => rows[d]).sort((a,b) => a-b).map(day => ({day,ref:rows[day]}));
  const values = series.map(item => item.value).concat(band.flatMap(s => [s.ref[0],s.ref[2]]));
  if (!values.length) return '<div class="growth-empty">此区间没有测量，点「自适应」查看已有数据</div>';
  const low = Math.min(...values), high = Math.max(...values);
  const spread = Math.max(high-low,unit === 'kg' ? 1 : 4);
  const tick = Math.ceil(spread * 1.12 / 4 * 10) / 10;
  const mid = (low+high)/2;
  const bottom = Math.max(0,Math.floor((mid - 2*tick)*10)/10);
  const x = d => +(35 + (d-minDay)/(end-minDay)*288).toFixed(2);
  const y = n => +(172 - (n-bottom)/(4*tick)*150).toFixed(2);
  const points = (list,get) => list.map(s => x(s.day)+','+y(get(s))).join(' ');
  const grid = Array.from({length:5},(_,i) => {
    const value = bottom + tick*i;
    return '<line x1="35" x2="323" y1="'+y(value)+'" y2="'+y(value)+'" stroke="#eee8eb"/>'+
      '<text x="29" y="'+(y(value)+4)+'" text-anchor="end">'+Number(value.toFixed(1))+'</text>';
  }).join('');
  let axis = '';
  const ticks=Math.min(end-minDay,end-minDay>300 ? 3 : 4);
  for (let i=0; i<=ticks; i++) {
    const day=minDay+Math.round((end-minDay)*i/ticks);
    const age = day === 0 ? '出生' : end-minDay>300 ? date(day).slice(0,7) : date(day).slice(5);
    axis += '<text x="'+x(day)+'" y="193" text-anchor="middle">'+age+'</text>';
  }
  const refs = band.length ? '<polygon class="growth-band" points="'+points(band,s=>s.ref[0])+' '+points([...band].reverse(),s=>s.ref[2])+'"/>'+
    '<polyline class="growth-median" points="'+points(band,s=>s.ref[1])+'"/>' : '';
  const actual = '<polyline class="growth-line" points="'+points(series,s=>s.value)+'"/>'+
    series.map(item => '<circle class="growth-dot" cx="'+x(item.day)+'" cy="'+y(item.value)+'" r="'+(item===last?5:3.5)+'"><title>'+
      escapeHtml(item.date)+' · '+item.value+' '+unit+'</title></circle>').join('');
  return '<svg viewBox="0 0 345 205" role="img" aria-label="'+label+'变化，'+(last?'区间内最近一次 '+last.value+' '+unit:'暂无测量')+'">'+
    '<text x="9" y="11">'+unit+'</text>'+grid+axis+refs+actual+'</svg>';
}

function renderGrowth() {
  const panel = $('#growth-panel');
  const records = state.records.filter(r => r.type === 'growth');
  const heading = '<div class="growth-heading"><h3>生长曲线</h3><button data-add-growth>＋ 记测量</button></div>';
  if (!records.length) {
    panel.innerHTML = heading+'<p>告诉小漪「身高 60 厘米，体重 9 斤」，记录后就能和 WHO 生长曲线对照。</p>';
    return;
  }
  const {sex,birthDate} = state.profile;
  const metrics = [['heightCm','身高 / 身长','cm'],['weightKg','体重','kg']];
  const key = state.growthMetric || (records.some(r => r.heightCm != null) ? 'heightCm' : 'weightKg');
  const [,label,unit] = metrics.find(m => m[0] === key);
  const choices = metrics.map(([name,title,u]) => {
    const recent = records.findLast(r => r[name] != null);
    const value = recent ? escapeHtml(recent[name])+' <small>'+u+'</small>' : '—';
    return '<button data-growth-metric="'+name+'" aria-pressed="'+(key === name)+'"><span>'+title+'</span><strong>'+value+
      '</strong><time>'+(recent ? escapeHtml(recent.startAt.slice(0,10)) : '还没测量')+'</time></button>';
  }).join('');
  const series = records.filter(r => Number.isFinite(r[key])).map(r => ({
    value:r[key],date:r.startAt.slice(0,10),day:growthDay(r.startAt,birthDate),
  }));
  const last = series.at(-1), previous = series.at(-2);
  const rows = typeof whoGrowth !== 'undefined' && whoGrowth[sex]?.[key] || [];
  let content = '<p>还没有'+label+'数据。可以单独记录这一项。</p>';
  if (last) {
    const ref = rows[last.day];
    const diff = previous ? +(last.value - previous.value).toFixed(3) : null;
    const change = previous ? (diff === 0 ? '与上次相同' : '比上次'+(diff>0?'增加 ':'减少 ')+Math.abs(diff)+' '+unit) :
      '首次测量，再记一次就能看变化';
    const status = ref ? last.value < ref[0] ? '低于 P3' : last.value > ref[2] ? '高于 P97' : '在 P3–P97 之间' : '';
    const source = 'https://www.who.int/tools/child-growth-standards/standards/'+(key==='heightCm'?'length-height-for-age':'weight-for-age');
    const legend = rows.length ? '<span class="median">WHO 中位线</span><span class="band">P3–P97</span>' : '';
    const info = ref ? '<b>'+sex+'宝 · '+last.day+' 日龄</b>　'+status+'<br>同龄参考 '+ref[0].toFixed(2)+'–'+ref[2].toFixed(2)+' '+unit+'，中位数 '+ref[1].toFixed(2)+' '+unit :
      !sex ? '在宝宝资料中补充性别，即可对照同龄参考曲线。' :
      !rows.length ? '参考表暂未加载，请联网刷新。' : '本次测量超出参考表的日龄范围，仅展示实测值。';
    const method = key === 'heightCm' ? '约 2 岁前量卧位身长，之后量站立身高。' : '';
    content = '<div class="growth-change">'+change+'</div><div class="growth-legend"><span class="actual">宝宝实测</span>'+legend+'</div>'+
      '<div class="growth-plot"></div>'+
      '<div class="growth-dates"></div><div class="growth-rail"><input aria-label="开始日期" type="range"><input aria-label="结束日期" type="range"></div>'+
      '<div class="growth-controls"><button data-zoom="out" aria-label="缩小">−</button><button data-zoom="in" aria-label="放大">＋</button><button data-zoom="fit">自适应</button><button data-zoom="all">全部</button></div>'+
      '<div class="growth-hint"><span class="growth-visible"></span> · 左右拖动，双指缩放</div>'+
      '<div class="growth-info">'+info+'</div>'+
      '<p class="growth-note"><a href="'+source+'" target="_blank" rel="noopener noreferrer">WHO 生长标准</a> · 0–5 岁，P 表示百分位。'+method+
      '单次测量不能判断生长是否正常。如有疑问，请咨询儿保医生。</p>';
  }
  const history = [...records].reverse().map(r =>
    '<button data-growth-edit="'+escapeHtml(r.id)+'"><time>'+escapeHtml(r.startAt.slice(0,10))+'</time><span>'+
    (r.heightCm == null ? '—' : escapeHtml(r.heightCm)+' cm')+'</span><span>'+(r.weightKg == null ? '—' : escapeHtml(r.weightKg)+' kg')+'</span>›</button>').join('');
  panel.innerHTML = heading+'<div class="growth-switch">'+choices+'</div>'+content+
    '<details><summary>测量历史 · '+records.length+' 条</summary>'+history+'</details>';
  if (last) bindGrowthWindow(panel,series,rows,unit,label,birthDate);
}
