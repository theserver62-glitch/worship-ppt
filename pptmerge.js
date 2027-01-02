const P='http://schemas.openxmlformats.org/presentationml/2006/main',R='http://schemas.openxmlformats.org/officeDocument/2006/relationships',REL='http://schemas.openxmlformats.org/package/2006/relationships',CT='http://schemas.openxmlformats.org/package/2006/content-types';
const skipped=new Set(['notesSlide','notesMaster','handoutMaster','presProps','viewProps','tableStyles','commentAuthors']);
// 여러 장이 같이 써도 되는 부품. 차트·내장 파일 등은 장마다 따로 있어야 PowerPoint가 연다(같은 차트를 두 장이 쓰면 '열 수 없음')
const shared=new Set(['slideLayout','slideMaster','theme','image','media','video','audio','hdphoto']);
const elements=(xml,ns,name)=>[...xml.getElementsByTagNameNS(ns,name)];
const dir=path=>path.slice(0,path.lastIndexOf('/')+1);
const relPath=path=>dir(path)+'_rels/'+path.slice(dir(path).length)+'.rels';
function resolve(path,target){const out=[];for(const bit of (target.startsWith('/')?target:dir(path)+target).split('/')){if(bit==='..')out.pop();else if(bit&&bit!=='.')out.push(bit);}return out.join('/');}
function relative(from,to){const a=dir(from).split('/').filter(Boolean),b=to.split('/');while(a.length&&a[0]===b[0]){a.shift();b.shift();}return '../'.repeat(a.length)+b.join('/');}
function parse(text){const xml=new DOMParser().parseFromString(text,'application/xml');if(xml.querySelector('parsererror'))throw Error('PPT XML을 읽을 수 없어요');return xml;}
async function read(zip,path){const f=zip.file(path);if(!f)throw Error('PPT 부품을 찾을 수 없어요: '+path);return parse(await f.async('string'));}
const emptyRels=()=>document.implementation.createDocument(REL,'Relationships');
const put=(zip,path,xml)=>zip.file(path,new XMLSerializer().serializeToString(xml));
function append(xml,ns,name,attrs){const el=xml.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);xml.documentElement.append(el);return el;}
function nextId(xml){const used=new Set(elements(xml,REL,'Relationship').map(r=>r.getAttribute('Id')));let i=1;while(used.has('rId'+i))i++;return 'rId'+i;}

