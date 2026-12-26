// Isolated desktop worker lifecycle harness. No OS input or live Passport sessions.
// Only synthetic frame notifications and events on a disposable loopback fixture.
'use strict'
const net = require('node:net')
const fs = require('node:fs')
const {once} = require('node:events')
const {fork} = require('node:child_process')
const assert = require('node:assert/strict')
const {setTimeout: wait} = require('node:timers/promises')
const tag = 'passport-worker-fixture'
function record(role) {fs.appendFileSync('pids', role+' '+process.pid+'\n')}
function socketReader(socket, fn) {
  let rest=''
  socket.on('data',b=>{
    rest+=b.toString('ascii')
    if(rest.length>4096) return socket.destroy()
    const a=rest.split('\n')
    rest=a.pop()
    for(const t of a) fn(t)
  })
}
function worker() {
  record('isolated-worker')
  let closing=false, ready=false, painted=0, render, deadline
  const [port,id]=process.argv.slice(3)
  if(!/^[0-9]+$/.test(port)||!/^[0-9]+$/.test(id)||!process.send) throw Error('arguments')
  const socket=net.connect({host:'127.0.0.1',port:Number(port)})
  const held=new Set()
  function reply(type) { if(process.connected) process.send({type,id}) }
  function release() {
    if(!socket.destroyed && socket.writable)for(const code of held)socket.write('up '+code+'\n')
    held.clear()
  }
  function close(reason) {
    if(closing)return
    closing=true
    ready=false
    clearTimeout(render)
    clearTimeout(deadline)
    release()
    if(!socket.destroyed)socket.end()
    reply(reason)
    setTimeout(()=>socket.destroy(),200).unref()
  }
  const arm=()=>{clearTimeout(deadline);deadline=setTimeout(()=>close('timeout'),800)}
  arm()
  socket.on('connect',()=>{socket.write(tag+' '+id+'\n');reply('transport')})
  socket.on('error',()=>close('io_error'))
  socket.on('end',()=>close('ended'))
  socket.on('close',()=>{
    close('gone');if(process.connected)process.disconnect()
  })
  socketReader(socket,line=>{
    if(closing)return
    if(line==='ping')return socket.write('pong\n')
    if(line!=='frame' && line!=='slow')return close('invalid')
    arm()
    clearTimeout(render)
    reply('decoding')
    render=setTimeout(()=>{
      if(closing)return
      ready=true
      painted++
      reply(painted===1?'visible':'refreshed')
    },line==='slow'?300:4)
  })
  process.on('message',m=>{
    if(m.id!==id||closing)return
    if(m.op==='close')return close('cancelled')
    if(m.op==='blur')return release()
    if(m.op==='down'&&ready&&['key','button'].includes(m.code)&&!held.has(m.code)){
      held.add(m.code)
      socket.write('down '+m.code+'\n')
    }
  })
  process.on('disconnect',()=>close('parent_closed'))
}
async function run(){
  record('isolated-parent')
  const slots=new Map(), created=[], sockets=new Set(), peers=new Map(), events=[]
  let next=0,peak=0
  const controller=net.createServer(s=>{
    sockets.add(s)
    let id=''
    s.on('close',()=>{sockets.delete(s);peers.delete(id)})
    s.on('error',()=>{})
    socketReader(s,t=>{
      if(!id) {
        const row=t.split(' ')
        if(row[0]!==tag||!created.some(x=>x.id===row[1]))return s.destroy()
        id=row[1];peers.set(id,s)
      }else events.push([id,t])
    })
  })
  await new Promise((ok,bad)=>controller.once('error',bad).listen(0,'127.0.0.1',ok))
  const count=()=>Array.from(slots.values()).filter(x=>x.ready&&!x.closing).length
  const trace=[]
  const sample=()=>{if(trace.at(-1)!==count())trace.push(count());peak=Math.max(count(),peak)}
  const until=async fn=>{
    const t=Date.now()
    while(!fn()){if(Date.now()-t>4200)throw Error('timeout');await wait(10)}
  }
  const open=(tab,owner)=>{
    const id=String(++next),port=String(controller.address().port)
    const prev=slots.get(tab)
    if(prev)cancel(prev)
    const p=fork(__filename,[tag,port,id],{windowsHide:true,stdio:['ignore','ignore','inherit','ipc']})
    const slot={tab,owner,id,p,ready:false,closing:false,msg:[],closed:false}
    slots.set(tab,slot);created.push(slot)
    p.on('message',m=>{
      if(m.id!==id)return
      slot.msg.push(m.type)
      if(slots.get(tab)!==slot || slot.closing)return
      if(m.type==='visible')slot.ready=true
      if(['ended','gone','timeout','io_error','invalid'].includes(m.type))slot.closing=true
      sample()
    })
    slot.exit=once(p,'exit').then(()=>{
      slot.closed=true
      if(slots.get(tab)===slot)slots.delete(tab)
      sample()
    })
    return slot
  }
  function send(s,op,code,owner=s.owner){
    if(owner!==s.owner||s.closing||slots.get(s.tab)!==s||!s.p.connected)return false
    if(op==='down'&&!s.ready)return false
    s.p.send({id:s.id,op,code});return true
  }
  function cancel(s){if(!s.closing){send(s,'close');s.closing=true;sample()}}
  const delivered=s=>events.filter(([id])=>id===s.id).map(([,v])=>v)
  const transport=s=>until(()=>peers.has(s.id)&&s.msg.includes('transport'))
  const frame=async s=>{await transport(s);peers.get(s.id).write('frame\n');await until(()=>s.ready)}
  const finish=async s=>{await until(()=>s.closed&&!peers.has(s.id));await s.exit}
  const cases=[]
  sample()
  try{
    const a=open('left','A')
    await transport(a)
    assert.equal(count(),0)
    assert(!send(a,'down','key'));await frame(a);assert.equal(count(),1)
    assert(!send(a,'down','key','wrong-window'))
    send(a,'down','key');send(a,'down','key');send(a,'down','button');send(a,'blur')
    await until(()=>delivered(a).length===4)
    assert.deepEqual(delivered(a),['down key','down button','up key','up button'])
    cases.push('input-before-frame','window-owner','blur-releases-input')
    const b=open('right','B')
    await frame(b);assert.equal(count(),2)
    peers.get(b.id).write('slow\n')
    await until(()=>b.msg.filter(x=>x==='decoding').length===2)
    send(b,'down','button')
    cancel(b);await finish(b)
    assert.equal(count(),1);assert(!b.msg.includes('refreshed'))
    assert.deepEqual(delivered(b),['down button','up button'])
    cases.push('close-mid-render')
    const c=open('right','B')
    await frame(c);assert.equal(count(),2)
    c.p.kill();await finish(c);assert.equal(count(),1)
    peers.get(a.id).write('ping\n')
    await until(()=>delivered(a).includes('pong'))
    cases.push('worker-exit-sibling-live')
    const d=open('left','A');await frame(d);await finish(a)
    assert(!send(a,'down','key'));assert.deepEqual(delivered(d),[]);assert.equal(count(),1)
    cases.push('replace-without-replay')
    peers.get(d.id).write('fra');peers.get(d.id).end();await finish(d)
    assert.equal(count(),0);assert(d.msg.includes('ended'))
    cases.push('drop-partial-frame')
    const e=open('left','A');await transport(e);cancel(e);await finish(e)
    assert(!e.ready);assert.deepEqual(delivered(e),[])
    cases.push('cancel-reconnect')
    const f=open('left','A');await transport(f);const started=Date.now()
    await finish(f);const timeoutMs=Date.now()-started
    assert(timeoutMs<2000 && f.msg.includes('timeout'));cases.push('no-first-frame')
    const g=open('wait','C');await frame(g)
    peers.get(g.id).write('invalid\n')
    await finish(g);assert(g.msg.includes('invalid'));cases.push('unexpected-message')
    for(let i=0;i<10;i++){
      const item=open('reuse','D')
      await frame(item);assert.equal(count(),1)
      cancel(item);await finish(item);assert.equal(count(),0)
    }
    cases.push('ten-cycles')
    assert(peak===2&&slots.size===0&&sockets.size===0&&created.every(s=>s.closed))
    console.log(JSON.stringify({platform:process.platform,cases,timeoutMs,peak,trace,
      spawned:created.length,exited:created.filter(s=>s.closed).length,sockets:sockets.size,slots:slots.size}))
  }finally{
    for(const x of created)if(!x.closed)x.p.kill()
    await Promise.allSettled(created.map(x=>x.exit))
    for(const s of sockets)s.destroy()
    await new Promise(ok=>controller.close(ok))
  }
}
if(process.argv[2]===tag)worker()
else run().catch(err=>{console.error(err);process.exitCode=1})
