// Real Finder & Explorer end-to-end check. The user performs the single Mac
// login. Never copy arbitrary selection text or request a screenshot.
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {withTrial} from './shell-harness-91.mjs';
import {inbound} from './trial-data-90.mjs';

export async function verify({root,app,page,screen,btn,trial,replaceWindows}){
  await expect(btn('입력 정지')).toBeEnabled();
  try{
    await withTrial(root,trial,false,async({windows,data,state,remote,match,sequence,stage})=>{
      const result=page.locator('[data-lab-result]');
      const focus=async()=>{
        await page.bringToFront();
        await screen.focus();
        await expect.poll(()=>screen.evaluate(c=>document.hasFocus()&&document.activeElement===c&&
          !c.closest('[hidden]')),{timeout:2500}).toBe(true);
      };
      const initial=await state();
      let change=initial.change;
      let finder;
      async function guard(){
        const at=performance.now();
        const current=await state();
        assert(current.owner===(finder?.owner??initial.owner)&&current.window===(finder?.window??0)&&
          performance.now()-at<350,'Mac target changed');
        return current;
      }
      async function action(input,status,board){
        stage(status);
        await focus();
        const s=await guard();
        assert(s.change===change,'Mac clipboard changed');
        const before=await app.evaluate((_,data)=>{
          const probe=globalThis.desktopLabProbe;
          Object.assign(probe,data);
          return probe.steps;
        },{owner:s.owner,folder:data.folder,board,guard:{change,window:s.window,sequence:sequence()}});
        const latest=await guard();
        assert(latest.change===change,'Mac clipboard changed');
        if(input.startsWith('Control+'))await page.keyboard.press(input);
        else await btn(input).click({timeout:900});
        await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabProbe.steps),{timeout:15000}).toBe(before+1);
        const actual=await result.getAttribute('data-lab-result');
        console.log('shellAction='+actual);
        if(actual==='savedOnly')console.log('boardIssue='+await app.evaluate(()=>globalThis.desktopLabProbe.boardIssue));
        assert.equal(actual,status,'action status');
      }
      async function closeFinder(){
        if(!finder)return;
        await focus();
        await guard();
        // The unique new window must still be topmost. Never retry a close
        // key: the action may already have reached Finder.
        await page.keyboard.press('Control+w');
        await expect.poll(async()=>(await remote('state')).finderClosed,{timeout:3800}).toBe(true);
        console.log('finderClosed=1');
        finder=undefined;
      }
      await focus();
      stage('finder');
      finder=await state('finder');
      assert(finder.window>1&&finder.owner!==initial.owner);
      console.log('newFinder=1');
      try{
        await page.waitForTimeout(700);
        await action('Control+c','filesCopied');
        change=await match('mac-files');
        await windows('outFiles');
        const bytes=await data.verify();
        stage('explorer-paste');
        await windows('paste');
        console.log('explorerChecked='+await data.verifyExplorer());
        stage('explorer-copy');
        await windows('copy');
        await action('Control+v','filesPasted',{kind:'files',paths:data.toMac});
        change=await match('pc-files');
        await action('Mac 내부 붙여넣기','local');
        await expect.poll(async()=>{
          const p=await remote('pasted');
          assert(p.active);
          return p.pasted;
        },{timeout:5500}).toBe(3);
        console.log('finderChecked=3');
        console.log('shellBytes='+JSON.stringify(bytes));
      }finally{await closeFinder();}
      stage('text-editor');
      await state('editor');
      await windows('seed');
      await windows('inText');
      await state('clear');
      await action('Control+v','pasted',{kind:'text',text:inbound});
      change=await match('pc-text');
      await state('source');
      await action('Control+c','copied');
      change=await match('mac-text');
      await windows('outText');
      console.log('systemUnicode=2');
    },replaceWindows);
    await btn('연결 끊기').click();
    console.log('shellVerified=1');
  }finally{
    for(const pid of await app.evaluate(()=>globalThis.desktopLabProbe.peers))console.log('peerPid='+pid);
  }
}
