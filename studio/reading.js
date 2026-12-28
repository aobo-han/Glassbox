import {digest} from './importer/project.js';
export {mount} from './importer/index.js';

export async function demo(){
  const files=['index.html','page.css','main.js','lib/books.js','lib/storage.js','data/books.json'];
  const sources=Object.fromEntries(await Promise.all(files.map(async file=>{
    const response=await fetch(new URL('./reading/'+file,import.meta.url));
    if(!response.ok)throw Error('无法读取示例文件 '+file);
    return [file,(await response.text()).replace(/\r\n?/g,'\n')];
  })));
  return {id:'reading',name:'拾页 · 阅读计划',entry:'index.html',sources,version:digest(sources)};
}
