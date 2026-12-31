// Hidden UI -> trusted capture -> real action controller -> Windows Forms
// private DataObject -> loopback OpenSSH -> Python test home -> reverse.
// No command, file path, account or clipboard data comes from the page.
import {build} from 'esbuild';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {statfs} from 'node:fs/promises';
import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {root,scenario,eventually} from './test-fixture-93.mjs';
import {verify} from './test-ssh-94.mjs';

export async function bridge(page){
  assert.equal(process.argv[3],'--integration');
  const soak=process.argv[4]==='--soak';
  assert.equal(process.argv.length,soak?5:4);
  if(soak){
    const volume=await statfs(root,{bigint:true});
    assert(volume.bavail*volume.bsize>=8n*1024n**3n&&globalThis.gc,'Allow 8 GiB and use --expose-gc');
  }
  assert(page.url().startsWith('file:'));
  const stream=join(root,'stream');
  await build({entryPoints:[join(stream,'board-90.ts')],outfile:join(stream,'board-check-94.mjs'),
    bundle:true,platform:'node',format:'esm'});
  const {windowsBoard}=await import('./board-check-94.mjs');
  await scenario('hiddenClipboardSsh',async a=>{
    const events=[],boards=[];
    const trial=randomBytes(16).toString('hex');
    const base=a.board;
    a.board=async function(root,op,data,privateId,signal,sequence){
      assert.equal(sequence,this.seq);
      const simulated=op==='read'?this.local:data;
      const values={PASSPORT_LAB_CONTROL_PROBE:trial,PASSPORT_LAB_SOURCE:'apple-preview',
        PASSPORT_LAB_MANUAL:'1',PASSPORT_LAB_CONTROL_OFFER:'1'};
      assert(!process.env.PASSPORT_LAB_SHELL_PROBE);
      for(const key of Object.keys(values))assert.equal(process.env[key],undefined);
      Object.assign(process.env,values);
      let result;
      try{result=await windowsBoard(root,op,simulated,trial,signal);}
      finally{for(const key of Object.keys(values))delete process.env[key];}
      assert.deepEqual(result,simulated);
      assert(result.kind==='files'?result.paths.length===2:result.kind==='text'&&result.text.length>0);
      boards.push(op);
      if(op==='read')return result;
      return base.call(this,root,op,result,privateId,signal,sequence);
    };
    let delivery=Promise.resolve(),task,expected;
    a.notify=report=>{
      delivery=delivery.then(()=>page.evaluate(v=>window.forward(v),report));
      delivery.catch(()=>{});
    };
    await page.exposeFunction('dispatch93',(name,insert)=>{
      events.push(name);
      if(!expected||name!==expected.name||task)return;
      task=a.go(name,expected.status,insert);
      task.catch(()=>{});
    });
    await page.evaluate(()=>{window.integrating=true;});
    const inspect=soak?await page.context().newCDPSession(page):undefined;
    const start=performance.now();
    const once=async round=>{
      await verify(a,async(name,status,insert)=>{
        expected={name,status};
        const button=page.getByRole('button',{name:name==='paste'?'Mac에 붙여넣기':name==='insert'?'텍스트 보내기':'Mac에서 복사',exact:true});
        if(name==='insert'){
          await page.getByRole('button',{name:'한글 입력',exact:true}).click();
          const field=page.getByRole('textbox',{name:'Mac으로 보낼 텍스트'});
          await field.fill(insert);
          await field.press('Control+Enter');
        }else if(status==='copied'||status==='pasted'){
          await page.locator('[data-lab-canvas]').click();
          await page.keyboard.press(name==='copy'?'Control+c':'Control+v');
        }else await button.click({timeout:5000});
        await eventually(()=>!!task);
        await task;await delivery;
        await expect(page.locator('[data-lab-result]')).toHaveAttribute('data-lab-result',status);
        await expect(button).toBeEnabled();
        if(name==='insert'){
          await expect(page.getByRole('textbox',{name:'Mac으로 보낼 텍스트'})).toHaveValue('');
          await page.getByRole('button',{name:'입력창 닫기',exact:true}).click();
        }
        expected=task=undefined;
      },round);
      assert.deepEqual(events,['paste','copy','paste','copy','insert']);
      assert.deepEqual(boards,['read','write','read','write']);
      assert.equal(a.reports.filter(r=>r.status==='resuming').length,2);
      const completed=a.reports.filter(v=>v.done).map(v=>v.status);
      assert.deepEqual(completed,['filesPasted','filesCopied','pasted','copied','inserted']);
      if(round===1)console.log('bridgeReport='+JSON.stringify({events,boards,commands:a.keys.length,completed}));
      assert.equal(a.pids.size,0);assert.equal(a.ex.busy(),false);
      assert.deepEqual(a.errors,[]);
      if(!inspect)return;
      // Reset only the test recorder. Retain the actual renderer,
      // controller, capture listeners, private folder and tab.
      assert(!JSON.stringify(a.reports).includes('tree-'));
      for(const list of [events,boards,a.channels,a.keys,a.picks,a.reports])list.length=0;
      a.confirms=a.writes=0;
      await page.evaluate(()=>{window.commands.length=window.inputs.length=0;});
      await inspect.send('HeapProfiler.collectGarbage');
      const {nodes,jsEventListeners}=await inspect.send('Memory.getDOMCounters');
      const {usedSize}=await inspect.send('Runtime.getHeapUsage');
      globalThis.gc();
      const {heapUsed,rss,arrayBuffers}=process.memoryUsage();
      const handles=process.getActiveResourcesInfo().filter(v=>/Process|TCP|Pipe/.test(v)).length;
      console.log('bridgeSample='+JSON.stringify([round,Math.round(performance.now()-start),
        heapUsed,rss,arrayBuffers,handles,usedSize,nodes,jsEventListeners]));
    };
    try{
      let round=0;
      do{await once(++round);}while(soak&&performance.now()-start<1800000);
      if(soak)console.log('bridgeLifetime='+JSON.stringify({rounds:round,elapsedMs:Math.round(performance.now()-start),
        actions:5*round,handshakes:7*round,cuts:2*round,stalls:2*round,peers:a.pids.size}));
    }finally{
      await inspect?.detach();
      await page.evaluate(()=>{window.integrating=false;});
    }
  });
}
