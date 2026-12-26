/* 宝宝成长记 · 账号与宝宝数据由服务端校验并存储。 */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const pad = (number) => String(number).padStart(2, '0');
const dayKey = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDate = (value) => new Date(value);
const addDays = (date, amount) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};
const escapeHtml = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const TYPE_META = {
  feeding: { icon: '🍼', name: '喂养' },
  sleep: { icon: '🌙', name: '睡眠' },
  diaper: { icon: '🧷', name: '尿布' },
  growth: { icon: '📏', name: '生长' },
  other: { icon: '📝', name: '其他' },
};
const state = {
  records: [],
  user: null, babies: [], babyId: null, profile: {}, turns: [],
  view: 'agent',
  selectedDate: dayKey(),
  filter: 'all',
  range: 7,
  metric: 'milk',
  formType: 'feeding',
  model: null,
  messages: [],
  voice: null,
};

function formatTime(value) {
  const date = parseDate(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function minutesOf(record, until = new Date()) {
  if (!record.startAt) return 0;
  const end = record.endAt ? parseDate(record.endAt) : until;
  return Math.max(0, Math.round((end - parseDate(record.startAt)) / 60000));
}

function durationText(minutes, compact = false) {
  const value = Math.max(0, Math.round(minutes));
  if (value < 60) return compact ? `${value}分` : `${value} 分钟`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  if (compact) return rest ? `${hours}时${rest}分` : `${hours}小时`;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

function babyAge() {
  const birth = new Date(`${state.profile.birthDate}T00:00:00`);
  return Math.max(1, Math.floor((new Date() - birth) / 86400000) + 1);
}

function recordsOn(date) {
  return state.records.filter((record) => record.startAt?.slice(0, 10) === date);
}

function todayRecords() {
  return recordsOn(dayKey());
}

function summaryFor(date) {
  const records = recordsOn(date);
  const feeds = records.filter((record) => record.type === 'feeding');
  const sleeps = records.filter((record) => record.type === 'sleep');
  return {
    feedCount: feeds.length,
    breastCount: feeds.filter((record) => record.feedingMethod === 'breast').length,
    bottleCount: feeds.filter((record) => record.feedingMethod === 'bottle').length,
    milk: feeds.reduce((sum, record) => sum + (Number(record.amountMl) || 0), 0),
    sleepMinutes: sleeps.reduce((sum, record) => sum + minutesOf(record), 0),
    diaperCount: records.filter((record) => record.type === 'diaper').length,
    ongoing: records.find((record) => !record.endAt) || null,
    lastFeed: [...feeds].sort((a, b) => b.startAt.localeCompare(a.startAt))[0] || null,
  };
}

function recordDisplay(record) {
  const duration = minutesOf(record);
  if (record.type === 'growth') {
    const height = record.heightCm == null ? '' : record.heightCm + ' cm';
    const weight = record.weightKg == null ? '' : record.weightKg + ' kg';
    return {
      title: height && weight ? '身高 · 体重' : height ? '身高' : '体重',
      value:height || weight, subtitle:height && weight ? weight : '实测',
      detail:record.note || (record.source === 'agent' ? '小漪记录' : '手动记录'),
    };
  }
  if (record.type === 'feeding') {
    const breast = record.feedingMethod === 'breast';
    return {
      title: breast ? '母乳亲喂' : '瓶喂',
      value: breast || !record.amountMl ? durationText(duration, true) : `${record.amountMl} ml`,
      subtitle: breast ? '亲喂' : '奶量',
      detail: `${breast ? ({ left: '左侧', right: '右侧', both: '两侧' }[record.side] || '亲喂') : `${record.amountMl || '未记'} 毫升`} · ${formatTime(record.startAt)}${record.endAt ? `–${formatTime(record.endAt)}` : ' 开始'}${record.note ? ` · ${record.note}` : ''}`,
    };
  }
  if (record.type === 'sleep') {
    return {
      title: record.endAt ? (record.note || '睡觉') : '正在睡觉',
      value: durationText(duration, true),
      subtitle: record.endAt ? '睡眠时长' : '已经睡了',
      detail: `${formatTime(record.startAt)} 入睡${record.endAt ? ` · ${formatTime(record.endAt)} 醒来` : ' · 仍在继续'}${record.source === 'agent' ? ' · 小漪记录' : record.source==='xiaoai' ? ' · 小爱音箱' : ''}`,
    };
  }
  if (record.type === 'diaper') {
    const label = { wet: '小便', dirty: '大便', mixed: '大小便' }[record.diaperKind] || '换尿布';
    return { title: label, value: '已记录', subtitle: '尿布', detail: `${formatTime(record.startAt)}${record.note ? ` · ${record.note}` : ''}` };
  }
  return { title: record.note || '其他记录', value: '已记录', subtitle: '其他', detail: formatTime(record.startAt) };
}

async function request(path, options = {}) {
  const headers = { 'Content-Type':'application/json', 'X-Baby-Client':'1' };
  if (state.user) headers['X-Baby-Account'] = state.user.id;
  let response;
  try {
    response = await fetch('/api'+path, { ...options, headers, cache:'no-store' });
  } catch {
    if (options.signal?.aborted) throw new Error('回复超时，请重试');
    throw new Error('网络连接中断，请检查网络后重试');
  }
  const data = await response.json().catch(() => { throw new Error('暂时无法连接成长记，请稍后重试'); });
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') {
      if (state.user) location.reload();
      else if (path === '/session') return { user:null };
    }
    throw new Error(data.error || '请求未完成');
  }
  return data;
}
const write = (path, body, method='POST') => request(path,{ method, body:JSON.stringify(body) });
const babyPath = () => '/babies/'+state.babyId;

function gate(page) {
  document.documentElement.classList.toggle('in-app',!page);
  $$('.gate-inner > section').forEach(section => section.classList.toggle('hidden', section.id !== page));
  $('#gate').classList.toggle('hidden', !page);
  $('.app-shell').classList.toggle('hidden', !!page);
  window.scrollTo(0,0);
}
function authMode(register) {
  state.register = register;
  const needsInvite = register && state.inviteRequired;
  $('#invite-row').classList.toggle('hidden', !needsInvite);
  $('#invite').required = !!needsInvite;
  $('#register-mode').setAttribute('aria-pressed',register);
  $('#login-mode').setAttribute('aria-pressed',!register);
  $('#auth-submit').textContent = register ? '注册并登录' : '登录';
  $('#username').placeholder = register ? '3–40 个字，支持中文' : '输入用户名';
  $('#password').autocomplete = register ? 'new-password' : 'current-password';
  $('#auth-form .error').textContent = '';
}
// Positions in the 3 × 2 illustration sheet, independent of the picker order.
const portraits = [
  {id:'girl-bow', label:'粉色蝴蝶结', position:'0% 0%'},
  {id:'girl-buns', label:'双发髻', position:'100% 0%'},
  {id:'girl-daisy', label:'小花发夹', position:'50% 100%'},
  {id:'boy-curl', label:'小卷发', position:'50% 0%'},
  {id:'boy-cap', label:'小熊帽', position:'0% 100%'},
  {id:'boy-bib', label:'橘色围兜', position:'100% 100%'},
];
const legacyAvatars = new Set(['bunny','bear','chick','cat','panda','koala']);
const defaultPortrait = sex => sex === '男' ? 'boy-curl' : 'girl-bow';
const isPhoto = value => typeof value === 'string' && value.startsWith('data:image/jpeg;base64,');
function avatarMarkup(value, name) {
  const portrait = portraits.find(item => item.id === value);
  if (portrait) return `<span class="baby-portrait" aria-hidden="true" data-portrait="${portrait.id}" style="background-position:${portrait.position}"></span>`;
  if (legacyAvatars.has(value)) return `<svg aria-hidden="true"><use href="#baby-${value}"/></svg>`;
  if (isPhoto(value)) return `<img src="${escapeHtml(value)}" alt="">`;
  return escapeHtml([...name.trim()][0] || '宝');
}
function previewAvatar(value, automatic = false) {
  state.autoAvatar = automatic;
  state.draftAvatar = value;
  const preview = $('#avatar-preview');
  preview.innerHTML = avatarMarkup(value,$('#baby-name').value);
  preview.setAttribute('aria-label',isPhoto(value) ? '调整头像照片' : '选择头像照片');
  for (const button of $$('[data-avatar]')) button.setAttribute('aria-pressed',button.dataset.avatar === value);
  $('#avatar-reset').classList.toggle('hidden',!value);
  $('#avatar-status').textContent = '';
}
function bindAvatar() {
  $('#avatar-presets').innerHTML = [['girl','女宝'],['boy','男宝']].map(([group,title]) => {
    const choices = portraits.filter(item => item.id.startsWith(group+'-')).map(({id,label}) =>
      `<button type="button" data-avatar="${id}" aria-label="${title}，${label}">${avatarMarkup(id)}<span class="picked">${icon('check')}</span></button>`).join('');
    return `<div class="portrait-row"><span>${title}</span>${choices}</div>`;
  }).join('');
  $('#gender').onchange = event => {
    if (state.autoAvatar) previewAvatar(defaultPortrait(event.target.value),true);
  };
  for (const button of $$('[data-avatar]')) button.onclick = () => previewAvatar(button.dataset.avatar);
  $('#avatar-reset').onclick = () => previewAvatar(null);
  $('#baby-name').oninput = () => { if (!state.draftAvatar) previewAvatar(null); };

  const dialog = $('#avatar-crop');
  const canvas = $('#crop-photo');
  const ctx = canvas.getContext('2d');
  const zoom = $('#crop-zoom');
  const points = new Map();
  let image, centerX, centerY;
  // Keep the crop in original image coordinates, including when the device rotates.
  function draw() {
    const side = Math.min(image.naturalWidth,image.naturalHeight) / Number(zoom.value);
    centerX = Math.min(image.naturalWidth-side/2, Math.max(side/2,centerX));
    centerY = Math.min(image.naturalHeight-side/2, Math.max(side/2,centerY));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,centerX-side/2,centerY-side/2,side,side,0,0,canvas.width,canvas.height);
  }
  function pan(dx,dy) {
    const ratio = Math.min(image.naturalWidth,image.naturalHeight) / (Number(zoom.value)*canvas.clientWidth);
    centerX -= dx*ratio;
    centerY -= dy*ratio;
    draw();
  }
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    points.set(event.pointerId,event);
  };
  canvas.onpointermove = event => {
    const previous = points.get(event.pointerId);
    if (!previous) return;
    points.set(event.pointerId,event);
    if (points.size === 2) {
      const other = [...points.values()].find(p => p.pointerId !== event.pointerId);
      const distance = p => Math.hypot(p.clientX-other.clientX,p.clientY-other.clientY);
      if (distance(previous) > 0) zoom.value = Number(zoom.value)*distance(event)/distance(previous);
    }
    pan((event.clientX-previous.clientX)/points.size,(event.clientY-previous.clientY)/points.size);
  };
  canvas.onpointercancel = canvas.onpointerup = canvas.onlostpointercapture = event => points.delete(event.pointerId);
  canvas.onkeydown = event => {
    const delta = {ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]}[event.key];
    if (delta) { event.preventDefault(); pan(...delta); }
  };
  zoom.oninput = draw;
  dialog.onclose = () => {
    points.clear();
    image = null;
    ctx.clearRect(0,0,canvas.width,canvas.height);
  };
  async function startCrop(source) {
    const status = $('#avatar-status');
    const buttons = $$('#profile-page button');
    buttons.forEach(button => button.disabled = true);
    status.textContent = '正在读取照片…';
    const file = source instanceof File;
    let url;
    try {
      if (file && (source.size > 30*1024*1024 || source.type === 'image/svg+xml')) {
        throw new Error('请选择 30 MB 以内的照片');
      }
      url = file ? URL.createObjectURL(source) : source;
      image = new Image();
      image.src = url;
      await image.decode();
      centerX = image.naturalWidth/2;
      centerY = image.naturalHeight/2;
      zoom.value = 1;
      draw();
      status.textContent = '';
      $('.error',dialog).textContent = '';
      dialog.showModal();
    } catch {
      image = null;
      status.textContent = '无法读取照片，请选择 30 MB 以内的 JPG 或 PNG 照片重试';
    } finally {
      if (file && url) URL.revokeObjectURL(url);
      buttons.forEach(button => button.disabled = false);
    }
  }
  $('#choose-photo').onclick = () => $('#avatar-album').click();
  $('#take-photo').onclick = () => $('#avatar-camera').click();
  $('#avatar-preview').onclick = () => isPhoto(state.draftAvatar) ? startCrop(state.draftAvatar) : $('#avatar-album').click();
  for (const input of $$('#avatar-album,#avatar-camera')) input.onchange = () => {
    const file = input.files[0];
    input.value = '';
    if (file) startCrop(file);
  };
  $('#crop-apply').onclick = () => {
    // Only encode cropped pixels. Never upload the source file or its metadata.
    const output = document.createElement('canvas');
    output.width = output.height = 192;
    const pixels = output.getContext('2d');
    pixels.fillStyle = '#fff';
    pixels.fillRect(0,0,192,192);
    pixels.beginPath();
    pixels.arc(96,96,96,0,Math.PI*2);
    pixels.clip();
    pixels.drawImage(canvas,0,0,192,192);
    for (const quality of [.88,.78,.66,.5,.32,.2]) {
      const photo = output.toDataURL('image/jpeg',quality);
      if (isPhoto(photo) && photo.length <= 28000) {
        previewAvatar(photo);
        dialog.close();
        return;
      }
    }
    $('.error',dialog).textContent = '照片处理失败，请换一张试试';
  };
}

