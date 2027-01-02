const INK='#17131F';
// 셋째 값: 그 절기 바탕의 오른쪽 아래 장식이 시작되는 높이(12/19 잼, 10px 여유). 주차별 대림절 바탕은 초가 841 아래라 840
export const seasons={AD:['대림절','#4A2878',745],XM:['성탄절','#6B4E0E',710],EP:['주현절','#54400C',770],OT:['연중','#245A33',690],LT:['사순절','#3B1F5E',740],HW:['고난주간','#7A1426',715],ES:['부활절','#6B4E0E',685],PE:['성령강림절','#9A1F17',715]};
const english={'찬양':'PRAISE','예배인도':'WORSHIP','기도':'PRAYER','성경봉독':'SCRIPTURE','설교':'SERMON','헌금찬송':'OFFERING','헌금기도':'OFFERING PRAYER','광고':'NEWS'};
const measure=document.createElement('canvas').getContext('2d');
function font(ctx,size,family='R'){ctx.font=`${size}px ${family}`;ctx.letterSpacing='0px';ctx.textRendering='optimizeLegibility';}
function width(text,size,family='R'){font(measure,size,family);return measure.measureText(text).width;}
function wrap(text,size,max,family='R',balance=false){
  const words=text.trim().split(/\s+/), lines=w=>{const out=[];let line='';for(const word of words){const next=line?line+' '+word:word;if(line&&width(next,size,family)>w){out.push(line);line=word;}else line=next;}if(line)out.push(line);return out;};
  let out=lines(max);
  if(balance&&out.length>1&&out.length<=6){let lo=0,hi=max;for(let i=0;i<24;i++){const mid=(lo+hi)/2;if(lines(mid).length>out.length)lo=mid;else hi=mid;}out=lines(hi+.01);}
  return out;
}
const metrics={T:{asc:.95,desc:.3},R:{asc:1.151,desc:.286},P:{asc:880/900,desc:180/900}};
const normal=size=>Math.ceil(size*metrics.R.asc)+Math.ceil(size*metrics.R.desc);
export function textBaseline(size,line,family='R'){
  const {asc,desc}=metrics[family];
  return (line-size*(asc+desc))/2+size*asc;
}
function text(ctx,str,x,y,size,{family='R',color=INK,line=normal(size),align='left',spacing=0}={}){
  font(ctx,size,family);ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='alphabetic';ctx.letterSpacing=spacing+'px';
  ctx.fillText(str,x,y+textBaseline(size,line,family));
  ctx.letterSpacing='0px';
}
export function refLabel(s){const a=s.rows?.[0],b=s.rows?.at(-1);if(!a||!s.book)return '';if(s.kind==='scripture')return a.c?`${s.book} ${a.c}장`:s.book;if(!a.v)return s.book;return `${s.book} ${a.c}:${a.v}${a.c===b.c&&a.v===b.v?'':'~'+b.v}`;}
export function notes(s){if(s.notes!==undefined)return s.notes;if(s.kind==='title')return [s.kicker,s.title,s.sub].filter(Boolean).join('\n');return [refLabel(s)||s.section,...s.rows.map(r=>(r.v||r.n?`${r.v||r.n} `:'')+r.text)].join('\n');}
export function parseVerses(value,source){let cursor=0;const out=[];for(const raw of value.split('\n')){const line=raw.trim();if(!line)continue;const m=line.match(/^(\d+)(?:\s*절\s*|\.\s*|\s+)(.*)$/);if(m){const v=+m[1],found=source.findIndex((r,i)=>i>=cursor&&r.v===v),c=found>=0?source[found].c:out.at(-1)?.c||source[0]?.c;out.push({c,v,text:m[2].trim()});if(found>=0)cursor=found+1;}else if(out.length)out.at(-1).text+=' '+line;else out.push({c:source[0]?.c,v:null,text:line});}return out;}
function scriptureLayout(rows){let y=190;const blocks=rows.map(r=>{const n=r.v?Math.max(30,width(String(r.v),44)):0,x=160+(n?n+28:0),lines=wrap(r.text,66,1700-x),top=y;y+=lines.length*99+22;return {r,x,lines,y:top};});return {blocks,bottom:y-22,unsafe:blocks.some(b=>b.lines.some(l=>b.x+width(l,66)>1824))};}
function splitText(value){const points=[...value.matchAll(/[,，]\s*|\s+/g)].map(m=>m.index+m[0].length).filter(p=>p>0&&p<value.length);if(!points.length)return null;const p=points.reduce((a,b)=>Math.abs(b-value.length/2)<Math.abs(a-value.length/2)?b:a);return [value.slice(0,p).trim(),value.slice(p).trim()];}
function fitScripture(s){const out=[];function add(rows){const l=scriptureLayout(rows);if(l.bottom>1080*.72+.1||l.unsafe){if(rows.length>1){const n=Math.floor(rows.length/2);add(rows.slice(0,n));add(rows.slice(n));return;}const parts=splitText(rows[0].text);if(parts){parts.forEach(text=>add([{...rows[0],text}]));return;}}out.push({...s,rows});}let rows=s.rows;while(rows.length){let k=Math.min(3,rows.length);while(k>1){const l=scriptureLayout(rows.slice(0,k));if(l.bottom<=1080*.72+.1&&!l.unsafe)break;k--;}add(rows.slice(0,k));rows=rows.slice(k);}return out;}
const newsNumber=/^\d{1,2}\s*[.)]\s*(?!\d)/;
export function legacyNotices(value,first){
  // 12/19 주열 님: 번호는 앱이 붙이지 않고 쓴 그대로 보인다. 빈 줄을 넣으면 거기서 다음 장, 여러 장이면 '광고 1/2'.
  const typed=value.split('\n').map(s=>s.trim()),numbered=typed.some(s=>newsNumber.test(s));
  const plain=s=>s.replace(newsNumber,'').replace(/[\s:]/g,'');
  // 번호를 직접 단 광고에서 번호 없는 줄은 위 항목에 이어지는 줄이다.
  const items=first&&!typed.some(s=>s&&plain(s)===plain(first))?[first]:[];
  for(const s of typed){
    if(s&&numbered&&!newsNumber.test(s)&&items.at(-1))items[items.length-1]+='\n'+s;
    else items.push(s);
  }
  return items;
}
export function newsSlides(notices){
  const items=notices.map(s=>s.split('\n').map(line=>line.trim()).filter(Boolean));
  if(!items.some(lines=>lines.length))return [];
  const longest=Math.max(0,...items.flat().map(s=>s.length)),size=longest<=16?64:longest<=24?56:longest<=32?48:44,per=longest>32?3:4;
  const room=Math.floor(700/(size*1.4+28)),page=()=>({kind:'news',section:'광고',size,rows:[]}),out=[page()];
  let gap=false;
  for(const lines of items){
    if(!lines.length){gap=true;continue;}
    const rows=out.at(-1).rows;
    if((gap&&rows.length)||rows.filter(r=>r.head).length>=per||(rows.length&&lines.length>1&&rows.length+lines.length>room))out.push(page());
    gap=false;
    const under=lines[0].match(newsNumber)?.[0]||'';
    out.at(-1).rows.push(...lines.map((text,j)=>j?{text,under}:{head:true,text}));
  }
  if(out.length>1)out.forEach((s,i)=>s.counter=`${i+1}/${out.length}`);
  return out;
}
async function passageSlides(p,assets,section){
  let rows=[],book='';
  if(p.book&&p.ch&&p.v1&&p.v2){book=assets.books.find(b=>b.n===p.book).name;const chapters=await assets.bible(p.book);rows=chapters[p.ch-1].slice(p.v1-1,p.v2).map((text,i)=>({c:p.ch,v:p.v1+i,text}));}
  const label=rows.length?`${book} ${p.ch}장 ${p.v1}${p.v1===p.v2?'':'~'+p.v2}절`:'';
  if(p.paste?.trim())rows=parseVerses(p.paste,rows);
  const slides=[];for(let i=0;i<rows.length;){let j=i+1;while(j<rows.length&&rows[j].c===rows[i].c)j++;slides.push(...fitScripture({kind:'scripture',section,book,rows:rows.slice(i,j)}));i=j;}
  return {label,slides};
}
async function songSlides(chosen,assets,section){
  if(chosen.file){
    const pages=await assets.scorePages(chosen.file),title=/^(KakaoTalk|IMG|Screenshot|스크린샷|제목 없음|\d)/i.test(chosen.title)?'':chosen.title;
    return pages?pages.map((images,i)=>({kind:'score',section,title,counter:`${i+1}/${pages.length}`,images,notes:chosen.title})):
      [{kind:'art',section,src:await assets.fileURL(chosen.file),notes:chosen.title}];
  }
  const song=assets.songs.find(s=>s.id===chosen.id);if(!song)return [];
  return song.art?[{kind:'art',section,src:song.art,notes:song.notes[0]}]:song.pages.map((images,i)=>({kind:'score',section,title:song.scoreTitle,counter:`${i+1}/${song.pages.length}`,images,notes:song.notes[i]}));
}
export async function buildSlides(d,assets){
  const info=assets.calendar[d.date],out=[];
  function title(section,value=section,sub=''){out.push({kind:'title',section,title:value,sub,kicker:section==='예배로의 부름'?seasons[info.season][0]:english[section],sermon:section==='설교'});}
  function recite(section){out.push({kind:'recite',section,rows:assets.fixedText[section].trim().split('\n').map(s=>s.trim()).filter(Boolean).map(text=>({text}))});}
  async function offering(section){
    const id=String(assets.defaults[section+' 악보']??'').trim();
    if(id)out.push(...await songSlides({id},assets,section));
  }
  title('예배로의 부름',undefined,info.dateLine);
  out.push({kind:'call',section:'예배로의 부름',book:info.call.book,rows:[info.call]});
  title('찬양');
  for(const chosen of d.songs)out.push(...await songSlides(chosen,assets,'찬양'));
  title('예배인도',undefined,d.lead);recite('사도신경');title('기도',undefined,d.pray);
  const passages=await Promise.all(d.passages.map(p=>passageSlides(p,assets,'성경봉독')));
  title('성경봉독',undefined,passages.filter(p=>p.slides.length).map(p=>p.label).filter(Boolean).join(' · '));
  for(const p of passages)out.push(...p.slides);
  title('설교',d.title,d.preacher);
  for(const [list,section] of [[d.media,'설교 중'],[d.after,'설교 뒤']])for(const item of list){
    if(item.type==='verse')out.push(...(await passageSlides(item,assets,section)).slides);
    else if(item.type==='song')out.push(...await songSlides(item,assets,section));
    else if(item.type==='ppt')for(let index=0;index<item.count;index++)out.push({kind:'ppt',section,file:item.file,index,count:item.count,name:item.name,wide:item.wide??true,notes:`${item.name} · ${index+1}/${item.count}장`});
    else out.push({kind:item.type==='video'?'video':'art',section,src:await assets.fileURL(item.file),file:item.file,ext:item.name.split('.').at(-1),notes:item.name.replace(/\.[^.]+$/,'')});
  }
  title('헌금찬송',undefined,assets.defaults['헌금찬송']||'찬송가 50장');await offering('헌금찬송');
  title('헌금기도',undefined,d.offer);await offering('헌금기도 뒤 찬양');
  recite('주기도문');out.push(...newsSlides(d.notices));
  return out;
}
// 가사 고치기(12/6): 사람이 고친 가사는 '예배PPT-가사-곡번호'에 {"장-줄": 글자들}로 둔다
// 악보 줄 그림의 가사 띠를 흰색으로 덮고, 글자 칸 가운데에 고친 글자를 L(페이퍼로지 7 Bold)로 다시 쓴다. 줄표(-)도 다시 그린다
export function fixedLyrics(im,r){const c=document.createElement('canvas');c.width=im.naturalWidth||im.width;c.height=im.naturalHeight||im.height;const g=c.getContext('2d'),[b0,b1]=r.l.b,mid=(b0+b1)/2,size=Math.round((b1-b0)*1.05);
  g.drawImage(im,0,0);g.fillStyle='#fff';g.fillRect(0,b0-2,c.width,b1-b0+4);g.fillStyle='#000';g.font=`700 ${size}px L, sans-serif`;g.textAlign='center';g.textBaseline='middle';
  [...r.l.t].forEach((ch,k)=>{const box=r.l.s[k];if(box)g.fillText(ch,(box[0]+box[1])/2,mid);});const t=Math.max(4,Math.round(size*.09));for(const [x0,x1] of r.l.d)g.fillRect(x0+2,mid-t/2,Math.max(4,x1-x0-4),t);return c;}
