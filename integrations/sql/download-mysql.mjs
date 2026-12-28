// Pinned mysql-memory-server downloader; do not discover or start system MySQL.
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const getBinaryURL=require('./node_modules/mysql-memory-server/dist/src/libraries/Version.js').default;
const {downloadBinary}=require('./node_modules/mysql-memory-server/dist/src/libraries/Downloader.js');
const binary=getBinaryURL('8.4.6','x64');
const logger={log:()=>{},warn:console.warn,error:console.error};
console.log(await downloadBinary(binary,{downloadBinaryOnce:true,downloadRetries:2,lockRetries:1000,lockRetryWait:1000},logger));
