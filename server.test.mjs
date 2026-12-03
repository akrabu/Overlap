import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleApi, purgeExpired} from './server.mjs';
import {openLocalDB} from './local-db.mjs';

function setup(t) {
  const DB = openLocalDB();
  t.after(()=>DB.close());
  async function api(path, body, secret) {
    const request = new Request('https://example.org/api/polls'+path, {method:body ? 'POST':'GET',
      headers:secret ? {authorization:'Bearer '+secret} : {},
      body:body ? JSON.stringify(body) : null});
    const res = await handleApi(request,{DB});
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return {status:res.status,...(typeof data === 'string'?{text:data}:data)};
  }
  return {api,DB};
}
const options = [{date:'2099-04-05',time:'20:00'}, {date:'2099-04-06',time:''}];
const config = {title:'Dinner',timeZone:'America/Los_Angeles',options};
const ballot = (poll,ids) => ({pollId:poll.id,name:'Kim',token:crypto.randomUUID(),reviewedIds:poll.options.map(o=>o.id),optionIds:ids});

test('consistent time zone, review status, manual close and winner',async t=>{
  const {api} = setup(t);
  const {poll,passcode} = await api('',config);
  assert.equal(poll.cutoff,'2099-04-06T03:00:00.000Z');
  assert.equal(poll.expiresAt,'2099-04-08T07:00:00.000Z');
  const route='/'+poll.code.toLowerCase();
  const first = poll.options[0].id;
  const vote=ballot(poll,[first]);
  let result = await api(route+'/vote',vote);
  assert.equal(result.poll.options[0].count,1);
  result = await api(route+'/edit',{...config,revision:1,options:[...options,{date:'2099-04-07',time:'09:00'}]},passcode);
  assert.equal(result.poll.options[0].id,first);
  assert.equal(result.poll.options[2].reviewed,0);
  assert.equal(result.poll.options[0].reviewed,1);
  assert.equal((await api(route+'/edit',{...config,revision:1},passcode)).status,409);
  assert.equal((await api(route+'/vote',{...vote,pollId:'old'})).status,409);
  assert.equal((await api(route+'/close',{},'bad')).status,403);
  assert.equal((await api(route+'/close',{},passcode)).poll.closed,true);
  assert.equal((await api(route+'/vote',vote)).status,409);
  assert.match((await api(route+'/calendar/'+first)).text,/MAYBE/);
  const other = result.poll.options[1].id;
  assert.equal((await api(route+'/confirm',{optionId:other},passcode)).poll.winner,other);
  assert.equal((await api(route+'/calendar/'+first)).status,404);
  assert.match((await api(route+'/calendar/'+other)).text,/SUMMARY:Dinner/);
  assert.equal((await api(route+'/confirm',{optionId:first},passcode)).status,409);
  assert.equal((await api(route)).poll.winner,other);
});
test('revisions and concurrent final ballots',async t=>{
  const {api} = setup(t);
  const {poll} = await api('',{...config,target:2});
  const route='/'+poll.code+'/vote';
  const original=ballot(poll,[]);
  assert.equal((await api(route,original)).poll.total,1);
  assert.equal((await api(route,{...original,optionIds:[poll.options[0].id]})).poll.total,1);
  const results=await Promise.all([api(route,ballot(poll,[])),api(route,ballot(poll,[]))]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const final=(await api('/'+poll.code)).poll;
  assert.equal(final.closed,true);
  assert.equal(final.total,2);
  assert.equal(final.winner,null);
});
test('deadline applies to open forms and expiry deletes dependent ballots',async t=>{
  const {api,DB}=setup(t);
  const {poll}=await api('',config);
  await api('/'+poll.code+'/vote',ballot(poll,[]));
  DB.prepare('UPDATE polls SET cutoff=0 WHERE id=?').bind(poll.id).run();
  assert.equal((await api('/'+poll.code+'/vote',ballot(poll,[]))).status,409);
  DB.prepare('UPDATE polls SET expires=0 WHERE id=?').bind(poll.id).run();
  await purgeExpired({DB});
  assert.equal(DB.prepare('SELECT COUNT(*) n FROM ballots').first().n,0);
  assert.equal((await api('/'+poll.code)).status,404);
});
