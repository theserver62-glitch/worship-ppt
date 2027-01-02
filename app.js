import {buildSlides,drawSlide,legacyNotices,newsSlides,seasonOf} from './render.js';
import {exportPpt} from './pptout.js';
import {splitScore} from './scoresplit.js';
import {mergePpt} from './pptmerge.js';
const $=s=>document.querySelector(s), app=$('#app'), escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const chevron='<svg class="chevron" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const arrow='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const routeNames=['Main','Word','Songs','People','Media','Notice','Make'],labels=['처음','말씀','찬양','섬기는 사람','설교 자료','광고','확인하고 만들기'];
let key,assets,d,plan=[],generation=0,busy=false,toastTimer,view={dateOther:false,q:'',songTab:'all',open:'passages-0',errors:{}};
const decoder=new TextDecoder(),encoder=new TextEncoder(),from64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const cache=new Map(),images=new Map(),urls=new Map(),books=new Map();
const db=new Promise((resolve,reject)=>{const r=indexedDB.open('예배PPT-파일',1);r.onupgradeneeded=()=>r.result.createObjectStore('files');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function fileStore(id,value){const base=await db;return new Promise((resolve,reject)=>{const tx=base.transaction('files',value?'readwrite':'readonly'),store=tx.objectStore('files'),r=value?store.put(value,id):store.get(id);tx.oncomplete=()=>resolve(r.result);tx.onerror=()=>reject(tx.error);});}
async function fileURL(id){if(!urls.has(id)){const f=await fileStore(id);if(!f)throw Error('저장된 파일을 찾지 못했어요. 다시 올려 주세요.');urls.set(id,URL.createObjectURL(f));}return urls.get(id);}
async function fetchBytes(path){const r=await fetch(path);if(!r.ok)throw Error('자료를 읽지 못했어요. 자료만들기를 먼저 실행해 주세요.');return r.arrayBuffer();}
async function decrypt(buf){const b=new Uint8Array(buf);return crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},key,b.slice(12));}
async function data(path,type='json'){if(!cache.has(path))cache.set(path,(async()=>{const raw=await decrypt(await fetchBytes('자료/'+path));return type==='json'?JSON.parse(decoder.decode(raw)):type==='text'?decoder.decode(raw):raw;})());return cache.get(path);}
async function image(path){if(!images.has(path))images.set(path,(async()=>{const src=path.startsWith('blob:')||path.startsWith('data:')?path:URL.createObjectURL(new Blob([await data(path,'bytes')]));const im=new Image();im.src=src;await im.decode();return im;})());return images.get(path);}
// 올린 악보 사진을 두 줄씩 나눈다. 오선을 못 찾으면 null(사진 한 장 그대로).
const scores=new Map();
function scorePages(id){if(!scores.has(id))scores.set(id,(async()=>{say('악보를 나누고 가사를 읽는 중이에요. 처음 한 번은 조금 걸려요',120000);try{const pages=await splitScore(await image(await fileURL(id)));return pages&&pages.map(p=>p.rows.map(r=>({f:r.canvas.toDataURL(),w:r.w,h:r.h,lyrics:r.lyrics,doubt:r.doubt})));}finally{say('',0);}})().catch(e=>{console.warn('악보 나누기 실패, 사진 그대로 넣음',e);return null;}));return scores.get(id);}
async function imageURL(path){if(!urls.has(path))urls.set(path,URL.createObjectURL(new Blob([await data(path,'bytes')])));return urls.get(path);}
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let transition,shownStep,shownTab;
const motions=new Set();
function motion(el,frames,duration=200,done){
  if(!el || reduced.matches || !el.animate){done?.();return;}
  const animation=el.animate(frames,{duration,easing:'ease-out'});
  motions.add(animation);
  const finish=()=>{motions.delete(animation);done?.();};
  animation.finished.then(finish,finish);
  return animation;
}
reduced.addEventListener('change',()=>{
  if(!reduced.matches)return;
  transition?.skipTransition();
  for(const a of motions)a.finish();
  if(sheet.classList.contains('closing'))finishClose();
});
function fade(el,duration=200){motion(el,[{opacity:0},{opacity:1}],duration);}
function say(message,duration=5000){
  const status=$('#status');
  clearTimeout(toastTimer);
  for(const a of status.getAnimations())a.cancel();
  if(!message){
    const last=status.firstChild;
    if(last)motion(status,[{opacity:1},{opacity:0}],200,()=>last.remove());
    return;
  }
  status.textContent=message;
  motion(status,[{opacity:0,transform:'translate(-50%,8px)'},{opacity:1,transform:'translate(-50%,0)'}]);
  toastTimer=setTimeout(()=>say(''),duration);
}

const sheet=$('#song-dialog');
function finishClose(){
  sheet.close();
  sheet.classList.remove('closing');
}
function closeSheet(){
  if(!sheet.open || sheet.classList.contains('closing'))return;
  if(reduced.matches)return finishClose();
  sheet.style.setProperty('--sheet-start',getComputedStyle(sheet).transform);
  sheet.style.setProperty('--shade-start',getComputedStyle(sheet,'::backdrop').opacity);
  sheet.classList.add('closing');
  const exit=sheet.getAnimations().find(a=>a.animationName==='sheet-down');
  if(!exit)return finishClose();
  exit.finished.then(()=>{if(sheet.classList.contains('closing'))finishClose();},()=>{});
}
sheet.oncancel=e=>{e.preventDefault();closeSheet();};
sheet.addEventListener('click',e=>{
  if(sheet.classList.contains('closing'))e.stopPropagation();
},true);

