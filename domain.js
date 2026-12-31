import { TABLES } from './tables.js';

// Port JavaScript des règles métier Python MAEL, hors Wi-Fi, scanners image/virtuels et tri géométrique.
const safeChar = ch => /[\p{L}\p{M}\p{N}\p{P}\p{S}]/u.test(ch) || /\p{Zs}/u.test(ch);
const hex = cp => cp.toString(16).toUpperCase().padStart(4, '0');
function validateQR(s) {
  let i=0; for (const ch of s) { const cp=ch.codePointAt(0); if (!safeChar(ch)) {
    const cat=cp>=0xD800&&cp<=0xDFFF?'Cs':cp>0x10FFFF?'Cn':cp===0x0A||cp===0x0D?'Cc':cp===0x200B||cp===0x200D||cp===0xFEFF?'Cf':cp===0x2028?'Zl':cp===0x2029?'Zp':cp>=0xE000&&cp<=0xF8FF?'Co':'Cn';
    throw new Error(`Caractère interdit à la position ${i} : '${ch}' (U+${hex(cp)}, catégorie ${cat}). Seules les catégories L, M, N, P, S, Zs sont autorisées.`);
  } i++; }
}
function shiftSafe(cp,dir) { for(let n=cp+dir;n>=0&&n<=0x10FFFF;n+=dir) { if(n>=0xD800&&n<=0xDFFF) continue; if(safeChar(String.fromCodePoint(n))) return n; } throw new Error(dir>0?'Aucun code autorisé trouvé en avançant (on a dépassé la fin d’Unicode).':'Aucun code autorisé trouvé en reculant (on est descendu sous zéro).'); }
function unshuffle(a) { const h=Math.floor(a.length/2), out=[]; if(a.length%2===0){for(let i=h-1;i>=0;i--)out.push(a[i],a[i+h]);}else{for(let i=h;i>=0;i--){out.push(a[i]);if(i>0)out.push(a[h+i]);}}return out; }
export function deobfus(s) { validateQR(s); const a=Array.from(s).map(c=>String.fromCodePoint(shiftSafe(c.codePointAt(0),-1))); return unshuffle(a).join(''); }
export function enobfus(s) { validateQR(s); const a=Array.from(s).map(c=>String.fromCodePoint(shiftSafe(c.codePointAt(0),1))); const mixed=[...a.filter((_,i)=>i%2===1),...a.filter((_,i)=>i%2===0)].reverse(); return mixed.join(''); }

const PREFIX={gd:'/gd/',nc:'/nc/',ls:'/ls/'};
export function parsePayload(rawText) {
  const decoded=deobfus(rawText);
  for(const mode of ['gd','nc','ls']) if(decoded.startsWith(PREFIX[mode])&&decoded.slice(PREFIX[mode].length)) {
    const id=decoded.slice(PREFIX[mode].length);
    return {kind:'cloud',raw:rawText,mode,id,original:decoded};
  }
  let text=decoded, mode='lire'; if(text.endsWith('#d')){mode='dicter';text=text.slice(0,-2);}else if(text.endsWith('#e')){mode='epeler';text=text.slice(0,-2);}else if(text.endsWith('#c')){mode='cacher';text=text.slice(0,-2);}
  let lang='fr'; if(text.startsWith('<')){const end=text.indexOf('>');if(end!==-1){lang=text.slice(1,end);text=text.slice(end+1);}}
  return {kind:'tts',raw:rawText,original:decoded,text,lang,mode};
}

