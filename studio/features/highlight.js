import {esc} from '../shared.js';

const nativeTokens=/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\/\/.*$|#\s*\w+|\b(?:auto|bool|break|case|catch|char|class|const|continue|default|delete|do|double|else|enum|float|for|if|int|long|namespace|new|private|protected|public|return|short|signed|static|struct|switch|template|throw|try|typedef|typename|unsigned|using|void|while|true|false|nullptr|\d+(?:\.\d+)?)\b|\b\w+(?=\()/g;
const defaultTokens=/'[^']*'|"[^"]*"|#.*$|\b(?:const|let|async|function|await|return|if|try|finally|export|with|def|as|not|elif|else|raise|pass|for|in)\b|\b(?:false|true|False|True|None|\d+(?:\.\d+)?)\b|\b[A-Za-z_$][\w$]*(?=\()/g;
export function color(line,native){
 let out='',at=0;
 for(const m of line.matchAll(native?nativeTokens:defaultTokens)){
   const token=m[0];
   const cls=/^['"]/.test(token)?'st':token.startsWith(native?'//':'#')?'comment':/^(?:true|false|True|False|None|nullptr|\d)/.test(token)?'num':line[m.index+token.length]==='('?'fn':'kw';
   out+=esc(line.slice(at,m.index))+'<span class="'+cls+'">'+esc(token)+'</span>';
   at=m.index+token.length;
 }
 return out+esc(line.slice(at));
}
