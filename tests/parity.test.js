import assert from 'node:assert/strict';
import { fetchCloudAudio } from '../cloud-audio.js';
import { enobfus, deobfus, parsePayload, buildSetup, cloudUrl, normalizeSourceUrls, toDict } from '../domain.js';
const enc=s=>enobfus(s);
assert.equal(enc('hello'),'pmimf'); assert.equal(deobfus('pmimf'),'hello');
for (const text of ['', 'A', 'MAEL', 'été', '😀']) {
  if (text==='😀') continue; // QR source rejects unsupported/control category but accepts emoji symbol
  assert.equal(deobfus(enobfus(text)),text);
}
assert.equal(deobfus(enc('😀')),'😀');
let x=parsePayload('pmimf'); assert.deepEqual([x.original,x.text,x.lang,x.mode],['hello','hello','fr','lire']);
x=parsePayload(enc('Hi#e')); assert.deepEqual([x.mode,x.text],['epeler','Hi']);
x=parsePayload(enc('a#d#e')); assert.deepEqual([x.mode,x.text],['epeler','a#d']);
x=parsePayload(enc('<esESP>« Qué lindo »')); assert.deepEqual([x.lang,x.text],['esESP','« Qué lindo »']);
x=parsePayload(enc('/gd/abc#d')); assert.deepEqual([x.kind,x.mode,x.id],['cloud','gd','abc#d']);
x=parsePayload(enc('/nc/abc#d')); assert.deepEqual([x.kind,x.id],['cloud','abc#d']);
let setup=buildSetup(parsePayload(enc('hello'))); assert.deepEqual(setup.to_pronounce,['hello']); assert.equal(setup.to_show,'hello');
setup=buildSetup(parsePayload(enc('bonjour#c'))); assert.equal(setup.to_show,'👂 Écoute bien.');
setup=buildSetup(parsePayload(enc('bonjour#d'))); assert.deepEqual(setup.list_gds,['bonjour']); assert.equal(setup.to_show,'🖉 Écris la dictée.');
setup=buildSetup(parsePayload(enc('abc#e'))); assert.deepEqual(setup.to_pronounce,['a','b','c']);
setup=buildSetup(parsePayload(enc('z😀#e'))); assert.equal(setup.to_show,'⚠ MAEL ne traite pas les émojis'); assert.deepEqual(setup.to_pronounce,[' ']);
const fallback=buildSetup({...parsePayload(enc('hello')),lang:'xx'}); assert.equal(fallback.to_show,'⚠ Langue inconnue'); assert.deepEqual(fallback.to_pronounce,[' ']);
setup=buildSetup(parsePayload(enc('au fur et à mesure, puis va-t’en...#d')));assert.deepEqual(setup.list_gds,['au fur et à mesure',',','puis','va-t’en','...']);
assert.deepEqual(toDict(fallback),{settings:{lang:'fr'},to_pronounce:[' '],to_show:'⚠ Langue inconnue'});
assert.equal(normalizeSourceUrls('https://drive.google.com/file/d/abc/view'),' /gd/abc'.trim());
assert.equal(cloudUrl('gd','a+b /'),'https://mael-gdrive-audio.mael-phrase.workers.dev/audio/a%2Bb%20%2F');
assert.equal(cloudUrl('ls','a+b /'),'https://fichiers.numerique.gouv.fr/api/v1.0/items/a%2Bb%20%2F/download/');
assert.throws(()=>cloudUrl('nc','id'),/non configuré/);
assert.equal(cloudUrl('ls','a+b /'),'https://fichiers.numerique.gouv.fr/api/v1.0/items/a%2Bb%20%2F/download/');
const fakeBlob={type:'audio/mpeg'}; let requestedUrl;
const received=await fetchCloudAudio('gd','a+b /',async url=>{requestedUrl=url;return {ok:true,blob:async()=>fakeBlob};});
assert.equal(requestedUrl,'https://mael-gdrive-audio.mael-phrase.workers.dev/audio/a%2Bb%20%2F');
assert.equal(received,fakeBlob);
await assert.rejects(()=>fetchCloudAudio('gd','id',async()=>({ok:false,status:403})),/HTTP 403/);
const order=['B','A'].map(s=>parsePayload(enc(s))).map(i=>i.text); assert.deepEqual(order,['B','A']);
console.log('All domain parity tests passed.');