function showProfile(edit = false) {
  $('#account').close();
  state.editProfile = edit;
  const profile = edit ? state.profile : {};
  $('#baby-name').value = profile.name || '';
  previewAvatar(edit ? profile.avatar ?? null : defaultPortrait(profile.sex),!edit);
  $('#birthday').value = profile.birthDate || '';
  $('#birth-time').value = profile.birthTime || '';
  $('#birthday').max = dayKey();
  $('#gender').value = profile.sex || '';
  $('#profile-title').textContent = edit ? '编辑宝宝资料' : state.babyId ? '添加宝宝' : '认识一下宝宝';
  $('#profile-subtitle').textContent = state.user.username+' · 每个宝宝的记录和对话单独保存。';
  $('#profile-submit').textContent = edit ? '保存修改' : '创建宝宝档案';
  $('#profile-back').textContent = state.babyId ? '返回' : '退出登录';
  $('#profile-form .error').textContent = '';
  $('#show-import').classList.toggle('hidden', !!state.babyId);
  gate('profile-page');
}
function showImport() {
  $('#account').close();
  $('#import-form').reset();
  $('#import-form .error').textContent = '';
  $('#import-page > p').textContent = '旧资料将作为独立的宝宝档案加入账号「'+state.user.username+'」。导入码只能用一次。';
  gate('import-page');
}

async function loadData(preferred = localStorage.getItem('baby_record_selected') || '') {
  gate('gate-loading');
  $('#retry').classList.add('hidden');
  $('#loading-info').textContent = '正在同步账号与宝宝资料';
  try {
    const data = await request('/session?baby='+encodeURIComponent(preferred));
    if (!data.user) { state.inviteRequired = data.inviteRequired; authMode(false); gate('auth'); return; }
    state.user = data.user;
    state.babies = data.babies;
    state.speakerBaby = data.speakerBaby;
    state.voiceSync = data.voiceSync;
    state.model = data.model;
    if (data.current) activateBaby(data.current);
    else showProfile();
  } catch (error) {
    $('#loading-info').textContent = error.message;
    $('#retry').classList.remove('hidden');
  }
}
function activateBaby(baby) {
  cancelVoice();
  library.reset(baby.images || []);
  Object.assign(state,{ babyId:baby.id, profile:baby.profile, turns:baby.turns, records:baby.records,
    selectedDate:dayKey(), filter:'all', revealId:null, growthMetric:null, growthWindow:null, messages:[], retryTurn:null });
  localStorage.setItem('baby_record_selected', baby.id);
  localStorage.setItem('baby_record_selected_'+state.user.id, baby.id);
  $('#voice-thread').classList.add('hidden');
  $('#chat-input').value = '';
  $('#chat-input').style.height = 'auto';
  $('#record-form').reset();
  $('#account').close();
  $('#account-name').textContent = state.user.username;
  $('#speaker-trial').classList.toggle('hidden',!state.speakerBaby || state.speakerBaby!==baby.id);
  $('#speaker-trial [role=status]').textContent='';
  $('#baby-list').innerHTML = state.babies.map(item => `<button data-baby="${item.id}" class="${item.id === baby.id ? 'active' : ''}">
    <span class="baby-icon">${avatarMarkup(item.profile.avatar,item.profile.name)}</span><span>${escapeHtml(item.profile.name)}<span class="birth-label">${escapeHtml([item.profile.birthDate,item.profile.birthTime].filter(Boolean).join(' '))} 出生</span></span><small>${item.id === baby.id ? '当前宝宝' : '切换'}</small></button>`).join('');
  for (const el of $$('.mobile-baby .baby-icon,.baby-chip .baby-icon')) el.innerHTML = avatarMarkup(baby.profile.avatar,baby.profile.name);
  $('#baby-age').textContent = $('#mobile-baby-age').textContent = '出生第 '+babyAge()+' 天';
  $('#baby-name-side').textContent = $('#mobile-baby-name').textContent = baby.profile.name;
  $('#agent-status').textContent = state.model ? 'DeepSeek' : '本地解析';
  $('#storage-dot').classList.add('online');
  gate(null);
  switchView(location.hash.slice(1) || 'agent');
  renderAll();
  selectThread(baby.turns.at(-1)?.threadId);
}

