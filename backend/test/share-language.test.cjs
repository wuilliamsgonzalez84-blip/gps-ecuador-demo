'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sharePage}=require('../share-routes.cjs');
test('share page presents selected language without external scripts or auto map requests',()=>{
 for(const [lang,title,button] of [['es','Ubicación compartida temporalmente','Actualizar'],['en','Temporarily shared location','Refresh']]){
  const html=sharePage('noncefixture',lang);
  assert.ok(html.includes('<html lang="'+lang+'">'));
  assert.ok(html.includes(title));assert.ok(html.includes('>'+button+'</button>'));
  assert.ok(!html.includes('<script src='));
  assert.ok(html.includes('location.hash.slice(1)'));
  assert.doesNotThrow(()=>new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]));
 }
});
