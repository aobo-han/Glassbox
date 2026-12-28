import {isNative} from './indexer-native.js';

// Older Windows C/C++ projects often use GBK. Prefer valid UTF-8 and keep
// the same physical line numbers in the picker, CLI and portable reader.
export function sourceText(file,bytes){
  if(!isNative(file))return new TextDecoder().decode(bytes);
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{return new TextDecoder('gb18030').decode(bytes)}
}
