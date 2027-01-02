import {slideItems,backgroundPath,notes} from './render.js';

const fonts={T:'조선100년체',R:'Noto Serif KR Black',P:'Paperlogy 7 Bold'};
const A='http://schemas.openxmlformats.org/drawingml/2006/main';
const P='http://schemas.openxmlformats.org/presentationml/2006/main';
const emu=px=>Math.round(px*6350),hundredths=px=>Math.round(px*50);
const rect=({x,y,w,h})=>({x:x/144,y:y/144,w:w/144,h:h/144});
const layoutName=kind=>kind==='title'?'제목':kind==='score'?'악보·그림':
  ['scripture','news','recite','call'].includes(kind)?'말씀·글':'빈 바탕';

function dataURL(blob){
  return new Promise((resolve,reject)=>{
    const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob);
  });
}
function pictureData(im,multiply){
  const scale=multiply?1:Math.min(1,1920/Math.max(im.width,im.height));
  const c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(im.width*scale));c.height=Math.max(1,Math.round(im.height*scale));
  const ctx=c.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(im,0,0,c.width,c.height);
  const pixels=ctx.getImageData(0,0,c.width,c.height),d=pixels.data;
  if(!multiply){
    for(let i=3;i<d.length;i+=4)if(d[i]!==255)return c.toDataURL('image/png');
    return c.toDataURL('image/jpeg',.94);
  }
  for(let i=0;i<d.length;i+=4){
    const gray=Math.round((299*d[i]+587*d[i+1]+114*d[i+2])/1000);
    d[i+3]=d[i+3]*(255-gray)/255;
    d[i]=d[i+1]=d[i+2]=0;
  }
  ctx.putImageData(pixels,0,0);
  return c.toDataURL('image/png');
}
function textOptions(b){
  // 정확한 줄 간격에서 캔버스의 기준선과 첫 줄 위치를 맞춘다.
  const offset=b.baseline-(b.line-b.descent);
  return {...rect({...b,y:b.y+offset}),objectName:b.name,isTextBox:true,
    fontFace:fonts[b.family],fontSize:b.size/2,color:b.color.slice(1),align:b.align,
    margin:0,valign:'top',wrap:true,lineSpacing:b.line/2,paraSpaceAfter:0,paraSpaceBefore:0};
}
async function defineLayouts(ppt,season,data){
  const backgrounds=await Promise.all([1,2].map(async n=>
    dataURL(new Blob([await data(backgroundPath(season,n),'bytes')],{type:'image/jpeg'}))));
  const examples=[
    {kind:'title',kicker:'윗글',title:'제목',sub:'아랫글'},
    {kind:'scripture',book:'장 제목',rows:[{text:'본문'}]},
    {kind:'score',title:'곡 제목',counter:'1/1'},
    {kind:'blank'}
  ];
  const layouts=[];
  // 4.0.1은 기본 레이아웃을 하나 만들고, 배경 파일명을 레이아웃 이름으로 정한다.
  ppt.slideLayouts.length=0;
  for(const s of examples){
    const boxes=await slideItems(s,season);
    if(s.kind==='scripture')boxes[1].h=6*boxes[1].line;
    const objects=boxes.map(b=>({placeholder:{text:b.name,options:{...textOptions(b),name:b.name,
      type:['제목','장 제목','곡 제목'].includes(b.name)?'title':'body'}}}));
    const n=s.kind==='title'?1:2;
    ppt.defineSlideMaster({title:layoutName(s.kind),margin:0,background:{path:'background.jpg',data:backgrounds[n-1]},objects});
    ppt.slideLayouts.at(-1)._relsMedia[0].Target='../media/background'+n+'.jpeg';
    layouts.push(boxes);
  }
  return layouts;
}

