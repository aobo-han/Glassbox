import {digest} from '../digest.js';

// The directory picker and local runner must hash exactly the same snapshot,
// independent of locale, directory traversal order, BOM or platform newlines.
// CMake's compiler probes contain their own main(), not a project entry.
const ignored=/^(?:\.|node_modules$|vendor$|dist$|build$|cmake-build-[^.]+$|CMakeFiles$|out$|target$|coverage$|venv$|__pycache__$|__MACOSX$)/i;
export const excluded=path=>path.split('/').some(segment=>ignored.test(segment))||
  /^(?:archive|reports)\//i.test(path+'/');
export const isNative=file=>/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|inl|tpp|ixx|cppm)$/i.test(file);
export const sourceFile=path=>!excluded(path)&&
  (isNative(path)||/\.(?:[mc]?[jt]sx?|html?|vue|svelte|py|css|java|go|rs|cs|rb|php|swift|sql)$/i.test(path))&&
  !/\.min\.[cm]?js$/i.test(path);

// Keep unparsed files readable without inventing an entry point.
export function sourceFeature(file,text){
  const lines=text.split('\n'),focus=lines.findIndex(l=>l.trim())+1;
  const item={file,start:1,end:lines.length,focus,label:file,kind:'source'};
  return {id:'source:'+digest(file),name:file,entry:'仅源码',runIds:[],groups:[{name:'源文件',items:[item]}]};
}

export function collectSources(){
  const paths=new Set(),sources=Object.create(null);
  let total=0;
  function add(file,size){
    if(paths.has(file))throw Error('发现重名源码，请选择它们所在的文件夹。');
    if(size>=3*1024*1024)throw Error('单个源码文件须小于 3 MB：'+file);
    total+=size;
    paths.add(file);
    if(total>12*1024*1024||paths.size>1500)throw Error('源码超过 1,500 个文件或 12 MB，请选择更小的子目录。');
  }
  function put(file,text){
    if(!text.includes('\0'))sources[file]=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  }
  function finish(name){
    const files=Object.keys(sources).sort();
    if(!files.length)throw Error('没有可读源码，请选择 C、C++、JS、HTML 或其他源码文件。');
    const sorted=Object.fromEntries(files.map(file=>[file,sources[file]]));
    return {id:'source-'+digest([name,files]),name,sources:sorted,version:digest(sorted),sourceOnly:true};
  }
  return {add,put,finish};
}
