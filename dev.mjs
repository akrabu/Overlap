import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
import {openLocalDB} from './local-db.mjs';
await import('./build.mjs');
const {default:worker} = await import('./dist/server/index.js');
mkdirSync('.local',{recursive:true});
const env={DB:openLocalDB('.local/polls.sqlite')};
const setting=(flag,fallback)=>process.argv.includes(flag)?process.argv[process.argv.indexOf(flag)+1]:fallback;
setInterval(()=>worker.scheduled(null,env,{waitUntil:p=>p.catch(console.error)}),60000).unref();
createServer(async(req,res)=>{
  try {
    const url=new URL(req.url, 'http://' + req.headers.host);
    const opts={method:req.method,headers:req.headers};
    if(!['GET','HEAD'].includes(req.method)){opts.body=req;opts.duplex='half'}
    const response=await worker.fetch(new Request(url,opts),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {res.writeHead(500);res.end('Unable to complete this request.')}
}).listen(Number(setting('--port',process.env.PORT||3000)),setting('--host','127.0.0.1'));