function child(parent,name,attrs={},ns=A){
  const el=parent.ownerDocument.createElementNS(ns,name);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  parent.append(el);return el;
}
function runStyle(parent,tag,b,r={}){
  const color=(r.color||b.color).slice(1),face=fonts[b.family];
  const props=child(parent,tag,{lang:'ko-KR',altLang:'en-US',sz:hundredths(r.size||b.size),spc:hundredths(b.spacing),b:0});
  if(r.stroke)child(child(child(props,'a:ln',{w:emu(r.stroke)}),'a:solidFill'),'a:srgbClr',{val:color});
  child(child(props,'a:solidFill'),'a:srgbClr',{val:color});
  for(const script of ['latin','ea','cs'])child(props,'a:'+script,{typeface:face});
}
function paragraphStyle(parent,tag,b,p={}){
  const indent=emu(p.indent||0),left=indent+emu(p.left||0),tab=p.indent||p.tab;
  const pr=child(parent,tag,{algn:b.align==='center'?'ctr':'l',marL:left,indent:-indent,latinLnBrk:0,eaLnBrk:1});
  if(p.fontAlign)pr.setAttribute('fontAlgn',p.fontAlign);
  for(const [name,px] of [['lnSpc',b.line],['spcBef',0],['spcAft',b.gap]]){
    child(child(pr,'a:'+name),'a:spcPts',{val:hundredths(px)});
  }
  child(pr,'a:buNone');
  if(p.tabs){
    const list=child(pr,'a:tabLst');
    for(const x of p.tabs)child(list,'a:tab',{pos:emu(x),algn:'ctr'});
  }else if(tab)child(child(pr,'a:tabLst'),'a:tab',{pos:emu(tab),algn:'l'});
  runStyle(pr,'a:defRPr',b);
}
function setText(shape,b,layout){
  const body=shape.getElementsByTagNameNS(P,'txBody')[0];
  body.replaceChildren();
  child(child(body,'a:bodyPr',{wrap:b.nowrap?'none':'square',lIns:0,rIns:0,tIns:0,bIns:0,anchor:'t'}),'a:noAutofit');
  const list=child(body,'a:lstStyle');
  if(layout)paragraphStyle(list,'a:lvl1pPr',b);
  const paragraphs=layout||!b.paragraphs.length?[{runs:[{text:layout?b.name:''}]}]:b.paragraphs;
  for(const p of paragraphs){
    const para=child(body,'a:p');paragraphStyle(para,'a:pPr',b,p);
    for(const r of p.runs){
      const run=child(para,'a:r');runStyle(run,'a:rPr',b,r);
      child(run,'a:t').textContent=r.text;
    }
    runStyle(para,'a:endParaRPr',b);
  }
}
async function read(zip,path){
  const xml=new DOMParser().parseFromString(await zip.file(path).async('string'),'application/xml');
  if(xml.querySelector('parsererror'))throw Error('PPT XML을 읽을 수 없어요: '+path);
  return xml;
}
const save=(zip,path,xml)=>zip.file(path,new XMLSerializer().serializeToString(xml));
async function formatShapes(zip,boxes,i,layout){
  const path=layout?`ppt/slideLayouts/slideLayout${i+1}.xml`:`ppt/slides/slide${i+1}.xml`;
  const xml=await read(zip,path);
  let j=0;
  for(const shape of [...xml.getElementsByTagNameNS(P,'sp')]){
    // 4.0.1이 장마다 덧붙이는 미사용 자리만 제거한다. 레이아웃의 자리는 그대로 둔다.
    if(!layout&&shape.getElementsByTagNameNS(P,'ph').length)shape.remove();
    else setText(shape,boxes[j++],layout);
  }
  if(j!==boxes.length)throw Error('PPT 글상자 수가 맞지 않아요');
  save(zip,path,xml);
}
async function finishPackage(zip){
  const typesPath='[Content_Types].xml',types=await read(zip,typesPath);
  for(const el of [...types.getElementsByTagNameNS('*','Override')]){
    if(!zip.file(el.getAttribute('PartName').slice(1)))el.remove();
  }
  save(zip,typesPath,types);
}
export async function exportPpt(slides,{date,season,image,data,fileStore,progress}){
  const ppt=new window.PptxGenJS();ppt.layout='LAYOUT_WIDE';
  ppt.author='월계성도교회 청소년부';ppt.subject='청소년부 예배';ppt.title=date+' 청소년부 예배';
  const layouts=await defineLayouts(ppt,season,data),pages=[],places=[];
  for(const [i,s] of slides.entries()){
    const page=ppt.addSlide({masterName:layoutName(s.kind)}),boxes=[];
    pages.push(boxes);page.addNotes(notes(s));
    if(s.kind==='ppt')places.push({number:i+1,file:s.file,index:s.index});
    else for(const item of await slideItems(s,season,image)){
      if(item.type==='text'){
        boxes.push(item);page.addText(item.name,textOptions(item));
      }else if(item.type==='picture'){
        page.addImage({...rect(item),data:pictureData(await image(item.src),item.multiply)});
      }else if(item.type==='video'){
        page.addMedia({...rect(item),type:'video',extn:item.ext,data:await dataURL(await fileStore(item.file))});
      }
    }
    progress(i+1,slides.length);await new Promise(requestAnimationFrame);
  }
  const zip=await window.JSZip.loadAsync(await ppt.write({outputType:'arraybuffer',compression:false}));
  for(const [i,boxes] of layouts.entries())await formatShapes(zip,boxes,i,true);
  for(const [i,boxes] of pages.entries())await formatShapes(zip,boxes,i,false);
  await finishPackage(zip);
  const blob=await zip.generateAsync({type:'blob',compression:places.length?'STORE':'DEFLATE',
    mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
  return {blob,places};
}