export async function mergePpt(blob,places,getFile){
  const zip=await window.JSZip.loadAsync(await blob.arrayBuffer()),types=await read(zip,'[Content_Types].xml'),presentation=await read(zip,'ppt/presentation.xml'),presRels=await read(zip,'ppt/_rels/presentation.xml.rels');
  // 생성 라이브러리가 남기는, 실제 부품이 없는 마스터 형식 항목을 정리한다.
  for(const el of elements(types,CT,'Override'))if(!zip.file(el.getAttribute('PartName').slice(1)))el.remove();
  const sources=new Map(),reserved=new Set(Object.keys(zip.files)),masters=new Set(),defaults=new Map(elements(types,CT,'Default').map(e=>[e.getAttribute('Extension'),e.getAttribute('ContentType')]));
  let serial=0;
  async function source(file){
    if(!sources.has(file))sources.set(file,(async()=>{
      const data=await getFile(file);if(!data)throw Error('저장된 PPT 파일을 찾지 못했어요. 다시 올려 주세요.');
      const z=await window.JSZip.loadAsync(await data.arrayBuffer()),p=await read(z,'ppt/presentation.xml'),rels=await read(z,'ppt/_rels/presentation.xml.rels'),ct=await read(z,'[Content_Types].xml');
      const targets=new Map(elements(rels,REL,'Relationship').map(r=>[r.getAttribute('Id'),resolve('ppt/presentation.xml',r.getAttribute('Target'))]));
      return {zip:z,copied:new Map(),slides:elements(p,P,'sldId').map(s=>targets.get(s.getAttributeNS(R,'id'))),overrides:new Map(elements(ct,CT,'Override').map(e=>[e.getAttribute('PartName').slice(1),e.getAttribute('ContentType')])),defaults:new Map(elements(ct,CT,'Default').map(e=>[e.getAttribute('Extension'),e.getAttribute('ContentType')]))};
    })());
    return sources.get(file);
  }
  function contentType(src,old,path){
    const ext=old.split('.').at(-1),fallback=src.defaults.get(ext),type=src.overrides.get(old)||fallback;
    if(!type)throw Error('PPT 부품 형식이 없어요: '+old);
    if(fallback&&!defaults.has(ext)){append(types,CT,'Default',{Extension:ext,ContentType:fallback});defaults.set(ext,fallback);}
    append(types,CT,'Override',{PartName:'/'+path,ContentType:type});
  }
  async function relations(src,old,path,self){
    const rels=src.zip.file(relPath(old))?await read(src.zip,relPath(old)):emptyRels();
    for(const rel of elements(rels,REL,'Relationship')){
      const type=rel.getAttribute('Type').split('/').at(-1);
      if(skipped.has(type)){rel.remove();continue;}
      if(rel.getAttribute('TargetMode')==='External')continue;
      const target=type==='slide'?self:await copy(src,resolve(old,rel.getAttribute('Target')),self,type);
      rel.setAttribute('Target',relative(path,target));
    }
    return rels;
  }
  async function copy(src,old,self,type){
    if(shared.has(type)&&src.copied.has(old)){const path=src.copied.get(old);if(type==='slideMaster')masters.add(path);return path;}
    const part=src.zip.file(old);if(!part)throw Error('PPT 부품을 찾을 수 없어요: '+old);
    const dot=old.lastIndexOf('.'),stem=old.slice(0,dot),ext=old.slice(dot);let path;
    do{path=stem+'-m'+(++serial)+ext;}while(reserved.has(path)||reserved.has(relPath(path)));
    // 재귀 전에 이름을 기억해야 레이아웃과 마스터의 고리가 끝난다.
    reserved.add(path);reserved.add(relPath(path));if(shared.has(type))src.copied.set(old,path);
    if(type==='slideMaster')masters.add(path);
    contentType(src,old,path);zip.file(path,await part.async('uint8array'));
    if(src.zip.file(relPath(old)))put(zip,relPath(path),await relations(src,old,path,self));
    return path;
  }
  for(const [i,place] of places.entries()){
    const src=await source(place.file),old=src.slides[place.index],path=`ppt/slides/slide${place.number}.xml`;
    if(!old||!zip.file(path))throw Error('합칠 PPT 장을 찾지 못했어요');
    const slide=await read(src.zip,old),existing=await read(zip,relPath(path)),rels=await relations(src,old,path,path);
    for(const note of elements(existing,REL,'Relationship').filter(r=>r.getAttribute('Type').endsWith('/notesSlide'))){
      const kept=rels.importNode(note,true);kept.setAttribute('Id',nextId(rels));rels.documentElement.append(kept);
    }
    put(zip,path,slide);put(zip,relPath(path),rels);
    getFile.onProgress?.(i+1,places.length);
    await new Promise(requestAnimationFrame);
  }
  let masterList=elements(presentation,P,'sldMasterIdLst')[0];
  if(!masterList){masterList=presentation.createElementNS(P,'p:sldMasterIdLst');presentation.documentElement.prepend(masterList);}
  for(const path of masters){
    const id=nextId(presRels);append(presRels,REL,'Relationship',{Id:id,Type:R+'/slideMaster',Target:relative('ppt/presentation.xml',path)});
    const el=presentation.createElementNS(P,'p:sldMasterId');el.setAttributeNS(R,'r:id',id);masterList.append(el);
  }
  let id=2147483648;
  for(const el of elements(presentation,P,'sldMasterId'))el.setAttribute('id',id++);
  const allMasters=new Set(elements(presRels,REL,'Relationship').filter(r=>r.getAttribute('Type').endsWith('/slideMaster')).map(r=>resolve('ppt/presentation.xml',r.getAttribute('Target'))));
  for(const path of allMasters){const xml=await read(zip,path);for(const el of elements(xml,P,'sldLayoutId'))el.setAttribute('id',id++);put(zip,path,xml);}
  put(zip,'ppt/presentation.xml',presentation);put(zip,'ppt/_rels/presentation.xml.rels',presRels);put(zip,'[Content_Types].xml',types);
  return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
}
