import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = await readFile(new URL('../history/js/features/graph-data.js', import.meta.url), 'utf8');
const { indexGraph, recordMatchesCharacter, formatNoteLines } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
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

test('manual character IDs override text matching, including empty lists', () => {
  const chars = [{id:1,name:'甲',nicknames:[]},{id:2,name:'乙',nicknames:['小乙']}];
  assert.equal(recordMatchesCharacter({title:'甲',related_character_ids:[2]}, chars[0]),false);
  assert.equal(recordMatchesCharacter({title:'甲',related_character_ids:'[2]'}, chars[1]),true);
  assert.equal(recordMatchesCharacter({title:'甲',related_character_ids:[]}, chars[0]),false);
  assert.equal(recordMatchesCharacter({title:'小乙',related_character_ids:null}, chars[1]),true);
  assert.deepEqual(indexGraph([{title:'甲',related_character_ids:[2]}],chars).counts,[0,1]);
});
test('notes use ASCII commas as line separators without splitting Chinese punctuation', () => {
  assert.equal(formatNoteLines('甲，乙, 丙,丁\n戊'),'甲，乙\n丙\n丁\n戊');
});
