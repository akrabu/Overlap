import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const assets = {};
for (const file of ['index.html','mark.svg','theme.js','theme.css','app.js','base.css','editor.js','editor.css','poll.js','poll.css']) {
  assets['/'+file] = await readFile(file,'utf8');
}
// Inline the small fixed graph so Sites receives a single Worker ES module.
const modules = [];
for (const [file, exports] of [['calendar',['calendarResponse']],['maps',['resolveMapLocation']],['server',['handleApi','purgeExpired']]]) {
  const source = await readFile(file+'.mjs','utf8');
  modules.push('const {'+exports.join(',')+'} = (() => {\n'+source.replace(/^import .*;\n/gm,'').replace(/^export /gm,'')+'\nreturn {'+exports.join(',')+'};\n})();');
}
const handler = await readFile('worker.js','utf8');
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js', modules.join('\n')+'\nconst assets='+JSON.stringify(assets)+';\n'+handler);
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/drizzle',{recursive:true});
await cp('wrangler.json','dist/server/wrangler.json');
