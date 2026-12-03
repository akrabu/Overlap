import { calendarResponse } from './calendar.mjs';
import { resolveMapLocation } from './maps.mjs';

const day = 86400000;
const clock = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
const stillOpen = `closed = 0 AND cutoff > ${clock} AND expires > ${clock}`;
class ApiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function requireValue(valid, message, status) {
  if (!valid) throw new ApiError(message, status);
}
function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
async function readBody(request) {
  const raw = await request.text();
  requireValue(raw.length <= 96000, 'This form is too large.', 413);
  if (!raw) return {};
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
    return body;
  } catch { throw new ApiError('Please send a valid form.'); }
}
function field(value, limit, required = false) {
  requireValue(value == null || typeof value === 'string', 'Invalid text field.');
  const text = (value || '').trim();
  requireValue(text.length <= limit && (!required || text.length > 0), 'Check the length of the required fields.');
  return text;
}
function number(value, max, label) {
  if (value == null || value === '') return null;
  requireValue(Number.isSafeInteger(value) && value >= 1 && value <= max, `Enter a valid ${label}.`);
  return value;
}
const iso = value => new Date(value).toISOString();
function formatter(zone) {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  } catch { throw new ApiError('Choose a valid event time zone.'); }
}
// Test both nearby offsets so ambiguous fall-back times resolve to the earlier instant.
function localInstant(date, time, format) {
  const input = date + 'T' + (time || '00:00');
  const wall = Date.parse(input + ':00Z');
  requireValue(Number.isFinite(wall) && iso(wall).slice(0,16) === input, 'Choose a valid date and time.');
  const local = instant => {
    const parts = Object.fromEntries(format.formatToParts(instant).map(p => [p.type, p.value]));
    return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
  };
  const candidates = [-day, 0, day].map(delta => {
    const sample = wall + delta;
    const offset = Date.parse(local(sample) + ':00Z') - sample;
    return wall - offset;
  }).filter(instant => local(instant) === input);
  requireValue(candidates.length, 'This local time does not exist in the event time zone. Choose another time.');
  return Math.min(...candidates);
}
async function mapInfo(location, url) {
  try { return await resolveMapLocation(location, url); }
  catch (error) { throw new ApiError(error.message || 'Check the Google Maps link.'); }
}
async function settings(body, previous) {
  const title = field(body.title, 160, true);
  const timeZone = field(body.timeZone, 100, true);
  const format = formatter(timeZone);
  const duration = number(body.duration, 10080, 'duration in minutes');
  const target = number(body.target, 1000000, 'response target');
  const location = field(body.location, 500);
  const mapUrl = field(body.mapUrl, 4096);
  requireValue(Array.isArray(body.options) && body.options.length && body.options.length <= 256, 'Add between 1 and 256 options.');
  const seen = new Set();
  let earliest = Infinity, latest = -Infinity;
  const options = body.options.map(option => {
    const date = option?.date;
    const time = option?.time || '';
    requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && (!time || /^\d{2}:\d{2}$/.test(time)), 'Check each proposed date and time.');
    const start = localInstant(date,time,format);
    const key = date + '/' + time;
    requireValue(!seen.has(key), 'Remove the duplicate date or time.');
    seen.add(key);
    const existing = previous?.options.find(o => o.date === date && o.time === time && o.start === iso(start));
    earliest = Math.min(earliest,start);
    const end = time ? start : localInstant(iso(Date.parse(date + 'T12:00:00Z') + day).slice(0,10), '', format);
    latest = Math.max(latest,end);
    return { id: existing?.id || crypto.randomUUID(), date, time, start: iso(start) };
  }).sort((a,b) => a.start.localeCompare(b.start));
  const expires = latest + day;
  const cutoff = body.cutoff ? Date.parse(body.cutoff) : earliest;
  requireValue(Number.isFinite(cutoff) && cutoff > Date.now() && cutoff <= expires,
    'Choose a future voting deadline at or before this poll expires.');
  const map = await mapInfo(location,mapUrl);
  const config = { title, timeZone, duration, location, ...map, options, customCutoff: body.cutoff ? iso(cutoff) : null };
  return { config, cutoff, expires, target };
}
async function hash(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
}
function randomString(alphabet, length) {
  const result = [];
  while (result.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length))) {
      if (b < 256 - 256 % alphabet.length && result.length < length) result.push(alphabet[b % alphabet.length]);
    }
  }
  return result.join('');
}
export async function purgeExpired(env) {
  await env.DB.batch([env.DB.prepare(`DELETE FROM polls WHERE expires <= ${clock}`),
    env.DB.prepare(`DELETE FROM request_limits WHERE reset <= ${clock}`)]);
}
async function rateLimit(db, req, group, maximum) {
  const period = 60000;
  const reset = (Math.floor(Date.now() / period) + 1) * period;
  const bucket = await hash(group + ':' + (req.headers.get('cf-connecting-ip') || 'local') + ':' + reset);
  const result = await db.prepare('INSERT INTO request_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits').bind(bucket,reset).first();
  requireValue(result.hits <= maximum,'Too many requests. Try again in a minute.',429);
}
async function load(db,code) {
  const row = await db.prepare(`SELECT * FROM polls WHERE code=? AND expires>${clock}`).bind(code).first();
  requireValue(row,'This poll is expired or unavailable.',404);
  return row;
}
async function snapshot(db,code) {
  const [rows, totals, reviewed] = await db.batch([
    db.prepare(`SELECT * FROM polls WHERE code=? AND expires>${clock}`).bind(code),
    ...['choices','reviewed'].map(column => db.prepare(`SELECT j.value AS id, COUNT(*) AS n FROM ballots b
      JOIN polls p ON p.id=b.poll_id JOIN json_each(b.${column}) j WHERE p.code=? GROUP BY j.value`).bind(code))
  ]);
  const row = rows.results[0];
  requireValue(row,'This poll is expired or unavailable.',404);
  const config = JSON.parse(row.config);
  const counts = new Map(totals.results.map(r=>[r.id,r.n]));
  const reviews = new Map(reviewed.results.map(r=>[r.id,r.n]));
  return { ...config, id:row.id, code:row.code, revision:row.revision, total:row.responses, target:row.target,
    cutoff:iso(row.cutoff), expiresAt:iso(row.expires), closed:Boolean(row.closed || row.cutoff <= Date.now()),
    winner:row.winner, options:config.options.map(o=>({...o,count:counts.get(o.id)||0,reviewed:reviews.get(o.id)||0})) };
}
async function createPoll(db,body) {
  const {config, cutoff, expires, target} = await settings(body);
  const id = crypto.randomUUID();
  const passcode = randomString('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',12);
  const digest = await hash(id + ':' + passcode);
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = randomString('ABCDEFGHIJKLMNOPQRSTUVWXYZ',4);
    const created = await db.prepare(`INSERT INTO polls(id,code,secret_hash,config,cutoff,expires,target)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(code) DO NOTHING`).bind(id,code,digest,JSON.stringify(config),cutoff,expires,target).run();
    if (created.meta.changes) return json({ poll:await snapshot(db,code), passcode },201);
  }
  throw new ApiError('Could not allocate a code. Try again.',503);
}
async function vote(db,row,body) {
  requireValue(body.pollId === row.id,'This link belongs to a different poll. Reload the page.',409);
  requireValue(typeof body.token === 'string' && /^[\w-]{20,128}$/.test(body.token),'Your voting session is missing.');
  const name = field(body.name,120,true);
  const options = new Set(JSON.parse(row.config).options.map(o=>o.id));
  const lists = [body.optionIds,body.reviewedIds];
  for (const list of lists) {
    requireValue(Array.isArray(list) && list.length <= 256,'Invalid availability.');
    requireValue(list.every(id=>options.has(id)), 'The options changed. Review the current dates and try again.',409);
  }
  const choices = [...new Set(body.optionIds)];
  const reviewed = [...new Set([...body.reviewedIds,...choices])];
  const voter = await hash(row.id + ':' + body.token);
  const saved = await db.prepare(`INSERT INTO ballots(poll_id,voter,name,choices,reviewed)
    SELECT id,?,?,?,? FROM polls WHERE id=? AND revision=? AND ${stillOpen}
    ON CONFLICT(poll_id,voter) DO UPDATE SET name=excluded.name, choices=excluded.choices, reviewed=excluded.reviewed`)
    .bind(voter,name,JSON.stringify(choices),JSON.stringify(reviewed),row.id,row.revision).run();
  requireValue(saved.meta.changes,'Voting has closed or the options changed. Refresh to see the results.',409);
}
async function organize(db,row,action,body) {
  if (action === 'unlock') return;
  if (action === 'close') {
    await db.prepare('UPDATE polls SET closed=1 WHERE id=?').bind(row.id).run();
    return;
  }
  if (action === 'confirm') {
    requireValue(JSON.parse(row.config).options.some(o=>o.id === body.optionId),'Choose an existing option.');
    const write = await db.prepare(`UPDATE polls SET winner=?,closed=1 WHERE id=? AND revision=? AND (winner IS NULL OR winner=?) AND (closed=1 OR cutoff<=${clock})`)
      .bind(body.optionId,row.id,row.revision,body.optionId).run();
    requireValue(write.meta.changes,'Close voting first, or refresh to see the already confirmed date.',409);
    return;
  }
  const {config,cutoff,expires,target} = await settings(body,JSON.parse(row.config));
  requireValue(body.revision === row.revision,'This event was edited. Reload before saving.',409);
  const write = await db.prepare(`UPDATE polls SET config=?,cutoff=?,expires=?,target=?,revision=revision+1,
    closed=CASE WHEN ? IS NOT NULL AND responses>=? THEN 1 ELSE 0 END
    WHERE id=? AND revision=? AND ${stillOpen}`)
    .bind(JSON.stringify(config),cutoff,expires,target,target,target,row.id,row.revision).run();
  requireValue(write.meta.changes,'Voting closed or another edit was saved. Reload before editing.',409);
}
export async function handleApi(request, env) {
  try {
    const url = new URL(request.url);
    const db = env.DB;
    await purgeExpired(env);
    if (request.method === 'POST') {
      const origin = request.headers.get('origin');
      requireValue(!origin || origin === url.origin,'Request origin is invalid.',403);
    }
    if (url.pathname === '/api/location' && request.method === 'GET') {
      await rateLimit(db,request,'maps',90);
      const map = await mapInfo('',field(url.searchParams.get('url'),4096));
      return json({label:map.locationLabel});
    }
    if (url.pathname === '/api/polls' && request.method === 'POST') {
      await rateLimit(db,request,'create',15);
      return await createPoll(db,await readBody(request));
    }
    const route = /^\/api\/polls\/([a-z]{4})(?:\/(vote|edit|unlock|close|confirm|calendar)(?:\/([\w-]+))?)?\/?$/i.exec(url.pathname);
    requireValue(route,'Unknown route.',404);
    const [,rawCode, action, optionId] = route;
    const code = rawCode.toUpperCase();
    if (request.method === 'GET' && (!action || action === 'calendar')) {
      await rateLimit(db,request,'read',600);
      const poll = await snapshot(db,code);
      return action ? calendarResponse(poll,optionId) : json({poll});
    }
    requireValue(request.method === 'POST' && action && action !== 'calendar' && !optionId,'Unsupported operation.',405);
    await rateLimit(db,request,action === 'vote' ? 'vote' : 'manage',action === 'vote' ? 100 : 30);
    const row = await load(db,code);
    const body = await readBody(request);
    if (action === 'vote') await vote(db,row,body);
    else {
      const token = (request.headers.get('authorization') || '').replace(/^Bearer /i,'').trim().toUpperCase();
      requireValue(token && await hash(row.id + ':' + token) === row.secret_hash,'Incorrect organizer passcode.',403);
      await organize(db,row,action,body);
    }
    return json({poll:await snapshot(db,code)});
  } catch (error) {
    if (!(error instanceof ApiError)) console.error('Poll API failed',error.message);
    return json({error:error instanceof ApiError ? error.message : 'Could not complete this request. Please try again.'},error.status || 500);
  }
}