// 같은 줄이 유지되는 구간: 가장 긴 줄부터, 다음 낱말 하나가 더 들어가는 첫 폭까지.
function balancedWidth(lines,size,max,family){
  if(lines.length<2)return max;
  const lo=Math.max(...lines.map(l=>width(l,size,family)));
  const hi=Math.min(max,...lines.slice(1).map((l,i)=>width(lines[i]+' '+l.split(' ')[0],size,family)));
  return (lo+hi)/2;
}
// 대림절은 주마다 켜진 초 수가 다른 바탕(12/19 주열 님 "주가 넘어가도 왜 2개만 켜져 있냐"): season 'AD4' = 대림절 넷째 주 → 바탕/AD1w4·AD2w4
export const seasonOf=c=>{const w=c.season==='AD'?['첫째','둘째','셋째','넷째'].indexOf(c.title.match(/대림절 (\S+) 주일/)?.[1])+1:0;return w>0?'AD'+w:c.season;};
export const backgroundPath=(season,n)=>`바탕/${season.slice(0,2)}${n}${season.length>2?'w'+season.slice(2):''}.bin`;
export async function slideItems(s,season,image){
  const items=[],acc=seasons[season.slice(0,2)][1];
  function box(name,x,y,w,size,paragraphs,opts={}){
    const line=opts.line??size*1.5,gap=opts.gap??0;
    let h=0;
    for(const p of paragraphs){
      p.top=h;
      h+=Math.max(1,p.lines.length)*line+gap;
    }
    const family=opts.family||'R';
    items.push({type:'text',name,x,y,w,h:Math.max(line,h-gap),size,paragraphs,line,gap,
      baseline:textBaseline(size,line,family),descent:size*metrics[family].desc,
      family:'R',color:INK,align:'left',spacing:0,...opts});
  }
  function simple(name,lines,x,y,w,size,opts={}){
    box(name,x,y,w,size,[{lines,runs:[{text:lines.join(' ')}]}],opts);
  }
  function center(name,lines,y,w,size,opts={}){
    simple(name,lines,960-w/2,y,w,size,{align:'center',...opts});
  }
  function heading(value){simple('장 제목',[value],160,96,1540,44,{color:acc,line:64});}
  if(s.kind==='title'){
    // 12/26 예진 님 "예배인도 폰트가 좀 더 작고 아래 이름이 좀 더 컸으면": 예배인도 장만 제목 250→200, 이름 46→72(긴 이름은 폭에 맞춰 줄임)
    const lead=s.section==='예배인도',subSize=lead&&s.sub?Math.max(46,Math.min(72,Math.floor(72*1728/width(s.sub,72)))):46,subLine=Math.round(subSize*66/46);
    let size=s.sermon?140:lead?200:250,lines=[],big=0,total=0;
    do {lines=s.title?(s.sermon?wrap(s.title,size,1728,'T',true):[s.title]):[];big=lines.length*size*1.1;total=64+(s.title?12+big+18:0)+(s.sub?subLine:0);if((!s.title||lines.every(t=>width(t,size,'T')<=1729))&&lines.length<=(s.sermon?2:1)&&(890+total)/2-(s.sub?0:18)<=705)break;size--;}while(size>(s.sermon?1:150));
    const y=(890-total)/2;
    center('윗글',[s.kicker],y,1728,44,{spacing:44*.32,color:acc,line:64});
    center('제목',lines,y+76,balancedWidth(lines,size,1728,'T'),size,{family:'T',line:size*1.1,
      // 글꼴이 없는 컴퓨터에선 글자가 넓어진다. 꽉 찬 한 줄 제목이 두 줄로 넘어가 아랫글과 겹치지 않게 줄바꿈을 끈다.
      nowrap:lines.length===1&&width(lines[0],size,'T')>1380});
    center('아랫글',[s.sub||''],y+76+big+18,1728,subSize,{line:subLine});
  }else if(s.kind==='call'){
    let size=66,lines,total;do{lines=wrap(s.rows.map(r=>r.text).join(' '),size,1600,'R',true);total=lines.length*size*1.5+36+64;if((890+total)/2<=770)break;size--;}while(size>48);
    const y=(890-total)/2;
    center('본문',lines,y,balancedWidth(lines,size,1600,'R'),size);
    center('장절',[refLabel(s)],y+lines.length*size*1.5+36,1600,44,{color:acc,line:64});
  }else if(s.kind==='scripture'){
    heading(refLabel(s));
    const paragraphs=scriptureLayout(s.rows).blocks.map(({r,x,lines})=>{
      const runs=r.v?[{text:String(r.v)+'\t',size:44,color:acc,dy:14,line:66}]:[];
      runs.push({text:lines.join(' ')});
      return {lines,runs,indent:x-160,fontAlign:'ctr'};
    });
    box('본문',160,190,1540,66,paragraphs,{gap:22});
  }else if(s.kind==='recite'){
    let size=56,lines;do{lines=wrap(s.rows.map(r=>r.text).join(' '),size,1460);if(190+lines.length*size*1.5<=770)break;size--;}while(size>36);
    heading(s.section);simple('본문',lines,160,190,1460,size);
  }else if(s.kind==='news'){
    if(s.counter)box('장 제목',160,96,1540,44,[{tab:width(s.section,44)+16,fontAlign:'b',lines:[s.section],runs:[{text:s.section},{text:'\t'+s.counter,
      size:30,color:INK,line:normal(30),dy:normal(44)-normal(30)}]}],{color:acc,line:64});
    else heading(s.section);
    const paragraphs=s.rows.map(r=>{
      if(!r.head){const left=width(r.under,s.size);return {lines:wrap(r.text,s.size,1540-left),runs:[{text:r.text}],left};}
      const colon=r.text.indexOf(':'),head=colon>0&&colon<20?r.text.slice(0,colon+1):'';
      return {lines:wrap(r.text,s.size,1540),runs:head?[{text:head,stroke:1.2},{text:r.text.slice(head.length)}]:[{text:r.text}]};
    });
    box('본문',160,190,1540,s.size,paragraphs,{line:s.size*1.4,gap:28});
  }else if(s.kind==='score'){
    const tab=width(s.title,40)+16;
    box('곡 제목',140,54,1640,40,[{tab,fontAlign:'b',lines:[s.title],runs:[{text:s.title},{text:'\t'+s.counter,
      size:30,color:INK,line:normal(30),dy:normal(40)-normal(30)}]}],{color:acc,line:normal(40)});
    // 12/19 주열 님 "너무 위에 올라가 있어 … 여백이 안 맞는": 줄 묶음을 제목 아래(120~840) 가운데에, 줄은 모두 같은 왼쪽 선에서 시작
    const rows=s.images||[],total=rows.reduce((h,r)=>h+r.h,0)+28*Math.max(0,rows.length-1),widest=Math.max(0,...rows.map(r=>r.w));
    let y=Math.max(120,120+(720-total)/2),verse=0,x=Math.max(96,(1920-widest)/2);
    if(y+total>(season.length>2?840:seasons[season][2])&&x+widest>1380)x=Math.max(96,1380-widest);  // 장식 높이까지 내려오는 장만 오른쪽 아래 장식을 비킨다(안 그러면 장마다 가운데·왼쪽으로 튐)
    for(const r of rows){
      items.push({type:'picture',src:r.f,x,y,w:r.w,h:r.h,multiply:true});
      // r.lyrics = {size,lines:[{y,chars:[[글자,가운데x],…]}]} (줄 왼쪽 위 기준 슬라이드 px, y는 기준선)
      if(r.lyrics){
        const {size,lines}=r.lyrics,pad=60;
        for(const row of lines){
          const tabs=row.chars.map(([,cx])=>cx+pad),chars=row.chars.map(([ch])=>ch);
          box(`가사 ${++verse}`,x-pad,y+row.y-size*metrics.P.asc,r.w+2*pad,size,
            [{tabs,lines:[chars.join('')],runs:[{text:'\t'+chars.join('\t')}]}],
            {family:'P',line:size*1060/900,color:'#000000',nowrap:true});
        }
      }
      y+=r.h+28;
    }
  }else if(s.kind==='ppt'){
    center('자료',wrap(s.notes,56,1728,'R',true),190,1728,56);
  }else if(s.kind==='video'){
    items.push({type:'video',x:96,y:54,w:1728,h:972,file:s.file,ext:s.ext});
  }else if(s.src){
    const im=await image(s.src),sheet=s.kind==='sheet',k=Math.min(1728/im.width,(sheet?972:888)/im.height);
    const w=im.width*k,h=im.height*k;
    items.push({type:'picture',src:s.src,x:960-w/2,y:540-h/2,w,h,multiply:sheet});
  }
  return items;
}
function drawBox(ctx,b){
  const left=b.align==='center'?b.x+b.w/2+b.spacing/2:b.x;
  for(const p of b.paragraphs){
    const x=left+(p.left||0);
    const y=b.y+p.top,head=p.runs[0];
    if(p.tabs){
      const style={...b,align:'center'};
      [...p.lines[0]].forEach((ch,i)=>text(ctx,ch,x+p.tabs[i],y,b.size,style));
      continue;
    }
    if(p.indent||p.tab){
      const r=p.indent?head:p.runs[1];
      text(ctx,r.text.trim(),x+(p.tab||0),y+r.dy,r.size,r);
    }
    p.lines.forEach((line,i)=>text(ctx,line,x+(p.indent||0),y+i*b.line,b.size,b));
    if(head.stroke&&p.lines[0]?.startsWith(head.text)){
      ctx.save();font(ctx,b.size);ctx.lineWidth=head.stroke;ctx.strokeStyle=b.color;ctx.textAlign='left';
      ctx.strokeText(head.text,x,y+b.baseline);ctx.restore();
    }
  }
}
export async function drawSlide(s,season,image){
  const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;const ctx=canvas.getContext('2d');
  ctx.drawImage(await image(backgroundPath(season,s.kind==='title'?1:2)),0,0,1920,1080);
  for(const item of await slideItems(s,season,image)){
    if(item.type==='text')drawBox(ctx,item);
    if(item.type==='picture'){
      ctx.globalCompositeOperation=item.multiply?'multiply':'source-over';
      ctx.drawImage(await image(item.src),item.x,item.y,item.w,item.h);
      ctx.globalCompositeOperation='source-over';
    }
  }
  return canvas;
}