const KEY={cacher:'Mode cacher',dicter:'Mode dicter',epeler:'Mode Epeler',unavailable:'Mode epeler non implemente',emoji:'Mode epeler emoji',drive:'Mode Drive',download:'Mode mp3 telechargement ',error:'Mode mp3 erreur ',unknownLang:'Langue inconnue',unknownMode:'Mode non géré'};
export function message(key,lang='fr') { const name=KEY[key]||key, short=lang?(lang.length>=2?lang.slice(0,2).toLowerCase():lang.toLowerCase()):'fr'; return TABLES.translations[short]?.[name] ?? TABLES.translations.fr?.[name] ?? name; }
const emojicp=cp=>cp===0x200D||cp===0xFE0F||(cp>=0x1F3FB&&cp<=0x1F3FF)||(cp>=0x1F1E6&&cp<=0x1F1FF)||(cp>=0x1F300&&cp<=0x1FAFF)||(cp>=0x2600&&cp<=0x27BF);
function normalizeLang(raw){if(raw==null)return null;const v=raw.trim().replace(/^[<>"'«»]+|[<>"'«»]+$/g,'').trim();return v||null;}
function resolveLang(k){if(k==null)return TABLES.lang_tts.fr?.[1]??null; const exact=TABLES.lang_tts[k]?.[1]; if(exact!=null)return exact; const ref=k.slice(0,2).toLowerCase(); return TABLES.lang_tts[ref]?.[1]??null;}
const epelFor=lang=>TABLES.epel_tts[`epel_tts_${lang?lang.slice(0,2).toLowerCase():''}`]||null;
function fallback(item,key){const k=normalizeLang(item.lang), msgKey=KEY[key]||key, short=k?(k.length>=2?k.slice(0,2).toLowerCase():k.toLowerCase()):'fr', displayLang=k&&TABLES.lang_tts[k]&&Object.hasOwn(TABLES.translations[short]||{},msgKey)?k:'fr';return {settings:{lang:displayLang},to_pronounce:[' '],to_show:message(key,displayLang),list_gds:[' '],mode:'lire'};}
const TOKEN_RE=/[\p{L}\p{N}_\u0300-\u036f]+(?:['’ʼ][\p{L}\p{N}_\u0300-\u036f]+)*(?:[-‐‑][\p{L}\p{N}_\u0300-\u036f]+(?:['’ʼ][\p{L}\p{N}_\u0300-\u036f]+)*)*|…|\.{3,}|[^\p{L}\p{N}_\s]/gu;
const COMPOSED={fr:['au fur et à mesure','à moins que','à cause de','au-dessus de','en face de','tout de suite','ainsi que','alors que','après que','attendu que','aussitôt que','autant que','avant que','bien que','cependant que','dès que','de même que','de sorte que','depuis que','grâce à','parce que','pendant que','pourvu que','selon que','si bien que','tant que','tandis que','vu que','en effet','peu à peu','de temps en temps']};
function segments(text,lang){const ref=(lang||'fr').slice(0,2).toLowerCase(), phrases=COMPOSED[ref]||[]; if(!text)return[]; if(!phrases.length)return text.match(TOKEN_RE)||[]; const sorted=[...phrases].sort((a,b)=>b.length-a.length), re=new RegExp(`(?<![\\p{L}\\p{N}_])(?:${sorted.map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/ /g,'\\s+')).join('|')})(?![\\p{L}\\p{N}_])`,'giu'); const out=[];let start=0,m; while((m=re.exec(text))){out.push(...(text.slice(start,m.index).match(TOKEN_RE)||[]),m[0]);start=m.index+m[0].length;}out.push(...(text.slice(start).match(TOKEN_RE)||[]));return out;}
// Pause Dicter dérivée de la graphie source, pas du texte de ponctuation prononcé.
export function dicterPauseMs(originalGroup, factor = 0.3) {
  const codePoints = Array.from(String(originalGroup ?? '')).length;
  return Math.max(300, Math.min(4000, codePoints * factor * 1000));
}

// Ordonnanceur pur pour validation simulée et intégration du moteur TTS.
export async function runDicterSequence({ spokenGroups, originalGroups, slow = false, speak, wait, isCurrent = () => true }) {
  const spoken = Array.from(spokenGroups || []);
  const original = Array.from(originalGroups || []);
  if (spoken.length !== original.length) throw new Error('Les groupes Dicter prononcés et originaux doivent correspondre.');
  for (let i = 0; i < spoken.length; i++) {
    if (!isCurrent() || !(await speak(spoken[i], 1)) || !isCurrent()) return false;
    if (slow) {
      if (!(await wait(1000)) || !isCurrent()) return false;
      if (!(await speak(spoken[i], 0.7)) || !isCurrent()) return false;
    }
    if (!(await wait(dicterPauseMs(original[i], slow ? 0.5 : 0.3))) || !isCurrent()) return false;
  }
  return true;
}

export function buildSetup(item){const key=normalizeLang(item.lang), resolved=resolveLang(key); if(resolved==null)return fallback(item,'unknownLang'); const lang2=(item.lang||'fr').slice(0,2).toLowerCase();
  if(item.mode==='dicter'||item.mode==='epeler') { if(Array.from(item.text,c=>emojicp(c.codePointAt(0))).some(Boolean))return fallback(item,'emoji');const d=epelFor(item.lang);if(!d)return fallback(item,'unavailable');
    if(item.mode==='epeler')return {settings:{lang:resolved},to_pronounce:Array.from(item.text,ch=>Object.hasOwn(d,ch)?d[ch]:ch),to_show:message('epeler',item.lang),mode:'epeler'};
    const gs=segments(item.text,item.lang), p=gs.map(g=>g==='...'&&Object.hasOwn(d,'…')?d['…']:Array.from(g).every(c=>/\p{P}/u.test(c))?(Object.hasOwn(d,g)?d[g]:g):g);return {settings:{lang:resolved},to_pronounce:p,to_show:message('dicter',item.lang),list_gds:gs,mode:'dicter'};
  }
  if(item.mode==='lire')return {settings:{lang:resolved},to_pronounce:[item.text],to_show:item.text,mode:'lire'};
  if(item.mode==='cacher')return {settings:{lang:resolved},to_pronounce:[item.text],to_show:message('cacher',item.lang),mode:'cacher'};
  return fallback(item,'unknownMode');
}

export function normalizeSourceUrls(text){const gd=/https?:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)(?:\/view)?(?:[?#][^\s]*)?/ig; text=text.replace(gd,'/gd/$1');const ls=/^https:\/\/fichiers\.numerique\.gouv\.fr\/explorer\/items\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/[^?#\s]*)?$/i;const m=text.match(ls);return m?`/ls/${m[1]}`:text;}
export function cloudUrl(mode,id){if(!id)throw new Error("L'identifiant cloud non vide est requis.");if(mode==='gd')return `https://mael-gdrive-audio.mael-phrase.workers.dev/audio/${encodeURIComponent(id)}`;if(mode==='ls')return `https://fichiers.numerique.gouv.fr/api/v1.0/items/${encodeURIComponent(id)}/download/`;if(mode==='nc')throw new Error("Le fournisseur 'nc' est réservé mais non configuré.");throw new Error(`Fournisseur cloud inconnu : '${mode}'`);}
export function toDict(setup){return {settings:{lang:setup.settings.lang},to_pronounce:[...setup.to_pronounce],to_show:setup.to_show};}
