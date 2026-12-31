import { Client, StaticCredentialsProvider, GetObject } from '@alicloud/oss-v2';
import { collection } from './lessons.js';

const bucket='baby-record-lessons-hz-8d36f2';
const root='youzao/0-3m/v1/';
const ttl=600;
let cached;

async function getClient(uid,oidc) {
  if (!/^\d{10,20}$/.test(uid) || !oidc) throw new Error('Unavailable identity');
  if (cached?.uid===uid && cached.until>Date.now()) return cached.client;
  // STS verifies the Vercel issuer, audience and production project subject.
  // Neither the assertion nor temporary secrets go into URLs, the DB or logs.
  const params=new URLSearchParams({Action:'AssumeRoleWithOIDC',Version:'2015-04-01',Format:'JSON',
    Timestamp:new Date().toISOString().replace(/\.\d+Z$/,'Z')});
  const reply=await fetch('https://sts.cn-hangzhou.aliyuncs.com/?'+params, {
    method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({
      RoleArn:'acs:ram::'+uid+':role/babyrecordlessonreader',RoleSessionName:'baby-lessons',
      OIDCProviderArn:'acs:ram::'+uid+':oidc-provider/BabyRecordVercelProd',
      OIDCToken:oidc,DurationSeconds:'3600'})
  });
  const result=await reply.json();
  if (!reply.ok || !result.Credentials) {
    const code=String(result.Code || '');
    // Check configuration drift without logging any identity claims or credentials.
    let mismatch='format';
    try {
      const claims=JSON.parse(Buffer.from(oidc.split('.')[1],'base64url'));
      const expected={iss:'https://oidc.vercel.com/cao-zhijies-projects',aud:'https://vercel.com/cao-zhijies-projects',
        sub:'owner:cao-zhijies-projects:project:baby-record:environment:production'};
      mismatch=Object.keys(expected).filter(k=>claims[k]!==expected[k]).join('.') || 'none';
    } catch {}
    const reason=/No such OIDC Provider/i.test(result.Message)?'provider':
      /There is no permission/i.test(result.Message)?'permission':
      /fingerprint|certificat/i.test(result.Message)?'certificate':
      /connect|url|jwks/i.test(result.Message)?'discovery':'unknown';
    console.error('播放身份校验',mismatch+'.'+reason);
    throw Object.assign(new Error('Playback unavailable'),{reason,code:/^[a-zA-Z.]{1,64}$/.test(code)?code:'STS'});
  }
  const {AccessKeyId,AccessKeySecret,SecurityToken,Expiration}=result.Credentials;
  if (!SecurityToken || !AccessKeyId || !AccessKeySecret) throw new Error('Missing STS credentials');
  const client=new Client({region:'cn-hangzhou',credentialsProvider:new StaticCredentialsProvider(AccessKeyId,AccessKeySecret,SecurityToken)});
  cached={uid,client,until:Date.parse(Expiration)-(ttl+60)*1000};
  return client;
}

export async function playback(session,n,oidc,clientFor=getClient) {
  if (!/^\d{3}$/.test(n)) return null;
  const data=await session(async db=>(await db.query(`select i.cues,i.guide,s.cloud_account from baby_record.lesson_index i
    join baby_record.lesson_storage s using (collection) where i.collection=$1 and i.lesson_no=$2 and i.ready`,[collection,n])).rows[0]);
  if (!data) return null;
  const client=await clientFor(data.cloud_account,oidc);
  const url=async path=>(await client.presign(new GetObject({bucket,key:root+path}),{expiresInSeconds:ttl})).url;
  const frames=await Promise.all(data.cues.map(async (cue,i)=>({at:cue.at,image:await url('assets/'+n+'-'+(i+1)+'.webp')})));
  return {video:await url('videos/'+n+'.mp4'),start:data.guide?.at ?? frames[0].at,frames};
}
