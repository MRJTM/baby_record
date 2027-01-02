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
  vaccine: { icon: '💉', name: '疫苗接种' },
  medication: { icon: '💊', name: '用药与补充剂' },
  checkup: { icon: '🩺', name: '体检' },
  other: { icon: '📝', name: '其他' },
};
const state = {
  records: [],
  user: null, babies: [], babyId: null, profile: {}, turns: [],
  view: 'agent',
  selectedDate: dayKey(), followToday:true,
  filter: 'all', recordHistory:false,
  range: 7,
  metric: 'milk',
  formType: 'feeding',
  model: null,
  messages: [],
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
  return daily.summarize(state.records,date);
}

const journalFields = {
  vaccine: ['接种时间','接种备注（选填）','例如：接种地点、接种后情况'],
  medication: ['服用时间','用药备注（选填）','可补充服用方式、服用后的情况等'],
  checkup: ['体检时间','体检内容','可以填写身高、体重、头围和医生意见等'],
  other: ['发生时间','事项内容','例如：第一次独立翻身'],
};
const journalTime = record => record.dateOnly ? '时间未填' : formatTime(record.startAt);
function wakeReason(sleep) {
  return sleep.inferredWake?.kind==='feeding'?'按喂奶时间推算':'按活动时间推算';
}

