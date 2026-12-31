// Drive the real Node → STA PowerShell pipe and format conversion. Load an
// isolated copy whose OS boundary has been removed *before* starting it.
// No test switch or error-injection hook exists in the actual helper.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {windowsBoard} from './transfer-check-90.mjs';

const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
assert.equal(process.platform,'win32');
const outer=await mkdtemp(join(root,'stub-'));
const trial=join(outer,'build','toolchains','tabs68-'+randomBytes(4).toString('hex'));
await mkdir(join(trial,'stream'),{recursive:true});
let body=await readFile(join(root,'stream','windows-board-90.ps1'),'utf8');
assert.equal((body.match(/\[Windows\.Forms\.Clipboard\]/g)||[]).length,2);
assert.equal((body.match(/\[DllImport\(/g)||[]).length,1);
body=body.replaceAll('[Windows.Forms.Clipboard]','[TestSink]').replace(
  /\[DllImport\("user32.dll"\)\] public static extern uint GetClipboardSequenceNumber\(\);/,String.raw`
    public static uint GetClipboardSequenceNumber(){
        return TestSink.Mode=="interference" && TestSink.Calls>0 ? 17u : 16u;
    }
}
public static class TestSink {
    public static int Calls;
    public static string Mode => System.Environment.GetEnvironmentVariable("TEST_TRIAL_RESULT");
    public static object GetDataObject(){throw new System.NotSupportedException();}
    public static void SetDataObject(object item,bool persist,int retries,int ms){
        if (item==null || !persist || retries!=0 || ms!=0) throw new System.InvalidOperationException();
        Calls++;
        if (Mode=="broken") throw new ExternalException("private",unchecked((int)0x80070005));
        if (Mode=="busy" || Mode=="interference" || (Mode=="transient" && Calls<=2))
            throw new ExternalException("private",unchecked((int)0x800401D0));
    }`);
body=body.replace('$item=[TestSink]::GetDataObject()',`
    if($env:TEST_TRIAL_RESULT -ceq 'stale'){throw 'unexpected read'}
    [TestSink]::Calls=1
    $item=[Windows.Forms.DataObject]::new()
    $item.SetText('private read 한글',[Windows.Forms.TextDataFormat]::UnicodeText)
`);
assert(!/user32|DllImport|Windows\.Forms\.Clipboard|Get-Clipboard|Set-Clipboard|\[TestSink\]::GetDataObject/i.test(body));
assert(body.includes('class TestSink')&&body.includes('class PassportSequence'));
await writeFile(join(trial,'stream','windows-board-90.ps1'),body,{flag:'wx'});
await copyFile(join(root,'stream','board-write-92.ps1'),join(trial,'stream','board-write-92.ps1'));
for(const key of Object.keys(process.env))if(key.startsWith('PASSPORT_LAB_'))delete process.env[key];
Object.assign(process.env,{PASSPORT_LAB_MANUAL:'1',PASSPORT_LAB_CONTROL_OFFER:'1',PASSPORT_LAB_SOURCE:'apple-preview'});
const input={kind:'files',paths:[join(trial,'한글 파일 (2).bin'),join(trial,'empty.txt')]};
const write=(seq=16,data=input)=>windowsBoard(trial,'write',data,undefined,AbortSignal.timeout(14000),seq);
const status=[];
for(const [mode,expected] of [['immediate','saved'],['transient','saved'],['busy','clipboardBusy'],
    ['interference','changed'],['broken','clipboard'],['stale','changed']]){
  process.env.TEST_TRIAL_RESULT=mode;
  const result=await write(mode==='stale'?10:16).then(()=>'saved',e=>e.code);
  assert.equal(result,expected,mode);
  status.push(result);
}
delete process.env.TEST_TRIAL_RESULT;
await write(16,{kind:'text',text:'한글 English 🙂\n\t'});
for(const n of [0,-1,0x100000000,NaN,1.5])await assert.rejects(write(n),e=>e.code==='clipboard');
await assert.rejects(windowsBoard(trial,'write',input,undefined,AbortSignal.timeout(1000)),e=>e.code==='invalid');
console.log('privatePipe='+JSON.stringify(status)+' text=1 revisionsRejected=6');
const read=seq=>windowsBoard(trial,'read',undefined,undefined,AbortSignal.timeout(14000),seq);
process.env.TEST_TRIAL_RESULT='immediate';
assert.deepEqual(await read(16),{kind:'text',text:'private read 한글'});
process.env.TEST_TRIAL_RESULT='stale';
await assert.rejects(read(15),e=>e.code==='changed');
process.env.TEST_TRIAL_RESULT='interference';
await assert.rejects(read(16),e=>e.code==='changed');
await assert.rejects(read(undefined),e=>e.code==='invalid');
await assert.rejects(read(0),e=>e.code==='clipboard');
delete process.env.TEST_TRIAL_RESULT;
console.log('privateRead=[1,1,1,2]');