async function signout() {
  try {
    await write('/logout',{});
    accountsChannel?.postMessage('logout');
    history.replaceState(null,'',location.pathname);
    location.reload();
  } catch (err) {
    ($('#account').open ? $('#account .error') : $('#profile-form .error')).textContent = err.message;
  }
}
function bindForm(id, callback) {
  $(id).addEventListener('submit',async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = $('button:not([type=button])',form);
    if (submit.disabled) return;
    const label = submit.textContent;
    $('.error',form).textContent = '';
    submit.textContent = '请稍候…';
    $$('button',form.parentElement).forEach(button => button.disabled = true);
    try { await callback(); }
    catch (error) { $('.error',form).textContent = error.message; }
    finally {
      submit.textContent = label;
      $$('button',form.parentElement).forEach(button => button.disabled = false);
    }
  });
}
const accountsChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('baby-record-account') : null;
if (accountsChannel) accountsChannel.onmessage = () => location.reload();
function bindMiSpeaker() {
  const open=$('#open-speaker'),dialog=$('#mi'),qr=$('#mi-qr'),devices=$('#mi-devices');
  const action=$('#mi-action'),stop=$('#mi-stop'),error=$('#mi .error'),info=$('#mi-status');
  const change=$('#mi-switch'),badge=$('#mi-badge'),pair=$('#mi-pair'),title=$('#mi-pair-title');
  const sync=$('#mi-sync'),names=$('#mi-names'),expiry=$('#mi-expiry');
  const path='/local-speaker';
  let current,timer,countdown,version=0,pending,noticeTimer,bindingId;
  // Share the in-flight account lookup with the sheet, never cache its QR or result.
  function readStatus() {
    const owner=state.user.id;
    if (pending?.owner===owner) return pending.promise;
    const promise=request(path).finally(()=>{if (pending?.promise===promise) pending=null;});
    pending={owner,promise};
    return promise;
  }
  function badgeState(stage) {
    badge.dataset.state=stage;
    badge.textContent=({loading:'检查中…',idle:'未配对',active:'已配对',unknown:'待确认',failed:'未配对'})[stage]||'配对中';
  }
  function showPair(data,success=false) {
    const active=data.state==='active';
    const baby=state.babies.find(b=>b.id===(data.baby||state.babyId));
    const heading=({loading:'正在确认配对状态…',unknown:'暂时无法确认配对',active:'已配对',idle:'未配对',
      failed:'配对未完成',choose:'已登录，待选音箱',scan:'等待扫码',other:'其他窗口正在配对'})[data.state]||'配对中…';
    badgeState(data.state);
    pair.dataset.state=data.state;
    $('.mi-symbol use',pair).setAttribute('href',active?'#i-check':'#i-speaker');
    const label=success?'配对成功':heading;
    if (title.textContent!==label) title.textContent=label;
    clearTimeout(noticeTimer);
    if (success) {
      dialog.scrollTop=0;
      noticeTimer=setTimeout(()=>{title.textContent='已配对';},4000);
    }
    names.classList.toggle('hidden',!active);
    names.textContent=active?data.devices.map(d=>d.name+(d.hardware && d.hardware!==d.name?' · '+d.hardware:'')).join('\n'):'';
    const target=$('#mi-target');
    target.classList.toggle('hidden',['unknown','loading','other'].includes(data.state));
    target.textContent='记录到「'+(baby?.profile.name||'档案已变更')+'」'+
      (active && data.baby!==state.babyId?'，当前查看的是「'+state.profile.name+'」':'');
    sync.classList.toggle('hidden',!active);
    const stale=data.checked && Date.now()-data.checked>90000;
    sync.dataset.warn=String(!!(data.error||stale));
    sync.textContent=data.error?'同步重试中':stale?'同步延迟':data.checked?'连接正常':'正在连接';
    $('#mi-types').classList.toggle('hidden',!active);
    $('#mi-types').textContent=data.voiceChat?'已接入小漪 · 语音原话和回复保存在对话里':data.supportsSleep?'可记录瓶喂和睡眠':'当前仅支持瓶喂，请先说「记录」。睡眠记录尚未启用。';
    expiry.classList.toggle('hidden',!active);
    expiry.textContent=active?'授权至 '+new Date(data.until).toLocaleString('zh-CN',{hour12:false})+'。切换宝宝不会改变绑定。':'';
    change.classList.toggle('hidden',!active);
    stop.dataset.paired=String(active);
  }
  function render(data) {
    clearInterval(countdown);
    const previous=current;
    current=data;
    const active=data.state==='active',scan=data.state==='scan',choose=data.state==='choose';
    showPair(data,active && data.id===bindingId);
    if (data.state!=='loading') bindingId=null;
    $('#mi-examples').textContent=data.voiceChat?'宝宝刚才睡了一个小时\n不对，是半小时\n宝宝刚喝了 120 毫升奶\n记录一下换尿布':data.supportsSleep?'宝宝刚刚喝奶了一百毫升\n宝宝刚才睡了一小时\n宝宝睡着了 · 宝宝醒了':'记录宝宝喝奶一百二十毫升';
    $('#mi-scope').textContent=data.voiceChat?'宝宝吃睡、换尿布等相关口述及紧接着的改口会存入小漪对话，并将原话和近期相关记录发给 DeepSeek 判断。改口请在 5 分钟内说，其他对话会先在本机过滤。':data.supportsSleep?'明确的宝宝瓶喂和睡眠陈述会自动记账。':'当前仅支持以「记录」开头、带奶量的瓶喂口令。';
    error.textContent=data.error||'';
    stop.classList.toggle('hidden',!data.id);
    stop.textContent=active?'解除绑定':'取消登录';
    action.classList.toggle('hidden',!['idle','choose','active','failed','scan','retryList'].includes(data.state));
    action.textContent=({active:'查看宝宝记录',choose:data.voiceChat?'开启小漪语音记录':'开启自动同步',scan:'刷新二维码',
      failed:'重新扫码',retryList:'重新获取音箱'})[data.state]||'登录小米账号';
    if (previous?.id!==data.id) qr.removeAttribute('src');
    qr.classList.toggle('hidden',!scan || (!data.image && !qr.hasAttribute('src')));
    $('#mi-phone').classList.toggle('hidden',!scan || !matchMedia('(max-width:700px)').matches);
    if (data.image && scan && qr.getAttribute('src')!==data.image) qr.src=data.image;
    if (!scan) qr.removeAttribute('src');
    devices.replaceChildren();
    if (choose) for (const d of data.devices) {
      const label=document.createElement('label');
      const box=document.createElement('input');
      box.type='checkbox';
      box.value=d.key;
      label.append(box);
      label.append(document.createTextNode(d.name+(d.hardware===d.name?'':' · '+d.hardware)));
      devices.append(label);
    }
    if (active) {
      const clock=ms=>new Date(ms).toLocaleTimeString('zh-CN',{hour12:false});
      info.textContent=(data.checked?'上次检查 '+clock(data.checked):'正在检查音箱连接…')+
        (data.last?'\n'+data.last.at.slice(11,16)+' · '+(data.last.summary||'已记瓶喂 '+data.last.amount+' 毫升'):' · 暂无新记录');
    } else {
      info.textContent=({
        loading:'正在连接家庭 Mac…',
        idle:previous?.state==='scan'?'二维码已过期，点击下方按钮重新登录。':'请登录音箱所属的小米账号，再选择要同步的设备。先在「我的宝宝」里切换要接收记录的宝宝。',
        other:'同一账号正在其他窗口配置，请先在原窗口完成或取消。',
        starting:'正在获取登录二维码…',
        scan:'用手机米家 App 扫码并确认登录。请勿转发二维码。',
        authorizing:'已收到手机确认，正在获取音箱权限…',
        listing:'小米账号已登录，正在获取音箱列表…',
        retryList:'小米账号已登录，可直接重试获取音箱。',
        choose:data.voiceChat?'请选择音箱。开启后，宝宝相关口述和改口会保存到小漪对话，原话与近期记录将交给 DeepSeek 分析。':'已登录小米账号。请勾选允许读取对话的音箱，可多选。',
        failed:'登录没有完成。'
      })[data.state];
    }
    if (scan && data.until) {
      const prompt=info.textContent;
      const tick=()=>{
        const left=Math.ceil((data.until-Date.now())/1000);
        info.textContent=left>0?prompt+' 剩余 '+left+' 秒。':'二维码已过期，请刷新。';
        if (left<=0) {qr.classList.add('hidden');clearInterval(countdown);}
      };
      countdown=setInterval(tick,1000);
      tick();
    }
    if (scan || active || ['starting','authorizing','listing'].includes(data.state))
      timer=setTimeout(()=>refresh(),active?6000:1200);
  }
  async function refresh(operation) {
    clearTimeout(timer);
    const seq=++version;
    if (operation || current.state==='loading') action.disabled=stop.disabled=change.disabled=true;
    if (operation) {pending=null;error.textContent='';}
    try {
      const data=await (operation?operation():readStatus());
      if (seq===version && dialog.open) render(data);
    } catch(e) {
      if (seq!==version || !dialog.open) return;
      clearInterval(countdown);
      showPair({state:'unknown'});
      action.classList.add('hidden');
      stop.classList.add('hidden');
      error.textContent=e.message;
      info.textContent='未能确认最新状态，正在重试…';
      timer=setTimeout(()=>refresh(),4500);
    } finally {
      if (seq===version) action.disabled=stop.disabled=change.disabled=false;
    }
  }
  open.onclick=()=>{
    $('#account').close();
    $('#mi-owner').textContent=state.user.username;
    render({state:'loading'});
    dialog.showModal();
    dialog.scrollTop=0;
    refresh();
  };
  document.addEventListener('visibilitychange',()=>{
    if (dialog.open && !document.hidden && !action.disabled && ['scan','starting','listing','authorizing'].includes(current?.state)) refresh();
  });
  dialog.addEventListener('close',()=>{
    version++;
    pending=null;
    clearTimeout(noticeTimer);
    clearInterval(countdown);
    clearTimeout(timer);
    qr.removeAttribute('src');
    devices.replaceChildren();
    if (current?.id && current.id!==bindingId && ['scan','choose','failed','authorizing','listing','retryList'].includes(current.state) && !stop.disabled)
      write(path,{id:current.id},'DELETE').catch(()=>{});
    current=null;
  });
  change.onclick=()=>{
    if (current?.state!=='active') return;
    const {id,baby}=current;
    const target=state.babies.find(b=>b.id===baby);
    if (!target) {error.textContent='宝宝档案有变化，请刷新页面。';return;}
    if (!confirm('切换音箱需要先解除当前配对，再用米家重新扫码选择音箱。\n\n已有记录会保留，新音箱仍记录到「'+target.profile.name+'」。继续切换吗？')) return;
    info.textContent='正在解除原配对并获取新二维码…';
    refresh(async()=>{
      const result=await write(path,{id},'DELETE');
      if (result.state!=='idle') throw new Error('原配对尚未解除，请稍后再试。');
      if (!dialog.open || current?.id!==id) return result;
      render(result);
      info.textContent='原音箱已解除配对，正在获取新二维码…';
      return write(path,{baby,action:'login'});
    });
  };
  stop.onclick=()=>{
    if (current.state==='active' && !confirm('停止同步并清除本机小米登录？已保存的记录会保留。')) return;
    refresh(()=>write(path,{id:current.id},'DELETE'));
  };
  action.onclick=()=>{
    const {state:stage,id,baby}=current;
    if (stage==='retryList') return refresh(()=>write(path,{id,baby,action:'retryList'}));
    if (stage==='active') {
      dialog.close();
      location.hash='records';
      return loadData(baby);
    }
    if (stage==='choose') {
      const keys=$$('input:checked',devices).map(el=>el.value);
      if (!keys.length) {error.textContent='请至少选择一台音箱';return;}
      bindingId=id;
      info.textContent='正在配对，请稍候…';
      return refresh(()=>write(path,{id,baby,action:'bind',devices:keys,voiceChat:current.voiceChat===true}));
    }
    clearInterval(countdown);
    qr.classList.add('hidden');
    qr.removeAttribute('src');
    info.textContent='正在获取登录二维码…';
    refresh(()=>write(path,{id,baby:baby||state.babyId,action:'login'}));
  };
  return async()=>{
    const owner=state.user.id,seq=version;
    badgeState('loading');
    const stage=await readStatus().then(data=>data.state,()=>'unknown');
    if (owner===state.user?.id && version===seq && $('#account').open) badgeState(stage);
  };
}


function bindAccount() {
  const checkPairing=bindMiSpeaker();
  bindAvatar();
  $$('[data-install]').forEach(button => button.onclick = () => $('#install').showModal());
  $('#retry').onclick = () => loadData();
  $('#login-mode').onclick = () => authMode(false);
  $('#register-mode').onclick = () => authMode(true);
  $('#reveal').onclick = () => {
    const field = $('#password');
    field.type = field.type === 'password' ? 'text' : 'password';
    $('#reveal').textContent = field.type === 'text' ? '隐藏' : '显示';
  };
  bindForm('#auth-form',async () => {
    const register = state.register;
    const {user,model} = await write(register ? '/register' : '/login',{username:$('#username').value,password:$('#password').value,invite:register ? $('#invite').value.trim() : undefined});
    $('#password').value = '';
    $('#invite').value = '';
    state.user = user;
    state.model = model;
    accountsChannel?.postMessage('login');
    if (register) { state.babies=[]; showProfile(); }
    else await loadData(localStorage.getItem('baby_record_selected_'+user.id) || '');
  });
  bindForm('#profile-form',async () => {
    const editing = state.editProfile;
    const updated = await write(editing ? babyPath() : '/babies',{
      avatar: editing && state.draftAvatar === (state.profile.avatar ?? null) ? undefined : state.draftAvatar,
      name:$('#baby-name').value, birthDate:$('#birthday').value, birthTime:$('#birth-time').value, sex:$('#gender').value,
    }, editing ? 'PUT' : 'POST');
    if (editing) state.babies = state.babies.map(b => b.id === updated.id ? updated : b);
    else state.babies.push(updated);
    activateBaby({...updated,records:editing ? state.records : [],turns:editing ? state.turns : [],images:editing ? state.images : []});
  });
  bindForm('#import-form',async () => {
    const result = await write('/import',{code:$('#import-code').value.trim()});
    $('#import-code').value = '';
    await loadData(result.id);
    toast('已导入 '+result.count+' 条记录');
  });
  $('#cancel-import').onclick = () => state.babyId ? gate(null) : showProfile();
  $('#show-import').onclick = $('#import-old').onclick = showImport;
  $('#profile-back').onclick = () => state.babyId ? gate(null) : signout();
  $('#edit-baby').onclick = () => showProfile(true);
  $('#add-baby').onclick = () => showProfile(false);
  $('#signout').onclick = signout;
  for (const enabled of [true,false]) {
    $(enabled?'#speaker-on':'#speaker-off').onclick=async()=>{
      if (state.babyId!==state.speakerBaby || state.saving) return;
      if (enabled && !confirm('允许已配置的小爱音箱在接下来 1 小时给「'+state.profile.name+'」记录瓶喂？')) return;
      const status=$('#speaker-trial [role=status]');
      try {
        state.saving=true;
        status.textContent='正在同步…';
        const result=await write(babyPath()+'/xiaoai',{},enabled?'POST':'DELETE');
        status.textContent=result.enabled?'已授权至 '+formatTime(result.expiresAt)+'，刷新页面可查看新记录。':'已关闭音箱记录。';
      } catch(e) { status.textContent=e.message; }
      finally { state.saving=false; }
    };
  }
  $$('[data-close]').forEach(el => el.onclick=() => el.closest('dialog').close());
  $$('[data-account]').forEach(el => el.onclick=() => {
    if (state.sending || state.saving) return toast('正在保存，请稍候');
    cancelVoice();
    $('#account .error').textContent = '';
    $('#account').showModal();
    checkPairing();
  });
  $('#baby-list').onclick = async event => {
    const id = event.target.closest('[data-baby]')?.dataset.baby;
    if (!id) return;
    $('#account').close();
    if (id !== state.babyId) await loadData(id);
  };
  $('#show-history').onclick = () => { cancelVoice(); $('#history').showModal(); };
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-thread]');
    if (!button || state.sending) return;
    $('#history').close();
    switchView('agent');
    selectThread(button.dataset.thread);
  });
  window.addEventListener('pageshow',event => { if (event.persisted) location.reload(); });
}

