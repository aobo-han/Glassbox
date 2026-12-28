import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';

// The browser never drives a business control. Check evidence links only after
// the autonomous agent has stopped, then save aggregate results, not payloads.
export async function verifyCycles(page,out,result,original){
  const {cycles,error}=await page.evaluate(()=>({cycles:window.last.cycles,error:window.last.cycleError}));
  assert(!error,error);
  assert(cycles?.length,'no autonomous multi-step plan');
  const panel=page.locator('#atlas .ba-cycles');
  await panel.waitFor({state:'visible',timeout:12000});
  await panel.screenshot({path:path.join(out,'cycles-'+result.slug+'.png')});
  let links=0;
  const findings=[];
  for(const [index,c] of cycles.entries()){
    const {chain,...data}=c;
    assert(['consistent','anomaly'].includes(c.status),c.detail);
    assert(chain.length>=3);
    assert.equal(c.rounds.length,2);
    assert.deepEqual(c.rounds[0],c.rounds[1]);
    assert.deepEqual(c.rounds[0].arms.map(a=>a.mask),['00','10','01','11']);
    const card=panel.locator('.ba-cycle').nth(index);
    await card.locator('summary').click();
    assert.equal(await card.locator('details .ba-cycle-arm:visible').count(),8);
    for(const arm of c.rounds[0].arms){
      assert.equal(arm.steps.length,chain.length);
      assert.deepEqual(arm.steps.map(s=>s.seq),chain.map(s=>s.seq));
      const probe=arm.steps.at(-2);
      assert.equal(probe.blocked,c.kind!=='value'&&arm.mask[1]==='1');
      if(probe.blocked){
        assert(probe.status>=400);
        assert(arm.recovery?.observed?.status===200);
      }
      assert.equal(arm.observed.status,200);
      assert.deepEqual(Object.keys(arm.observed.db),c.watch);
    }

    const traced=[];
    for(const [i,step] of chain.entries()){
      const r=original.find(q=>q.id===step.runId&&q.seq===step.seq);
      assert(r,'missing original page request '+step.seq);
      traced.push({seq:step.seq,request:r.method+' '+r.path,role:step.role,table:step.table});
      await card.locator('.ba-cycle-link').nth(i).click();
      await page.locator('#liveRail').waitFor({state:'visible',timeout:8000});
      assert.equal(Number(await page.locator('#liveRail').getAttribute('data-seq')),step.seq);
      await page.locator('button[data-view=atlas]').first().click();
      links++;
    }
    findings.push({...data,chain:traced});
  }
  await page.setViewportSize({width:412,height:900});
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'matrix overflow at mobile width');
  const {slug,interactions,requests,strategy}=result;
  return {slug,interactions,requests,strategy,links,findings};
}

export async function saveCycles(out,record){
  await fs.writeFile(path.join(out,'cycles-'+record.slug+'.json'),JSON.stringify(record,null,2)+'\n');
}