function recordDisplay(record) {
  if (record.type==='medication') {
    const title=[record.medicationName,record.medicationDose].filter(Boolean).join(' · ');
    return {title,value:'',subtitle:'',detail:record.note || '用药与补充剂'};
  }
  if (record.type==='vaccine') {
    const title=[record.vaccineName || '疫苗接种（名称待补充）',record.vaccineDose].filter(Boolean).join(' · ');
    return {title,value:'',subtitle:'',detail:record.note || '疫苗接种'};
  }
  if (journalFields[record.type]) {
    return {title:record.type === 'other' ? '其他事项' : TYPE_META[record.type].name,
      value:'', subtitle:'', detail:record.note || '未填写详情'};
  }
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
      subtitle: record.inferredWake ? '推算时长' : record.endAt ? '睡眠时长' : '已经睡了',
      detail: `${formatTime(record.startAt)} 入睡${record.endAt ? ` · ${formatTime(record.endAt)} 醒来` : ' · 仍在继续'}${record.inferredWake ? ' · '+wakeReason(record) : record.source === 'agent' ? ' · 小漪记录' : ''}`,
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
  if (page) toolbox.stop();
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
    state.model = data.model;
    if (data.current) activateBaby(data.current);
    else showProfile();
  } catch (error) {
    $('#loading-info').textContent = error.message;
    $('#retry').classList.remove('hidden');
  }
}
function activateBaby(baby) {
  toolbox.reset();
  library.reset(baby.images || []);
  Object.assign(state,{ babyId:baby.id, profile:baby.profile, morning:baby.morning, analysisDay:null, seenReport:null, reportClock:daily.beijing(), refreshDaily:false, turns:baby.turns, records:baby.records,
    selectedDate:dayKey(), followToday:true, filter:'all', recordHistory:false, revealId:null, growthMetric:null, growthWindow:null, messages:[], retryTurn:null });
  localStorage.setItem('baby_record_selected', baby.id);
  localStorage.setItem('baby_record_selected_'+state.user.id, baby.id);
  $('#chat-input').value = '';
  $('#chat-input').style.height = 'auto';
  $('#record-form').reset();
  $('#account').close();
  $('#account-name').textContent = state.user.username;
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
function bindAccount() {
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
  $$('[data-close]').forEach(el => el.onclick=() => el.closest('dialog').close());
  $$('[data-account]').forEach(el => el.onclick=() => {
    if (state.sending || state.saving) return toast('正在保存，请稍候');
    $('#account .error').textContent = '';
    $('#account').showModal();
  });
  $('#baby-list').onclick = async event => {
    const id = event.target.closest('[data-baby]')?.dataset.baby;
    if (!id) return;
    $('#account').close();
    if (id !== state.babyId) await loadData(id);
  };
  $('#show-history').onclick = () => $('#history').showModal();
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
  const baby=state.babyId;
  const {sleepUpdates=[],...saved} = await write(path,record,editingId ? 'PUT' : 'POST');
  if (baby!==state.babyId) throw new Error('宝宝已切换，请返回原档案查看');
  // Keep the current history open when editing or adding a matching item.
  if (state.view==='records' && state.recordHistory && state.filter===saved.type) state.revealId=saved.id;
  else locateRecord(saved);
  updateRecords([...sleepUpdates,saved]);
  return saved;
}
// A previous day's filter or scroll position must not hide a confirmed save.
function locateRecord(record) {
  state.selectedDate = record.startAt.slice(0,10);
  state.followToday = state.selectedDate === dayKey();
  state.filter = 'all';
  state.recordHistory = false;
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
  const result=await write(babyPath()+'/records/'+id,{},'DELETE');
  if (baby !== state.babyId) return;
  state.growthWindow = null;
  const updates=new Map((result?.sleepUpdates||[]).map(r=>[r.id,r]));
  state.records = state.records.filter(record => record.id !== id).map(r=>updates.get(r.id)||r);
  if (state.revealId === id) state.revealId = null;
  for (const turn of state.turns) {
    if (turn.recordId !== id && !turn.recordIds?.includes(id)) continue;
    turn.recordIds = (turn.recordIds || []).filter(key => key !== id);
    turn.recordId = turn.recordIds.at(-1) || null;
    turn.reply = turn.recordId ? '已撤销部分记录，这组还保留 **'+turn.recordIds.length+' 条**记录。' : '这条记录已删除。';
    const message = state.messages.find(m => m.turnId === turn.id);
    if (message) Object.assign(message,{recordIds:turn.recordIds,content:turn.reply});
  }
  renderAll();
  renderMessages();
}

/* ================= 视图切换 ================= */
const VIEW_COPY = {
  agent: ['小漪助手', '一句话，记下宝宝的日常'],
  records: ['日常记录', '按日期查看、补记和修改宝宝的日常'],
  toolbox: ['工具箱', '亲子课程与哄睡声音'],
  analytics: ['数据分析', '从连续记录里看见宝宝的节奏'],
};

function switchView(view) {
  if (!Object.hasOwn(VIEW_COPY,view)) view = 'agent';
  if (state.view==='toolbox' && view!=='toolbox') toolbox.stop();
  state.view = view;
  document.body.classList.toggle('chat-open', view === 'agent');
  if (view !== 'agent') { pauseLessons(); $('#chat-input').blur(); }
  $$('.view').forEach((element) => element.classList.toggle('active', element.id === `view-${view}`));
  $$('[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $('#view-title').textContent = VIEW_COPY[view][0];
  $('#view-subtitle').textContent = VIEW_COPY[view][1];
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  if (view === 'analytics') {
    if (state.seenReport!==daily.beijing().released) {
      state.analysisDay=null;
      $('#view-analytics').scrollTop=0;
    }
    renderAnalytics();
    if (state.refreshDaily) checkMorning(true);
  }
  if (view === 'records') renderRecords();
  if (view === 'toolbox') toolbox.open();
}

/* ================= Agent 对话 ================= */
function resetChat() {
  const hour = new Date().getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  state.messages = [{
    role: 'assistant',
    content: `${greeting}，我是**小漪** 👋\n告诉我宝宝刚才做了什么，或者问问今天的吃睡情况。`,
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

function lessonButton(line) {
  const match=/^(?:示范|原课) (\d{3}) · (\d\d:\d\d) · (.{1,60})$/.exec(line);
  if (!match) return '';
  const [,id,time,title]=match;
  return `<div class="lesson">
    <button class="lesson-open" data-lesson="${id}" aria-expanded="false">
      <span aria-hidden="true"><i>▶</i></span><b>${escapeHtml(title)}</b><small>${line.startsWith('原课 ')?'家长查阅 · '+time:'从 '+time+' 看示范'}</small>
    </button>
    <div class="lesson-media" aria-live="polite"></div>
  </div>`;
}
function pauseLessons(except) {
  for (const video of $$('.lesson video')) if (video!==except) video.pause();
}
// Only sign visible lessons. Keep the short-lived result in memory on
// the button, never in chat history, localStorage or the service worker.
function lessonMedia(button) {
  if (button.signed && Date.now()-button.signedAt < 300000) return button.signed;
  button.signedAt=Date.now();
  button.signed=request('/lessons/'+button.dataset.lesson,{signal:AbortSignal.timeout?.(20000)})
    .then(data=>{
      if (button.isConnected && !button.querySelector('img')) {
        const thumb=new Image();
        thumb.alt='';
        thumb.onerror=()=>thumb.remove();
        thumb.src=data.frames.reduce((a,b)=>Math.abs(b.at-data.start)<Math.abs(a.at-data.start)?b:a).image;
        button.querySelector('span').prepend(thumb);
      }
      return data;
    }).catch(error=>{button.signed=null; throw error;});
  return button.signed;
}
const lessonObserver=typeof IntersectionObserver!=='undefined' && new IntersectionObserver(entries=>{
  for (const item of entries) if (item.isIntersecting && item.target.isConnected) {
    lessonObserver.unobserve(item.target);
    lessonMedia(item.target).catch(()=>{});
  }
});
function lessonChapters(video,frames) {
  const seek=document.createElement('div');
  seek.className='lesson-chapters';
  frames.forEach(({image,at})=>{
    const item=document.createElement('button');
    const thumb=document.createElement('img');
    thumb.alt='';
    thumb.src=image;
    thumb.onerror=()=>thumb.remove();
    const label=Math.floor(at/60)+':'+String(at%60).padStart(2,'0');
    item.append(thumb,label);
    item.setAttribute('aria-label','跳到 '+label);
    item.onclick=()=>{video.currentTime=at; video.play().catch(()=>{});};
    seek.append(item);
  });
  return seek;
}
async function toggleLesson(button) {
  const box=button.nextElementSibling;
  if (button.getAttribute('aria-expanded')==='true') {
    box.querySelector('video')?.pause();
    box.replaceChildren();
    button.setAttribute('aria-expanded','false');
    return;
  }
  button.disabled=true;
  box.textContent='正在加载视频…';
  try {
    const data=await lessonMedia(button);
    if (!button.isConnected) return;
    button.setAttribute('aria-expanded','true');
    const video=document.createElement('video');
    video.controls=true;
    video.playsInline=true;
    video.preload='metadata';
    video.setAttribute('aria-label',button.querySelector('b').textContent+'视频');
    video.onplay=()=>pauseLessons(video);
    video.onerror=()=>{
      if (!video.isConnected) return;
      button.setAttribute('aria-expanded','false');
      button.signed=null;
      box.textContent='播放链接可能已过期，点上方按钮重新加载。';
    };
    box.replaceChildren(video,lessonChapters(video,data.frames));
    const start=data.start;
    video.src=data.video+'#t='+start;
    // Safari may require a second tap on its native control after an async fetch.
    video.onloadedmetadata=()=>{
      if (video.currentTime<1 && start<video.duration) video.currentTime=start;
    };
    if (state.view==='agent' && !document.hidden) {
      button.scrollIntoView({block:'nearest'});
      box.scrollIntoView({block:'nearest'});
      video.play().catch(()=>{});
    }
  } catch (err) {
    box.textContent=err.message;
  } finally { button.disabled=false; }
}

// Reuse image requests across re-renders only for this in-memory login.
const bookImages = new WeakMap();
function loadFigure(user,id) {
  if (!bookImages.has(user)) bookImages.set(user,new Map());
  const recent=bookImages.get(user);
  if (!recent.has(id)) {
    if (recent.size>=10) recent.delete(recent.keys().next().value);
    const path=id.startsWith('care-')?'/care/figures/'+id.slice(5):'/book/figures/'+id;
    const pending=request(path,{signal:AbortSignal.timeout?.(15000)})
      .catch(error=>{ recent.delete(id); throw error; });
    recent.set(id,pending);
  }
  return recent.get(id);
}
async function showBookFigure(button) {
  const account=state.user?.id;
  if (!account || !button.isConnected || button.disabled || button.querySelector('img')) return;
  button.disabled=true;
  try {
    const data=await loadFigure(state.user,button.dataset.figure);
    if (!button.isConnected || state.user?.id!==account) return;
    const img=new Image();
    img.alt=button.dataset.title;
    await new Promise((resolve,reject)=>{
      img.onload=resolve;
      img.onerror=reject;
      img.src='data:image/webp;base64,'+data.webp;
    });
    if (button.isConnected && state.user?.id===account) button.replaceChildren(img);
  } catch {
    if (!button.isConnected || state.user?.id!==account) return;
    bookImages.get(state.user)?.delete(button.dataset.figure);
    button.textContent='插图加载失败，点此重试';
  } finally { button.disabled=false; }
}
const bookObserver=typeof IntersectionObserver!=='undefined' && new IntersectionObserver(entries=>{
  for (const entry of entries) if (entry.isIntersecting) {
    bookObserver.unobserve(entry.target);
    showBookFigure(entry.target);
  }
},{rootMargin:'120px'});

function bookFigure(line) {
  const match=/^书中插图 ([1-9]\d{0,2}-[1-9]) · (.{1,50})$/.exec(line || '');
  if (!match) return '';
  const title=escapeHtml(match[2]);
  return '<figure class="book-art"><button data-figure="'+match[1]+'" data-title="'+title+'" aria-label="查看'+title+'插图" aria-expanded="false">正在加载插图…</button></figure>';
}

// Consume only a complete activity. Unexpected lines still go through the
// normal, escaped Markdown renderer, including any closing advice.
function guideCard(lines,start,book) {
  let i=start+1;
  const brief=lines[i]?.match(/^\*\*一句话\*\*\s+(.+)/)?.[1];
  if (brief) i++;
  const how=lines[i]?.match(/^\*\*怎么做\*\*\s+(.+)/)?.[1];
  const watch=lines[i+1]?.match(/^\*\*看什么\*\*\s+(.+)/)?.[1];
  if (!how || !watch) return;
  i+=2;
  const art=book?bookFigure(lines[i]):'';
  if (art) i++;
  const silent=lines[i]==='原片无声，请看画面字幕。';
  const clip=lessonButton(lines[i+Number(silent)] || '');
  if (clip) i+=1+Number(silent);
  const preview=brief || how.match(/^.+?[。！？](?:[”」])?/)?.[0] || how;
  return {next:i,html:'<section class="guide-card"><h3>'+inlineReply(lines[start].slice(4))+'</h3>'+
    '<p>'+inlineReply(preview)+'</p>'+art+(silent && clip?'<small>原片无声，请看画面字幕。</small>':'')+clip+
    '<details><summary>具体怎么做</summary><p><strong>怎么做</strong>　'+inlineReply(how)+'</p>'+
    '<p><strong>看什么</strong>　'+inlineReply(watch)+'</p></details></section>'};
}

function formatReply(content) {
  let lines = content.replace(/\r\n?/g,'\n').split('\n');
  const blocks = [];
  const book=content.startsWith('成长手册 · ');
  const guide=/^(?:成长手册|亲子时光) · [^\n]+ · 早教指南$/.test(lines[0]);
  // Old conversations retain their original text and figure IDs in storage.
  if (book) lines=lines.filter(l=>!/^> (?:据《|.*参考\s+.*第\d+页)/.test(l))
    .map(l=>l.replace(/（第\d+页）/g,'').replace('### 配套参考','### 配套示范'));
  if (book || guide) lines[0]=lines[0].replace(/^(成长手册|亲子时光) · /,'');
  const sections=guide?lines.filter(l=>l.startsWith('### ')).map(l=>l.slice(4).split(' · ')[0]):[];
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
    if (i===1 && sections.length>1) {
      blocks.push('<nav class="guide-jumps" aria-label="查看早教方向">'+sections.map((name,index)=>
        '<button type="button" data-section="'+index+'">'+escapeHtml(name)+'</button>').join('')+'</nav>');
    }
    if (guide && line.startsWith('### ')) {
      const card=guideCard(lines,i,book);
      if (card) { blocks.push(card.html); i=card.next; continue; }
    }
    const figure=book && bookFigure(line);
    if (figure) { blocks.push(figure); i++; continue; }
    const care=content.startsWith('育儿经验 · ') && line.match(/^经验配图 ([a-z]{2,16}) · (.{1,50})$/);
    if (care) {
      const title=escapeHtml(care[2]);
      blocks.push('<figure class="book-art"><button data-figure="care-'+care[1]+'" data-title="'+title+'" aria-label="查看'+title+'配图" aria-expanded="false">正在加载配图…</button><figcaption>'+title+' · 小红书经验配图</figcaption></figure>');
      i++;
      continue;
    }
    if (content.startsWith('亲子时光 · 4～6 月龄课程目录') && line.startsWith('分类 ')) {
      const entries=[];
      i++;
      while (i<lines.length) {
        const entry=/^课程 ([1-9]|[1-8]\d|90) · (查阅|互动) · (.{1,60})$/.exec(lines[i].trim());
        if (!entry) break;
        entries.push('<button type="button" data-course="'+entry[1]+'"><span>'+entry[1].padStart(2,'0')+'</span>'+escapeHtml(entry[3])+'<small>'+entry[2]+' ›</small></button>');
        i++;
      }
      blocks.push('<details class="course-list"><summary>'+escapeHtml(line.slice(3))+' · '+entries.length+' 节</summary>'+entries.join('')+'</details>');
      continue;
    }
    const clip = /^(亲子时光|成长手册) · /.test(content) && lessonButton(line);
    if (clip) { blocks.push(clip); i++; continue; }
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

function recordCard(record,linkedSleep) {
  const sleep=linkedSleep || (record.inferredWake && record);
  const recap=sleep ? `<button class="sleep-recap" data-open-record="${escapeHtml(sleep.id)}">🌙 ${formatTime(sleep.startAt)}–${sleep.startAt.slice(0,10)===sleep.endAt.slice(0,10)?'':sleep.endAt.slice(5,10)+' '}${formatTime(sleep.endAt)} · ${durationText(minutesOf(sleep),true)}<br>${wakeReason(sleep)}，点此调整</button>` : '';
  const milestone = growthStage(record);
  return `
      <div class="parsed-record">
        <div class="parsed-record-head">${icon('check')}已整理并保存这条记录 <time>${escapeHtml(record.startAt.slice(0,10))}</time></div>
        ${journalFields[record.type] ? `
          <div class="journal-preview"><strong>${TYPE_META[record.type].icon} ${escapeHtml(recordDisplay(record).title)}</strong>
          <span>${journalTime(record)}</span><p>${escapeHtml(record.note || '')}</p></div>` : `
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
        </div>`}
        ${recap}
        <div class="parsed-record-actions"><button data-open-record="${escapeHtml(record.id)}">查看记录</button>${record.type === 'growth' ? '<button data-growth-view>生长曲线</button>' : ''}<button class="undo" data-undo-record="${escapeHtml(record.id)}">撤销这条</button></div>
      </div>`;
}

document.addEventListener('visibilitychange',()=>{if (document.hidden) pauseLessons();});
function renderMessages() {
  pauseLessons();
  const recordsById = new Map(state.records.map(r => [r.id,r]));
  const sleepByEvent = new Map(state.records.filter(r=>r.inferredWake).map(r=>[r.inferredWake.id,r]));
  $('#quick-prompts')?.classList.toggle('hidden',state.messages.some(m=>m.role==='user'));
  const container = $('#messages');
  container.innerHTML = `
    <div class="welcome-block">
      <span class="eyebrow">${icon('spark')}懂记录，也懂你的手忙脚乱</span>
      <h2>今天，宝宝怎么样？</h2>
      <p>发来一句话，我帮你整理成记录。坚持几天后，我们就能一起看见宝宝自己的节奏。</p>
    </div>`;
  for (const message of state.messages) {
    const wrapper = document.createElement('div');
    wrapper.className = `message ${message.role}${message.loading ? ' loading' : ''}`;
    const missing = message.role === 'assistant' && !message.loading && !readableReply(message.content);
    const records = (message.recordIds || []).map(id => recordsById.get(id)).filter(Boolean);
    const content = missing ? (records.length ? '这条记录已保存。' : '这次没有收到有效回答。') : message.content;
    const parsed = records.map(r=>recordCard(r,sleepByEvent.get(r.id))).join('');
    wrapper.innerHTML = `<span class="message-avatar" role="img" aria-label="${message.role === 'user' ? '我' : '小漪'}">${icon(message.role === 'user' ? 'user' : 'spark')}</span>
      <div class="message-body">
        <div class="message-content">${message.loading ? '<span class="typing">小漪正在回复<i></i><i></i><i></i></span>' : message.role === 'assistant' ? formatReply(content) : escapeHtml(content)}</div>
        ${missing && message.turnId && !records.length ? `<button class="ask-again" data-ask-again="${escapeHtml(message.turnId)}">重新提问</button>` : ''}
        ${parsed}
        ${library.cards(message.turnId)}
        ${message.draft && message.turnId && !records.length ? `<button class="ask-again" data-recover-turn="${escapeHtml(message.turnId)}">核对补记</button>` : ''}
        <div class="message-meta">${message.role === 'assistant' ? '小漪 · ' : ''}${message.time ? formatTime(message.time) : ''}</div>
      </div>`;
    container.appendChild(wrapper);
  }
  library.previews(container);
  if (bookObserver) bookObserver.disconnect();
  const figures=$$('[data-figure]',container);
  const latestIllustrated=figures.at(-1)?.closest('.message');
  for (const button of figures) {
    if (bookObserver && !latestIllustrated.contains(button)) bookObserver.observe(button);
    else showBookFigure(button);
  }
  if (lessonObserver) {
    lessonObserver.disconnect();
    for (const button of $$('[data-lesson]',container)) lessonObserver.observe(button);
  }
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

function renderThreads() {
  const threads = new Map();
  for (const turn of state.turns) {
    const title = threads.get(turn.threadId)?.title || turn.question;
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
  state.thread = id || crypto.randomUUID();
  library.attach(null);
  state.retryTurn = null;
  setChatInput('');
  const turns = state.turns.filter(turn => turn.threadId === id);
  // Several messages can refer to the same edited event. Show its card once.
  const last = new Map(turns.filter(turn => turn.recordId).map(turn => [turn.recordId,turn.id]));
  state.messages = turns.flatMap(turn => [
    {role:'user',content:turn.question,time:turn.time},
    {role:'assistant',turnId:turn.id,content:turn.reply,time:turn.time,draft:turn.draft,recordIds:turn.recordIds || (turn.recordId && last.get(turn.recordId) === turn.id ? [turn.recordId] : [])},
  ]);
  if (!state.messages.length) resetChat();
  else renderMessages();
  renderThreads();
}

async function sendMessage(raw) {
  const text = raw.trim();
  if (!text || state.sending || !state.babyId) return;
  if (!navigator.onLine) return toast('当前离线，联网后再发送');
  $('#chat-input').blur();
  state.sending = true;
  updateSendButton();
  const imageId = state.imageId;
  const turn = state.retryTurn?.text === text && state.retryTurn.imageId===imageId ? state.retryTurn : { id:crypto.randomUUID(), threadId:state.thread, text, imageId };
  const input = $('#chat-input');
  setChatInput('');
  const prior = state.messages.slice();
  pushMessage('user',text);
  pushMessage('assistant','',{loading:true});
  try {
    const result = await request(babyPath()+'/agent',{
      method:'POST', body:JSON.stringify({...turn,submitted:true}), signal:AbortSignal.timeout?.(55000),
    });
    if (!readableReply(result?.reply) && !result?.record) throw new Error('没有收到有效回答，请再试一次');
    state.retryTurn = null;
    const {records:batch,record,sleepUpdates=[],...savedTurn} = result;
    const records = batch || (record ? [record] : []);
    savedTurn.recordIds = records.map(r => r.id);
    state.turns.push(savedTurn);
    library.attach(null);
    if (result.engine) $('#agent-status').textContent = ({care:'育儿经验 · 家庭参考',book:'成长手册 · 图文早教',lessons:'亲子时光 · 早教课程',web:'DeepSeek · 联网',records:'宝宝记录',growth:'生长记录',deepseek:'DeepSeek',library:'宝宝资料库',profile:'宝宝资料'})[result.engine] || '本地解析';
    state.messages.pop();
    if (records.length) locateRecord(records.at(-1));
    if (records.length || sleepUpdates.length) updateRecords([...sleepUpdates,...records]);
    pushMessage('assistant',result.reply,{turnId:result.id,recordIds:savedTurn.recordIds,draft:result.draft});
    renderThreads();
  } catch (error) {
    state.retryTurn = turn;
    state.messages = prior;
    renderMessages();
    if (!input.value) setChatInput(text);
    toast(error.message);
  } finally { state.sending = false; updateSendButton(); }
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
    $('#now-card').innerHTML = `<span class="now-label">${icon('sprout')}此刻的${escapeHtml(state.profile.name)}</span><h2>开始记录<small>从今天第一口奶开始</small></h2><p>还没有今天的事件</p><div class="now-bottom"><span>发一句就好</span><strong>小漪帮你整理</strong></div>`;
  }

  if (ongoing?.type === 'sleep') {
    const minutes = minutesOf(ongoing);
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>${minutes >= 90 ? '这次小睡有点长' : '小睡正在进行'}</strong><p>${minutes >= 90 ? `已经睡了 ${durationText(minutes)}。可以结合平时的作息和儿保建议，留意下一次喂养安排。` : `已经睡了 ${durationText(minutes)}。宝宝醒后，发一句「宝宝醒了」，就能补上结束时间。`}</p>`;
  } else if (lastFeed) {
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>上次喂养已记下</strong><p>${formatTime(lastFeed.startAt)} ${escapeHtml(recordDisplay(lastFeed).title)}。下次留意宝宝自己的饥饿信号，不需要只按钟点喂。</p>`;
  } else {
    $('#gentle-reminder').innerHTML = `${icon('spark')}<strong>从第一条记录开始</strong><p>告诉小漪宝宝什么时候喝了多少奶，就能整理成一条记录。</p>`;
  }

  const recent = [...todayRecords()].sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(0, 4).reverse();
  $('#rhythm-count').textContent = `${todayRecords().length} 条记录`;
  $('#rhythm-list').innerHTML = recent.length ? recent.map((record) => {
    const display = recordDisplay(record);
    return `<div class="rhythm-item"><span class="rhythm-time">${journalTime(record)}</span><span class="rhythm-icon">${TYPE_META[record.type]?.icon || '📝'}</span><div class="rhythm-copy"><strong>${escapeHtml(display.title)}</strong><small>${escapeHtml(display.value)}${record.note && record.type !== 'sleep' ? escapeHtml((display.value?' · ':'')+record.note.slice(0,80)) : ''}</small></div></div>`;
  }).join('') : '<div class="rhythm-copy"><small>今天还没有记录</small></div>';
}

/* ================= 记录页 ================= */
const historyCategories = new Set(['growth','vaccine','checkup','medication','other']);
const recordWeekdays = ['周日','周一','周二','周三','周四','周五','周六'];

function chooseRecordFilter(filter) {
  // Keep an explicitly chosen day when narrowing a day's records. Leaving a
  // multi-day view for a routine category starts a fresh view of today.
  if (historyCategories.has(state.filter) && filter!=='all' && !historyCategories.has(filter)) state.followToday=true;
  state.filter=filter;
  state.recordHistory=historyCategories.has(filter);
  state.revealId=null;
  renderRecords();
}

function showRecordDay(day) {
  state.selectedDate=day;
  state.followToday=day===dayKey();
  state.recordHistory=false;
  state.revealId=null;
  renderRecords();
}

function renderRecordSummary() {
  if (state.recordHistory) return;
  const summary = summaryFor(state.selectedDate);
  $('#record-summary-strip').innerHTML = `
    <div class="strip-item"><span>喂养</span><strong>${summary.feedCount}<small>次</small></strong></div>
    <div class="strip-item"><span>瓶喂奶量</span><strong>${summary.measured?summary.milk:'—'}<small>ml</small></strong></div>
    <div class="strip-item"><span>睡眠</span><strong>${durationText(summary.sleepMinutes,true)}</strong></div>
    <div class="strip-item"><span>尿布</span><strong>${summary.diaperCount}<small>次</small></strong></div>`;
}

function renderRecords() {
  if (state.followToday) state.selectedDate=dayKey();
  const date = new Date(`${state.selectedDate}T12:00:00`);
  const isToday = state.selectedDate === dayKey();
  const history=state.recordHistory;
  const canExpand=historyCategories.has(state.filter);
  const records=(history ? state.records : recordsOn(state.selectedDate))
    .filter(r=>state.filter==='all' || r.type===state.filter)
    .sort((a,b)=>b.startAt.localeCompare(a.startAt));
  const label=TYPE_META[state.filter]?.name;
  $('#record-date-title').textContent = history ? '全部日期' : isToday ? '今天' : `${date.getMonth()+1}月${date.getDate()}日`;
  $('#record-date-full').textContent = history ? `${label} · 共 ${records.length} 条`
    : `${date.getFullYear()} 年 ${date.getMonth()+1} 月 ${date.getDate()} 日 · ${recordWeekdays[date.getDay()]}`;
  $('#date-display').setAttribute('aria-label',history ? '按天查看' : '回到今天');
  $('#previous-day').classList.toggle('hidden',history);
  $('#next-day').classList.toggle('hidden',history);
  $('#back-today').classList.toggle('hidden',isToday || canExpand);
  $('#record-scope').classList.toggle('hidden',!canExpand);
  $('#record-scope').textContent=history ? '按天查看' : '全部日期';
  $('#record-summary-strip').classList.toggle('hidden',history);
  renderRecordSummary();
  for (const button of $$('#record-filters button')) {
    const active=button.dataset.filter===state.filter;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  }
  const container = $('#records-timeline');
  if (!records.length) {
    if (history) {
      container.innerHTML=`<div class="timeline-day-empty"><div class="empty-icon">${TYPE_META[state.filter].icon}</div>
        <h3>还没有${label}记录</h3><p>已查看全部日期</p>
        <button class="button primary" data-action="add-record">${icon('plus')}新增记录</button></div>`;
      return;
    }
    container.innerHTML = state.filter !== 'all' && recordsOn(state.selectedDate).length
      ? '<div class="timeline-day-empty"><h3>这一天没有这类记录</h3><button class="button primary" data-action="show-all">查看当天全部记录</button></div>'
      : `<div class="timeline-day-empty"><div class="empty-icon">🌱</div><h3>这一天还没有记录</h3><p>手动补一条，或者回到首页告诉小漪。</p><button class="button primary" data-action="add-record">${icon('plus')}新增记录</button></div>`;
    return;
  }
  const row = (record) => {
    const display = recordDisplay(record);
    const journal = journalFields[record.type];
    return `<div class="record-row ${record.type}${journal?' journal':''}">
      <div class="record-time"><strong>${journal ? journalTime(record) : growthStage(record) || formatTime(record.startAt)}</strong><small>${journal ? record.startAt.slice(5,10) : record.type === 'growth' ? '测量' : record.endAt ? formatTime(record.endAt) : '进行中'}</small></div>
      <div class="record-line"><span class="record-dot"></span></div>
      <button class="record-card" data-edit-record="${escapeHtml(record.id)}">
        <span class="record-type-icon">${TYPE_META[record.type]?.icon || '📝'}</span>
        <span class="record-main"><h3>${escapeHtml(display.title)}</h3><p>${escapeHtml(display.detail)}</p></span>
        <span class="record-value"><strong>${escapeHtml(display.value)}</strong><small>${escapeHtml(display.subtitle)}</small></span>
        <span class="record-edit">${icon('edit')}</span>
      </button>
    </div>`;
  };
  if (history) {
    const days=new Map();
    for (const record of records) {
      const day=record.startAt.slice(0,10);
      if (!days.has(day)) days.set(day,[]);
      days.get(day).push(record);
    }
    container.innerHTML=Array.from(days,([day,entries])=>{
      const d=new Date(day+'T12:00:00');
      const title=`${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`;
      return `<section class="record-day"><h3><button class="record-day-heading" data-record-day="${escapeHtml(day)}">
        <time datetime="${escapeHtml(day)}">${title}</time><span>${recordWeekdays[d.getDay()]}</span>
        <small>查看当天${icon('right')}</small></button></h3>${entries.map(row).join('')}</section>`;
    }).join('');
  } else container.innerHTML=records.map(row).join('');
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
  const journal = journalFields[type];
  $('#field-start').required = !journal;
  $('#field-start').parentElement.classList.toggle('full',!!journal);
  $('#note-label').textContent = journal ? journal[1] : '备注（选填）';
  const medication=type==='medication';
  $('#medication-fields').classList.toggle('hidden',!medication);
  $('#field-medication-name').disabled=$('#field-medication-dose').disabled=!medication;
  $('#field-medication-name').required=medication;
  const vaccine = type==='vaccine';
  $('#vaccine-fields').classList.toggle('hidden',!vaccine);
  $('#field-vaccine-name').disabled = $('#field-vaccine-dose').disabled = !vaccine;
  $('#field-vaccine-name').required = vaccine;
  $('#field-note').required = !!journal && !vaccine && !medication;
  $('#field-note').placeholder = journal ? journal[2] : '例如：吃完拍嗝，状态不错';
  $('#field-note').rows = journal && !vaccine && !medication ? 4 : 2;
  $('#field-note').maxLength = journal ? 2000 : 500;
  $('#field-date').min = growth || journal ? state.profile.birthDate : '';
  $('#field-date').max = growth || journal ? dayKey() : '';
  $('#start-label').textContent = journal ? journal[0]+'（选填）' : growth ? '测量时间' : '开始时间';
  $('#end-field').classList.toggle('hidden', type === 'diaper' || growth || !!journal);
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
  const defaultDay = state.view === 'analytics' || state.recordHistory ? dayKey() : state.selectedDate;
  $('#field-date').value = record ? record.startAt.slice(0, 10) : defaultDay;
  $('#field-height').value = record?.heightCm ?? '';
  $('#field-weight').value = record?.weightKg ?? '';
  $('#field-start').value = record?.dateOnly ? '' : `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  $('#field-end').value = end ? `${pad(end.getHours())}:${pad(end.getMinutes())}` : '';
  $('#field-amount').value = record?.amountMl ?? '';
  $('#field-side').value = record?.side || 'both';
  $('#field-medication-name').value = record?.medicationName || '';
  $('#field-medication-dose').value = record?.medicationDose || '';
  $('#field-vaccine-name').value = record?.vaccineName || '';
  $('#field-vaccine-dose').value = record?.vaccineDose || '';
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
  if (journalFields[type]) {
    record.dateOnly = !start;
    record.startAt = date+'T'+(start || '00:00')+':00';
    record.endAt = record.startAt;
    if (type==='medication') {
      record.medicationName=$('#field-medication-name').value.trim();
      record.medicationDose=$('#field-medication-dose').value.trim() || null;
      if (!record.medicationName) return $('#field-medication-name').focus();
    } else if (type==='vaccine') {
      record.vaccineName = $('#field-vaccine-name').value.trim();
      record.vaccineDose = $('#field-vaccine-dose').value.trim() || null;
      if (!record.vaccineName) return $('#field-vaccine-name').focus();
    } else if (!record.note) return $('#field-note').focus();
  }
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
function renderAnalytics() {
  renderGrowth();
  const clock=daily.beijing(),cache=new Map();
  function getDay(date) {
    if (!cache.has(date)) cache.set(date,daily.summarize(state.records,date,clock));
    return cache.get(date);
  }
  diary.render(clock,getDay);
  const data=Array.from({length:state.range},(_,i)=>{
    const key=daily.offsetDay(clock.today,i-state.range+1);
    return {...getDay(key),date:new Date(key+'T12:00:00')};
  });
  const totalFeeds=data.reduce((sum,day)=>sum+day.feedCount,0);
  const average=(metric,days,digits=0,scale=1)=>days.length?
    (days.reduce((n,d)=>n+d[metric],0)/days.length/scale).toFixed(digits):'—';
  const bottles=data.filter(d=>d.measured),sleep=data.filter(d=>d.segments),feeds=data.filter(d=>d.feedCount);
  const longest=Math.max(0,...data.map(d=>d.longest));
  const card=(label,color,value,unit,note)=>'<div class="metric-card '+color+'"><div class="metric-label">'+label+'</div><strong>'+value+'<small>'+unit+'</small></strong><p>'+note+'</p></div>';
  $('#metrics-grid').innerHTML =
    card('日均已知瓶喂','',average('milk',bottles),'ml',bottles.length+' 天有奶量')+
    card('日均喂养','amber',average('feedCount',feeds,1),'次',feeds.length+' 天有喂养')+
    card('日均睡眠','sleep',average('sleepMinutes',sleep,1,60),'小时',sleep.length+' 天有时长')+
    card('日内最长睡眠','green',longest?durationText(longest,true):'—','','跨午夜按天分开');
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
    milk: { caption: '瓶喂奶量，不含无法量化的母乳亲喂', unit: 'ml', color: '#F2557C', value: (day) => day.measured?day.milk:null },
    feeds: { caption: '母乳亲喂与瓶喂的每日总次数', unit: '次', color: '#E89A55', value: (day) => day.feedCount||null },
    sleep: { caption: '每日睡眠时长，含白天小睡', unit: '小时', color: '#7569D8', value: (day) => day.segments?day.sleepMinutes/60:null },
  }[state.metric];
  $('#trend-caption').textContent = config.caption;
  $$('#metric-switch button').forEach((button) => button.classList.toggle('active', button.dataset.metric === state.metric));
  $$('#range-switch button').forEach((button) => button.classList.toggle('active', Number(button.dataset.range) === state.range));
  const values = data.map(config.value);
  const max = Math.ceil(niceMax(Math.max(...values))/4)*4;
  const chartWidth = matchMedia('(max-width: 700px)').matches ? Math.max(318,$('#trend-chart').clientWidth) : 760;
  const left = 42, right = chartWidth - 22, top = 18, bottom = 208;
  const width = right - left, height = bottom - top;
  const x = (index) => left + (data.length === 1 ? width / 2 : index * width / (data.length - 1));
  const y = (value) => top + (max - value) / max * height;
  const points = values.map((value, index) => value==null?null:[x(index), y(value)]);
  const line = points.map((p,i)=>p?(points[i-1]?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1):'').join(' ');
  const grid = Array.from({ length: 5 }, (_, index) => {
    const gy = top + index * height / 4;
    const label = max - index * max / 4;
    return `<line class="chart-grid" x1="${left}" y1="${gy}" x2="${right}" y2="${gy}"/><text class="chart-axis-label" x="${left - 9}" y="${gy + 3}" text-anchor="end">${Number(label.toFixed(2))}</text>`;
  }).join('');
  const labelStep = data.length > 20 ? 5 : data.length > 7 ? 2 : 1;
  const xLabels = data.map((day, index) => {
    if (index !== data.length - 1 && (index % labelStep !== 0 || data.length - 1 - index < labelStep * .7)) return '';
    return `<text class="chart-axis-label" x="${x(index)}" y="235" text-anchor="middle">${day.date.getMonth() + 1}/${day.date.getDate()}</text>`;
  }).join('');
  const circles=points.map((p,i)=>p?'<circle class="chart-point" cx="'+p[0]+'" cy="'+p[1]+'" r="3.5" style="stroke:'+config.color+'"><title>'+data[i].key+' '+Number(values[i].toFixed(1))+' '+config.unit+'</title></circle>':'').join('');
  const labels=data.length>7?'':points.map((p,i)=>p?'<text x="'+(p[0]+(i===0?7:0))+'" y="'+(p[1]-9)+'" fill="'+config.color+'" stroke="none" font-size="11" font-weight="600" text-anchor="middle">'+Number(values[i].toFixed(1))+'</text>':'').join('');
  const step=width/(data.length-1);
  const taps=data.map((d,i)=>'<rect data-trend-date="'+d.key+'" x="'+(x(i)-step/2)+'" y="0" width="'+step+'" height="250" fill="transparent" stroke="none"/>').join('');
  $('#trend-chart').innerHTML='<svg viewBox="0 0 '+chartWidth+' 250" role="img" aria-label="'+config.caption+'">'+grid+xLabels+
    '<path class="chart-line" d="'+line+'" style="stroke:'+config.color+'"/>'+circles+labels+taps+'</svg>';
  const known=values.filter(v=>v!=null);
  $('#chart-legend').innerHTML=known.length?'<span>仅统计有记录的 '+known.length+' 天，空缺不算零</span><span>点日期查看当天</span>':'所选时段没有这项数据';

}

function renderComposition(data, totalFeeds) {
  const breast = data.reduce((sum, day) => sum + day.breastCount, 0);
  const bottle = data.reduce((sum, day) => sum + day.bottleCount, 0);
  const milk = data.reduce((sum, day) => sum + day.milk, 0);
  const breastPercent = totalFeeds ? breast / totalFeeds * 100 : 0;
  $('#feeding-composition').innerHTML = `
    <div class="composition-total"><strong>${totalFeeds}</strong><span>次喂养 · 近 ${state.range} 天</span></div>
    <div class="composition-bar"><span class="breast" style="width:${breastPercent}%"></span><span class="bottle" style="width:${totalFeeds?100 - breastPercent:0}%"></span></div>
    <div class="composition-legend"><div class="breast"><span><i></i>母乳亲喂</span><strong>${breast} 次 · ${Math.round(breastPercent)}%</strong></div><div class="bottle"><span><i></i>瓶喂</span><strong>${bottle} 次 · ${milk} ml</strong></div></div>`;
}

function renderSleepDistribution(data) {
  const max = Math.max(1, ...data.map((day) => day.sleepMinutes));
  const week = ['日', '一', '二', '三', '四', '五', '六'];
  $('#sleep-distribution').innerHTML = `<div class="sleep-bars">${data.map((day) => {
    const nightHeight = day.nightMinutes / max * 100;
    const napHeight = day.napMinutes / max * 100;
    return `<div class="sleep-bar-item"><span class="sleep-bar-value">${day.segments?(day.sleepMinutes / 60).toFixed(1)+'h':'—'}</span><div class="sleep-bar-track" title="${day.key}：夜间 ${(day.nightMinutes / 60).toFixed(1)} 小时，白天 ${(day.napMinutes / 60).toFixed(1)} 小时"><span class="sleep-bar-night" style="height:${nightHeight}%"></span><span class="sleep-bar-nap" style="height:${napHeight}%"></span></div><small>${daily.beijing().today === day.key ? '今天' : `周${week[day.date.getDay()]}`}</small></div>`;
  }).join('')}</div><div class="sleep-legend"><span><i></i>夜间</span><span><i></i>白天</span></div>`;
}

function renderAll() {
  renderHomeRail();
  renderRecords();
  renderAnalytics();
}

/* ================= 提示与事件绑定 ================= */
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

function updateSendButton() {
  $('.composer-button.send').disabled = state.sending;
}

// Re-check on foreground/resume as iOS suspends timers in installed web apps.
async function checkMorning(force=false) {
  if (!state.babyId || document.hidden) return;
  const clock=daily.beijing(), previous=state.reportClock;
  state.reportClock=clock;
  const released=previous.released!==clock.released;
  if (previous.today!==clock.today && state.analysisDay===previous.today) state.analysisDay=clock.today;
  if (released) state.analysisDay=null;
  diary.badge(clock);
  if (state.view==='analytics' && (released || previous.today!==clock.today || force ||
    (previous.time.slice(0,5)!==clock.time.slice(0,5) && state.records.some(r=>!r.endAt)))) renderAnalytics();
  if (!force && !released && previous.today===clock.today) return;
  if (force && !released && state.view!=='analytics' && previous.today===clock.today) {
    state.refreshDaily=true;
    return;
  }
  state.refreshDaily=false;
  const records=state.records,id=state.babyId,owner=state.user;
  try {
    const data=await request(babyPath()+'?view=daily');
    if (state.user!==owner || state.babyId!==id || state.records!==records || data.id!==id || !Array.isArray(data.records)) return;
    state.morning=data.morning;
    state.records=data.records;
    renderAll();
  } catch { /* Existing records still support an on-device report. */ }
}
function bindEvents() {
  diary.bind();
  toolbox.bind();
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) checkMorning(true);});
  $$('[data-view]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
  document.addEventListener('click', (event) => {
    const add = event.target.closest('[data-action="add-record"]');
    if (add) openRecordDialog(null,null,state.filter === 'all' ? 'feeding' : state.filter);
    if (event.target.closest('[data-add-growth]')) openRecordDialog(null,null,'growth');
    const historyRow = event.target.closest('[data-growth-edit]');
    if (historyRow) openRecordDialog(historyRow.dataset.growthEdit);
    if (event.target.closest('[data-growth-view]')) {
      state.growthWindow = null;
      switchView('analytics');
      $('#growth-panel').scrollIntoView({block:'start'});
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
  $('#messages').addEventListener('toggle', event => {
    const details=event.target;
    if (!details.open || !details.matches('.guide-card details')) return;
    const panel=$('#messages');
    const bounds=details.getBoundingClientRect(), viewport=panel.getBoundingClientRect();
    if (bounds.bottom>viewport.bottom) {
      panel.scrollTop+=Math.min(bounds.bottom-viewport.bottom+12,Math.max(0,bounds.top-viewport.top-12));
    }
  },true);
  $('#messages').addEventListener('click', event => {
    const jump = event.target.closest('[data-section]');
    if (jump) {
      const area=jump.closest('.message-content').querySelectorAll('h3')[Number(jump.dataset.section)];
      if (area) {
        const panel=$('#messages');
        panel.scrollTop+=area.getBoundingClientRect().top-panel.getBoundingClientRect().top-12;
        area.tabIndex=-1;
        area.focus({preventScroll:true});
      }
      return;
    }
    const figure = event.target.closest('[data-figure]');
    if (figure) {
      if (!figure.querySelector('img')) showBookFigure(figure);
      else figure.setAttribute('aria-expanded',String(figure.getAttribute('aria-expanded')!=='true'));
      return;
    }
    const course = event.target.closest('[data-course]');
    if (course) {
      if (state.sending) return;
      if ($('#chat-input').value.trim()) return toast('请先处理当前输入的内容');
      sendMessage('播放4～6月第'+course.dataset.course+'课');
      return;
    }
    const lesson = event.target.closest('[data-lesson]');
    if (lesson) { toggleLesson(lesson); return; }
    const id = event.target.closest('[data-ask-again]')?.dataset.askAgain;
    if (!id || state.sending) return;
    const turn = state.turns.find(t => t.id === id && t.threadId === state.thread);
    if (!turn) return;
    if ($('#chat-input').value.trim()) return toast('请先处理当前输入的内容');
    setChatInput(turn.question);
    $('#chat-input').focus();
  });
  $('#new-chat-side').onclick = () => { switchView('agent'); selectThread(); };
  $('#chat-form').addEventListener('submit', (event) => { event.preventDefault(); sendMessage($('#chat-input').value); });
  $('#chat-input').addEventListener('input', (event) => {
    resizeChatInput(event.target);
  });
  $('#chat-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendMessage(event.target.value);
    }
  });
  // Suggestions never submit, even if a cached page still contains old feeding examples.
  for (const button of $$('#quick-prompts button')) {
    if (!['现在适合跟宝宝玩什么早教游戏？','宝宝今天睡了多久'].includes(button.dataset.prompt)) {
      button.remove();
      continue;
    }
    button.addEventListener('click', () => {
      if (state.sending || $('#chat-input').value.trim() || state.imageId) return toast('请先处理当前消息');
      setChatInput(button.dataset.prompt);
      $('#chat-input').focus();
    });
  }
  const shiftDay=delta=>showRecordDay(dayKey(addDays(new Date(state.selectedDate+'T12:00:00'),delta)));
  $('#previous-day').addEventListener('click',()=>shiftDay(-1));
  $('#next-day').addEventListener('click',()=>shiftDay(1));
  $('#back-today').addEventListener('click',()=>showRecordDay(dayKey()));
  $('#date-display').addEventListener('click',()=>showRecordDay(dayKey()));
  $('#record-scope').addEventListener('click',()=>{
    if (state.recordHistory) showRecordDay(dayKey());
    else chooseRecordFilter(state.filter);
  });
  $('#records-timeline').addEventListener('click',event=>{
    const day=event.target.closest('[data-record-day]')?.dataset.recordDay;
    if (!day) return;
    showRecordDay(day);
    $('#view-records').scrollTop=0;
  });
  $$('#record-filters button').forEach(button=>button.addEventListener('click',()=>chooseRecordFilter(button.dataset.filter)));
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
    checkMorning();
    if (state.view === 'records') {
      if (state.followToday && state.selectedDate!==dayKey()) renderRecords();
      else renderRecordSummary();
    }
    renderHomeRail();
  }, 30000);
}

function mobileApp() {
  // Retire only the old dictation preference and public model cache.
  try { localStorage.removeItem('baby_record_voice_mode'); } catch {}
  try { indexedDB.deleteDatabase('baby-speech'); } catch {}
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

let daily;
import('./daily.js').then(module=>{ daily=module; init(); }).catch(()=>{
  $('#loading-info').textContent='页面加载失败，请刷新后重试';
  $('#retry').classList.remove('hidden');
  $('#retry').onclick=()=>location.reload();
});