async function persistRecord(record, editingId) {
  const path = babyPath()+'/records'+(editingId ? '/'+editingId : '');
  const saved = await write(path,record,editingId ? 'PUT' : 'POST');
  locateRecord(saved);
  updateRecords([saved]);
  return saved;
}
// A previous day's filter or scroll position must not hide a confirmed save.
function locateRecord(record) {
  state.selectedDate = record.startAt.slice(0,10);
  state.filter = 'all';
  state.revealId = record.id;
}
function updateRecords(records) {
  const saved = records.at(-1);
  const ids = new Set(records.map(item => item.id));
  state.growthWindow = null;
  if (saved.type === 'growth') state.growthMetric = saved.heightCm != null ? 'heightCm' : 'weightKg';
  state.records = state.records.filter(record => !ids.has(record.id)).concat(records);
  state.records.sort((a,b) => a.startAt.localeCompare(b.startAt) ||
    (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id));
  renderAll();
  renderMessages();
}
async function removeRecord(id) {
  const baby = state.babyId;
  await write(babyPath()+'/records/'+id,{},'DELETE');
  if (baby !== state.babyId) return;
  state.growthWindow = null;
  state.records = state.records.filter(record => record.id !== id);
  if (state.revealId === id) state.revealId = null;
  for (const turn of state.turns) {
    if (turn.recordId !== id && !turn.recordIds?.includes(id)) continue;
    turn.recordIds = (turn.recordIds || []).filter(key => key !== id);
    turn.recordId = turn.recordIds.at(-1) || null;
    turn.reply = turn.recordId ? '已撤销部分测量，这组还保留 **'+turn.recordIds.length+' 条**记录。' : '这条记录已删除。';
    const message = state.messages.find(m => m.turnId === turn.id);
    if (message) Object.assign(message,{recordIds:turn.recordIds,content:turn.reply});
  }
  renderAll();
  renderMessages();
}

/* ================= 视图切换 ================= */
const VIEW_COPY = {
  agent: ['小漪助手', '说一声，就记好了'],
  records: ['日常记录', '每一个吃睡瞬间，都能补记和修改'],
  analytics: ['数据分析', '从连续记录里看见宝宝的节奏'],
};

// On opening Records and on foreground, fetch just this baby's XiaoAI entries.
// Do not refresh the page or overwrite edits, chat drafts or another baby's data.
let feedTimer,feedVersion=0;
function startSpeakerUpdates() {
  clearTimeout(feedTimer);
  const version=++feedVersion;
  if (document.hidden || !['records','agent'].includes(state.view) || !state.babyId) return;
  const chat=state.view==='agent';
  if (chat && !state.voiceSync) return;
  const baby=state.babyId,account=state.user.id;
  const valid=()=>version===feedVersion && baby===state.babyId && account===state.user?.id && state.view===(chat?'agent':'records');
  const ready=()=>!state.saving && !state.sending && !$('dialog[open]') && document.documentElement.classList.contains('in-app');
  const fastUntil=Date.now()+60000;
  async function update() {
    if (!valid()) return;
    const day=chat?dayKey():state.selectedDate;
    const existing=state.records;
    try {
      if (!ready()) return;
      const {rows,turns=[]}=await request(babyPath()+'/records/speaker?day='+encodeURIComponent(day));
      if (!valid() || !ready() || existing!==state.records || day!==(chat?dayKey():state.selectedDate) || !Array.isArray(rows)) return;
      const speaker=r=>r.source==='xiaoai' && r.startAt.slice(0,10)===day;
      const before=existing.filter(speaker);
      // Going to sleep and waking up have separate receipts for one sleep.
      const latest=[...new Map([...rows,...turns].filter(row=>row.record).map(row=>[row.record.id,row.record])).values()];
      const incoming=turns.filter(turn=>!state.turns.some(t=>t.id===turn.id));
      const changed=latest.some(r=>!existing.some(old=>old.id===r.id && old.updatedAt===r.updatedAt));
      if (!incoming.length && !changed && before.length===latest.filter(speaker).length) return;
      state.records=existing.filter(r=>!speaker(r) && !latest.some(item=>item.id===r.id)).concat(latest)
        .sort((a,b)=>a.startAt.localeCompare(b.startAt));
      for (const turn of state.turns) {
        if (before.some(old=>old.id===turn.recordId) && !latest.some(r=>r.id===turn.recordId)) {
          turn.recordId=null;
          turn.recordIds=[];
        }
      }
      for (const {record,...turn} of [...rows,...turns]) {
        if (!turn.id) continue;
        const old=state.turns.find(t=>t.id===turn.id);
        if (!old) state.turns.push(turn);
        else if (turn.recordId==='recovered-'+turn.id && !old.recordId)
          Object.assign(old,turn,{recordIds:[turn.recordId],draft:null});
      }
      state.turns.sort((a,b)=>new Date(a.time)-new Date(b.time));
      if (!chat) renderRecords();
      renderHomeRail();
      renderThreads();
      const newest=incoming.at(-1);
      if (newest && state.thread!==newest.threadId) {
        const button=$('#voice-thread');
        button.classList.remove('hidden');
        button.dataset.target=newest.threadId;
        // Do not replace an existing conversation, recording, image or draft.
        if (chat && !state.turns.some(t=>t.threadId===state.thread) && !state.voice && !state.retryTurn &&
            !state.imageId && !$('#chat-input').value) selectThread(newest.threadId);
      }
      if (turns.some(t=>t.threadId===state.thread)) showThreadMessages(state.thread);
      if (!chat && changed) toast('小爱音箱记录已同步');
    } catch { /* A temporary network error must not clear the timeline. */ }
    finally { if (valid()) feedTimer=setTimeout(update,Date.now()<fastUntil?2000:chat && !state.turns.some(t=>isVoice(t.id))?20000:6000); }
  }
  update();
}
document.addEventListener('visibilitychange',startSpeakerUpdates);

