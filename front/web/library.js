// Private media lives in memory only. Never put an image URL in history or storage.
const library = (() => {
  let current, busy=false, generation=0;
  const cache=new Map();
  const path=(id='')=>babyPath()+'/images'+(id?'/'+id:'');
  function attach(id) {
    const image=state.images.find(i=>i.id===id && i.enabled);
    state.imageId=image?.id;
    $('#chat-attachment').classList.toggle('hidden',!image);
    $('#chat-attachment').textContent=image?'📎 '+image.title+'　×':'';
  }
  function reset(images) {
    generation++;
    cache.clear();
    current=null;
    state.images=images;
    attach(null);
    $('#library-list').replaceChildren();
    $('#image-detail').close();
    $('#library').close();
    clearDetail();
  }
  function clearDetail() {
    current=null;
    $('#image-photo').removeAttribute('src');
    $('#image-lightbox img').removeAttribute('src');
    for (const el of $$('#image-detail input, #image-detail textarea')) el.value='';
  }
  function card(img) {
    return `<button class="library-card" data-image="${img.id}">
      <img alt="" data-preview="${img.id}" width="56" height="56">
      <span><strong>${escapeHtml(img.title)}</strong><small>${dayKey(new Date(img.createdAt))} · ${img.enabled?'查看资料':'仅保存'}</small></span>›</button>`;
  }
  function cards(turnId) {
    if (!turnId || !state.images?.length) return '';
    const ids=state.turns.find(t=>t.id===turnId)?.imageIds;
    return ids?.map(id=>state.images.find(i=>i.id===id)).filter(Boolean).map(card).join('') || '';
  }
  const visible=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img=entry.target;
      visible.unobserve(img);
      const id=img.dataset.preview;
      if (!img.isConnected || !state.images.some(i=>i.id===id)) continue;
      if (!cache.has(id)) cache.set(id,request(path(id)+'/preview').then(r=>r.preview));
      cache.get(id).then(src=>{if(img.isConnected) img.src=src;}).catch(()=>cache.delete(id));
    }
  });
  function previews(container) {
    for (const img of $$('img[data-preview]',container)) visible.observe(img);
  }
  function drawList() {
    const list=$('#library-list');
    list.innerHTML=state.images.map(card).join('') ||
      '<div class="empty-library"><strong>收藏第一张图片</strong><p>接种时间表、体检单或成长照片都可以。识别后，随时问小漪「下次预约是几号？」</p></div>';
    previews(list);
  }
  function open() {
    if (state.sending || state.saving) return toast('请稍候');
    cancelVoice();
    $('#account').close();
    $('#library-owner').textContent=state.profile.name;
    $('#library .error').textContent='';
    drawList();
    $('#library').showModal();
  }
  async function convert(file) {
    if (file.size>32*1024*1024 || /svg/i.test(file.type)) throw new Error('请选择 32 MB 以内的照片');
    const img=new Image();
    const url=URL.createObjectURL(file);
    try {
      img.src=url;
      await img.decode();
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      function resize(edge,limit) {
        for (const quality of [.9,.8,.7,.58]) {
          const scale=Math.min(1,edge/Math.max(img.naturalWidth,img.naturalHeight));
          canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
          canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
          ctx.fillStyle='#fff';
          ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(img,0,0,canvas.width,canvas.height);
          const data=canvas.toDataURL('image/jpeg',quality);
          if (data.startsWith('data:image/jpeg;') && data.length<=limit) return data;
          edge=Math.floor(edge*.85);
        }
        throw new Error();
      }
      return {photo:resize(2400,2400023),preview:resize(220,40023)};
    } catch { throw new Error('无法读取图片，请换一张照片或使用截图'); }
    finally { URL.revokeObjectURL(url); }
  }
  function controls() {
    const saved=!!current.id;
    const ai=$('#image-ai').checked;
    $('#image-heading').textContent=saved?'图片资料':'保存到'+state.profile.name+'的资料库';
    $('#image-saved').classList.toggle('hidden',!saved);
    $('#image-remove').classList.toggle('hidden',!saved);
    $('#image-ask').classList.toggle('hidden',!saved || !ai);
    $('#recognize-image').classList.toggle('hidden',!ai);
    $('#recognize-image').textContent=current.transcription?'重新识别图片':'识别图片';
    $('#image-save').textContent=saved?'保存修改':ai?'保存并识别':'仅保存';
    $('#image-privacy').textContent=!ai?'图片和文字仅保存在当前宝宝的云端资料库，不用于 AI 问答。':
      (saved?'点击识别会把图片发给 DeepSeek。':'保存时会将压缩后的图片发给 DeepSeek 识别。')+'后续问答只使用相关文字和备注。';
  }
  function display(item) {
    current=item;
    $('#image-photo').src=item.photo;
    $('#image-title').value=item.title||'';
    $('#image-notes').value=item.notes||'';
    $('#image-text').value=item.transcription||'';
    $('#image-ai').checked=item.enabled??true;
    $('#image-detail .error').textContent='';
    $('#image-status').textContent='';
    controls();
    const dialog=$('#image-detail');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  function upsert(item) {
    const {id,title,enabled,createdAt}=item;
    const summary={id,title,enabled,createdAt};
    const index=state.images.findIndex(i=>i.id===id);
    if (index<0) state.images.unshift(summary);
    else state.images[index]=summary;
    if (state.imageId===id) attach(id);
    drawList();
    renderMessages();
  }
  async function run(action) {
    if (busy) return;
    busy=true;
    const error=$('#image-detail .error');
    error.textContent='';
    const fields=$$('#image-detail button,#image-detail input,#image-detail textarea');
    fields.forEach(el=>el.disabled=true);
    try { await action(); }
    catch(e) {
      error.textContent=e.message;
      error.scrollIntoView({block:'nearest'});
    } finally {
      busy=false;
      $('#image-status').textContent='';
      fields.forEach(el=>el.disabled=false);
    }
  }
  async function recognize() {
    $('#image-status').textContent='已保存，正在识别图片…';
    const data=await request(path(current.id)+'/recognize',{method:'POST',body:JSON.stringify({revision:current.revision}),signal:AbortSignal.timeout?.(48000)});
    display({...data,photo:current.photo});
    upsert(data);
    $('#image-text').scrollIntoView({block:'nearest'});
  }
  async function save(mode) {
    const meta={title:$('#image-title').value.trim(),notes:$('#image-notes').value.trim(),enabled:$('#image-ai').checked};
    $('#image-status').textContent='正在保存…';
    if (!current.id) {
      const {photo,preview,uploadId}=current;
      const {image,turn}=await write(path(),{...meta,photo,preview,id:uploadId,threadId:state.thread});
      cache.set(image.id,Promise.resolve(preview));
      display({...image,photo});
      if (!state.turns.some(t=>t.id===turn.id)) {
        state.turns.push(turn);
        state.messages.push({role:'user',content:turn.question,time:turn.time},{role:'assistant',turnId:turn.id,content:turn.reply,time:turn.time});
        renderThreads();
      }
      upsert(image);
      if (image.enabled && !image.transcription) return recognize();
    } else {
      const transcription=$('#image-text').value.trim();
      if (mode==='recognize' && transcription && !confirm('重新识别会替换当前的图片内容，继续吗？')) return;
      const patch={...meta,transcription,revision:current.revision};
      if (Object.keys(patch).some(key=>patch[key]!==current[key])) {
        const updated=await write(path(current.id),patch,'PUT');
        current={...updated,photo:current.photo};
        upsert(updated);
      }
      if (mode==='recognize') return recognize();
      if (mode==='ask') {
        switchView('agent');
        attach(current.id);
      }
    }
    $('#image-detail').close();
    $('#library').close();
    if (mode==='ask') $('#chat-input').focus();
    else toast('已保存到宝宝资料库');
  }
  async function remove() {
    if (!confirm('删除这张图片和相关资料？小漪将不再查询它，之前的聊天文字会保留。')) return;
    const {id,revision}=current;
    await write(path(id),{revision},'DELETE');
    cache.delete(id);
    state.images=state.images.filter(i=>i.id!==id);
    if (state.imageId===id) attach(null);
    drawList();
    renderMessages();
    $('#image-detail').close();
    if (!$('#library').open) toast('图片已删除');
  }
  function bind() {
    $('#attach-image').onclick=$('#open-library').onclick=open;
    $('#chat-attachment').onclick=()=>attach(null);
    $('#library-pick').onclick=()=>$('#library-file').click();
    $('#library-camera').onclick=()=>$('#library-capture').click();
    $('#library-file').onchange=$('#library-capture').onchange=async event=>{
      const file=event.target.files[0];
      event.target.value='';
      if (!file) return;
      const version=++generation;
      try {
        const item=await convert(file);
        if (version===generation && $('#library').open) display({...item,uploadId:crypto.randomUUID()});
      } catch(e) { $('#library .error').textContent=e.message; }
    };
    $('#library').onclose=()=>{ generation++; };
    $('#image-detail').oncancel=e=>{if (busy) e.preventDefault();};
    $('#image-detail').onclose=()=>{if (!$('#image-detail').open) clearDetail();};
    $('#image-zoom').onclick=()=>{
      $('#image-lightbox img').src=current.photo;
      $('#image-lightbox').showModal();
    };
    $('#image-ai').onchange=controls;
    $('#image-save').onclick=()=>run(()=>save('save'));
    $('#image-ask').onclick=()=>run(()=>save('ask'));
    $('#recognize-image').onclick=()=>run(()=>save('recognize'));
    $('#image-remove').onclick=()=>run(remove);
    document.addEventListener('click',async event=>{
      const id=event.target.closest('[data-image]')?.dataset.image;
      if (!id || state.sending || busy) return;
      cancelVoice();
      const version=++generation;
      try {
        const image=await request(path(id));
        if (version===generation && !state.sending && !$('#account').open) display(image);
      } catch(e) {
        if ($('#library').open) $('#library .error').textContent=e.message;
        else toast(e.message);
      }
    });
  }
  return {reset,bind,cards,previews,attach};
})();
