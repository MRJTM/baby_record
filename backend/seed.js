// 生成 30 天本地演示记录。正式记录后会直接读写 data/records.json，不再自动播种。
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const FILE = path.join(DATA_DIR, 'records.json');
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const at = (date, time) => `${dayKey(date)}T${time}:00`;
const addDays = (date, amount) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};

function record(id, type, startAt, endAt, extra = {}) {
  return {
    id,
    type,
    startAt,
    endAt,
    feedingMethod: null,
    amountMl: null,
    side: null,
    diaperKind: null,
    note: '',
    source: 'seed',
    createdAt: startAt,
    updatedAt: startAt,
    ...extra,
  };
}

export function createSeedRecords(now = new Date()) {
  const records = [];
  const feedingTimes = ['06:10', '09:20', '12:20', '15:10', '18:20', '21:30'];

  for (let offset = 30; offset >= 1; offset -= 1) {
    const day = addDays(now, -offset);
    const key = dayKey(day);
    const variation = Math.round(Math.sin(offset * 1.37) * 18);
    feedingTimes.forEach((time, index) => {
      const start = at(day, time);
      const breast = index === 1 || index === 4;
      const endDate = new Date(start);
      endDate.setMinutes(endDate.getMinutes() + (breast ? 22 : 12));
      records.push(record(`seed-${key}-feed-${index}`, 'feeding', start, `${dayKey(endDate)}T${pad(endDate.getHours())}:${pad(endDate.getMinutes())}:00`, {
        feedingMethod: breast ? 'breast' : 'bottle',
        amountMl: breast ? null : Math.max(60, 100 + variation + index * 4),
        side: breast ? 'both' : null,
      }));
    });

    [['07:40', '08:50'], ['13:10', '14:40'], ['19:50', '20:25']].forEach(([start, end], index) => {
      records.push(record(`seed-${key}-sleep-${index}`, 'sleep', at(day, start), at(day, end), {
        note: index === 1 ? '午后小睡' : '',
      }));
    });

    const nightEnd = addDays(day, 1);
    records.push(record(`seed-${key}-sleep-night`, 'sleep', at(day, '22:40'), at(nightEnd, '05:40'), {
      note: '夜间睡眠',
    }));
    records.push(record(`seed-${key}-diaper`, 'diaper', at(day, '09:05'), at(day, '09:05'), {
      diaperKind: offset % 2 ? 'mixed' : 'wet',
    }));
  }

  const today = dayKey(now);
  const todayFeeds = [
    ['06:20', '06:34', 'bottle', 110],
    ['09:10', '09:35', 'breast', null],
    ['11:40', '11:53', 'bottle', 120],
    ['14:30', '14:43', 'bottle', 100],
    ['17:20', '17:41', 'breast', null],
  ];
  todayFeeds.forEach(([start, end, method, amount], index) => {
    records.push(record(`seed-${today}-feed-${index}`, 'feeding', at(now, start), at(now, end), {
      feedingMethod: method,
      amountMl: amount,
      side: method === 'breast' ? 'both' : null,
    }));
  });
  records.push(record(`seed-${today}-sleep-0`, 'sleep', at(now, '07:10'), at(now, '08:20')));
  records.push(record(`seed-${today}-sleep-1`, 'sleep', at(now, '12:50'), at(now, '14:10'), { note: '午后小睡' }));
  const liveStart = new Date(now.getTime() - 46 * 60 * 1000);
  records.push(record(`seed-${today}-sleep-live`, 'sleep', at(now, `${pad(liveStart.getHours())}:${pad(liveStart.getMinutes())}`), null, {
    note: '正在小睡',
  }));
  records.push(record(`seed-${today}-diaper-0`, 'diaper', at(now, '09:02'), at(now, '09:02'), { diaperKind: 'mixed' }));
  records.push(record(`seed-${today}-diaper-1`, 'diaper', at(now, '16:05'), at(now, '16:05'), { diaperKind: 'wet' }));

  return records.sort((a, b) => a.startAt.localeCompare(b.startAt));
}

export async function seedIfNeeded() {
  await mkdir(DATA_DIR, { recursive: true });
  if (!existsSync(FILE) || process.argv.includes('--force')) {
    await writeFile(FILE, `${JSON.stringify(createSeedRecords(), null, 2)}\n`, 'utf8');
    return true;
  }
  return false;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const created = await seedIfNeeded();
  console.log(created ? `已生成演示数据：${FILE}` : `数据已存在，未覆盖：${FILE}`);
}
