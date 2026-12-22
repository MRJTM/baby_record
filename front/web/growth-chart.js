// Display the WHO daily rows at the child's age when measured, not age today.
// UTC date-only arithmetic avoids daylight-saving offsets between calendar days.
function growthDay(date, birth) {
  return (Date.parse(date.slice(0,10)) - Date.parse(birth)) / 86400000;
}

function growthPlot(series, rows, unit, label) {
  const last = series.at(-1);
  const maxDay = Math.max(last.day, 0);
  const minDay = Math.min(series[0].day, 0);
  const step = [7,14,30,60,90,180,365].find(n => n * 5 >= maxDay - minDay) ||
    Math.ceil((maxDay - minDay) / 5);
  const end = Math.max(minDay + 3 * step, minDay + Math.ceil((maxDay - minDay) / step) * step);
  // Downsample only the drawn paths. Comparisons always use the exact day.
  const sampleDays = new Set(series.map(item => item.day));
  const limit = Math.min(end, rows.length - 1);
  for (let day = 0; day <= limit; day += Math.max(1,Math.ceil(limit/150))) sampleDays.add(day);
  for (const day of [730,731,limit]) if (day >= 0 && day <= limit) sampleDays.add(day);
  const band = [...sampleDays].filter(d => rows[d]).sort((a,b) => a-b).map(day => ({day,ref:rows[day]}));
  const values = series.map(item => item.value).concat(band.flatMap(s => [s.ref[0],s.ref[2]]));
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
  for (let day = minDay; day <= end; day += step) {
    const age = day === 0 ? '出生' : step < 30 ? day+'天' : Math.round(day/30.4375)+'月';
    axis += '<text x="'+x(day)+'" y="193" text-anchor="middle">'+age+'</text>';
  }
  const refs = band.length ? '<polygon class="growth-band" points="'+points(band,s=>s.ref[0])+' '+points([...band].reverse(),s=>s.ref[2])+'"/>'+
    '<polyline class="growth-median" points="'+points(band,s=>s.ref[1])+'"/>' : '';
  const actual = '<polyline class="growth-line" points="'+points(series,s=>s.value)+'"/>'+
    series.map(item => '<circle class="growth-dot" cx="'+x(item.day)+'" cy="'+y(item.value)+'" r="'+(item===last?5:3.5)+'"><title>'+
      escapeHtml(item.date)+' · '+item.value+' '+unit+'</title></circle>').join('');
  return '<svg viewBox="0 0 345 205" role="img" aria-label="'+label+'变化，最近一次 '+last.value+' '+unit+'">'+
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
      '<div class="growth-plot">'+growthPlot(series,rows,unit,label)+'</div>'+
      '<div class="growth-info">'+info+'</div>'+
      '<p class="growth-note"><a href="'+source+'" target="_blank" rel="noopener noreferrer">WHO 生长标准</a> · 0–5 岁，P 表示百分位。'+method+
      '单次测量不能判断生长是否正常。如有疑问，请咨询儿保医生。</p>';
  }
  const history = [...records].reverse().map(r =>
    '<button data-growth-edit="'+escapeHtml(r.id)+'"><time>'+escapeHtml(r.startAt.slice(0,10))+'</time><span>'+
    (r.heightCm == null ? '—' : escapeHtml(r.heightCm)+' cm')+'</span><span>'+(r.weightKg == null ? '—' : escapeHtml(r.weightKg)+' kg')+'</span>›</button>').join('');
  panel.innerHTML = heading+'<div class="growth-switch">'+choices+'</div>'+content+
    '<details><summary>测量历史 · '+records.length+' 条</summary>'+history+'</details>';
}