function switchView(view) {
  if (view==='speaker' && state.babyId) {
    switchView('records');
    if (!$('#mi').open) $('#open-speaker').click();
    return;
  }
  if (!VIEW_COPY[view]) return;
  state.view = view;
  document.body.classList.toggle('chat-open', view === 'agent');
  if (view !== 'agent') { cancelVoice(); $('#chat-input').blur(); }
  $$('.view').forEach((element) => element.classList.toggle('active', element.id === `view-${view}`));
  $$('[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $('#view-title').textContent = VIEW_COPY[view][0];
  $('#view-subtitle').textContent = VIEW_COPY[view][1];
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  if (view === 'analytics') renderAnalytics();
  if (view === 'records') renderRecords();
  startSpeakerUpdates();
}

/* ================= Agent 对话 ================= */
function resetChat() {
  const hour = new Date().getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  state.messages = [{
    role: 'assistant',
    content: `${greeting}，我是**小漪** 👋\n按住说话，告诉我「刚才瓶喂 120 毫升」，也可以问我今天的吃睡情况。`,
    time: new Date(),
  }];
  renderMessages();
}

function readableReply(value) {
  return typeof value === 'string' && /[^\s\u200b-\u200d\u2060\ufeff]/u.test(value);
}
// Restricted Markdown for assistant text. Emit only fixed tags, never raw HTML,
// links or media from a reply. User messages always take the plain-text path.
function inlineReply(text, depth = 0) {
  if (depth >= 3) return escapeHtml(text);
  const spans = /(\*\*|==|__|`)(.+?)\1/g;
  let html = '', cursor = 0;
  for (const match of text.matchAll(spans)) {
    const [,marker,body] = match;
    const tag = marker === '==' ? 'mark' : marker === '`' ? 'code' : 'strong';
    html += escapeHtml(text.slice(cursor,match.index));
    html += `<${tag}>${tag === 'code' ? escapeHtml(body) : inlineReply(body,depth+1)}</${tag}>`;
    cursor = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(cursor));
}

function formatReply(content) {
  const lines = content.replace(/\r\n?/g,'\n').split('\n');
  const blocks = [];
  const cells = line => line.trim().replace(/^\||\|$/g,'').split('|').map(s => s.trim());
  const listItem = /^(\s*)([-*+•]|\d{1,3}[.、)])\s+(.+)$/;
  let i = 0;
  function readList(indent, numbered, depth = 0) {
    const tag = numbered ? 'ol' : 'ul';
    let html = '<'+tag+'>';
    while (i < lines.length) {
      const item = listItem.exec(lines[i]);
      if (!item || item[1].length !== indent || /^\d/.test(item[2]) !== numbered) break;
      html += '<li>'+inlineReply(item[3]);
      i++;
      // A blank line between steps should not restart numbering.
      while (i < lines.length && !lines[i].trim()) i++;
      const child = listItem.exec(lines[i] || '');
      if (child && child[1].length > indent && depth < 3) {
        html += readList(child[1].length,/^\d/.test(child[2]),depth+1);
      }
      html += '</li>';
    }
    return html+'</'+tag+'>';
  }
  while (i < lines.length) {
    const line = lines[i].trim();
    const source = line.match(/^\[来源 · ([a-z0-9.-]+)\]\((https:\/\/[^\s()]+)\)$/i);
    if (source) {
      try {
        const url = new URL(source[2]);
        if (url.hostname === source[1] && !url.username && !url.password) {
          blocks.push(`<a class="public-source" rel="noopener noreferrer" target="_blank" href="${escapeHtml(url.href)}">↗ 来源 · ${escapeHtml(url.hostname)}</a>`);
          i++; continue;
        }
      } catch {}
    }
    if (!line) { i++; continue; }
    const item = listItem.exec(lines[i]);
    if (item) {
      blocks.push(readList(item[1].length,/^\d/.test(item[2])));
      continue;
    }
    if (line.includes('|') && lines[i+1]?.includes('|')) {
      const headers = cells(line);
      const rule = cells(lines[i+1]);
      if (headers.length >= 2 && headers.length === rule.length && rule.every(s => /^:?-{2,}:?$/.test(s))) {
        i += 2;
        const head = headers.map(text => '<th scope="col">'+inlineReply(text)+'</th>').join('');
        const rows = [];
        while (lines[i]?.includes('|')) {
          const row = cells(lines[i]);
          if (row.length !== headers.length) break;
          rows.push('<tr>'+row.map(text => '<td>'+inlineReply(text)+'</td>').join('')+'</tr>');
          i++;
        }
        blocks.push(`<div class="reply-table" role="region" aria-label="回答表格" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
        continue;
      }
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) blocks.push('<h3>'+inlineReply(heading[1])+'</h3>');
    else if (line.startsWith('> ')) blocks.push('<blockquote>'+inlineReply(line.slice(2))+'</blockquote>');
    else if (/^(-{3,}|\*{3,})$/.test(line)) blocks.push('<hr>');
    else blocks.push('<p>'+inlineReply(line)+'</p>');
    i++;
  }
  return blocks.join('');
}

function growthStage(record) {
  return record.type === 'growth' && /^(出生|满月|百天|\d+(个月|周岁))$/.test(record.note) ? record.note : '';
}

function recordCard(record) {
  const milestone = growthStage(record);
  return `
      <div class="parsed-record">
        <div class="parsed-record-head">${icon('check')}已整理并保存这条记录 <time>${escapeHtml(record.startAt.slice(0,10))}</time></div>
        <div class="parsed-record-grid">
          ${record.type === 'growth' ? `
          <div><small>${milestone ? '阶段' : '测量时间'}</small><strong>${milestone || formatTime(record.startAt)}</strong></div>
          <div><small>身高</small><strong>${record.heightCm != null ? escapeHtml(record.heightCm)+' cm' : '—'}</strong></div>
          <div><small>体重</small><strong>${record.weightKg != null ? escapeHtml(record.weightKg)+' kg' : '—'}</strong></div>` : `
          <div><small>事项</small><strong>${escapeHtml(recordDisplay(record).title)}</strong></div>
          <div><small>开始</small><strong>${formatTime(record.startAt)}</strong></div>
          ${record.type === 'diaper' ? '<div><small>次数</small><strong>1 次</strong></div>' : `
          <div><small>${record.type === 'feeding' && record.amountMl ? '奶量' : '时长'}</small><strong>${record.type === 'feeding' && record.amountMl ? `${record.amountMl} ml` : durationText(minutesOf(record), true)}</strong></div>`}
          `}
        </div>
        <div class="parsed-record-actions"><button data-open-record="${escapeHtml(record.id)}">查看记录</button>${record.type === 'growth' ? '<button data-growth-view>生长曲线</button>' : ''}<button class="undo" data-undo-record="${escapeHtml(record.id)}">撤销这条</button></div>
      </div>`;
}

function renderMessages() {
  const recordsById = new Map(state.records.map(r => [r.id,r]));
  const container = $('#messages');
  container.innerHTML = `
    <div class="welcome-block">
      <span class="eyebrow">${icon('spark')}懂记录，也懂你的手忙脚乱</span>
      <h2>今天，宝宝怎么样？</h2>
      <p>喂奶时不用腾出手打字。说一句，我帮你整理成记录；坚持几天后，我们也能一起看见宝宝自己的节奏。</p>
    </div>`;
  for (const message of state.messages) {
    const wrapper = document.createElement('div');
    wrapper.className = `message ${message.role}${message.loading ? ' loading' : ''}`;
    const missing = message.role === 'assistant' && !message.loading && !readableReply(message.content);
    const records = (message.recordIds || []).map(id => recordsById.get(id)).filter(Boolean);
    const content = missing ? (records.length ? '这条记录已保存。' : '这次没有收到有效回答。') : message.content;
    const parsed = records.map(recordCard).join('');
    wrapper.innerHTML = `<span class="message-avatar" role="img" aria-label="${message.role === 'user' ? '我' : '小漪'}">${icon(message.role === 'user' ? 'user' : 'spark')}</span>
      <div class="message-body">
        <div class="message-content">${message.loading ? '<span class="typing">小漪正在回复<i></i><i></i><i></i></span>' : message.role === 'assistant' ? formatReply(content) : escapeHtml(content)}</div>
        ${missing && message.turnId && !records.length ? `<button class="ask-again" data-ask-again="${escapeHtml(message.turnId)}">重新提问</button>` : ''}
        ${parsed}
        ${library.cards(message.turnId)}
        ${message.draft && message.turnId && !records.length ? `<button class="ask-again" data-recover-turn="${escapeHtml(message.turnId)}">核对补记</button>` : ''}
        <div class="message-meta">${message.role === 'assistant' ? '小漪 · ' : message.speaker?'小爱音箱 · ':''}${message.time ? formatTime(message.time) : ''}</div>
      </div>`;
    container.appendChild(wrapper);
  }
  library.previews(container);
  requestAnimationFrame(() => {
    const last = container.lastElementChild;
    // Keep the first line of a long answer in view without scrolling the page.
    const start = last.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 14;
    container.scrollTop = last.offsetHeight > container.clientHeight - 28 ? Math.max(0,start) : container.scrollHeight;
  });
}

function pushMessage(role, content, extra = {}) {
  state.messages.push({ role, content, time: new Date(), ...extra });
  renderMessages();
}

function isVoice(id) { return /^a10a1...-....-8/.test(id); }
$('#voice-thread').onclick=()=>{
  if (state.voice || state.sending || state.imageId || $('#chat-input').value || state.retryTurn)
    return toast('请先完成当前输入，再打开音箱对话');
  selectThread($('#voice-thread').dataset.target);
};
function renderThreads() {
  const threads = new Map();
  for (const turn of state.turns) {
    const title = threads.get(turn.threadId)?.title || (isVoice(turn.id)?'小爱音箱 · ':'')+turn.question;
    threads.delete(turn.threadId);
    threads.set(turn.threadId,{title,time:turn.time});
  }
  const html = [...threads.entries()].reverse().map(([id,item]) =>
    `<button class="conversation ${id === state.thread ? 'active' : ''}" data-thread="${id}"><span>${escapeHtml(item.title)}</span><small>${dayKey(new Date(item.time))} · ${formatTime(item.time)}</small></button>`
  ).join('') || '<p class="history-empty">还没有历史对话</p>';
  $('#side-threads').innerHTML = $('#thread-list').innerHTML = html;
}
function selectThread(id) {
  if (state.sending) return toast('小漪正在回复，请稍候');
  cancelVoice();
  state.thread = id || crypto.randomUUID();
  library.attach(null);
  state.retryTurn = null;
  setChatInput('');
  showThreadMessages(id);
  renderThreads();
}
function showThreadMessages(id) {
  if ($('#voice-thread').dataset.target===id) $('#voice-thread').classList.add('hidden');
  const turns=state.turns.filter(turn=>turn.threadId===id);
  const last=new Map(turns.filter(t=>isVoice(t.id)&&t.recordId).map(t=>[t.recordId,t.id]));
  state.messages = turns.flatMap(turn => [
    {role:'user',content:turn.question,time:turn.time,speaker:isVoice(turn.id)},
    {role:'assistant',turnId:turn.id,content:turn.reply,time:turn.time,draft:turn.draft,recordIds:last.has(turn.recordId) && last.get(turn.recordId)!==turn.id ? [] : turn.recordIds || (turn.recordId ? [turn.recordId] : [])},
  ]);
  if (!state.messages.length) resetChat();
  else renderMessages();
}

async function sendMessage(raw) {
  const text = raw.trim();
  if (state.voice?.phase === 'finishing' && !state.voice.heard) return;
  if (state.voice) cancelVoice();
  if (!text || state.sending || !state.babyId) return;
  if (!navigator.onLine) return toast('当前离线，联网后再发送');
  $('#chat-input').blur();
  showVoice();
  state.sending = true;
  $('.composer-button.send').disabled = true;
  const imageId = state.imageId;
  const turn = state.retryTurn?.text === text && state.retryTurn.imageId===imageId ? state.retryTurn : { id:crypto.randomUUID(), threadId:state.thread, text, imageId };
  const input = $('#chat-input');
  setChatInput('');
  const prior = state.messages.slice();
  pushMessage('user',text);
  pushMessage('assistant','',{loading:true});
  try {
    const result = await request(babyPath()+'/agent',{
      method:'POST', body:JSON.stringify(turn), signal:AbortSignal.timeout?.(55000),
    });
    if (!readableReply(result?.reply) && !result?.record) throw new Error('没有收到有效回答，请再试一次');
    state.retryTurn = null;
    const {records:batch,record,...savedTurn} = result;
    const records = batch || (record ? [record] : []);
    savedTurn.recordIds = records.map(r => r.id);
    state.turns.push(savedTurn);
    library.attach(null);
    if (result.engine) $('#agent-status').textContent = ({web:'DeepSeek · 联网',records:'宝宝记录',growth:'生长记录',deepseek:'DeepSeek',library:'宝宝资料库',profile:'宝宝资料'})[result.engine] || '本地解析';
    state.messages.pop();
    if (records.length) {
      locateRecord(records.at(-1));
      updateRecords(records);
    }
    pushMessage('assistant',result.reply,{turnId:result.id,recordIds:savedTurn.recordIds,draft:result.draft});
    renderThreads();
  } catch (error) {
    state.retryTurn = turn;
    state.messages = prior;
    renderMessages();
    if (!input.value) setChatInput(text);
    toast(error.message);
  } finally { state.sending = false; $('.composer-button.send').disabled = false; }
}

/* ================= 首页右侧状态 ================= */
function renderHomeRail() {
  const summary = summaryFor(dayKey());
  const ongoing = summary.ongoing;
  const lastFeed = summary.lastFeed;
  if (ongoing) {
    const display = recordDisplay(ongoing);
    $('#now-card').innerHTML = `<span class="now-label">${icon(ongoing.type === 'sleep' ? 'moon' : 'sprout')}此刻的${escapeHtml(state.profile.name)}</span><h2>${durationText(minutesOf(ongoing), true)}<small>${ongoing.type === 'sleep' ? '已经睡了' : '进行中'}</small></h2><p>${formatTime(ongoing.startAt)} 开始 · ${escapeHtml(display.title)}</p><div class="now-bottom"><span>不用一直盯着时间</span><strong>我帮你记着</strong></div>`;
  } else if (lastFeed) {
    const elapsed = Math.max(0, Math.round((Date.now() - parseDate(lastFeed.startAt)) / 60000));
    $('#now-card').innerHTML = `<span class="now-label">${icon('sprout')}此刻的${escapeHtml(state.profile.name)}</span><h2>${durationText(elapsed, true)}<small>距上次吃奶</small></h2><p>上次 ${formatTime(lastFeed.startAt)} · ${escapeHtml(recordDisplay(lastFeed).title)}</p><div class="now-bottom"><span>下一次吃了什么</span><strong>直接告诉小漪</strong></div>`;
  } else {
    $('#now-card').innerHTML = `<span class="now-label">${icon('sprout')}此刻的${escapeHtml(state.profile.name)}</span><h2>开始记录<small>从今天第一口奶开始</small></h2><p>还没有今天的事件</p><div class="now-bottom"><span>说一句就好</span><strong>小漪帮你整理</strong></div>`;
  }

  if (ongoing?.type === 'sleep') {
    const minutes = minutesOf(ongoing);
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>${minutes >= 90 ? '这次小睡有点长' : '小睡正在进行'}</strong><p>${minutes >= 90 ? `已经睡了 ${durationText(minutes)}。可以结合平时的作息和儿保建议，留意下一次喂养安排。` : `已经睡了 ${durationText(minutes)}。醒来后直接说「宝宝醒了」，就能补上结束时间。`}</p>`;
  } else if (lastFeed) {
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>上次喂养已记下</strong><p>${formatTime(lastFeed.startAt)} ${escapeHtml(recordDisplay(lastFeed).title)}。下次留意宝宝自己的饥饿信号，不需要只按钟点喂。</p>`;
  } else {
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>从第一条记录开始</strong><p>试着说「刚才瓶喂 120 毫升」，小漪会自动整理时间和奶量。</p>`;
  }

  const recent = [...todayRecords()].sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(0, 4).reverse();
  $('#rhythm-count').textContent = `${todayRecords().length} 条记录`;
  $('#rhythm-list').innerHTML = recent.length ? recent.map((record) => {
    const display = recordDisplay(record);
    return `<div class="rhythm-item"><span class="rhythm-time">${formatTime(record.startAt)}</span><span class="rhythm-icon">${TYPE_META[record.type]?.icon || '📝'}</span><div class="rhythm-copy"><strong>${escapeHtml(display.title)}</strong><small>${escapeHtml(display.value)}${record.note && record.type !== 'sleep' ? ` · ${escapeHtml(record.note)}` : ''}</small></div></div>`;
  }).join('') : '<div class="rhythm-copy"><small>今天还没有记录</small></div>';
}

/* ================= 记录页 ================= */
function renderRecordSummary() {
  const summary = summaryFor(state.selectedDate);
  $('#record-summary-strip').innerHTML = `
    <div class="strip-item"><span>喂养</span><strong>${summary.feedCount}<small>次</small></strong></div>
    <div class="strip-item"><span>瓶喂奶量</span><strong>${summary.milk}<small>ml</small></strong></div>
    <div class="strip-item"><span>睡眠</span><strong>${durationText(summary.sleepMinutes,true)}</strong></div>
    <div class="strip-item"><span>尿布</span><strong>${summary.diaperCount}<small>次</small></strong></div>`;
}

function renderRecords() {
  const date = new Date(`${state.selectedDate}T12:00:00`);
  const isToday = state.selectedDate === dayKey();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  $('#record-date-title').textContent = isToday ? '今天' : `${date.getMonth() + 1}月${date.getDate()}日`;
  $('#record-date-full').textContent = `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${weekdays[date.getDay()]}`;
  $('#back-today').classList.toggle('hidden', isToday);
  renderRecordSummary();
  $$('#record-filters button').forEach((button) => button.classList.toggle('active', button.dataset.filter === state.filter));

  const records = recordsOn(state.selectedDate)
    .filter((record) => state.filter === 'all' || record.type === state.filter)
    .sort((a, b) => b.startAt.localeCompare(a.startAt));
  const container = $('#records-timeline');
  if (!records.length) {
    container.innerHTML = state.filter !== 'all' && recordsOn(state.selectedDate).length
      ? '<div class="timeline-day-empty"><h3>这一天没有这类记录</h3><button class="button primary" data-action="show-all">查看当天全部记录</button></div>'
      : `<div class="timeline-day-empty"><div class="empty-icon">🌱</div><h3>这一天还没有记录</h3><p>手动补一条，或者回到首页告诉小漪。</p><button class="button primary" data-action="add-record">${icon('plus')}新增记录</button></div>`;
    return;
  }
  container.innerHTML = records.map((record) => {
    const display = recordDisplay(record);
    return `<div class="record-row ${record.type}">
      <div class="record-time"><strong>${growthStage(record) || formatTime(record.startAt)}</strong><small>${record.type === 'growth' ? '测量' : record.endAt ? formatTime(record.endAt) : '进行中'}</small></div>
      <div class="record-line"><span class="record-dot"></span></div>
      <button class="record-card" data-edit-record="${escapeHtml(record.id)}">
        <span class="record-type-icon">${TYPE_META[record.type]?.icon || '📝'}</span>
        <span class="record-main"><h3>${escapeHtml(display.title)}</h3><p>${escapeHtml(display.detail)}</p></span>
        <span class="record-value"><strong>${escapeHtml(display.value)}</strong><small>${escapeHtml(display.subtitle)}</small></span>
        <span class="record-edit">${icon('edit')}</span>
      </button>
    </div>`;
  }).join('');
  if (state.view === 'records' && state.revealId) {
    const target = $$('[data-edit-record]',container).find(el => el.dataset.editRecord === state.revealId);
    state.revealId = null;
    if (!target) return;
    $('#record-filters').scrollLeft = 0;
    const view = $('#view-records');
    view.scrollTop = 0;
    if (target.getBoundingClientRect().bottom > view.getBoundingClientRect().bottom) {
      view.scrollTop = target.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 2;
    }
    target.classList.add('located');
  }
}

function setSegmented(selector, value) {
  $$(selector + ' button').forEach((button) => button.classList.toggle('active', button.dataset.value === value || button.dataset.type === value));
}

function segmentedValue(selector) {
  return $(selector + ' button.active')?.dataset.value || null;
}

function updateRecordForm() {
  const type = state.formType;
  $('#feeding-fields').classList.toggle('hidden', type !== 'feeding');
  $('#diaper-fields').classList.toggle('hidden', type !== 'diaper');
  const growth = type === 'growth';
  $('#growth-fields').classList.toggle('hidden', !growth);
  $('#field-height').disabled = $('#field-weight').disabled = !growth;
  $('#field-amount').disabled = type !== 'feeding';
  $('#growth-error').textContent = '';
  $('#field-date').min = growth ? state.profile.birthDate : '';
  $('#field-date').max = growth ? dayKey() : '';
  $('#start-label').textContent = growth ? '测量时间' : '开始时间';
  $('#end-field').classList.toggle('hidden', type === 'diaper' || growth);
  const method = segmentedValue('#feeding-method');
  $('#amount-field').classList.toggle('hidden', method !== 'bottle');
  $('#side-field').classList.toggle('hidden', method !== 'breast');
  setSegmented('#record-type-picker', type);
}

function openRecordDialog(id = null, turn = null, initialType = 'feeding') {
  const dialog = $('#record-dialog');
  const record = id ? state.records.find((item) => item.id === id) : turn?.draft;
  $('#record-form').dataset.recoveryId = turn?.id || '';
  const hint = $('#recovery-hint');
  hint.classList.toggle('hidden', !turn);
  hint.textContent = turn ? `原话「${turn.question}」\n请核对预填的日期、时间和内容，确认没有重复后再保存。` : '';
  const now = new Date();
  state.formType = record?.type || initialType;
  $('#record-id').value = record?.id || '';
  $('#dialog-title').textContent = turn ? '核对补记' : id ? '编辑记录' : '新增记录';
  $('#delete-record').classList.toggle('hidden', !id);
  $('#delete-record').dataset.confirm = '';
  $('#delete-record span').textContent = '删除';
  const start = record ? parseDate(record.startAt) : now;
  const end = record?.endAt ? parseDate(record.endAt) : null;
  $('#field-date').value = record ? record.startAt.slice(0, 10) : state.view === 'analytics' ? dayKey() : state.selectedDate;
  $('#field-height').value = record?.heightCm ?? '';
  $('#field-weight').value = record?.weightKg ?? '';
  $('#field-start').value = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  $('#field-end').value = end ? `${pad(end.getHours())}:${pad(end.getMinutes())}` : '';
  $('#field-amount').value = record?.amountMl ?? '';
  $('#field-side').value = record?.side || 'both';
  $('#field-note').value = record?.note || '';
  setSegmented('#feeding-method', record?.feedingMethod || 'breast');
  setSegmented('#diaper-kind', record?.type==='diaper' ? record.diaperKind || '' : 'wet');
  updateRecordForm();
  dialog.showModal();
}

async function submitRecord(event) {
  event.preventDefault();
  const id = $('#record-id').value;
  const date = $('#field-date').value;
  const start = $('#field-start').value;
  const end = $('#field-end').value;
  const type = state.formType;
  const existing = id ? state.records.find((record) => record.id === id) : null;
  const record = {
    ...existing,
    type,
    startAt: `${date}T${start}:00`,
    endAt: type !== 'diaper' && end ? `${date}T${end}:00` : type === 'diaper' ? `${date}T${start}:00` : null,
    feedingMethod: type === 'feeding' ? segmentedValue('#feeding-method') : null,
    amountMl: type === 'feeding' && segmentedValue('#feeding-method') === 'bottle' && $('#field-amount').value !== '' ? Number($('#field-amount').value) : null,
    side: type === 'feeding' && segmentedValue('#feeding-method') === 'breast' ? $('#field-side').value : null,
    diaperKind: type === 'diaper' ? segmentedValue('#diaper-kind') : null,
    note: $('#field-note').value.trim(),
    source: existing?.source || 'manual',
  };
  if (type === 'growth') {
    record.endAt = record.startAt;
    record.heightCm = $('#field-height').value === '' ? null : $('#field-height').valueAsNumber;
    record.weightKg = $('#field-weight').value === '' ? null : $('#field-weight').valueAsNumber;
    if (record.heightCm == null && record.weightKg == null) {
      $('#growth-error').textContent = '请填写身高或体重，至少一项';
      return;
    }
  }
  if (record.endAt && parseDate(record.endAt) < parseDate(record.startAt)) {
    record.endAt = `${dayKey(addDays(new Date(`${date}T12:00:00`), 1))}T${end}:00`;
  }
  if (state.saving) return;
  state.saving = true;
  const submit = $('#record-form button[type="submit"]');
  submit.disabled = true;
  try {
    const turnId = $('#record-form').dataset.recoveryId;
    if (!id && turnId) record.recoverTurn = turnId;
    const saved = await persistRecord(record, id || null);
    if (record.recoverTurn) {
      const turn = state.turns.find(t => t.id === turnId);
      const message = state.messages.find(m => m.turnId === turnId);
      const reply = '已核对并补记。';
      if (turn) Object.assign(turn,{recordId:saved.id,recordIds:[saved.id],reply,draft:null});
      if (message) Object.assign(message,{recordIds:[saved.id],content:reply,draft:null});
      renderMessages();
    }
    $('#record-dialog').close();
    toast(id ? '记录已更新' : '已记下这一刻');
  } catch (error) {
    if (type === 'growth') $('#growth-error').textContent = error.message;
    else toast(error.message);
  } finally { state.saving=false; submit.disabled=false; }
}

/* ================= 数据分析 ================= */
function analyticsDays() {
  const today = new Date();
  return Array.from({ length: state.range }, (_, index) => addDays(today, index - state.range + 1));
}

function aggregateFor(date) {
  const key = dayKey(date);
  const summary = summaryFor(key);
  const sleeps = recordsOn(key).filter((record) => record.type === 'sleep');
  const nightMinutes = sleeps.filter((record) => {
    const hour = parseDate(record.startAt).getHours();
    return hour >= 19 || hour < 6;
  }).reduce((sum, record) => sum + minutesOf(record), 0);
  return { date, key, ...summary, nightMinutes, napMinutes: Math.max(0, summary.sleepMinutes - nightMinutes) };
}

function renderAnalytics() {
  renderGrowth();
  const days = analyticsDays();
  const data = days.map(aggregateFor);
  const totalMilk = data.reduce((sum, day) => sum + day.milk, 0);
  const totalFeeds = data.reduce((sum, day) => sum + day.feedCount, 0);
  const totalSleep = data.reduce((sum, day) => sum + day.sleepMinutes, 0);
  const allSleeps = state.records.filter((record) => record.type === 'sleep' && days.some((day) => dayKey(day) === record.startAt.slice(0, 10)));
  const longest = allSleeps.length ? Math.max(...allSleeps.map((record) => minutesOf(record))) : 0;
  $('#metrics-grid').innerHTML = `
    <div class="metric-card"><div class="metric-label"><span>日均瓶喂奶量</span><span>🍼</span></div><strong>${Math.round(totalMilk / state.range)}<small>ml / 天</small></strong><p>${state.range} 天共记录 ${totalMilk} ml</p></div>
    <div class="metric-card amber"><div class="metric-label"><span>日均喂养次数</span><span>🥄</span></div><strong>${(totalFeeds / state.range).toFixed(1)}<small>次 / 天</small></strong><p>亲喂与瓶喂都计入</p></div>
    <div class="metric-card sleep"><div class="metric-label"><span>日均睡眠</span><span>🌙</span></div><strong>${(totalSleep / state.range / 60).toFixed(1)}<small>小时 / 天</small></strong><p>包含夜间长睡和白天小睡</p></div>
    <div class="metric-card green"><div class="metric-label"><span>最长一次睡眠</span><span>✨</span></div><strong>${(longest / 60).toFixed(1)}<small>小时</small></strong><p>当前统计范围内的单次记录</p></div>`;
  renderTrend(data);
  renderComposition(data, totalFeeds);
  renderSleepDistribution(data.slice(-7));
}

function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / power * 2) / 2 * power;
}

function renderTrend(data) {
  const config = {
    milk: { caption: '瓶喂奶量，不含无法量化的母乳亲喂', unit: 'ml', color: '#F2557C', value: (day) => day.milk },
    feeds: { caption: '母乳亲喂与瓶喂的每日总次数', unit: '次', color: '#E89A55', value: (day) => day.feedCount },
    sleep: { caption: '夜间长睡与白天小睡的每日总时长', unit: '小时', color: '#7569D8', value: (day) => Number((day.sleepMinutes / 60).toFixed(1)) },
  }[state.metric];
  $('#trend-caption').textContent = config.caption;
  $$('#metric-switch button').forEach((button) => button.classList.toggle('active', button.dataset.metric === state.metric));
  $$('#range-switch button').forEach((button) => button.classList.toggle('active', Number(button.dataset.range) === state.range));
  const values = data.map(config.value);
  const max = niceMax(Math.max(...values));
  const chartWidth = matchMedia('(max-width: 700px)').matches ? Math.max(318,$('#trend-chart').clientWidth) : 760;
  const left = 42, right = chartWidth - 22, top = 18, bottom = 208;
  const width = right - left, height = bottom - top;
  const x = (index) => left + (data.length === 1 ? width / 2 : index * width / (data.length - 1));
  const y = (value) => top + (max - value) / max * height;
  const points = values.map((value, index) => [x(index), y(value)]);
  const line = points.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const area = `${line} L${points.at(-1)[0]},${bottom} L${points[0][0]},${bottom} Z`;
  const grid = Array.from({ length: 5 }, (_, index) => {
    const gy = top + index * height / 4;
    const label = max - index * max / 4;
    return `<line class="chart-grid" x1="${left}" y1="${gy}" x2="${right}" y2="${gy}"/><text class="chart-axis-label" x="${left - 9}" y="${gy + 3}" text-anchor="end">${label >= 10 ? Math.round(label) : label.toFixed(1)}</text>`;
  }).join('');
  const labelStep = data.length > 20 ? 5 : data.length > 7 ? 2 : 1;
  const xLabels = data.map((day, index) => {
    if (index !== data.length - 1 && (index % labelStep !== 0 || data.length - 1 - index < labelStep * .7)) return '';
    return `<text class="chart-axis-label" x="${x(index)}" y="235" text-anchor="middle">${day.date.getMonth() + 1}/${day.date.getDate()}</text>`;
  }).join('');
  const circles = points.map(([px, py], index) => `<circle class="chart-point" cx="${px}" cy="${py}" r="3.5" style="stroke:${config.color}"><title>${data[index].date.getMonth() + 1}月${data[index].date.getDate()}日：${values[index]} ${config.unit}</title></circle>`).join('');
  $('#trend-chart').innerHTML = `<svg viewBox="0 0 ${chartWidth} 250" role="img" aria-label="${config.caption}"><defs><linearGradient id="chart-gradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${config.color}" stop-opacity=".2"/><stop offset="100%" stop-color="${config.color}" stop-opacity=".01"/></linearGradient></defs>${grid}${xLabels}<path class="chart-area" d="${area}"/><path class="chart-line" d="${line}" style="stroke:${config.color}"/>${circles}</svg>`;
  const total = values.reduce((sum, value) => sum + value, 0);
  const average = total / values.length;
  $('#chart-legend').innerHTML = `<span>日均 <strong>${average.toFixed(1)} ${config.unit}</strong></span><span>最高 <strong>${Math.max(...values)} ${config.unit}</strong> · ${data[values.indexOf(Math.max(...values))].date.getMonth() + 1}月${data[values.indexOf(Math.max(...values))].date.getDate()}日</span>`;
}

function renderComposition(data, totalFeeds) {
  const breast = data.reduce((sum, day) => sum + day.breastCount, 0);
  const bottle = data.reduce((sum, day) => sum + day.bottleCount, 0);
  const milk = data.reduce((sum, day) => sum + day.milk, 0);
  const breastPercent = totalFeeds ? breast / totalFeeds * 100 : 0;
  $('#feeding-composition').innerHTML = `
    <div class="composition-total"><strong>${totalFeeds}</strong><span>次喂养 · 近 ${state.range} 天</span></div>
    <div class="composition-bar"><span class="breast" style="width:${breastPercent}%"></span><span class="bottle" style="width:${100 - breastPercent}%"></span></div>
    <div class="composition-legend"><div class="breast"><span><i></i>母乳亲喂</span><strong>${breast} 次 · ${Math.round(breastPercent)}%</strong></div><div class="bottle"><span><i></i>瓶喂</span><strong>${bottle} 次 · ${milk} ml</strong></div></div>`;
}

function renderSleepDistribution(data) {
  const max = Math.max(1, ...data.map((day) => day.sleepMinutes));
  const week = ['日', '一', '二', '三', '四', '五', '六'];
  $('#sleep-distribution').innerHTML = `<div class="sleep-bars">${data.map((day) => {
    const nightHeight = day.nightMinutes / max * 100;
    const napHeight = day.napMinutes / max * 100;
    return `<div class="sleep-bar-item"><span class="sleep-bar-value">${(day.sleepMinutes / 60).toFixed(1)}h</span><div class="sleep-bar-track" title="${day.key}：夜间 ${(day.nightMinutes / 60).toFixed(1)} 小时，白天 ${(day.napMinutes / 60).toFixed(1)} 小时"><span class="sleep-bar-night" style="height:${nightHeight}%"></span><span class="sleep-bar-nap" style="height:${napHeight}%"></span></div><small>${dayKey() === day.key ? '今天' : `周${week[day.date.getDay()]}`}</small></div>`;
  }).join('')}</div><div class="sleep-legend"><span><i></i>夜间长睡</span><span><i></i>白天小睡</span></div>`;
}

function renderAll() {
  renderHomeRail();
  renderRecords();
  renderAnalytics();
}

/* ================= 语音、提示与事件绑定 ================= */
function toast(message) {
  const element = document.createElement('div');
  element.className = 'toast';
  element.innerHTML = `${icon('check')}<span>${escapeHtml(message)}</span>`;
  $('#toast-region').appendChild(element);
  setTimeout(() => element.remove(), 2800);
}

function resizeChatInput(input) {
  input.style.height = 'auto';
  if (input.value) input.style.height = Math.min(input.scrollHeight,110)+'px';
}

function setChatInput(text) {
  const input = $('#chat-input');
  input.value = text.slice(0,input.maxLength);
  resizeChatInput(input);
  input.scrollTop = input.scrollHeight;
}

function showVoice(message = '') {
  const button = $('#voice-button');
  const phase = state.voice?.phase;
  const pressed = phase === 'starting' || phase === 'listening';
  button.dataset.phase = phase || 'idle';
  button.classList.toggle('listening',phase === 'listening');
  button.setAttribute('aria-pressed',String(pressed));
  $('span',button).textContent = phase === 'starting' ? '启动中…' : phase === 'listening' ? '松开结束' : '按住说话';
  $('#voice-status').textContent = message;
  $('#voice-panel').classList.toggle('hidden',!message);
}

function abortRecognition(recognition) {
  try { recognition.abort(); }
  catch { try { recognition.stop(); } catch {} }
}

function detachPress(voice) {
  const button = $('#voice-button');
  const id = voice.pointerId;
  voice.pointerId = undefined;
  if (id != null && button.hasPointerCapture(id)) button.releasePointerCapture(id);
}

function cancelVoice(message = '', retainedAudio = null) {
  const voice = state.voice;
  state.voice = null; // Invalidate callbacks before abort(), which can fire end synchronously.
  if (voice) {
    clearTimeout(voice.hint);
    clearTimeout(voice.timer);
    if (!voice.ended && voice.recognition !== retainedAudio) abortRecognition(voice.recognition);
    detachPress(voice);
  }
  showVoice(message);
}

// Only this press may finish its transcript. A new press, edit or interruption
// invalidates it immediately, even if a browser callback is already queued.
function waitForTranscript(voice) {
  clearTimeout(voice.hint);
  clearTimeout(voice.timer);
  voice.phase = 'finishing';
  detachPress(voice);
  const loading = voice.recognition.loading;
  showVoice(voice.heard ? '' : loading ? '已停止收音，正在加载中文语音包…' : '正在转成文字…');
  // Allow a longer decode only when capture has explicitly ended.
  const timeout = voice.ended ? 250 : loading && voice.audioEnded ? 90000 :
    voice.audioEnded ? (voice.recognition.recording ? 12000 : 4000) : 1500;
  voice.timer = setTimeout(() => {
    if (state.voice === voice) cancelVoice(voice.heard ? '' : '没有识别到文字，请按住，等提示后再说');
  },timeout);
}

function releaseVoice() {
  const voice = state.voice;
  if (!voice || voice.phase === 'finishing') return;
  if (voice.phase === 'starting' && !voice.started) return cancelVoice('请按住，看到「松开结束」再开始说话');
  waitForTranscript(voice);
  // stop() stops listening but can still deliver the first (or final) result.
  // Set the phase first because some implementations fire events synchronously.
  try { voice.recognition.stop(); }
  catch { if (state.voice === voice) cancelVoice(voice.heard ? '' : '语音已中断，请重新按住说话'); }
}

function appendSpeech(draft, words) {
  const separator = draft && !/[，。！？、,.!?]$/.test(draft) ? '，' : '';
  return draft + separator + words;
}

function startVoice(pointerId, bounds) {
  const previousId = state.voice?.recognition.pendingId;
  const retainedAudio = state.voice?.recognition.pendingAudio;
  const previousDraft = state.voice?.initial;
  if (state.voice?.phase === 'finishing') cancelVoice('',retainedAudio);
  if (state.voice || state.view !== 'agent' || document.hidden) return;
  const Recognition = window.voiceEngine ? window.voiceEngine() : window.SpeechRecognition || window.webkitSpeechRecognition;
  const input = $('#chat-input');
  input.blur();
  if (!Recognition) return showVoice('此浏览器暂不支持网页语音识别');
  const initial = input.value.trimEnd();
  if (initial.length >= input.maxLength) return toast('输入已满，请先发送或删减文字');
  try {
    const recognition = new Recognition();
    const voice = {recognition, pointerId, bounds, initial, phase:'starting', heard:false};
    state.voice = voice;
    if (previousId) {
      recognition.previousId = previousId;
      recognition.previousAudio = retainedAudio;
      recognition.completePrevious = text => {
        if (state.voice !== voice || voice.heard || input.value.trimEnd() !== initial) return;
        voice.initial = appendSpeech(previousDraft,text);
        setChatInput(voice.initial);
      };
    }
    showVoice();
    voice.hint = setTimeout(() => {
      if (state.voice === voice && voice.phase === 'starting') {
        showVoice('正在等待麦克风，如有权限提示请点「允许」');
      }
    },500);
    recognition.lang = 'zh-CN';
    recognition.interimResults = true;
    recognition.continuous = true;
    const listeningHint = () => {
      if (recognition.recording) return '可以说话了，松手后转成文字';
      return recognition.loading ? '可以说话了，正在加载本机中文语音包…' : '可以说话了，松开结束';
    };
    recognition.onmodelready = () => {
      if (state.voice !== voice) return;
      if (voice.phase === 'listening') showVoice(listeningHint());
      if (voice.phase === 'finishing') waitForTranscript(voice);
    };
    const ready = () => {
      // Permission can be granted after the press has ended. Stop that old session too.
      if (state.voice !== voice) return abortRecognition(recognition);
      if (voice.phase !== 'starting') return;
      clearTimeout(voice.hint);
      clearTimeout(voice.timer);
      voice.phase = 'listening';
      showVoice(listeningHint());
      voice.timer = setTimeout(() => {
        if (state.voice === voice) cancelVoice('本次语音已结束，已识别的文字会保留');
      },45000);
    };
    recognition.onstart = () => {
      if (state.voice !== voice) return abortRecognition(recognition);
      voice.started = true;
      // The recognition service can start before audio capture. Prefer the
      // audio event, with a fallback for engines that only report start.
      if (voice.phase === 'starting') {
        clearTimeout(voice.timer);
        voice.timer = setTimeout(ready,400);
      }
    };
    recognition.onaudiostart = () => {
      if (state.voice === voice && voice.phase === 'finishing') return cancelVoice('话筒刚刚启动，请重新按住说话');
      ready();
    };
    recognition.onsoundstart = recognition.onspeechstart = ready;
    recognition.onaudioend = () => {
      if (state.voice !== voice || voice.audioEnded || voice.ended) return;
      voice.audioEnded = true;
      waitForTranscript(voice);
    };
    recognition.onresult = event => {
      if (state.voice !== voice) return;
      ready();
      const results = Array.from(event.results);
      const transcript = results.map(r => r[0]?.transcript || '').join('').trim();
      if (!transcript) return;
      voice.heard = true;
      voice.final = results.every(r => r.isFinal);
      const text = appendSpeech(voice.initial,transcript);
      setChatInput(text);
      if (text.length > input.maxLength) return cancelVoice('已达到字数上限，请检查文字后发送');
      if (voice.ended && voice.final) cancelVoice();
      else if (voice.phase === 'finishing') showVoice();
    };
    recognition.onerror = event => {
      if (state.voice !== voice) return;
      if (voice.heard && voice.phase === 'finishing') return cancelVoice();
      const errors = {
        'model':'语音包加载失败，请重试或在宝宝头像里切换浏览器识别',
        'not-allowed':'无法使用话筒，请检查麦克风和语音识别权限',
        'service-not-allowed':'浏览器未启用语音识别',
        'audio-capture':'无法打开话筒，请检查是否被占用',
        'decode':'这次没能读取录音，请重新按住说话',
        'network':'语音识别网络异常，请稍后重试',
        'no-speech':'没听到声音，请重新按住说话',
        'language-not-supported':'此设备暂不支持中文语音识别',
      };
      cancelVoice(errors[event.error] || '语音输入中断，请重新按住说话');
    };
    recognition.onend = () => {
      if (state.voice !== voice || voice.ended) return;
      voice.ended = true;
      if (voice.final) cancelVoice();
      else waitForTranscript(voice);
    };
    voice.timer = setTimeout(() => {
      if (state.voice === voice) cancelVoice('未能打开麦克风，请检查权限后重新按住');
    },5000);
    recognition.start();
  } catch {
    cancelVoice('语音启动失败，请重新按住说话');
  }
}

function bindHoldToTalk() {
  const button = $('#voice-button');
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || (state.voice && state.voice.phase !== 'finishing')) return;
    event.preventDefault();
    const bounds = button.getBoundingClientRect();
    try { button.setPointerCapture(event.pointerId); } catch { /* Window events still handle release. */ }
    startVoice(event.pointerId,bounds);
  });
  const endPointer = event => {
    const voice = state.voice;
    if (!voice || voice.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup') releaseVoice();
    else cancelVoice();
  };
  window.addEventListener('pointerup',endPointer,true);
  window.addEventListener('pointercancel',endPointer,true);
  button.addEventListener('lostpointercapture',endPointer);
  window.addEventListener('pointermove',event => {
    const voice = state.voice;
    if (!voice || voice.pointerId !== event.pointerId) return;
    // Use the original bounds: closing an onscreen keyboard can move the composer.
    const {left,right,top,bottom} = voice.bounds;
    const slop = event.pointerType === 'touch' ? 14 : 0;
    if ((event.pointerType === 'mouse' && !event.buttons) || event.clientX < left - slop || event.clientX > right + slop ||
        event.clientY < top - slop || event.clientY > bottom + slop) cancelVoice(voice.heard ? '' : '已滑出按钮，语音已取消');
  },true);
  button.addEventListener('keydown',event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) startVoice(null);
  });
  window.addEventListener('keyup',event => {
    if (state.voice?.pointerId === null && (event.key === ' ' || event.key === 'Enter')) releaseVoice();
  },true);
  button.addEventListener('blur',() => { if (state.voice?.pointerId === null) cancelVoice(); });
  $('#chat-input').addEventListener('focus',() => { if (state.voice) cancelVoice(); });
  const interrupt = () => { if (state.voice) cancelVoice(); };
  document.addEventListener('visibilitychange',() => { if (document.hidden) interrupt(); });
  document.addEventListener('freeze',interrupt);
  window.addEventListener('blur',interrupt);
  window.addEventListener('pagehide',interrupt);
}