// 실제 줄은 바로 갱신한다. 닫히는 내용만 잠깐 비활성 상태로 남긴다.
function fold(el,opening,{added=false,rest=[],done}={}){
  if(!opening){
    el.inert=true;
    el.removeAttribute('id');
    el.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
  }
  const grid=document.createElement('div'),clip=document.createElement('div');
  grid.className='fold';
  el.replaceWith(grid);
  grid.append(clip);clip.append(el,...rest);
  const frames=[{gridTemplateRows:'0fr',opacity:0},{gridTemplateRows:'1fr',opacity:1}];
  if(added){
    frames[0].transform='translateY(-8px)';
    frames[1].transform='none';
  }
  motion(grid,opening?frames:frames.reverse(),200,()=>{
    if(opening && el.parentNode===clip)grid.replaceWith(...clip.children);
    else grid.remove();
    done?.();
  });
}
const rowItems=new WeakMap();
function rows(){
  const result=new Map();
  for(const el of app.querySelectorAll('#picked li,li[data-item]')){
    if(el.closest('[inert]'))continue;
    const [list,index]=el.dataset.item?.split('-')||['songs',el.querySelector('[data-song-remove]').dataset.songRemove];
    if(!rowItems.has(el))rowItems.set(el,d[list][index]);
    result.set(rowItems.get(el),{el,list,index,top:el.getBoundingClientRect().top});
  }
  return result;
}
function animateRows(before){
  const after=rows();
  if(!before || reduced.matches || transition)return;
  const removed=[...before].filter(([item])=>!after.has(item));
  for(const [,old] of removed){
    const host=$(old.list==='songs'?'#picked':old.list==='passages'?'[aria-label="본문"]':'#'+old.list+'-section');
    const list=host.querySelector('ol');
    if(list){
      list.insertBefore(old.el,list.children[old.index]||null);
      fold(old.el,false);
    }else{
      const empty=host.querySelector('p.muted + p.muted');
      const block=old.list==='songs'?old.el.closest('section'):old.el;
      if(empty){empty.hidden=true;empty.before(block);}else host.append(block);
      fold(block,false,{done:()=>{if(empty)empty.hidden=false;}});
    }
  }
  const added=new Map();
  for(const [item,{el,top,index}] of after){
    const old=before.get(item);
    if(!old){
      const list=el.parentElement;
      if(!added.has(list))added.set(list,[]);
      added.get(list).push(el);
      continue;
    }
    if(!removed.length && old.index!==index){
      motion(el,[{transform:'translateY('+(old.top-top)+'px)'},{transform:'none'}]);
      continue;
    }
    for(const toggle of el.querySelectorAll('[data-toggle]')){
      const previous=old.el.querySelector('[data-toggle="'+toggle.dataset.toggle+'"]');
      if(!previous || previous.ariaExpanded===toggle.ariaExpanded)continue;
      const opening=toggle.ariaExpanded==='true';
      let panel=document.getElementById(toggle.getAttribute('aria-controls'));
      if(!opening){
        panel=old.el.querySelector('[id="'+toggle.getAttribute('aria-controls')+'"]');
        if(!panel)continue;
        (toggle.closest('.row')||toggle).after(panel);
      }
      fold(panel,opening);
      const turn=[{transform:'rotate(0deg)'},{transform:'rotate(180deg)'}];
      motion(toggle.querySelector('.chevron'),opening?turn:turn.reverse());
    }
  }
  // 첫 곡은 제목까지, 한꺼번에 추가한 파일·콘티는 새 줄들만 한 묶음으로 연다.
  for(const [list,[first,...rest]] of added){
    if(list.firstElementChild===first && list.closest('#picked'))fold(list.closest('section'),true,{added:true});
    else fold(first,true,{added:true,rest});
  }
}
function fail(error){say(error.message||'처리하지 못했어요. 다시 시도해 주세요.');}
const readLocal=(name,fallback)=>{try{return JSON.parse(localStorage.getItem(name))??fallback;}catch{return fallback;}};
const history=()=>readLocal('예배PPT-지난',[]);
function save(){try{localStorage.setItem('예배PPT-'+d.date,JSON.stringify(d));localStorage.setItem('예배PPT-날짜',d.date);}catch{say('이 기기의 저장 공간이 부족해 입력을 저장하지 못했어요.');}}
const emptyPassage=()=>({book:null,ch:null,v1:null,v2:null,paste:''});
export function upgrade(input){const out={...input};if(!out.passages?.length)out.passages=[Object.fromEntries(Object.entries(emptyPassage()).map(([k,v])=>[k,out[k]??v]))];for(const k of Object.keys(emptyPassage()))delete out[k];for(const list of ['media','after'])out[list]=(out[list]||[]).map(({video,...item})=>({...item,type:item.type||(video?'video':'image'),...(item.type==='ppt'?{wide:item.wide??true}:{})}));return out;}
function newDay(date){return upgrade({date,title:'',preacher:assets.defaults['설교자']||'',songs:[],lead:'',pray:'',offer:'',media:[]});}
function chooseDate(date){if(!assets.calendar[date]){say('달력 범위 안에서 날짜를 골라 주세요.');return;}d={...newDay(date),...upgrade(readLocal('예배PPT-'+date,{}))};fillSermon();fillSongs();fillDuty();fillNotices();view.open='passages-0';view.errors={};save();}
// 정해 둔 설교(설교.json)로 제목·본문을 채운다. 비어 있거나 전에 채운 그대로일 때만 채워서, 사람이 고친 것은 덮지 않는다
function fillSermon(){const s=assets.sermons[d.date],now=()=>JSON.stringify([d.title,d.passages]);if(!s?.title||!((!d.title&&d.passages.every(p=>!p.book&&!p.paste))||d.sermon===now()))return;d.title=s.title;d.passages=s.passages.map(p=>({...emptyPassage(),...p}));d.sermon=now();}
// 정해 둔 찬양(설교.json의 songs, 곡 번호)도 같은 규칙으로 채운다
function fillSongs(){const ids=assets.sermons[d.date]?.songs,now=()=>JSON.stringify(d.songs.map(s=>s.id));if(!ids||!(d.picked===undefined?!d.songs.length:d.picked===now()))return;d.songs=ids.map(id=>assets.songs.find(s=>s.id===id)).filter(Boolean).map(s=>({id:s.id,title:s.title}));d.picked=now();}
// 담당표(고정/담당.json)의 이름을 채운다. 사람이 고치거나 지운 이름은 덮지 않는다
function fillDuty(){for(const [k,v] of Object.entries(assets.duty[d.date]||{})){const was=d.duty?.[k];if(v&&(was===undefined?!d[k]:d[k]===was)){d[k]=v;(d.duty||={})[k]=v;}}}
const firstNotice=()=>assets.defaults['광고 첫 줄']||'';
const defaultNotices=()=>firstNotice()?[firstNotice()]:[];
function savedNotices(input){
  if(Array.isArray(input?.notices))return input.notices;
  if(typeof input?.notice==='string'&&input.notice!=='')return legacyNotices(input.notice,firstNotice());
}
function fillNotices(){
  d.notices=savedNotices(d);
  delete d.notice;
  if(d.notices&&JSON.stringify(d.notices)!==d.carried)return;
  const dates=Object.keys(localStorage).filter(k=>/^예배PPT-\d{4}-\d{2}-\d{2}$/.test(k)&&k.slice(-10)<d.date).sort().reverse();
  delete d.carriedFrom;
  for(const key of dates){
    const notices=savedNotices(readLocal(key,null));
    if(notices){d.notices=notices;d.carriedFrom=key.slice(-10);break;}
  }
  if(!d.carriedFrom){
    const previous=history().filter(h=>h.date<d.date).sort((a,b)=>b.date.localeCompare(a.date))[0];
    d.notices=previous?(savedNotices(previous.input)??defaultNotices()):defaultNotices();
    d.carriedFrom=previous?.date;
  }
  d.carried=JSON.stringify(d.notices);
}
function saveNoticeEdit(){
  delete d.carried;
  delete d.carriedFrom;
  $('#notice-carried').hidden=true;
  save();
  noticePreview().catch(fail);
}
function today(){const date=new Date();return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');}
function sundays(){return Object.keys(assets.calendar).filter(s=>s>=today()&&new Date(s+'T00:00:00').getDay()===0).slice(0,5);}
function dateOptions(){const days=sundays();if(!days.includes(d.date))days.unshift(d.date);return days.map(day=>{const t=assets.calendar[day].title;return `<option value="${day}"${!view.dateOther&&day===d.date?' selected':''}>${dateTitle(day).replace(' 주일','')}${t?' · '+escape(t):''}</option>`;}).join('')+`<option value="other"${view.dateOther?' selected':''}>다른 날짜 고르기</option>`;}
function dateTitle(date){const [,m,day]=date.split('-').map(Number);return `${m}월 ${day}일${new Date(date+'T00:00:00').getDay()===0?' 주일':''}`;}
function field(name,label,placeholder='',hint=''){return `<label class="field">${label}<input type="text" name="${name}" aria-label="${label}" value="${escape(d[name])}" placeholder="${escape(placeholder)}">${hint?`<small>${hint}</small>`:''}</label>`;}
function intro(title,description=''){return `<div class="intro"><h1>${title}</h1>${description?`<p>${description}</p>`:''}</div>`;}
function buttonToggle(id,title,open){return `<button type="button" class="toggle" data-toggle="${id}" aria-expanded="${open}" aria-controls="${id}-panel"><span>${title}</span>${chevron}</button>`;}
function passageLabel(p){if(!p.book||!p.ch)return '본문을 골라 주세요';const book=assets.books.find(b=>b.n===p.book).name;return p.v2?`${book} ${p.ch}:${p.v1}${p.v2>p.v1?'-'+p.v2:''}`:p.v1?`${book} ${p.ch}:${p.v1}부터 · 끝 절을 눌러 주세요`:`${book} ${p.ch}장 · 시작 절을 눌러 주세요`;}
function hangul(s){return (s.match(/[가-힣]/g)||[]).join('');}
function grams(s){s=hangul(s);return new Set(Array.from({length:Math.max(0,s.length-1)},(_,i)=>s.slice(i,i+2)));}
export function searchSongs(q){const g=grams(q),seen=new Set();return assets.songs.map(s=>{const all=new Set([...s.grams,...grams(s.title)]);return {...s,score:g.size?[...g].filter(v=>all.has(v)).length/g.size:0};}).filter(s=>!q.trim()||s.score>0).sort((a,b)=>b.score-a.score||Number(a.id)-Number(b.id)).filter(s=>{const title=hangul(s.title)||s.title;if(seen.has(title))return false;seen.add(title);return true;});}
function pickedList(){return d.songs.length?`<section><h2>고른 곡 ${d.songs.length} · 이 순서로 들어가요</h2><ol>${d.songs.map((s,i)=>`<li class="row"><span class="badge">${i+1}</span><span class="grow">${escape(s.title||assets.songs.find(x=>x.id===s.id)?.title)}</span><button class="icon" data-song-up="${i}" aria-label="위로">↑</button><button class="icon" data-song-remove="${i}" aria-label="빼기">×</button></li>`).join('')}</ol></section>`:'';}
function songsBody(){if(view.songTab==='past')return history().length?`<ul>${history().map((h,i)=>`<li class="row"><div class="grow stack"><small>${escape(h.date)}</small><strong>${escape(h.input.songs.map(s=>s.title||assets.songs.find(x=>x.id===s.id)?.title).join(' · '))}</strong></div><button class="secondary" data-past-songs="${i}">넣기</button></li>`).join('')}</ul>`:'<p class="muted">이 기기에서 만든 지난 PPT가 아직 없어요.</p>';
  const found=searchSongs(view.q);return found.length?`<ul>${found.map(s=>{const on=d.songs.some(p=>p.id===s.id);return `<li class="row" data-song-id="${s.id}"><button class="song-open" data-open-song="${s.id}"><img data-thumb="${s.thumb}" alt=""><span class="stack"><strong>${escape(s.title)}</strong><small>${escape([s.key,s.pages?`악보 ${s.pages.length}장`:'원본 1장'].filter(Boolean).join(' · '))}</small></span></button><button class="round" data-pick-song="${s.id}" aria-pressed="${on}" aria-label="${escape(s.title)} ${on?'빼기':'넣기'}">${on?'✓':'+'}</button></li>`;}).join('')}</ul>`:'<p>맞는 곡이 없어요. 다른 제목이나 구절로 찾아 주세요.</p>';}
function showThumb(el,url,late){
  if(late)el.addEventListener(el.tagName==='VIDEO'?'loadeddata':'load',()=>{
    if(el.isConnected && !transition && !el.closest('.fold') && !el.closest('li')?.getAnimations().length)fade(el,150);
  },{once:true});
  el.src=url;
}
async function hydrateThumbs(scope=app){
  for(const img of scope.querySelectorAll('[data-thumb]')){
    if(!img.isConnected)return;
    const path=img.dataset.thumb,late=!urls.has(path);
    showThumb(img,await imageURL(path),late);
  }
}
function songParts(){return `<div id="picked">${pickedList()}</div><div id="song-results">${songsBody()}</div>`;}
function refreshSongs(search=false){
  if(!$('#song-results'))return;
  if(search){
    $('#song-results').innerHTML=songsBody();
    hydrateThumbs().catch(fail);
    return;
  }
  const before=rows();
  $('#picked').innerHTML=pickedList();
  animateRows(before);
  for(const button of app.querySelectorAll('[data-pick-song]')){
    const on=d.songs.some(s=>s.id===button.dataset.pickSong);
    if(button.getAttribute('aria-pressed')===String(on))continue;
    button.setAttribute('aria-pressed',on);
    button.setAttribute('aria-label',button.closest('li').querySelector('strong').textContent+(on?' 빼기':' 넣기'));
    button.textContent=on?'✓':'+';
  }
  $('#next').textContent=`다음: 섬기는 사람 · ${d.songs.length}곡`;
}
function toggleSong(id){const s=assets.songs.find(x=>x.id===id),index=d.songs.findIndex(x=>x.id===id);if(index>=0)d.songs.splice(index,1);else{d.songs.push({id,title:s.title});say(`‘${s.title}’을 넣었어요`);}save();refreshSongs();}
async function openSong(id){const song=assets.songs.find(s=>s.id===id),dialog=sheet,token=generation,src=await imageURL(song.thumb);if(token!==generation || sheet.open)return;dialog.innerHTML=`<div class="content"><h2>${escape(song.title)}</h2><p class="muted">${escape(song.key)} · ${song.pages?.length||1}장</p><img src="${src}" alt="${escape(song.title)} 악보 첫 부분"><p class="muted">부르는 순서(돌림표·후렴)와 한 박 먼저 시작하는 곳은 곡 창고에 맞춰 둔 대로 나눠요.</p><div class="actions"><button class="secondary" id="close-dialog">닫기</button><button class="primary" id="dialog-pick">${d.songs.some(s=>s.id===id)?'이 곡 빼기':'이 곡 넣기'}</button></div></div>`;dialog.showModal();$('#close-dialog').onclick=closeSheet;$('#dialog-pick').onclick=()=>{toggleSong(id);closeSheet();};}
async function passageEditor(p,list,i){
  const id=list+'-'+i,label=(list==='passages'?'본문':list==='media'?'설교 중 구절':'설교 뒤 구절')+' '+(i+1),chapters=p.book?await assets.bible(p.book):[],verses=p.ch?chapters[p.ch-1].length:0;
  const opts=(a,z,unit,val)=>Array.from({length:Math.max(0,z-a+1)},(_,i)=>`<option value="${a+i}"${a+i===val?' selected':''}>${a+i}${unit}</option>`).join('');
  const sel=(key,name,inner,off)=>`<div class="select"><select id="${id}-${key}" data-passage-list="${list}" data-index="${i}" data-key="${key}" aria-label="${label} ${name}"${off?' disabled':''}>${inner}</select>${chevron}</div>`;
  return sel('book','성경',(p.book?'':'<option value="" selected disabled>성경을 골라 주세요</option>')+[['구약',b=>b.n<=39],['신약',b=>b.n>39]].map(([t,f])=>`<optgroup label="${t}">${assets.books.filter(f).map(b=>`<option value="${b.n}"${b.n===p.book?' selected':''}>${escape(b.name)}</option>`).join('')}</optgroup>`).join(''))+`<div class="verse-row">${sel('ch','장',opts(1,chapters.length,'장',p.ch),!p.book)}${sel('v1','시작 절',opts(1,verses,'절',p.v1),!p.book)}<span class="muted" aria-hidden="true">~</span>${sel('v2','끝 절',opts(p.v1||1,verses,'절',p.v2),!p.book)}</div>${p.v2?`<p><small>${p.v2-p.v1+1}절 · 고른 본문을 개역한글로 넣어요.</small></p>`:''}${buttonToggle(id+'-paste','개역개정으로 넣기',!!view[id+'-paste'])}${view[id+'-paste']?`<div class="panel" id="${id}-paste-panel"><label class="field">본문 붙여넣기<textarea data-passage-list="${list}" data-index="${i}" data-key="paste" aria-label="${label} 본문 붙여넣기" rows="6" placeholder="1 태초에…">${escape(p.paste)}</textarea><small>붙여 넣은 본문을 먼저 사용해요.</small></label></div>`:''}`;
}
function listActions(list,i){return `${i||list!=='passages'?`<button class="icon" data-list="${list}" data-${list==='passages'?'passage':'media'}-up="${i}" aria-label="위로">↑</button>`:''}${list!=='passages'||d.passages.length>1?`<button class="icon" data-list="${list}" data-${list==='passages'?'passage':'media'}-remove="${i}" aria-label="빼기">×</button>`:''}`;}
async function passageRow(p,list,i){const id=list+'-'+i,open=view.open===id;return `<li data-item="${id}"><div class="row"><div class="grow">${buttonToggle(id,`<span class="passage-heading"><span class="badge">${i+1}</span><span>${escape(passageLabel(p))}</span></span>`,open)}</div>${listActions(list,i)}</div>${open?`<div class="panel stack" id="${id}-panel">${await passageEditor(p,list,i)}</div>`:''}</li>`;}
async function wordBody(){return intro('말씀','설교 제목을 적고, 본문은 성경에서 골라 주세요. 고른 본문은 성경 말씀 장으로 바로 만들어요.')+field('title','설교 제목','예: 나를 사랑하심을 믿음')+field('preacher','설교자','예: 권주열 전도사님')+`<section class="stack" aria-label="본문"><h2>본문</h2><ol>${(await Promise.all(d.passages.map((p,i)=>passageRow(p,'passages',i)))).join('')}</ol><button class="secondary" data-add-passage>+ 본문 더하기</button></section><section class="divider stack"><h2>예배로의 부름</h2><p class="muted">날짜에 맞춰 말씀 한 절을 자동으로 골라요. 주마다 다른 말씀이 나와요.</p></section>`;}
const mediaName=list=>list==='media'?'설교 중':'설교 뒤';
async function mediaBody(){let body=intro('설교 자료','사진·영상·PPT·성경 구절·찬양을 순서대로 넣어요.');for(const list of ['media','after']){
  const rows=await Promise.all(d[list].map(async(m,i)=>{
    if(m.type==='verse')return passageRow(m,list,i);
    const preview=['image','video'].includes(m.type)?(m.type==='video'?`<video class="media-preview" data-file="${m.file}" muted playsinline preload="metadata"></video>`:`<img class="media-preview" data-file="${m.file}" alt="">`):'';
    const detail=m.type==='song'?`찬양 · 악보 ${m.file?1:assets.songs.find(s=>s.id===m.id)?.pages?.length||1}장`:m.type==='ppt'?`PPT · ${m.count}장 · ${(m.size/1048576).toFixed(1)}MB`:`${m.type==='video'?'영상':'사진'} · ${(m.size/1048576).toFixed(1)}MB · ${m.type==='video'?'PPT 안에서 재생':'화면에 꽉 차게'}${m.size>200*1048576?' · 200MB가 넘어 PPT가 무거워요':''}`;
    return `<li class="row" data-item="${list}-${i}"><span class="badge">${i+1}</span>${preview}<div class="grow stack"><strong class="truncate">${escape(m.title||m.name)}</strong><small class="${m.size>200*1048576?'error':''}">${detail}</small></div>${listActions(list,i)}</li>`;
  }));
  body+=`<section class="stack" id="${list}-section" data-drop="${list}" aria-labelledby="${list}-heading"><h2 id="${list}-heading">${mediaName(list)}</h2><p class="muted">${list==='media'?'설교 제목 장 바로 뒤':'헌금찬송 바로 앞'}</p>${rows.length?`<ol>${rows.join('')}</ol>`:'<p class="muted">아직 넣은 자료가 없어요</p>'}<p class="error" role="alert" id="${list}-error">${escape(view.errors[list]||'')}</p><div class="actions media-actions"><label class="secondary upload">+ 파일<input id="${list}-file" data-upload="${list}" type="file" accept="image/*,video/*,.pptx" multiple></label><button class="secondary" data-add-verse="${list}">+ 성경 구절</button><button class="secondary" data-add-song="${list}">+ 찬양</button></div></section>`;
}return body;}
async function addFiles(files,list='media',songs=false){view.errors[list]='';let added=0;for(const file of files){
  let type=file.type.startsWith('video/')?'video':'image',count,wide;
  if(!songs&&/\.ppt$/i.test(file.name)){view.errors[list]='옛 .ppt 파일은 넣을 수 없어요. PowerPoint에서 .pptx로 저장해 주세요';continue;}
  if(!songs&&/\.pptx$/i.test(file.name)){
    try{const zip=await window.JSZip.loadAsync(await file.arrayBuffer()),part=zip.file('ppt/presentation.xml');if(!part)throw Error();const xml=new DOMParser().parseFromString(await part.async('string'),'application/xml');count=xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main','sldId').length;if(xml.querySelector('parsererror')||!count)throw Error();const size=xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main','sldSz')[0];wide=!!size&&Math.abs(Number(size.getAttribute('cx'))/Number(size.getAttribute('cy'))/(16/9)-1)<=.01;type='ppt';}catch{view.errors[list]='PPT 파일을 열 수 없어요';continue;}
  }else if(!(songs?/^image\//:/^(image|video)\//).test(file.type))continue;
  // 깨진 사진이 들어가면 PPT 만들기 전체가 멈추므로 올릴 때 그리는 방식(Image.decode) 그대로 열어 본다
  if(type==='image'){const u=URL.createObjectURL(file),im=new Image();im.src=u;try{await im.decode();}catch{view.errors[list]='사진 파일을 열 수 없어요. 다른 사진으로 올려 주세요';if(list==='songs')say(view.errors[list]);continue;}finally{URL.revokeObjectURL(u);}}
  const id=crypto.randomUUID();await fileStore(id,file);added++;
  if(songs)d[list].push({...(list==='songs'?{}:{type:'song'}),file:id,title:file.name.replace(/\.[^.]+$/,'')});
  else d[list].push({type,file:id,name:file.name,size:file.size,...(type==='ppt'?{count,wide}:{})});
}save();await render();return added;}
function mediaSongResults(q){const number=assets.songs.find(s=>s.id===q.trim()),found=searchSongs(number?number.title:q);return found.map(s=>`<li class="row" data-song-id="${s.id}"><div class="song-open"><img data-thumb="${s.thumb}" alt=""><span class="stack"><strong>${escape(s.title)}</strong><small>악보 ${s.pages?.length||1}장</small></span></div><button class="icon" data-media-song="${s.id}" aria-label="${escape(s.title)} 넣기">+</button></li>`).join('')||'<li>맞는 곡이 없어요. 다른 제목이나 구절로 찾아 주세요.</li>';}
function openMediaSong(list){const dialog=$('#song-dialog');dialog.innerHTML=`<div class="content"><h2>${mediaName(list)} 찬양</h2><input type="search" id="media-song-search" aria-label="곡 찾기" placeholder="제목·가사로 찾기"><ul id="media-song-results">${mediaSongResults('')}</ul><label class="secondary upload">악보 파일 올리기<input id="media-score-file" type="file" accept="image/*" multiple></label><button class="secondary" id="close-dialog">닫기</button></div>`;dialog.showModal();hydrateThumbs(dialog).catch(fail);
  $('#close-dialog').onclick=closeSheet;$('#media-song-search').oninput=e=>{$('#media-song-results').innerHTML=mediaSongResults(e.target.value);hydrateThumbs(dialog).catch(fail);};
  $('#media-song-results').onclick=e=>{const b=e.target.closest('[data-media-song]');if(!b)return;const s=assets.songs.find(s=>s.id===b.dataset.mediaSong);d[list].push({type:'song',id:s.id,title:s.title});save();closeSheet();render().catch(fail);say(`‘${s.title}’을 ${mediaName(list)}에 넣었어요`,2000);};
  $('#media-score-file').onchange=async e=>{const files=[...e.target.files];try{const added=await addFiles(files,list,true);closeSheet();const file=files.find(f=>f.type.startsWith('image/'));if(added&&file)say(`‘${file.name.replace(/\.[^.]+$/,'')}’을 ${mediaName(list)}에 넣었어요`,2000);}catch(error){fail(error);}};
}
async function render(){
  if(!assets)return;
  const token=++generation,route=routeNames.includes(location.hash.slice(1))?location.hash.slice(1):'Main',step=routeNames.indexOf(route);
  const initial=shownStep===undefined,changing=step!==shownStep;
  transition?.skipTransition();
  if(changing && sheet.open)finishClose();
  let body='',foot='',klass='',notice;
  if(route==='Main'){klass='main';body=`<div class="intro"><p>월계성도교회 청소년부 · 예배 PPT</p><h1>${dateTitle(d.date)}</h1><p>${escape(assets.calendar[d.date].title)} · 바탕은 절기에 맞춰 바뀌어요</p></div><div class="stack"><label class="label" for="date-select">예배 날짜</label><div class="select"><select id="date-select">${dateOptions()}</select>${chevron}</div>${view.dateOther?`<input type="date" id="other-date" aria-label="다른 날짜" min="2026-11-01" max="2028-12-31" value="${d.date}">`:''}</div><a class="primary press" href="#Word">PPT 만들기 시작 →</a><section class="stack"><h2>지난 PPT</h2><ul>${history().map((h,i)=>`<li class="row"><img class="history-preview" src="${h.thumb}" alt="${escape(dateTitle(h.date))} PPT 첫 장"><div class="grow"><strong>${dateTitle(h.date)} · ${escape(assets.calendar[h.date]?.title)}</strong><p><small>${h.count}장 · ${escape(h.input.title)}</small></p></div><button class="icon" data-history="${i}">열기</button></li>`).join('')}</ul>${history().length?'':'<p class="muted">이 기기에서 만든 PPT가 아직 없어요.</p>'}<small>만든 PPT는 내려받아 예배 컴퓨터에서 여세요. 예배 컴퓨터에 글꼴이 없으면 글자 모양이 달라져요. <a href="자료/글꼴설치.zip" download>글꼴 받기</a></small></section>`;}
  if(route==='Word')body=await wordBody();
  if(route==='Songs'){klass='song-main';body=intro('찬양 고르기')+`<input type="search" aria-label="곡 찾기" id="search" value="${escape(view.q)}" placeholder="제목·가사로 찾기"><p class="muted"><small>제목이나 기억나는 가사 한 구절로 찾아보세요.</small></p><div class="tabs" role="group" aria-label="보기"><button data-song-tab="all" aria-pressed="${view.songTab==='all'}">악보 있는 곡 ${assets.songs.length}</button><button data-song-tab="past" aria-pressed="${view.songTab==='past'}">지난 콘티</button></div>${songParts()}<label class="secondary upload">악보 파일 올리기<input id="score-file" type="file" accept="image/*" multiple></label><small>곡 창고에 없는 악보는 두 줄씩 나눠 크게 넣어요. 오선을 못 찾으면 사진 그대로 들어가요</small>`;}
  if(route==='People')body=intro('섬기는 사람','이름을 적으면 그 순서의 제목 장 아래에 나와요. 담당표에 있는 주는 미리 적혀 있고, 비우면 제목만 나와요.')+field('lead','예배인도','예: 홍길동','찬양 다음 ‘예배인도’ 장에 나와요')+field('pray','대표기도','예: 홍길동 집사','사도신경 다음 ‘기도’ 장에 나와요')+field('offer','헌금기도','예: 홍길동','헌금찬송 다음 ‘헌금기도’ 장에 나와요');
  if(route==='Media')body=await mediaBody();
  if(route==='Notice')body=intro('광고','한 칸에 광고 하나씩 써 주세요. 지난주 광고가 그대로 들어와 있으니 바뀐 것만 고치면 돼요.')+noticeBody();
  if(route==='Make'){
    const slides=await buildSlides(d,assets);
    if(token!==generation)return;
    plan=slides;
    const groups=[];for(const s of plan){if(groups.at(-1)?.name===s.section){groups.at(-1).count++;groups.at(-1).narrow||=s.wide===false;}else groups.push({name:s.section,count:1,narrow:s.wide===false,read:0,doubt:[]});if(s.images?.some(r=>r.doubt&&r.lyrics)){groups.at(-1).read++;const odd=[...new Set(s.images.flatMap(r=>r.doubt||[]))];if(odd.length)groups.at(-1).doubt.push([plan.indexOf(s)+1,odd.join(' ')]);}}const people={예배인도:d.lead,기도:d.pray,헌금기도:d.offer},blanks=Object.keys(people).filter(n=>!people[n].trim());body=intro('확인하고 만들기',`${dateTitle(d.date)} · ${escape(assets.calendar[d.date].title)}`)+`<div class="count"><strong id="slide-count">${plan.length}</strong><b>장</b><span class="muted">· 예배 순서 ${groups.length}곳</span></div><div class="previews" id="previews"></div><ol>${groups.map(g=>`<li><div class="row"><span class="${blanks.includes(g.name)?'warning':'muted'}" aria-hidden="true">${blanks.includes(g.name)?'△':'✓'}</span><div class="grow stack"><strong>${g.name} <span class="muted">· ${g.count}장</span></strong>${blanks.includes(g.name)?'<small class="warning">이름이 비었어요</small>':g.name in people?`<small>${escape(people[g.name])}</small>`:g.name==='성경봉독'?`<small>${escape(d.passages.filter(p=>p.paste?.trim()||(p.book&&p.ch&&p.v1&&p.v2)).map(p=>passageLabel(p)).join(' · '))}</small>`:g.name==='설교'?`<small>${escape(d.title)} · 자료 ${d.media.length}개</small>`:''}</div>${g.name in people?'<a href="#People">고치기</a>':''}</div>${g.narrow?'<p class="ppt-warning"><small>4:3 PPT는 화면 왼쪽에 붙어 보여요. PowerPoint에서 16:9로 바꿔 올리면 꽉 차요</small></p>':''}${g.read?`<p class="ppt-warning"><small>올린 악보의 가사를 읽어 글자로 넣었어요. ${g.doubt.length>4?`글자가 흐려서 헷갈린 장이 있어요. 이 장의 가사만 봐 주세요: ${g.doubt.map(([n])=>n).join('·')}장`:g.doubt.length?`헷갈린 글자만 봐 주세요: ${escape(g.doubt.map(([n,odd])=>`${n}장 ‘${odd}’`).join(', '))}`:'고칠 곳이 있으면 PowerPoint에서 글자를 누르면 돼요'}</small></p>`:''}</li>`).join('')}</ol>`;foot=`${blanks.length?`<p class="warning">이름 칸 ${blanks.length}곳이 비었어요. 그대로 만들면 제목만 나와요.</p>`:''}<div id="making" hidden><progress id="progress" max="${plan.length}" value="0" aria-label="PPT 만드는 진행률"></progress><small id="progress-text"></small></div><p class="muted"><small>예배 컴퓨터에 글꼴이 없으면 글자 모양이 달라져요. <a href="자료/글꼴설치.zip" download>글꼴 받기</a></small></p><button class="primary" id="make" aria-busy="false">PPT 만들기 · ${plan.length}장</button>`;}
  if(route==='Notice')notice=await prepareNotice();
  if(token!==generation)return;
  if(step&&step<6)foot=`<a id="next" class="primary press" href="#${routeNames[step+1]}">다음: ${step===1?'찬양 고르기':labels[step+1]}${step===2?' · '+d.songs.length+'곡':''}</a>`;
  const markup=`<div class="shell">${step?`<header class="top"><div class="top-row"><a class="back" href="#${routeNames[step-1]}" aria-label="뒤로">${arrow}</a><span>${step===6?'마지막 확인':`${step}/5 ${labels[step]}`}</span></div>${step<6?`<div class="track"><i style="transform:scaleX(${step/5})"></i></div>`:''}</header>`:''}<main class="${klass}">${body}</main>${foot?`<footer>${foot}</footer>`:''}</div>`;
  const root=document.documentElement,previous=shownStep;
  const push=changing && !initial && !reduced.matches && document.startViewTransition;
  const oldMain=$('main'),oldDate=$('#other-date'),oldTrack=$('.track i');
  const oldTop=oldMain.offsetTop,scroll=oldMain.scrollTop;
  const scale=oldTrack?getComputedStyle(oldTrack).transform:'scaleX(0)';
  const before=changing?null:rows();
  const update=()=>{
    if(token!==generation)return;
    app.innerHTML=markup;
    document.title='예배 PPT · '+labels[step];
    shownStep=step;
    if(push)root.style.setProperty('--offset',(oldTop-$('main').offsetTop)+'px');
    if(!changing)$('main').scrollTop=scroll;
    if(notice)paintNotice(notice);
    if(route==='Make')$('#make').onclick=()=>make().catch(fail);
    if(initial)fade($('.shell'));
    if(changing && !initial){
      if(!previous){fade($('.top'));fade($('footer'));}
      else if(step){
        fade($('.top-row span'));
        motion($('#next')||$('#make'),[{opacity:.75},{opacity:1}]);
      }
      if($('.track i'))motion($('.track i'),[{transform:scale},{transform:'scaleX('+step/5+')'}],300);
    }
    if(!changing){
      if(route==='Songs' && shownTab!==view.songTab)fade($('#song-results'),150);
      if(!oldDate && $('#other-date'))fold($('#other-date'),true,{added:true});
      if(oldDate && !$('#other-date')){
        $('#date-select').parentNode.after(oldDate);
        oldDate.inert=true;
        motion(oldDate,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-8px)'}],200,()=>oldDate.remove());
      }
      for(const el of app.querySelectorAll('.intro,.error,.panel>p')){
        const selector=el.id?'#'+el.id:el.matches('.intro')?'.intro':'.panel>p';
        const prior=oldMain.querySelector(selector);
        if(prior && el.textContent && el.textContent!==prior.textContent)fade(el);
        if(prior?.textContent && !el.textContent){
          prior.removeAttribute('id');
          prior.inert=true;
          el.before(prior);
          motion(prior,[{opacity:1},{opacity:0}],200,()=>prior.remove());
        }
      }
    }
    animateRows(before);
    shownTab=view.songTab;
  };
  if(push){
    root.dataset.push=step>previous?'next':'back';
    root.toggleAttribute('data-home',step===0);
    const current=transition=document.startViewTransition(update);
    current.finished.finally(()=>{
      if(transition!==current)return;
      transition=null;
      delete root.dataset.push;
      delete root.dataset.home;
      root.style.removeProperty('--offset');
    });
    await current.updateCallbackDone;
  }else update();
  if(token!==generation)return;
  if(route==='Songs')hydrateThumbs().catch(fail);
  if(route==='Media'){
    for(const el of app.querySelectorAll('[data-file]')){
      const id=el.dataset.file,late=!urls.has(id);
      fileURL(id).then(url=>{if(el.isConnected)showThumb(el,url,late);}).catch(fail);
    }
    for(const section of app.querySelectorAll('[data-drop]')){
      section.ondragover=e=>e.preventDefault();
      section.ondrop=e=>{e.preventDefault();addFiles(e.dataTransfer.files,section.dataset.drop).catch(fail);};
    }
  }
  if(route==='Make'){
    if(push)await transition?.finished;
    if(token!==generation)return;
    for(const s of plan.slice(0,4)){
      const canvas=await drawSlide(s,seasonOf(assets.calendar[d.date]),image);
      if(token!==generation)return;
      const img=new Image();img.alt=s.section+' 장';img.src=canvas.toDataURL('image/jpeg',.92);
      await img.decode();
      if(token!==generation)return;
      $('#previews').append(img);
      fade(img);
    }
  }
}
async function pickPassage(list,i,key,n){const p=d[list][i];p[key]=n;if(key==='book')p.ch=1;const last=(await assets.bible(p.book))[p.ch-1].length;if(key==='book'||key==='ch'){p.v1=1;p.v2=last;}if(key==='v1')p.v2=Math.max(n,p.v2||n);save();await render();}
let noticeVersion=0;
function noticeRows(){
  return d.notices.map((value,i)=>`<li class="row notice-row" data-notice-row="${i}">
    <span class="badge" aria-hidden="true">${i+1}</span><textarea class="grow" data-notice-input="${i}" aria-label="광고 ${i+1}" rows="2">
${escape(value)}</textarea>
    <div class="notice-buttons"><button class="icon" data-notice-action="up" aria-label="광고 ${i+1} 위로"${i===0?' disabled':''}>↑</button>
    <button class="icon" data-notice-action="down" aria-label="광고 ${i+1} 아래로"${i===d.notices.length-1?' disabled':''}>↓</button>
    <button class="icon" data-notice-action="remove" aria-label="광고 ${i+1} 빼기">×</button></div></li>`).join('');
}
function noticeBody(){
  const from=d.carriedFrom&&d.carried===JSON.stringify(d.notices)?dateTitle(d.carriedFrom).replace(' 주일',''):'';
  return `<section class="notice-editor"><p>‘제목: 내용’처럼 쓰면 제목을 굵게 보여 줘요. 가운데 칸을 비워 두면 거기서 다음 장으로 넘어가요.</p>
    <p class="muted" id="notice-carried"${from?'':' hidden'}>${from?`${from} 광고를 가져왔어요`:''}</p>
    <ol id="notice-list">${noticeRows()}</ol><button class="secondary" id="notice-add" data-notice-action="add">광고 더하기</button></section>
    <p id="notice-summary"></p><div id="notice-preview" class="stack"></div>`;
}
function editNotice(button){
  let index=Number(button.closest('[data-notice-row]')?.dataset.noticeRow);
  const action=button.dataset.noticeAction;
  if(action==='add')index=d.notices.push('')-1;
  else if(action==='remove'){
    d.notices.splice(index,1);
    index=Math.min(index,d.notices.length-1);
    say('광고를 뺐어요',2000);
  }else{
    const next=index+(action==='up'?-1:1);
    d.notices.splice(next,0,d.notices.splice(index,1)[0]);
    index=next;
  }
  $('#notice-list').innerHTML=noticeRows();
  const row=$(`[data-notice-row="${index}"]`);
  const focus=action==='up'||action==='down'
    ?row.querySelector(`[data-notice-action="${action}"]:enabled`)||row.querySelector(`[data-notice-action="${action==='up'?'down':'up'}"]`)
    :row?.querySelector('textarea')||$('#notice-add');
  focus.focus();
  saveNoticeEdit();
}
async function prepareNotice(){
  const slides=newsSlides(d.notices),season=seasonOf(assets.calendar[d.date]);
  if(!slides.length)return {summary:'광고가 없어서 광고 장은 들어가지 않아요',imgs:[]};
  const summary=`광고 ${slides.reduce((n,s)=>n+s.rows.filter(r=>r.head).length,0)}개 → ${slides.length}장 · 글자 ${slides[0].size}px`;const imgs=[];for(const s of slides){const canvas=await drawSlide(s,season,image),img=new Image();img.className='notice-preview';img.alt=`광고 장 미리보기 ${imgs.length+1}\n${s.rows.map(r=>r.text).join('\n')}`;img.src=canvas.toDataURL('image/jpeg',.92);imgs.push(img);}
  await Promise.all(imgs.map(img=>img.decode()));
  return {summary,imgs};
}
function paintNotice({summary,imgs}){
  $('#notice-summary').textContent=summary;
  $('#notice-preview').replaceChildren(...imgs);
}
async function noticePreview(token=generation){
  const version=++noticeVersion,notice=await prepareNotice();
  if(token!==generation || version!==noticeVersion || !$('#notice-preview'))return;
  paintNotice(notice);
  fade($('#notice-preview'));
}
export function previewSource(){return {input:d,assets,image};}
async function make(){
  if(busy)return;
  busy=true;
  const input=structuredClone(d),slides=plan.slice(),season=seasonOf(assets.calendar[input.date]),button=$('#make');
  button.disabled=true;button.setAttribute('aria-busy','true');$('#making').hidden=false;fade($('#making'));
  $('#progress').max=slides.length;$('#progress').value=0;
  try{
    const {blob,places}=await exportPpt(slides,{date:input.date,season,image,data,fileStore,
      progress:(n,total)=>{if($('#progress')){$('#progress').value=n;$('#progress-text').textContent=`장 만드는 중 · ${n}/${total}장`;}}});
    let output=blob;
    if(places.length){
      const progress=(n,total)=>{if($('#progress')){$('#progress').max=total;$('#progress').value=n;$('#progress-text').textContent=`올린 PPT 장 합치는 중 · ${n}/${total}`;}};progress(0,places.length);
      output=await mergePpt(blob,places,Object.assign(id=>fileStore(id),{onProgress:progress}));
    }
    const small=document.createElement('canvas');small.width=320;small.height=180;
    small.getContext('2d').drawImage(await drawSlide(slides[0],season,image),0,0,320,180);
    const thumb=small.toDataURL('image/jpeg',.8);
    const url=URL.createObjectURL(output),link=document.createElement('a');
    link.href=url;link.download=`${input.date} 청소년부 예배.pptx`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    const previous=history().filter(h=>h.date!==input.date);previous.unshift({date:input.date,input,count:slides.length,thumb});localStorage.setItem('예배PPT-지난',JSON.stringify(previous));say('PPT를 내려받았어요.');button.textContent='PPT 다시 내려받기';fade(button);
  }finally{busy=false;button.disabled=false;button.setAttribute('aria-busy','false');}}
app.addEventListener('input',e=>{if(e.target.dataset.key==='paste'){const a=e.target.dataset;d[a.passageList][+a.index].paste=e.target.value;save();}if(e.target.dataset.noticeInput!==undefined){d.notices[+e.target.dataset.noticeInput]=e.target.value;saveNoticeEdit();}if(e.target.name&&d){d[e.target.name]=e.target.value;save();}if(e.target.id==='search'){view.q=e.target.value;refreshSongs(true);}});
app.addEventListener('change',e=>{if(e.target.id==='date-select'){if(e.target.value==='other')view.dateOther=true;else{view.dateOther=false;chooseDate(e.target.value);}render().catch(fail);}if(e.target.matches('select[data-passage-list]')){const a=e.target.dataset;pickPassage(a.passageList,+a.index,a.key,+e.target.value).catch(fail);}if(e.target.id==='other-date'){chooseDate(e.target.value);render().catch(fail);}if(e.target.id==='score-file')addFiles(e.target.files,'songs',true).catch(fail);if(e.target.dataset.upload)addFiles(e.target.files,e.target.dataset.upload).catch(fail);});
let lastRemoval;
app.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||!assets||b.closest('[inert]'))return;try{const a=b.dataset;let rerender=true;
  const remove=a.songRemove??a.passageRemove??a.mediaRemove;
  if(remove!==undefined){
    const key=(a.list||'songs')+'-'+remove;
    if(lastRemoval?.key===key && performance.now()-lastRemoval.time<200)return;
    lastRemoval={key,time:performance.now()};
  }else lastRemoval=null;
  if(a.toggle){if(/^(passages|media|after)-\d+$/.test(a.toggle))view.open=view.open===a.toggle?null:a.toggle;else view[a.toggle]=!view[a.toggle];}
  else if(a.addPassage!==undefined){d.passages.push(emptyPassage());view.open='passages-'+(d.passages.length-1);save();}
  else if(a.addVerse){d[a.addVerse].push({type:'verse',...emptyPassage()});view.open=a.addVerse+'-'+(d[a.addVerse].length-1);save();}
  else if(a.addSong){openMediaSong(a.addSong);rerender=false;}
  else if(a.songTab){view.songTab=a.songTab;}
  else if(a.pickSong){toggleSong(a.pickSong);rerender=false;}
  else if(a.openSong){await openSong(a.openSong);rerender=false;}
  else if(a.songUp!==undefined){const i=+a.songUp;if(i)d.songs.splice(i-1,0,d.songs.splice(i,1)[0]);save();refreshSongs();rerender=false;}
  else if(a.songRemove!==undefined){d.songs.splice(+a.songRemove,1);save();refreshSongs();rerender=false;}
  else if(a.noticeAction){editNotice(b);return;}
  else if(a.mediaUp!==undefined||a.passageUp!==undefined){const list=a.list,i=+(a.mediaUp??a.passageUp),open=d[list][+(view.open?.startsWith(list+'-')?view.open.split('-')[1]:-1)];if(i)d[list].splice(i-1,0,d[list].splice(i,1)[0]);if(open)view.open=list+'-'+d[list].indexOf(open);save();}
  else if(a.mediaRemove!==undefined||a.passageRemove!==undefined){const list=a.list,i=+(a.mediaRemove??a.passageRemove),open=d[list][+(view.open?.startsWith(list+'-')?view.open.split('-')[1]:-1)];d[list].splice(i,1);if(open)view.open=list+'-'+Math.max(0,d[list].indexOf(open));save();}
  else if(a.pastSongs!==undefined){for(const s of history()[+a.pastSongs].input.songs)if(!d.songs.some(p=>s.id?p.id===s.id:p.file===s.file))d.songs.push(s);save();}
  else if(a.history!==undefined){d=upgrade(structuredClone(history()[+a.history].input));d.notices=savedNotices(d)??defaultNotices();delete d.notice;delete d.carried;delete d.carriedFrom;view.open='passages-0';view.errors={};save();location.hash='Make';return;}
  else rerender=false;
  if(rerender)await render();
}catch(error){fail(error);}});
window.addEventListener('hashchange',()=>render().catch(fail));
async function unlock(code){const meta=JSON.parse(decoder.decode(await fetchBytes('자료/열쇠.json'))),material=await crypto.subtle.importKey('raw',encoder.encode(code),'PBKDF2',false,['deriveKey']);key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:from64(meta.salt),iterations:meta.iter,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);if(decoder.decode(await decrypt(from64(meta.check)))!=='예배PPT')throw Error('코드가 맞지 않아요');
  const [calendar,songs,index,...texts]=await Promise.all([data('달력.bin'),data('곡목록.bin'),data('성경/목록.bin'),...['사도신경','주기도문','기본값'].map(n=>data(`고정/${n}.bin`,'text'))]);
  await Promise.all(['T','R','L','P'].map(async name=>{const face=new FontFace(name,await data(`글꼴/${name}.bin`,'bytes'));await face.load();document.fonts.add(face);}));await document.fonts.ready;
  const duty=await data('담당.bin').catch(()=>({}));
  const sermons=await fetch('설교.json',{cache:'no-cache'}).then(r=>r.ok?r.json():{}).catch(()=>({}));
  const defaults=Object.fromEntries(texts[2].split('\n').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return [s.slice(0,i).trim(),s.slice(i+1).trim()];}));
  assets={calendar,sermons,duty,songs,books:index,defaults,fixedText:{사도신경:texts[0],주기도문:texts[1]},fileURL,scorePages,bible:async n=>{if(!books.has(n))books.set(n,data(`성경/${String(n).padStart(2,'0')}.bin`));return books.get(n);}};
  const saved=localStorage.getItem('예배PPT-날짜');chooseDate(calendar[saved]?saved:sundays()[0]||Object.keys(calendar).at(-1));await render();
}
// 교회 안에서만 링크로 나누는 도구라 코드 칸 없이 바로 연다(12/6 주열 님). 자료는 저장소에서 바로 읽히지 않게 암호 파일로만 두고, 열쇠 글자는 자료만들기.py와 같다
unlock('예배PPT-청소년부').catch(fail);
