// Only expose messages meant for the client. Filesystem and subprocess errors
// may include absolute paths, command lines or data from the observed page.
export class V2Error extends Error {
  constructor(status,code,message){
    super(message);
    this.status=status;
    this.code=code;
  }
}

export function publicError(error){
  if(error instanceof V2Error)return error;
  if(error?.name==='AbortError')return new V2Error(409,'CANCELLED','操作已取消。');
  return new V2Error(500,'INTERNAL_ERROR','无法完成本机操作。');
}

export function object(value){
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
