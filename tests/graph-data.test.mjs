import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = await readFile(new URL('../history/js/features/graph-data.js', import.meta.url), 'utf8');
const { indexGraph } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
test('graph links only people sharing the same record, even when record IDs repeat', () => {
  const chars = [{name:'甲',nicknames:[]},{name:'乙',nicknames:['小乙']},{name:'丙',nicknames:[]}];
  const result = indexGraph([{id:1,title:'甲与小乙',content:''},{id:1,title:'丙',content:''}], chars);
  assert.deepEqual(result.counts,[1,1,1]);
  assert.deepEqual(result.pairs,[{first:0,second:1,count:1}]);
});
test('graph handles empty and large isolated sets', () => {
  assert.deepEqual(indexGraph([],[]), {counts:[],pairs:[]});
  const chars = Array.from({length:200},(_,i)=>({name:`人物${i}`,nicknames:[]}));
  const result = indexGraph([], chars);
  assert.equal(result.counts.length, 200);
  assert.equal(result.pairs.length, 0);
});
