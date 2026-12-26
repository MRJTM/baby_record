// Outbound only. This companion never listens on a public port.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {relayTransaction} from './database.js';
import {relayKeys,handleEnvelope} from './speaker-relay.js';

const keys=relayKeys(readFileSync(join(homedir(),'.config/baby-record/relay.key'),'utf8').trim());
const query=(sql,args)=>relayTransaction(keys.access,db=>db.query(sql,args));
let fastUntil=0;
async function dispatch(row) {
  const {id,account_id}=row;
  let response;
  try {
    response=await handleEnvelope(keys,row);
  } catch {
    response=keys.cipher({status:503,body:{error:'家庭 Mac 暂时无法连接音箱服务，请稍后重试。'}},id,account_id,'response');
  }
  await query('update baby_record.speaker_relay set response=$1 where id=$2 and destination=$3 and expires_at>now()',
    [response,id,keys.destination]);
}
let errors=0;
for (;;) {
  try {
    const {rows}=await query(`with expired as (
        delete from baby_record.speaker_relay where destination=$1 and expires_at<=now()
      ), jobs as (
        select id from baby_record.speaker_relay where destination=$1 and expires_at>now() and not claimed
        order by expires_at limit 5 for update skip locked
      ) update baby_record.speaker_relay set claimed=true where id in (select id from jobs)
        returning id,account_id,request`,[keys.destination]);
    if (rows.length) {
      fastUntil=Date.now()+14000;
      await Promise.all(rows.map(dispatch));
    }
    errors=0;
  } catch (e) {
    if (!errors++) console.error('音箱配置中转暂不可用',e.code||e.name);
  }
  await delay(errors?Math.min(30000,2000*errors):Date.now()<fastUntil?420:2500);
}