function bindEvents() {
  $$('[data-view]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
  document.addEventListener('click', (event) => {
    const add = event.target.closest('[data-action="add-record"]');
    if (add) openRecordDialog(null,null,state.filter === 'growth' ? 'growth' : 'feeding');
    if (event.target.closest('[data-add-growth]')) openRecordDialog(null,null,'growth');
    const historyRow = event.target.closest('[data-growth-edit]');
    if (historyRow) openRecordDialog(historyRow.dataset.growthEdit);
    if (event.target.closest('[data-growth-view]')) {
      state.growthWindow = null;
      switchView('analytics');
      $('#view-analytics').scrollTop = 0;
    }
    const metric = event.target.closest('[data-growth-metric]');
    if (metric) {
      state.growthWindow = null;
      state.growthMetric = metric.dataset.growthMetric;
      renderGrowth();
    }
    if (event.target.closest('[data-action="show-all"]')) $('#record-filters [data-filter="all"]').click();
    const recover = event.target.closest('[data-recover-turn]');
    if (recover) {
      const turn = state.turns.find(t => t.id === recover.dataset.recoverTurn && t.threadId === state.thread);
      if (turn?.draft && !turn.recordId) openRecordDialog(null,turn);
    }
    const edit = event.target.closest('[data-edit-record], [data-open-record]');
    if (edit) {
      if (edit.dataset.openRecord) {
        const record = state.records.find(r => r.id === edit.dataset.openRecord);
        if (!record) return toast('没有找到这条记录，请刷新再试');
        locateRecord(record);
      }
      switchView('records');
      openRecordDialog(edit.dataset.editRecord || edit.dataset.openRecord);
    }
    const undo = event.target.closest('[data-undo-record]');
    if (undo) {
      removeRecord(undo.dataset.undoRecord).then(() => {
        toast('这条记录已撤销');
      }).catch((error) => toast(error.message));
    }
  });
  $('#new-chat').onclick = () => selectThread();
  $('#messages').addEventListener('click', event => {
    const id = event.target.closest('[data-ask-again]')?.dataset.askAgain;
    if (!id || state.sending) return;
    const turn = state.turns.find(t => t.id === id && t.threadId === state.thread);
    if (!turn) return;
    if (state.voice || $('#chat-input').value.trim()) return toast('请先处理当前输入的内容');
    setChatInput(turn.question);
    $('#chat-input').focus();
  });
  $('#new-chat-side').onclick = () => { switchView('agent'); selectThread(); };
  $('#chat-form').addEventListener('submit', (event) => { event.preventDefault(); sendMessage($('#chat-input').value); });
  $('#chat-input').addEventListener('input', (event) => {
    if (state.voice || !$('#voice-panel').classList.contains('hidden')) cancelVoice();
    resizeChatInput(event.target);
  });
  $('#chat-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendMessage(event.target.value);
    }
  });
  $$('#quick-prompts button').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));
  bindHoldToTalk();
  $('#previous-day').addEventListener('click', () => { state.selectedDate = dayKey(addDays(new Date(`${state.selectedDate}T12:00:00`), -1)); renderRecords(); });
  $('#next-day').addEventListener('click', () => { state.selectedDate = dayKey(addDays(new Date(`${state.selectedDate}T12:00:00`), 1)); renderRecords(); });
  $('#back-today').addEventListener('click', () => { state.selectedDate = dayKey(); renderRecords(); });
  $('#date-display').addEventListener('click', () => { state.selectedDate = dayKey(); renderRecords(); });
  $$('#record-filters button').forEach((button) => button.addEventListener('click', () => { state.filter = button.dataset.filter; renderRecords(); }));
  $$('#range-switch button').forEach((button) => button.addEventListener('click', () => { state.range = Number(button.dataset.range); renderAnalytics(); }));
  $$('#metric-switch button').forEach((button) => button.addEventListener('click', () => { state.metric = button.dataset.metric; renderAnalytics(); }));
  $$('#record-type-picker button').forEach((button) => button.addEventListener('click', () => { state.formType = button.dataset.type; updateRecordForm(); }));
  $$('#feeding-method button').forEach((button) => button.addEventListener('click', () => { setSegmented('#feeding-method', button.dataset.value); updateRecordForm(); }));
  $$('#diaper-kind button').forEach((button) => button.addEventListener('click', () => setSegmented('#diaper-kind', button.dataset.value)));
  $('#record-form').addEventListener('submit', submitRecord);
  $('#growth-fields').oninput = () => { $('#growth-error').textContent = ''; };
  ['#close-dialog', '#cancel-record'].forEach((selector) => $(selector).addEventListener('click', () => $('#record-dialog').close()));
  $('#record-dialog').addEventListener('click', (event) => { if (event.target === $('#record-dialog')) $('#record-dialog').close(); });
  $('#delete-record').addEventListener('click', async () => {
    const button = $('#delete-record');
    if (!button.dataset.confirm) {
      button.dataset.confirm = 'yes';
      $('#delete-record span').textContent = '再点一次确认删除';
      setTimeout(() => { button.dataset.confirm = ''; $('#delete-record span').textContent = '删除'; }, 3500);
      return;
    }
    try {
      await removeRecord($('#record-id').value);
      $('#record-dialog').close();
      toast('记录已删除');
    } catch (error) { toast(error.message); }
  });
  window.addEventListener('hashchange', () => switchView(location.hash.slice(1) || 'agent'));
  setInterval(() => {
    if (!state.babyId) return;
    if (state.view === 'records') renderRecordSummary();
    renderHomeRail();
  }, 30000);
}

