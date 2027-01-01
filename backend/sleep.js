// An observation can finish an open sleep. It never creates a new sleep or
// overwrites a duration explicitly entered by the parent.
export const asleepDuringFeed = text =>
  /梦奶|梦中喂|迷糊奶|睡中喂|睡着喝|睡着吃|睡着.{0,5}(喂|喝|吃|亲喂|瓶喂)|睡梦中|睡眠中|睡着没醒|没(有)?醒|未醒|没(有)?被.{0,4}醒|没(有)?弄醒|没(有)?叫醒|一直在睡|还在睡|没(有)?睡醒|边睡边/.test(text.replace(/\s/g,''));

function signal(record) {
  if (!record || record.dateOnly) return;
  const note=record.note || '';
  if (asleepDuringFeed(note)) return;
  if (record.type==='feeding') return 'feeding';
  if (!['other','diaper'].includes(record.type) ||
      /[?？]|建议|可能|喜欢|准备|计划|还没|没有|如果|不想|之前|以后|明天|每天|通常|妈妈|爸爸/.test(note)) return;
  if (/醒来|睡醒|醒了|清醒着|睁眼玩/.test(note)) return 'awake';
  if (record.type==='other' && /开始玩|玩了|在玩|洗了澡|开始洗澡|正在洗澡|做了趴趴练习|开始练趴/.test(note)) return 'activity';
}

// Only reconsider the sleep affected by a new/changed observation or its
// previous link. Editing a different day must not rewrite the family history.
export function sleepChanges(records,{saved,removed,wakeAt}={}) {
  const ordered=records.slice().sort((a,b)=>Date.parse(a.startAt)-Date.parse(b.startAt));
  const sleeps=ordered.filter(r=>r.type==='sleep');
  const preceding=at=>sleeps.findLast(r=>Date.parse(r.startAt)<=Date.parse(at));
  const wakeSleep=wakeAt && preceding(wakeAt);
  const candidates=new Set();
  if (saved?.type==='sleep') candidates.add(saved);
  if (signal(saved)) candidates.add(preceding(saved.startAt));
  const changedId=saved?.id || removed?.id;
  if (changedId) for (const row of sleeps) if (row.inferredWake?.id===changedId) candidates.add(row);
  if (wakeSleep) candidates.add(wakeSleep);
  const updates=[];
  for (const sleep of candidates) {
    if (!sleep || (sleep.endAt && !sleep.inferredWake && !sleep.reportedWakeAt)) continue;
    const start=Date.parse(sleep.startAt);
    const next=sleeps.find(r=>Date.parse(r.startAt)>start);
    const stop=next?Date.parse(next.startAt):Infinity;
    const revised={...sleep};
    if (sleep===wakeSleep && Date.parse(wakeAt)>start && (!sleep.endAt || Date.parse(wakeAt)<=Date.parse(sleep.endAt))) {
      revised.reportedWakeAt=wakeAt;
    }
    // The first observation wins, including when it is recorded out of order.
    const limit=Math.min(stop,revised.reportedWakeAt?Date.parse(revised.reportedWakeAt):Infinity);
    const first=ordered.find(r=>{
      const at=Date.parse(r.startAt);
      return at>start && at<limit && (!sleep.ignoreWakeThrough || at>Date.parse(sleep.ignoreWakeThrough)) && signal(r);
    });
    revised.endAt=first?.startAt || revised.reportedWakeAt || null;
    if (first) revised.inferredWake={id:first.id,kind:signal(first)};
    else delete revised.inferredWake;
    if (sleep.endAt!==revised.endAt || sleep.inferredWake?.id!==first?.id ||
        sleep.reportedWakeAt!==revised.reportedWakeAt || sleep.inferredWake?.kind!==signal(first)) updates.push(revised);
  }
  return {updates,wakeSleep};
}

export function preserveSleepEdit(record,previous) {
  if (record.type!=='sleep' || previous.type!=='sleep') return;
  if (record.endAt?.slice(0,16)===previous.endAt?.slice(0,16)) {
    record.endAt=previous.endAt;
    for (const key of ['inferredWake','reportedWakeAt','ignoreWakeThrough'])
      if (previous[key]) record[key]=previous[key];
  } else if (!record.endAt && previous.endAt) {
    // Clearing an inferred end in the editor means “still asleep”.
    record.ignoreWakeThrough=previous.endAt;
  }
}

const time=at=>at.slice(11,16);
export function wakeReply(sleep) {
  if (!sleep) return '没有找到对应的入睡记录。这次没有保存新睡眠，可以告诉我几点睡着的。';
  if (!sleep.endAt) return '醒来时间需要晚于入睡时间，请核对一下。这次没有保存新睡眠。';
  const duration=Math.round((Date.parse(sleep.endAt)-Date.parse(sleep.startAt))/60000);
  const endDay=sleep.endAt.slice(0,10);
  const period=time(sleep.startAt)+'–'+(sleep.startAt.slice(0,10)===endDay?'':endDay.slice(5)+' ')+time(sleep.endAt);
  const reason=sleep.inferredWake?.kind==='feeding'?'，按喂奶时间推算':sleep.inferredWake?'，按活动时间推算':'';
  return '这段睡眠为 **'+period+'**，共 **'+duration+' 分钟**'+reason+'。没有另加一段睡眠。';
}

// Caller holds this baby's row lock throughout the record + sleep transaction.
export async function syncSleep(db,baby,change) {
  const {saved,removed,wakeAt}=change;
  if (!wakeAt && ![saved,removed].some(r=>r?.type==='sleep'||signal(r))) return {};
  const {rows}=await db.query(`select data from baby_record.records
    where baby_id=$1 and account_id=baby_record.owner_id()
      and data->>'type' in ('sleep','feeding','other','diaper')`,[baby]);
  const {updates,wakeSleep}=sleepChanges(rows.map(r=>r.data),change);
  for (const sleep of updates) {
    sleep.updatedAt=new Date().toISOString();
    await db.query('update baby_record.records set data=$3 where baby_id=$1 and id=$2',[baby,sleep.id,sleep]);
  }
  const latest=r=>updates.find(s=>s.id===r?.id) || r;
  return {saved:latest(saved),sleepUpdates:updates.filter(s=>s.id!==saved?.id),
    ...(wakeAt?{reply:wakeReply(latest(wakeSleep))}:{})};
}
