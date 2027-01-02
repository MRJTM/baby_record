import test from 'node:test';
import assert from 'node:assert/strict';
import {browseLessons,collection,olderCollection} from '../lessons.js';
import {lessonCovers} from '../playback.js';
import {webSource} from '../../deploy/web-files.mjs';
import {stat} from 'node:fs/promises';

const rows=[
  {lesson_no:'003',title:'原片',collection,skill:'沟通能力',min_month:0,max_month:3,cues:[{at:3,words:['声音']},{at:7,words:[]}]},
  {lesson_no:'415',title:'练习',collection:olderCollection,skill:'大运动能力',min_month:4,max_month:6,
    cues:[{at:1,words:['听']},{at:10,words:['练习']}],guide:{action:'替代玩法',reference:'注意',terms:['节奏'],silent:true},focus:'2'}
];
test('authenticated index strips raw cues, preserves silent videos, and distinguishes reference originals',async()=>{
  const list=await browseLessons({query:async(sql,args)=>{
    assert.match(sql,/and ready/);
    assert.deepEqual(args,[collection,olderCollection,null]);
    return {rows};
  }});
  assert.equal(list.length,2);
  assert.match(list[0].caution,/查阅/);
  assert.deepEqual(list[0].terms,['声音']);
  assert.equal(list[1].caution,'注意');
  assert.equal(list[1].silent,true);
  assert.deepEqual(list[1].terms,['节奏','听','练习']);
  assert.ok(list.every(x=>!x.cues && !x.video && !x.guide && !x.collection));
});
test('cover requests are bounded and use ready IDs from the correct collection',async()=>{
  const requests=[];
  const signer=()=>({presign:async(req,options)=>{
    assert.equal(options.expiresInSeconds,600);
    requests.push(req.input.key);
    return {url:'example'};
  }});
  const session=fn=>fn({query:async(sql,args)=>{
    assert.match(sql,/and ready/);
    assert.deepEqual(args[2],['003','415','999']);
    return {rows};
  }});
  for (const ids of [[],['123.mp4'],['../'],Array(13).fill('003')])
    assert.equal(await lessonCovers(session,ids,signer),null);
  const result=await lessonCovers(session,['003','415','999'],signer);
  assert.deepEqual(result,{'003':'example','415':'example'});
  assert.deepEqual(requests,['youzao/0-3m/v1/assets/003-2.webp','youzao/4-6m/v1/assets/415-1.webp']);
  requests.length=0;
  const prepared=await lessonCovers(session,['003','415','999'],signer,true);
  assert.deepEqual(Object.keys(prepared).sort(),['003','415']);
  assert.deepEqual(prepared['415'],{cover:'example',video:'example'});
  assert.deepEqual(requests.filter(k=>k.endsWith('.mp4')).sort(),['youzao/0-3m/v1/videos/003.mp4','youzao/4-6m/v1/videos/415.mp4']);
});
test('all nine audio loops and toolbox code ship in the allowlisted site build',async()=>{
  for (const id of ['white','soft','shush','womb','rain','sea','lull','brook','dryer']) {
    const file=webSource('sound-'+id+'.mp3');
    assert.ok((await stat(new URL('../../'+file,import.meta.url))).size>10000);
  }
  assert.equal(webSource('toolbox.js'),'front/web/toolbox.js');
  assert.equal(webSource('sound-private.mp3'),null);
  for (const id of ['hush','pulse','water']) assert.equal(webSource('sound-'+id+'.mp3'),null);
});
