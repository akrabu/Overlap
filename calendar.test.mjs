import assert from 'node:assert/strict';
import test from 'node:test';
import {calendarResponse} from './calendar.mjs';
import {previewMapLocation, resolveMapLocation} from './maps.mjs';

const day = {id:'day', date:'2099-12-31', time:'', count:2};
const evening = {id:'evening', date:'2099-12-30', time:'18:00', start:'2099-12-31T02:00:00Z', count:2};
const poll = {id:'unique', code:'MINT', title:'Dinner, friends', duration:75, expiresAt:'2100-01-02T00:00:00Z',
  closed:true, winner:null, options:[day, evening], locationLabel:'Home; Upstairs', revision:4};

test('all positive tied leaders download tentative events, including a year-end whole date',async()=>{
  for (const option of poll.options) {
    const response = calendarResponse(poll, option.id);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Content-Disposition'), /attachment/);
    const body = await response.text();
    assert.ok(body.includes('SUMMARY:MAYBE — Dinner\\, friends\r\n'));
    assert.ok(body.includes('LOCATION:Home\\; Upstairs\r\n'));
    assert.ok(body.includes('STATUS:TENTATIVE\r\n'));
    if (option.time) assert.ok(body.includes('DTSTART:20991231T020000Z\r\nDTEND:20991231T031500Z'));
    else assert.ok(body.includes('DTSTART;VALUE=DATE:20991231\r\nDTEND;VALUE=DATE:21000101'));
  }
});

test('a confirmed non-leading option is the only eligible download',async()=>{
  const confirmed = {...poll, winner:'day', options:[{...day,count:0}, evening]};
  assert.equal(calendarResponse(confirmed, 'evening').status,404);
  const body = await calendarResponse(confirmed,'day').text();
  assert.ok(body.includes('SUMMARY:Dinner\\, friends\r\nSTATUS:CONFIRMED'));
  assert.ok(body.includes('UID:unique-day@overlap.akrabu.app'));
});

test('open, expired, zero-vote and unknown options cannot be downloaded',()=>{
  assert.equal(calendarResponse({...poll,closed:false},'day').status,404);
  assert.equal(calendarResponse({...poll,expiresAt:'2000-01-01T00:00:00Z'},'day').status,404);
  assert.equal(calendarResponse({...poll,options:[{...day,count:0}]},'day').status,404);
  assert.equal(calendarResponse(poll,'other').status,404);
});

test('calendar lines fold at 75 octets without splitting emoji or injecting properties',async()=>{
  const title = '🌳'.repeat(40) + '\nDTEND:fake';
  const body = await calendarResponse({...poll,title},'day').text();
  assert.ok(body.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  assert.ok(body.replace(/\r\n /g,'').includes('🌳'.repeat(40)+'\\nDTEND:fake'));
});

test('manual text, named places, query links and pins display appropriate labels',()=>{
  assert.equal(previewMapLocation('By the door',''),'By the door');
  assert.equal(previewMapLocation('', 'https://www.google.com/maps/place/Caf%C3%A9+Hill/@1,1'),'Café Hill');
  assert.equal(previewMapLocation('', 'https://maps.google.co.uk/?q=Hare+Inn'),'Hare Inn');
  assert.equal(previewMapLocation('My spot', 'https://maps.google.com/?q=1.04,-2.0'),'My spot');
  assert.equal(previewMapLocation('', 'https://maps.google.com/?q=1.04,-2.0'),'View on Google Maps');
  assert.throws(()=>previewMapLocation('Caption','https://google.com.example.com/maps'));
});

test('short links resolve labels while redirects outside approved hosts are never fetched',async()=>{
  const short = 'https://maps.app.goo.gl/abc';
  const named = await resolveMapLocation('', short,async()=>Response.redirect('https://www.google.com/maps/place/The+Hill'));
  assert.deepEqual(named,{mapUrl:short,locationLabel:'The Hill'});
  const called = [];
  const fallback = await resolveMapLocation('',short,async url=>{
    called.push(url);
    return Response.redirect('https://other.example/maps/place/Fake');
  });
  assert.deepEqual(called,[short]);
  assert.equal(fallback.locationLabel,'View on Google Maps');
});