function mobileApp() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) document.documentElement.classList.add('installed');
  const online = () => {
    $('#network-warning').classList.toggle('hidden',navigator.onLine);
    if (navigator.onLine && !$('#retry').classList.contains('hidden')) loadData();
  };
  window.addEventListener('offline', online);
  window.addEventListener('online', online);
  online();
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const input = $('#chat-input');
  const phone = matchMedia('(max-width:700px)');
  let frame;
  const resize = () => {
    const typing = phone.matches && document.activeElement === input &&
      viewport.scale === 1 && viewport.height < innerHeight - 100;
    document.body.classList.toggle('typing-chat',typing);
    if (typing) {
      root.style.setProperty('--visible-height',viewport.height+'px');
      root.style.setProperty('--visible-top',Math.max(0,viewport.offsetTop)+'px');
      $('#messages').scrollTop = $('#messages').scrollHeight;
    } else {
      root.style.removeProperty('--visible-height');
      root.style.removeProperty('--visible-top');
      // iOS can leave the root scrolled after dismissing a keyboard. Only the
      // inner views scroll in the mobile shell. Never reset a form or pinch zoom.
      if (phone.matches && root.classList.contains('in-app') && viewport.scale === 1 &&
          !document.querySelector('dialog[open]') && document.activeElement !== input &&
          (window.scrollY || viewport.offsetTop)) window.scrollTo(0,0);
    }
  };
  const scheduleResize = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(resize);
  };
  viewport.addEventListener('resize',scheduleResize);
  viewport.addEventListener('scroll',scheduleResize);
  window.addEventListener('resize',scheduleResize);
  window.addEventListener('pageshow',scheduleResize);
  input.addEventListener('focus',scheduleResize);
  input.addEventListener('blur',() => {
    resize();
    // Keyboard animations can finish after the last visualViewport event.
    setTimeout(scheduleResize,350);
  });
  window.addEventListener('resize',() => { if (state.view === 'analytics') renderAnalytics(); });
  resize();
}

function init() {
  mobileApp();
  library.bind();
  bindEvents();
  bindAccount();
  $('#today-label').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
  loadData();
}

init();
