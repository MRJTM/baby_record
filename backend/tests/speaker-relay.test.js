import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {relayKeys,handleEnvelope} from '../speaker-relay.js';

test('中转只访问本机音箱配置，按账号、请求和方向隔离，不转发浏览器凭据',async()=>{
  const keys=relayKeys(randomBytes(32).toString('hex'));
  const id=randomUUID(),account=randomUUID(),browser=randomUUID();
  const envelope={method:'POST',body:{action:'login',baby:randomUUID(),cookie:'ignored'},browser,expires:Date.now()+30000};
  const row={id,account_id:account,request:keys.cipher(envelope,id,account,'request')};
  const send=async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:18787/api/local-speaker');
    assert.equal(opts.headers['x-baby-account'],account);
    assert.doesNotMatch(JSON.stringify(opts),/ignored/);
    return Response.json({state:'scan',image:'private image'});
  };
  const out=await handleEnvelope(keys,row,send);
  assert.doesNotMatch(out,/private image/);
  assert.equal(keys.cipher(out,id,account,'response',true).body.state,'scan');
  for (const patch of [{id:randomUUID()},{account_id:randomUUID()},{request:out}])
    await assert.rejects(handleEnvelope(keys,{...row,...patch},send));
  for (const patch of [{expires:1},{method:'PUT'},{body:{action:'other'}}])
    await assert.rejects(handleEnvelope(keys,{...row,request:keys.cipher({...envelope,...patch},id,account,'request')},send));
});

test('手机端启用小漪的选择通过中转到达 Mac，旧版绑定默认关闭',async()=>{
  const keys=relayKeys(randomBytes(32).toString('hex'));
  for (const opt of [true,false,undefined,'true']) {
    const id=randomUUID(),account=randomUUID(),browser=randomUUID();
    const body={action:'bind',id:randomUUID(),baby:randomUUID(),devices:[randomUUID()],voiceChat:opt};
    const request=keys.cipher({method:'POST',browser,expires:Date.now()+30000,body},id,account,'request');
    await handleEnvelope(keys,{id,account_id:account,request},async (url,opts)=>{
      assert.equal(JSON.parse(opts.body).voiceChat,opt===true);
      return Response.json({state:'active'});
    });
  }
});
