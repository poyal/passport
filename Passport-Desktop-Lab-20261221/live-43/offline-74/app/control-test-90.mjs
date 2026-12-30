import {peer} from './peer-90.ts';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {dataSet,inbound,outbound,prepare,inspect,closeTarget} from './trial-data-90.mjs';

// Playwright supplies trusted DOM events to the real isolated tab. The Mac
// target consumes only events for its own frontmost, disposable NSTextView.
// No screenshots, global pasteboard, native menus, or user files in this test.
export async function verify({root,app,page,screen,btn,trial,closeControl}){
  assert.match(trial,/^[a-f0-9]{32}$/);
  await expect(btn('입력 정지')).toBeEnabled();
  const initial=await app.evaluate(({BrowserWindow})=>BrowserWindow.getFocusedWindow().getSize());
  for(const [w,h] of [[1024,680],initial]){
    await app.evaluate(({BrowserWindow},[x,y])=>BrowserWindow.getFocusedWindow().setSize(x,y),[w,h]);
    await page.waitForTimeout(210);
    const fit=await screen.evaluate(c=>{
      const el=c.closest('section'),r=el.getBoundingClientRect(),p=c.getBoundingClientRect();
      return [Math.round(r.width),Math.round(r.height),Math.round(p.width),Math.round(p.height),
        Number([...el.querySelectorAll('button')].every(b=>{
          const s=b.getBoundingClientRect();
          return s.left>=r.left&&s.top>=r.top&&s.right<=r.right+1&&s.bottom<=p.top+1;
        }))];
    });
    console.log('controlFit='+JSON.stringify(fit));
    assert(fit[2]===fit[0]&&fit[3]>255&&fit[4]===1,'Control viewport');
  }
  const p=await peer(root,true,trial,AbortSignal.timeout(120000),pid=>console.log('targetPid='+pid));
  let ready=false,stage='open',set,peersLogged=false;
  const recordPeers=async()=>{
    const peers=await app.evaluate(()=>globalThis.desktopLabProbe.peers);
    for(const pid of peers)console.log('peerPid='+pid);
    peersLogged=true;
  };
  const log=(name,value)=>console.log(name+'='+JSON.stringify(value));
  try{
    ready=(await p.line()).ready===true;
    assert(ready);
    const state=async (name='state')=>{
      await p.write(name+'\n');
      const s=await p.line();
      if(s.active!==true)throw Error('Test window lost focus');
      return s;
    };
    const guard=async()=>{
      const start=performance.now();
      await state();
      if(!await screen.evaluate(c=>document.hasFocus()&&document.activeElement===c&&!c.closest('[hidden]'))||
         performance.now()-start>350)throw Error('No focused control canvas');
    };
    const wait=async(test)=>{
      const end=performance.now()+2400;
      let v;
      do{
        await page.waitForTimeout(45);
        v=await state();
        if(test(v))return v;
      }while(performance.now()<end);
      log('observed',[v.counts,v.matches,v.at]);
      throw Error('Expected input not delivered');
    };
    const xy=async(x,y)=>screen.evaluate((c,[u,v])=>{
      const r=c.getBoundingClientRect();
      const k=Math.min(r.width/2560,r.height/1440);
      return [r.left+r.width/2+(u-1280)*k,r.top+r.height/2+(v-720)*k];
    },[x,y]);
    const move=async(x,y)=>{
      assert(x>=750&&x<=1700&&y>=440&&y<=1000);
      await guard();
      await page.mouse.move(...await xy(x,y));
    };
    const near=(s,x,y)=>s.at&&Math.abs(s.at[0]-x)<=5&&Math.abs(s.at[1]-y)<=5;
    await state('clear');
    await screen.focus();
    await expect(page.getByText('입력 중',{exact:true})).toBeVisible();
    stage='position';
    await move(1037,583);
    const position=await wait(s=>s.counts[4]&&s.at);
    log('pointerPosition',position.at);
    assert(near(position,1037,583),'Mapping must be verified before clicking');
    stage='click';
    await guard();await page.mouse.down();
    await wait(s=>s.counts[0]===1);
    await guard();await page.mouse.up();
    await wait(s=>s.counts[1]===1);
    for(const [button,n] of [['right',2],['middle',7]]){
      await guard();await page.mouse.down({button});
      await guard();await page.mouse.up({button});
      await wait(s=>s.counts[n]>0&&s.counts[n+1]>0);
    }
    stage='drag';
    await guard();await page.mouse.down();
    await move(1230,677);
    await wait(s=>s.counts[5]&&near(s,1230,677));
    await guard();await page.mouse.up();
    await wait(s=>s.counts[1]===2);
    stage='wheel';
    for(const delta of [120,-120]){
      await guard();await page.mouse.wheel(0,delta);
      await page.waitForTimeout(105);
    }
    const mouse=await wait(s=>s.counts[17]&&s.counts[18]);
    log('pointerEvents',mouse.counts);
    stage='native scroll';
    await btn('원본 크기').click();
    await expect(btn('창에 맞추기')).toBeVisible();
    await screen.evaluate(c=>{
      const p=c.parentElement;
      p.scrollLeft=(p.scrollWidth-p.clientWidth)/2;p.scrollTop=(p.scrollHeight-p.clientHeight)/2;
      c.focus({preventScroll:true});
    });
    await move(1280,720);
    const actual=await wait(s=>near(s,1280,720));
    log('pointerAfterScroll',actual.at);
    await btn('창에 맞추기').click();
    await expect(btn('원본 크기')).toBeEnabled();
    await screen.focus();
    stage='typing';
    const press=async k=>{await guard();await page.keyboard.press(k);};
    await state('clear');
    await press('a');
    await wait(s=>s.matches[0]);
    stage='shift';
    await press('Shift+b');
    await wait(s=>s.matches[1]);
    stage='digit';
    await press('1');
    await wait(s=>s.matches[2]);
    stage='edit';
    await press('ArrowLeft');
    await press('Backspace');
    log('keyEvents',(await wait(s=>s.matches[3])).counts);
    stage='modifiers';
    const modes=[];
    for(const key of ['ControlLeft','ControlRight','AltLeft','ShiftLeft']){
      await guard();await page.keyboard.down(key);
      await page.waitForTimeout(155);
      modes.push((await state()).counts[12]);
      await page.keyboard.up(key);
      await wait(s=>!s.counts[12]);
    }
    log('keyMapping',modes);
    assert.deepEqual(modes,[8,2,4,1],'Mac modifier mapping');
    await press('Control+a');
    log('commandEvents',(await wait(s=>s.counts[15]===1&&!s.counts[12])).counts);
    stage='rapid typing';
    await state('clear');
    await guard();await page.keyboard.type('ab1'.repeat(16));
    const burst=await wait(s=>s.matches[8]&&s.counts[10]===48);
    log('burstKeys',[burst.counts[9],burst.counts[10],burst.counts[16]]);
    stage='release';
    await guard();await page.keyboard.down('Shift');
    await wait(s=>s.counts[12]===1);
    await page.keyboard.press('F8');
    await wait(s=>!s.counts[12]);
    await page.keyboard.up('Shift');
    await expect.poll(()=>screen.evaluate(c=>document.activeElement===c)).toBe(false);
    await expect(page.getByText('제어 대기',{exact:true})).toBeVisible();
    console.log('releasedKeys=1');
    stage='tab release';
    await state('clear');
    await screen.focus();
    await move(1130,750);
    await wait(s=>near(s,1130,750));
    await guard();await page.mouse.down();
    await guard();await page.keyboard.down('Shift');
    await wait(s=>s.counts[12]===1&&s.counts[0]===1);
    await btn('시작').evaluate(b=>b.click());
    await expect(screen).toBeHidden();
    const hidden=await wait(s=>!s.counts[12]&&s.counts[1]===1);
    await page.mouse.up();await page.keyboard.up('Shift');
    await page.waitForTimeout(120);
    assert.deepEqual((await state()).counts,hidden.counts);
    await btn('Mac mini').click();
    await expect(screen).toBeVisible();
    console.log('tabReleased=1');
    stage='pause';
    await btn('입력 정지').click();
    await expect(btn('입력 재개')).toBeEnabled();
    await expect(screen).not.toHaveAttribute('tabindex','0');
    const before=await state();
    await page.waitForTimeout(250);
    assert.deepEqual((await state()).counts,before.counts);
    await btn('입력 재개').click();
    await screen.focus();
    await guard();
    console.log('controlVerified=1');
    stage='prepare';
    set=await dataSet(root);
    await prepare(p);
    await app.evaluate((_,data)=>Object.assign(globalThis.desktopLabProbe,data),
      {folder:set.folder,owner:p.pid,board:{kind:'text',text:inbound}});
    const result=page.locator('[data-lab-result]');
    const action=async (input,expected)=>{
      stage=expected;
      await screen.focus();
      await guard();
      const before=await app.evaluate(()=>globalThis.desktopLabProbe.steps);
      if(input.startsWith('Control+'))await press(input);
      else await btn(input).click();
      await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabProbe.steps),{timeout:16000}).toBe(before+1);
      await expect(result).toHaveAttribute('data-lab-result',expected,{timeout:1200});
      console.log('action='+expected);
    };
    await state('clear');
    await action('Control+v','pasted');
    await wait(s=>s.matches[4]&&s.counts[14]===1);
    await state('source');
    await action('Control+c','copied');
    assert(await app.evaluate((_,expected)=>{
      const value=globalThis.desktopLabProbe.board;
      return value.kind==='text'&&value.text===expected;
    },outbound),'Private text mismatch');
    console.log('unicodeClipboard=2');
    stage='Korean composition';
    await state('clear');
    await btn('한글 입력').click();
    const field=page.getByRole('textbox',{name:'Mac으로 보낼 텍스트'});
    await field.focus();
    const cdp=await page.context().newCDPSession(page);
    try{
      const phrase='한글 조합 시험!';
      for(const text of ['ㅎ','하','한','한글','한글 조합 시험']){
        await cdp.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
      }
      await cdp.send('Input.insertText',{text:phrase});
      await expect(field).toHaveValue(phrase);
    }finally{await cdp.detach();}
    const blank=await state();
    assert(blank.matches[6]&&!blank.counts[14]);
    await page.keyboard.press('Control+Enter');
    await expect(result).toHaveAttribute('data-lab-result','inserted',{timeout:10000});
    await wait(s=>s.matches[7]&&s.counts[14]===1);
    await expect(field).toHaveValue('');
    await btn('입력창 닫기').click();
    console.log('compositionOnce=1');
    await state('clear');
    await app.evaluate(()=>{globalThis.desktopLabProbe.board={kind:'text',text:'file:///tmp/Passport%20Lab.txt'};});
    await action('Mac에 붙여넣기','pasted');
    await wait(s=>s.matches[9]&&s.counts[14]===1);
    await action('Mac에서 복사','copied');
    assert(await app.evaluate(()=>globalThis.desktopLabProbe.board?.kind==='text'&&
      globalThis.desktopLabProbe.board?.text==='file:///tmp/Passport%20Lab.txt'));
    console.log('fileURLWasText=1');
    await app.evaluate((_,paths)=>{globalThis.desktopLabProbe.board={kind:'files',paths};},set.toMac);
    await state('clear');
    await action('Control+v','filesPasted');
    await inspect(p,3);
    await action('Mac 내부 붙여넣기','local');
    await wait(s=>s.counts[14]===1);
    const pastedOnMac=(await inspect(p,3)).pasted;
    assert.equal(pastedOnMac,3);
    await state('files');
    await action('Control+c','filesCopied');
    assert(await app.evaluate((_,paths)=>{
      const value=globalThis.desktopLabProbe.board;
      return value.kind==='files'&&JSON.stringify(value.paths)===JSON.stringify(paths);
    },set.fromMac),'Private file list mismatch');
    log('fileClipboard',await set.verify());
    const pastedOnPC=await set.paste(await app.evaluate(()=>globalThis.desktopLabProbe.board.paths));
    log('filePastes',[pastedOnMac,pastedOnPC]);
    await app.evaluate((_,paths)=>{globalThis.desktopLabProbe.selected=paths;},set.toMac);
    await action('파일 보내기','exists');
    await action('파일 받기','exists');
    await app.evaluate(()=>{globalThis.desktopLabProbe.cancelFolder=true;});
    await action('파일 받기','cancelled');
    stage='unchanged after cancellation';
    await inspect(p,3,'mac');
    await set.verify();
    await set.reset();
    await p.write('reset\n');
    assert((await p.line()).reset);
    await app.evaluate(()=>{globalThis.desktopLabProbe.cancelFolder=false;});
    await action('파일 보내기','sent');
    await inspect(p,3,'mac');
    await action('파일 받기','received');
    log('fileButtons',await set.verify());
    stage='abort pending selection';
    await state('empty');
    await screen.focus();await guard();
    await btn('Mac에서 복사').click();
    await wait(s=>s.counts[13]===1);
    await btn('전송 취소').click();
    await expect(result).toHaveAttribute('data-lab-result','cancelled',{timeout:6000});
    await inspect(p,3,'mac');
    await state('source');
    await action('Mac에서 복사','copied');
    await state('clear');
    await action('Mac에 붙여넣기','pasted');
    await wait(s=>s.matches[5]&&s.counts[14]===1);
    console.log('clipboardRetry=1');
    stage='disconnect pending selection';
    await state('empty');
    await screen.focus();await guard();
    await btn('Mac에서 복사').click();
    await wait(s=>s.counts[13]===1);
    if(closeControl){
      await recordPeers();
      const closed=page.waitForEvent('close',{timeout:11000});
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getFocusedWindow().close());
      await closed;
      console.log('closedDuringCopy=1');
    }else{
      await btn('연결 끊기').click();
      await expect(screen).toHaveCount(0);
      await expect(btn('Mac mini 다시 연결')).toBeEnabled({timeout:8500});
      console.log('disconnectedCopy=1');
    }
    await set.verify();
    console.log('exchangeVerified=1');
  }catch(e){
    console.log('controlStop='+stage);
    throw e;
  }finally{
    try{
      if(!peersLogged)await recordPeers();
    }finally{
      try{await closeTarget(p,ready);}
      finally{await set?.cleanup();}
    }
  }
}
