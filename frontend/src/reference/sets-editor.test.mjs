import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindSetList} from './sets-editor.js';

function listFixture(){
 const tokens=[];
 const input={value:'',focused:false,focus(){this.focused=true}};
 const button={};
 const values={insertAdjacentHTML(_position,html){
  const value=html.match(/data-value="([^"]+)"/)?.[1];
  assert.ok(value);
  tokens.push({dataset:{value}});
 }};
 const list={
  querySelector(selector){return {'input':input,'.list-add':button,'.list-values':values}[selector]},
  querySelectorAll(selector){assert.equal(selector,'[data-value]');return tokens},
 };
 let count=0;
 bindSetList(list,()=>{count=tokens.length},value=>value);
 return {input,button,tokens,get count(){return count}};
}

test('Add click uses input text rather than the pointer event',()=>{
 const fixture=listFixture();
 fixture.input.value='example.com';
 fixture.button.onclick({type:'click',pointerId:1});
 assert.deepEqual(fixture.tokens.map(token=>token.dataset.value),['example.com']);
 assert.equal(fixture.input.value,'');
 assert.equal(fixture.input.focused,true);
 assert.equal(fixture.count,1);
});

test('Enter adds text through the same list handler',()=>{
 const fixture=listFixture();
 fixture.input.value='one.example, two.example';
 let prevented=false;
 fixture.input.onkeydown({key:'Enter',preventDefault(){prevented=true}});
 assert.equal(prevented,true);
 assert.deepEqual(fixture.tokens.map(token=>token.dataset.value),['one.example','two.example']);
 assert.equal(fixture.input.value,'');
 assert.equal(fixture.count,2);
});
