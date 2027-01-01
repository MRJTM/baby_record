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
