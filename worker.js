export default {
  async fetch(request,env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return handleApi(request,env);
    if (!['HEAD','GET'].includes(request.method)) return new Response(null,{status:405});
    const page = path==='/' || path==='/create' || /^\/[a-z]{4}\/?$/i.test(path);
    const file = page ? '/index.html' : path;
    if (!Object.hasOwn(assets,file)) return new Response('Page unavailable',{status:404});
    const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};
    return new Response(request.method==='HEAD'?null:assets[file],{headers:{
      'Content-Type':types[file.split('.').pop()]+'; charset=utf-8',
      'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'
    }});
  },
  scheduled(controller,env,ctx) { ctx.waitUntil(purgeExpired(env)); }
};
