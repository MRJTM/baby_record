import { Client, StaticCredentialsProvider, GetObject } from '@alicloud/oss-v2';
import { collection, olderCollection } from './lessons.js';

const bucket='baby-record-lessons-hz-8d36f2';

const ttl=600;
// Dedicated production-only RAM identity. Its only grant is GetObject
// for this collection's MP4 and WebP prefixes. The client never receives
// the secret, and media paths are derived from indexed rows, not input.
function getClient() {
  const [id,key]=JSON.parse(process.env.BABY_LESSON_READONLY || '[]');
  if (!id || !key) throw new Error('Missing media identity');
  return new Client({region:'cn-hangzhou',credentialsProvider:new StaticCredentialsProvider(id,key)});
}

export async function playback(session,n,clientFor=getClient) {
  if (!/^\d{3}$/.test(n)) return null;
  const older=Number(n)>=401 && Number(n)<=490;
  const root=older?'youzao/4-6m/v1/':'youzao/0-3m/v1/';
  const data=await session(async db=>(await db.query(`select i.cues,i.guide from baby_record.lesson_index i
    where i.collection=$1 and i.lesson_no=$2 and i.ready`,[older?olderCollection:collection,n])).rows[0]);
  if (!data) return null;
  const client=await clientFor();
  const url=async path=>(await client.presign(new GetObject({bucket,key:root+path}),{expiresInSeconds:ttl})).url;
  const frames=await Promise.all(data.cues.map(async (cue,i)=>({at:cue.at,image:await url('assets/'+n+'-'+(i+1)+'.webp')})));
  return {video:await url('videos/'+n+'.mp4'),start:data.guide?.at ?? frames[0].at,frames};
}

// Sign at most one page. The toolbox can prepare a short-lived URL alongside
// each cover so Safari's play() runs inside the tap. No MP4 is fetched here.
export async function lessonCovers(session,ids,clientFor=getClient,preparePlayback=false) {
  if (!ids.length || ids.length>12 || ids.some(id=>!/^\d{3}$/.test(id))) return null;
  const rows=await session(async db=>(await db.query(`
    select collection,lesson_no,cues,guide->>'at' as focus from baby_record.lesson_index
    where collection in ($1,$2) and lesson_no=any($3::text[]) and ready`,
    [collection,olderCollection,ids])).rows);
  const client=await clientFor();
  const covers=await Promise.all(rows.filter(r=>r.cues.length).map(async row=>{
    const {cues,lesson_no:id}=row;
    const target=row.focus==null?cues[Math.floor(cues.length/2)].at:Number(row.focus);
    const i=cues.reduce((best,cue,n)=>Math.abs(cue.at-target)<Math.abs(cues[best].at-target)?n:best,0);
    const root=row.collection===olderCollection?'youzao/4-6m/v1/':'youzao/0-3m/v1/';
    const sign=async path=>(await client.presign(new GetObject({bucket,key:root+path}),{expiresInSeconds:ttl})).url;
    const cover=await sign('assets/'+id+'-'+(i+1)+'.webp');
    return [id,preparePlayback?{cover,video:await sign('videos/'+id+'.mp4')}:cover];
  }));
  return Object.fromEntries(covers);
}
