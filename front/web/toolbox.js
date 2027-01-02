// Shared media shelf. Only the redistributable sounds are public assets.
// Video URLs and the lesson catalogue live in the signed-in view only.
const toolbox=(()=>{
  const groups={'大运动能力':'大动作','精细运动能力':'精细动作','沟通能力':'语言沟通','问题解决能力':'认知探索','社交能力':'社交互动'};
  // Short trial timers, not clinical recommendations.
  const tips={
    lull:{minutes:3,when:'抱着哄睡，想让轻嘘声柔和一些时',why:'用模拟羊水声和心跳打底，间隔加入轻嘘声。先小声试，观察宝宝能否放松。'},
    brook:{minutes:3,when:'宝宝喜欢水声，也习惯听你轻嘘时',why:'溪流声填补轻嘘之间的空隙。若水声让宝宝更兴奋，可以换成单独的轻嘘声。'},
    dryer:{minutes:5,when:'宝宝喜欢持续的风声时',why:'用平稳的低沉风声淡化零星杂音。播放录音即可，不用打开真实的吹风机。'},
    shush:{minutes:3,when:'犯困、抱着还有点烦躁时',why:'一长一短的轻嘘声，配合轻拍，看看宝宝能否慢慢安静下来。'},
    womb:{minutes:3,when:'睡前喜欢听有节奏的声音时',why:'模拟心跳和低沉水声，给宝宝一个稳定的节奏。听着更兴奋就停。'},
    white:{minutes:5,when:'午睡时，外面偶尔有说话声',why:'均匀的沙沙声能让轻微杂音不那么突出。环境安静时可以不用。'},
    soft:{minutes:5,when:'觉得普通白噪声太尖时',why:'减弱高频，保留低沉的沙沙声。可以试试宝宝是否更喜欢这种音色。'},
    rain:{minutes:5,when:'洗完澡、准备关灯时',why:'用细雨声作为固定的睡前信号，陪宝宝从玩耍过渡到休息。'},
    sea:{minutes:5,when:'睡前想从互动慢慢安静下来时',why:'跟着浪声的起伏放慢轻拍的节奏。宝宝安静后就可以关掉。'}
  };
  const familySounds=[
    {id:'hush',title:'水声长嘘',tags:'1小时 嘘嘘声 长嘘 流水声 水泡声 自用分享',when:'宝宝习惯听你慢慢嘘气时',why:'长嘘声与轻轻的水泡声交替，适合抱着安抚时小声试听。',path:'M2 15q2 2 5 0t5 0 5 0 5 0M2 20q2 2 5 0t5 0 5 0 5 0M8 7v2m4-6v8m4-5v3'},
    {id:'pulse',title:'心跳嘘声',tags:'白噪音纯音超长版 羊水声 心跳声 嘘嘘声 10分钟',when:'想试试比长嘘更有节奏的声音时',why:'短促的心跳声里穿插轻嘘。宝宝如果越听越兴奋，就停下来。',path:'M3 12h4l3-8 4 16 3-8h4'},
    {id:'water',title:'羊水心跳',tags:'0-6个月 羊水声 心跳声 胎内 母体 白噪音',when:'宝宝对尖细的嘘声比较敏感时',why:'低沉的模拟羊水声里有规律的心跳声。用小音量试试宝宝是否喜欢。',path:'M2 8q2 2 5 0t5 0 5 0 5 0M2 13q2 2 5 0t5 0 5 0 5 0M2 18q2 2 5 0t5 0 5 0 5 0'}
  ].map(s=>({...s,family:true,minutes:3,group:'安抚声',note:'小红书原声 白噪音',credit:'小红书原声节选'}));
  const publicSounds=[
    ['lull','羊水轻嘘','安抚声','模拟羊水声、心跳和人声轻嘘','嘘嘘声 羊水声 心跳声 胎心 胎内 子宫 睡眠仪 新生儿','akoecreative、blackatomproductions','M12 21C8 17 2 14 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 6-6 9-10 13ZM6 12h3l2-3 2 6 2-3h3'],
    ['brook','溪流轻嘘','安抚声','轻嘘声与流水声','嘘嘘声 流水声 小溪 水流声 溪水声','akoecreative、steaq','M2 15q2 2 5 0t5 0 5 0 5 0M2 20q2 2 5 0t5 0 5 0 5 0M8 7v2m4-6v8m4-5v3'],
    ['shush','轻声嘘嘘','安抚声','人声轻嘘，短长交替','嘘声 妈妈 嘘嘘声 shh','akoecreative','M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2'],
    ['womb','模拟子宫声','安抚声','低沉水声与心跳','子宫内 胎内 母体 心音 心跳声','blackatomproductions','M3 12h4l3-8 4 16 3-8h4'],
    ['white','白噪声','环境噪声','均匀的沙沙声','白噪音 white noise','Wikimedia Commons','M4 7h5m3 0h8M3 12h10m3 0h5M4 17h3m3 0h10'],
    ['soft','低频白噪声','环境噪声','滤去高频，听感更柔和','白噪音 低频噪声 柔和','Wikimedia Commons','M3 9q4-5 9 0t9 0M3 16q4-5 9 0t9 0'],
    ['dryer','柔和吹风声','环境噪声','低沉的吹风机声','吹风机白噪音 吹风机声 吹风筒 风筒声 风声','Breviceps','M2 8h9a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M5 16h8a3 3 0 1 1-3 3'],
    ['rain','公园细雨','自然声','细密的雨滴落在叶间','下雨声 小雨 雨声 雨天','myLoop','M6 14a4 4 0 0 1 1-8 6 6 0 0 1 11 1 4 4 0 0 1 0 8H8M8 18l-1 2m6-2-1 2m6-2-1 2'],
    ['sea','海边轻浪','自然声','轻缓的海水拍岸声','大海 海浪声 潮汐 海水 波浪','kkenny101','M2 8q2 2 5 0t5 0 5 0 5 0M2 13q2 2 5 0t5 0 5 0 5 0M2 18q2 2 5 0t5 0 5 0 5 0']
  ].map(([id,title,group,note,tags,credit,path])=>({id,title,group,note,tags,credit,path,...tips[id]}));
  let sounds=publicSounds;
  function soundCard(s){
    return '<button data-sound="'+s.id+'"><span class="sound-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+s.path+'"/></svg></span>'+
      '<span class="sound-guide"><b>'+s.title+'<em>建议先试 '+s.minutes+' 分钟</em></b>'+
      '<span>'+(s.family?'<strong>原声节选</strong> ':'')+s.when+'</span><small>'+s.why+'</small></span><i aria-hidden="true">▶</i></button>';
  }
  const size=12;
  let mode='video',age='',group='',page=0,lessons=null,failed=false,session=0,loading=false;
  let searchTimer, coverController, loadingSound, context, current, duration=0, ticker;
  const dialog=()=>$('#tool-video');
  const escape=val=>escapeHtml(String(val??''));
  const fold=s=>s.normalize('NFKC').toLowerCase().replace(/[ ·，。、~～—–-]/g,'');
  function index(item) {
    const {title,skill,terms,min,max,action,observe,id}=item;
    const ages=Array.from({length:max-min+1},(_,i)=>[i+min+'月',i+min+'个月','零一二三四五六'[i+min]+'月']).flat();
    const keywords=[title,skill,groups[skill],...terms,action,observe,...ages,min?'4～6月':'0～3月 新生儿',
      id,'第'+(+id-(min?400:0))+'课',item.caution?'家长查阅':'互动教学',item.silent?'静音 无声':''];
    const text=keywords.join(' ');
    if (/练趴|趴趴|俯卧/.test(text)) keywords.push('抬头 趴卧');
    return {...item,group:groups[skill]||skill,search:fold(keywords.join(' '))};
  }
  function setPage(next) {
    page=next;
    $('#view-toolbox').scrollTop=0;
    render();
  }
  function closeVideo(){
    const box=dialog();
    if (box.open) box.close();
    const video=box.querySelector('video');
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    box.replaceChildren();
  }
  function playVideo(item,cardButton) {
    const body=dialog().querySelector('.lesson');
    const video=document.createElement('video');
    const status=document.createElement('div');
    status.className='play-status';
    status.setAttribute('role','status');
    status.textContent='正在加载视频…';
    video.controls=true;
    video.playsInline=true;
    video.setAttribute('aria-label',item.title+'视频');
    const poster=cardButton.querySelector('img')?.src;
    if (poster) video.poster=poster;
    body.replaceChildren(video,status);
    const live=()=>video.isConnected && dialog().open && state.view==='toolbox';
    function retry() {
      if (!live()) return;
      cardButton.prepared=null;
      const button=document.createElement('button');
      button.textContent='视频加载失败，点此重试';
      button.onclick=()=>playVideo(item,cardButton);
      body.replaceChildren(button);
    }
    video.onerror=retry;
    video.onplay=()=>pauseLessons(video);
    video.onloadeddata=()=>{if (!status.firstElementChild) status.replaceChildren();};
    function start(url) {
      if (!live()) return;
      video.src=url;
      if (document.hidden) { status.replaceChildren(); return; }
      video.play().catch(async err=>{
        if (!live() || err.name!=='NotAllowedError' || document.hidden) return;
        // A cold tap before the signed URL arrives may lose user activation.
        video.muted=true;
        try {
          await video.play();
          if (!live()) return;
          const unmute=document.createElement('button');
          unmute.textContent='已静音播放 · 打开声音';
          unmute.onclick=()=>{video.muted=false;};
          video.onvolumechange=()=>{if (!video.muted) status.replaceChildren();};
          if (!item.silent) status.replaceChildren(unmute);
        } catch { if (live()) status.textContent='请点视频上的播放键'; }
      });
    }
    // Never wait for chapter thumbnails before starting a prepared clip.
    const ready=cardButton.prepared;
    const warm=ready && Date.now()-ready.signedAt<300000;
    if (warm) start(ready.video);
    request('/lessons/'+item.id,{signal:AbortSignal.timeout?.(20000)}).then(data=>{
      if (!live()) return;
      if (!warm) start(data.video);
      body.append(lessonChapters(video,data.frames));
    }).catch(()=>{if (!warm) retry();});
  }
  function showVideo(item,cardButton){
    closeVideo();
    const box=dialog();
    const info=item.caution?'<p class="tool-warning"><b>仅供家长查阅 · 请勿跟做</b>'+escape(item.caution)+'</p>':'';
    box.innerHTML='<header><b>'+item.min+'～'+item.max+' 个月 · '+escape(item.group)+(item.silent?' · 无声课程':'')+'</b><button aria-label="关闭课程" data-dismiss>×</button></header>'+
      '<h3>'+escape(item.title)+'</h3>'+info+'<div class="lesson"></div>'+
      (item.action?'<p><b>'+(item.caution?'替代玩法':'一起试试')+'</b>'+escape(item.action)+'</p>':'')+
      (item.observe?'<p><b>观察宝宝</b>'+escape(item.observe)+'</p>':'');
    box.showModal();
    box.scrollTop=0;
    playVideo(item,cardButton);
  }
  const card=item=>'<button data-video="'+item.id+'"><span class="tool-cover"><i>▶</i>'+
    (item.silent?'<em>无声</em>':'')+'</span><b>'+escape(item.title)+'</b><small>'+item.min+'～'+item.max+' 个月 · '+escape(item.group)+'</small>'+
    (item.caution?'<small class="for-parent">家长查阅 · 请勿跟做</small>':'')+'</button>';
  async function covers(items) {
    if (!items.length) return;
    const controller=coverController=new AbortController();
    try {
      const signedAt=Date.now();
      const urls=await request('/lessons/covers?play=1&ids='+items.map(x=>x.id).join(','),{signal:controller.signal});
      if (controller.signal.aborted) return;
      for(const item of items) {
        const frame=$('[data-video="'+item.id+'"] .tool-cover');
        if (!frame || !urls[item.id]) continue;
        const img=new Image();
        img.alt='';
        img.loading='lazy';
        img.onerror=()=>img.remove();
        const media=urls[item.id];
        if (media.video) frame.parentElement.prepared={signedAt,video:media.video};
        img.src=media.cover||media;
        frame.prepend(img);
      }
    } catch { /* A missing thumbnail does not prevent opening a course. */ }
  }
  function render(auto=false) {
    coverController?.abort();
    const words=$('#tools-query').value.trim().split(/\s+/).map(fold).filter(Boolean);
    const hits=s=>words.every(w=>s.includes(w));
    const clips=(lessons||[]).filter(x=>hits(x.search));
    const tracks=sounds.filter(x=>hits(fold([x.title,x.group,x.tags,x.note,x.when,x.why,'哄睡音频 助眠 声音'].join(' '))));
    if (auto && words.length && (mode==='video'?!clips.length && tracks.length:!tracks.length && clips.length)) {
      mode=mode==='video'?'sound':'video'; group=''; age=''; page=0;
    }
    const video=mode==='video';
    if (video && current) stopAudio();
    for(const tab of $$('.tools-mode button')) {
      const isVideo=tab.dataset.mode==='video';
      tab.setAttribute('aria-pressed',String(isVideo===video));
      tab.querySelector('span').textContent=isVideo?(lessons?clips.length:''):tracks.length;
    }
    const visible=(video?clips:tracks).filter(x=>(!group || x.group===group) && (!age || x.min===Number(age)));
    const filters=video?Object.values(groups):[...new Set(sounds.map(x=>x.group))];
    const chip=(type,val,label,selected)=>'<button data-'+type+'="'+val+'" aria-pressed="'+(selected===val)+'">'+label+'</button>';
    $('#tools-filters').innerHTML=(video?'<div class="age-tabs">'+[['','全部月龄'],['0','0～3 个月'],['4','4～6 个月']].map(([v,t])=>chip('age',v,t,age)).join('')+'</div>':'')+
      '<div class="tool-types '+(video?'':'sound-types')+'">'+['',...filters].map(g=>chip('group',g,g||'全部',group)).join('')+'</div>';
    $('#tools-audio').hidden=video;
    const results=$('#tools-results');
    if (video && !lessons) {
      results.innerHTML=failed?'<button data-reload class="tool-empty">暂时没能加载课程，点此重试</button>':'<p class="tool-empty">正在加载课程…</p>';
      return;
    }
    if (!visible.length) {
      results.innerHTML='<p class="tool-empty">没有找到相关'+(video?'课程':'声音')+'<button data-clear>清除搜索和筛选</button></p>';
      return;
    }
    if (!video) {
      results.innerHTML='<div class="sound-list">'+visible.map(soundCard).join('')+'</div>'+
        '<details class="sound-sources"><summary>声音来源与使用说明</summary>'+
        '<p>所有声音均在应用内播放，已调整音量并处理循环衔接。低频白噪声由白噪声滤波得到，子宫和羊水声均为模拟音效。</p>'+
        '<ul>'+sounds.map(x=>'<li>'+x.title+' · '+x.credit+(x.family?'':x.credit==='Wikimedia Commons'?' · 公有领域':' · CC0')+'</li>').join('')+'</ul></details>';
      updateAudio();
      return;
    }
    const pages=Math.ceil(visible.length/size);
    page=Math.min(page,pages-1);
    const slice=visible.slice(page*size,page*size+size);
    results.innerHTML='<div class="tools-count"><b>'+escape(group||'全部课程')+' · '+visible.length+' 节</b><span>第 '+(page+1)+' / '+pages+' 页</span></div>'+
      '<div class="tool-grid">'+slice.map(card).join('')+'</div>'+
      (pages>1?'<div class="tool-pages"><button data-step="-1" '+(!page?'disabled':'')+'>上一页</button><select aria-label="课程页码">'+Array.from({length:pages},(_,i)=>'<option value="'+i+'" '+(i===page?'selected':'')+'>第 '+(i+1)+' 页</option>').join('')+'</select><button data-step="1" '+(page+1===pages?'disabled':'')+'>下一页</button></div>':'');
    covers(slice);
  }
  async function open(){
    if (lessons || loading) { render(); return; }
    const generation=session;
    loading=true; failed=false; render();
    try {
      const data=await request('/lessons?library=1',{signal:AbortSignal.timeout?.(20000)});
      if (session===generation) {
        lessons=(data.lessons||data).map(index);
        sounds=[...familySounds.filter(x=>data.sounds?.includes(x.id)),...publicSounds];
      }
    } catch { if (session===generation) failed=true; }
    finally {
      if (session===generation) {
        loading=false;
        if (state.view==='toolbox') render(true);
      }
    }
  }
  function updateAudio(){
    const remaining=current?.until?Math.max(0,Math.ceil((current.until-Date.now())/1000)):current?.remaining;
    const time=remaining!=null?pad(Math.floor(remaining/60))+':'+pad(remaining%60):'';
    const active=current?.until;
    const name=current?.sound.title;
    $('#sound-status').textContent=current?name+' · '+(loadingSound?'加载中…':(active?'剩余 ':'已暂停 ')+time):'定时关闭';
    $('#sound-toggle').hidden=!current || Boolean(loadingSound);
    $('#sound-toggle').textContent=active?'暂停':'继续';
    $('#sound-stop').hidden=!current;
    for(const button of $$('[data-sound]')){
      const selected=current?.sound.id===button.dataset.sound;
      button.setAttribute('aria-pressed',String(selected));
      button.querySelector('i').textContent=selected && loadingSound?'…':selected && active?'Ⅱ':'▶';
    }
  }
  function stopAudio(pause=false) {
    clearInterval(ticker);
    loadingSound?.abort();
    loadingSound=null;
    if (current) {
      const left=current.until?Math.ceil((current.until-Date.now())/1000):0;
      current.node?.stop();
      current=pause && left>0?{sound:current.sound,buffer:current.buffer,remaining:left}:null;
    }
    if (context) { context.close().catch(()=>{}); context=null; }
    updateAudio();
  }
  function schedule(){
    const item=current;
    const now=context.currentTime, end=now+item.remaining;
    item.until=Date.now()+item.remaining*1000;
    // Audio-clock stop remains in force even if a browser throttles JS timers.
    const level=item.level.gain;
    level.cancelScheduledValues(now);
    level.setValueAtTime(level.value,now);
    level.linearRampToValueAtTime(.8,now+Math.min(.6,item.remaining/4));
    level.setValueAtTime(.8,end-Math.min(2,item.remaining/3));
    level.linearRampToValueAtTime(0,end);
    item.node.stop(end);
    updateAudio();
  }
  async function playSound(sound){
    const prev=current;
    if (prev?.sound===sound && (prev.until||loadingSound)) {stopAudio(true);return;}
    stopAudio();
    const item=current=prev?.sound===sound?prev:{sound,remaining:(duration||sound.minutes)*60};
    const controller=loadingSound=new AbortController();
    const timeout=setTimeout(()=>{
      if (current===item && loadingSound===controller) { stopAudio(); toast('声音加载超时，请重试'); }
    },20000);
    updateAudio();
    try {
      const ctx=context=new AudioContext();
      const resumed=ctx.resume();
      const data=item.buffer || (async()=>{
        const res=sound.family
          ? await fetch('/api/sounds/'+sound.id,{signal:controller.signal,cache:'no-store',
              headers:{'X-Baby-Client':'1','X-Baby-Account':state.user.id}})
          : await fetch('/sound-'+sound.id+'.mp3',{signal:controller.signal});
        if (!res.ok) throw Error('load');
        return ctx.decodeAudioData(await res.arrayBuffer());
      })();
      const [,buffer]=await Promise.all([resumed,data]);
      if (current!==item || controller.signal.aborted || document.hidden) return;
      loadingSound=null;
      item.buffer=buffer;
      item.level=ctx.createGain();
      item.level.gain.value=0;
      item.node=ctx.createBufferSource();
      item.node.loop=true;
      item.node.buffer=buffer;
      item.node.connect(item.level).connect(ctx.destination);
      item.node.onended=()=>{if (current===item) stopAudio();};
      item.node.start();
      schedule();
      ticker=setInterval(()=>{
        if (Date.now()>=item.until) stopAudio();
        else updateAudio();
      },500);
    } catch {
      if (current===item && !controller.signal.aborted) {stopAudio();toast('声音加载失败，请点播放重试');}
    } finally {clearTimeout(timeout);}
  }
  function stop(){
    clearTimeout(searchTimer);
    coverController?.abort();
    closeVideo();
    stopAudio();
  }
  function reset(){
    stop();
    duration=0;
    $('#tools-audio select').value='0';
    session++;
    sounds=publicSounds;
    lessons=null; loading=false; failed=false;
    mode='video'; group=''; age=''; page=0;
    $('#tools-query').value='';
    $('#tools-results').replaceChildren();
  }
  function bind(){
    $('#tools-audio').innerHTML='<div class="sound-control"><b id="sound-status">定时关闭</b><button id="sound-toggle" hidden></button><button id="sound-stop" hidden>停止</button>'+
      '<select aria-label="定时关闭"><option value="0">按建议时长</option>'+[3,5,10,15,20].map(m=>'<option value="'+m+'">'+m+' 分钟</option>').join('')+'</select></div>'+
      '<p>先确认宝宝不饿、尿布干爽。调低音量，设备尽量远离宝宝头部。安静下来或更烦躁时就停。<br>时长仅供试用，离开工具箱或锁屏即停。</p>';
    $('#tools-audio select').onchange=e=>{
      duration=Number(e.target.value);
      if (current) {
        current.remaining=(duration||current.sound.minutes)*60;
        if (current.until) schedule();
        else updateAudio();
      }
    };
    $('#sound-stop').onclick=()=>stopAudio();
    $('#sound-toggle').onclick=()=>{if (current) playSound(current.sound);};
    $('#tools-query').addEventListener('input',()=>{
      group=''; age=''; page=0;
      clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>{ $('#view-toolbox').scrollTop=0; render(true); },180);
    });
    $('#tools-query').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)e.target.blur();});
    $('#tools-results').addEventListener('change',e=>{if(e.target.tagName==='SELECT') setPage(Number(e.target.value));});
    $('#view-toolbox').addEventListener('click',e=>{
      const button=e.target.closest('button');
      if (!button) return;
      const d=button.dataset;
      if (d.video) return showVideo(lessons.find(x=>x.id===d.video),button);
      if (d.sound) return playSound(sounds.find(x=>x.id===d.sound));
      if ('reload' in d) return open();
      if ('step' in d) return setPage(page+Number(d.step));
      if ('clear' in d) { $('#tools-query').value=''; group=''; age=''; }
      else if (d.mode) {
        if (d.mode!==mode) stopAudio();
        mode=d.mode; group=''; age='';
      } else if ('age' in d) age=d.age;
      else if ('group' in d) group=d.group;
      else return;
      clearTimeout(searchTimer);
      setPage(0);
    });
    dialog().onclick=e=>{
      if(e.target.closest('[data-dismiss]')) return closeVideo();
    };
    dialog().addEventListener('cancel',e=>{e.preventDefault();closeVideo();});
    document.addEventListener('visibilitychange',()=>{if (document.hidden && current) stopAudio();});
    window.addEventListener('pagehide',()=>{if(current)stopAudio();});
  }
  return {open,bind,stop,reset};
})();
