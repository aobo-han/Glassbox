module.exports = ({als,step,location}) => {
  const stateKey=Symbol('glassboxAtomic');
  const installed=new WeakSet();
  const control=/^\s*(?:BEGIN\b|START\s+TRANSACTION\b|COMMIT\b|ROLLBACK\b|SAVEPOINT\b|RELEASE\s+SAVEPOINT\b|SET\s+(?:TRANSACTION|SESSION\s+TRANSACTION)\b)/i;
  const sqlText=sql=>typeof sql==='string'?sql:typeof sql?.query==='string'?sql.query:'';
  const report=(state,operation,detail)=>step(state.loc,'transaction',operation,detail,{操作:operation},'数据库');
  function install(Sequelize) {
    const proto=Sequelize?.prototype;
    if(!proto || installed.has(proto) || typeof proto.query!=='function')return;
    installed.add(proto);
    const query=proto.query;
    proto.query=function(sql,options,...rest) {
      const ctx=als.getStore(), shared=ctx?.atomic, text=sqlText(sql);
      if(!shared || typeof shared!=='object' || control.test(text) ||
        (options && Object.prototype.hasOwnProperty.call(options,'transaction') && options.transaction!==undefined)) {
        return query.call(this,sql,options,...rest);
      }
      // Capture each ORM call before awaiting BEGIN. The resumed stack may
      // only contain the transaction wrapper, not the original controller.
      const origin=location();
      let state=shared[stateKey];
      if(!state && /^\s*INSERT\b/i.test(text)) {
        state={loc:origin,failed:false,pending:new Set()};
        Object.defineProperty(shared,stateKey,{value:state,configurable:true});
        // Set the shared state before starting BEGIN so concurrent writes join it.
        state.begin=Promise.resolve().then(()=>this.transaction()).then(tx=>{
          state.tx=tx;report(state,'BEGIN','已开启本次请求的数据库事务。');return tx;
        },err=>{
          state.failed=true;report(state,'BEGIN','开启数据库事务失败。');throw err;
        });
      }
      if(!state || state.ended)return query.call(this,sql,options,...rest);
      const self=this;
      const work=(async()=>{
        try {
          const tx=await state.begin;
          return await als.run({...ctx,sqlOrigin:origin},()=>query.call(self,sql,{...options,transaction:tx},...rest));
        } catch(err) {state.failed=true;throw err;}
      })();
      state.pending.add(work);
      work.then(()=>state.pending.delete(work),()=>state.pending.delete(work));
      return work;
    };
  }
  async function end(ctx,commit) {
    const state=ctx?.atomic?.[stateKey];
    if(!state || state.ended)return;
    state.ended=true;
    // Response handling may run outside the original async context.
    return als.run(ctx,async()=>{
      let tx;try{tx=await state.begin;}catch{return;}
      await Promise.allSettled([...state.pending]);
      const operation=commit&&!state.failed?'COMMIT':'ROLLBACK';
      try {
        if(operation==='COMMIT')await tx.commit();else await tx.rollback();
        report(state,operation,operation==='COMMIT'?'事务已提交。':'事务已回滚。');
      } catch(err) {
        report(state,operation,'事务操作失败。');
        throw err;
      }
    });
  }
  return {install,end};
};
