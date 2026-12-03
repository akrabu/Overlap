import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('./theme.js',import.meta.url),'utf8');
function page(storage, dark) {
  const events = {};
  const target = () => ({addEventListener(name,fn){events[name]=fn}});
  const selector = target();
  const media = {...target(),matches:dark};
  const root = {dataset:{}};
  const document = {...target(),documentElement:root,getElementById:()=>selector,querySelector:()=>({})};
  runInNewContext(script,{localStorage:storage,matchMedia:()=>media,window:target(),document});
  const updateSystem=events.change;
  events.DOMContentLoaded();
  return {root,selector,select(value){selector.value=value;events.change()},system(value){media.matches=value;updateSystem()},storage:events.storage};
}
test('system changes, manual override, reload, cross-tab changes and reset',()=>{
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const p=page(storage,true);
  assert.equal(p.root.dataset.theme,'dark');
  p.system(false);assert.equal(p.root.dataset.theme,'light');
  p.select('dark');p.system(false);assert.equal(p.root.dataset.theme,'dark');
  const next=page(storage,false);assert.equal(next.selector.value,'dark');
  next.select('light');assert.equal(page(storage,true).root.dataset.theme,'light');
  next.select('system');assert.equal(values.size,0);
  p.storage({key:'overlap:theme',newValue:null});assert.equal(p.selector.value,'system');
  assert.equal(p.root.dataset.theme,'light');
});
test('blocked storage still allows a tab-local choice',()=>{
  const p=page({},true);p.select('light');assert.equal(p.root.dataset.theme,'light');
});
