'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {before,after,test} = require('node:test');
const root=path.resolve(__dirname,'../..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'apps/codex-prompt-shortcuts/opendesk.app.json'),'utf8'));
let results, directory;

// Pure package/parser checks. No AppKit host, Runtime application, installer,
// desktop session, shared build output, or personal registration is touched.
before(()=>{
  const parent=path.join(root,'.runtime/tests/app-package');
  fs.mkdirSync(parent,{recursive:true});
  directory=fs.mkdtempSync(path.join(parent,'menubar-contract-'));
  const source=path.join(directory,'main.go');
  fs.writeFileSync(source, `package main
import (
 "encoding/json"
 "fmt"
 "os"
 "opendesk/pkg/appshell"
 "opendesk/pkg/runtimeversion"
)
func main() {
 b,err:=os.ReadFile(os.Args[1]); if err!=nil {panic(err)}
 current,err:=appshell.ParseManifest(b); if err!=nil {panic(err)}
 failure:=func(m appshell.Manifest, version string) string {
  if err:=appshell.ValidateRuntimeCompatibility(m,version); err!=nil {return err.Error()};return ""
 }
 old:=current; old.Version="1.1.0-dock.4";old.Runtime.MinVersion="2.22.0"
 records:=map[string]interface{}{
  "runtime":runtimeversion.Current,
  "entry":current.Entry,"singleInstance":current.SingleInstance,"mainId":current.Window.MainID,
  "newOnOld":failure(current,"2.22.0"),
  "newOnPreviousPatch":failure(current,"2.23.0"),
  "newOnNew":failure(current,"2.23.1"),
  "oldOnNew":failure(old,"2.23.1"),
  "oldOnOld":failure(old,"2.22.0"),
 }
 generic:=[]map[string]interface{}{}
 for _,name:=range []string{"valid-v1","valid-legacy"} {
  p,err:=appshell.LoadPackage(os.Args[2]+"/"+name);if err!=nil {panic(err)}
  generic=append(generic,map[string]interface{}{"name":name,"id":p.Manifest.ID,
   "schema":p.Manifest.SchemaVersion,"compatible":failure(p.Manifest,"2.23.1")})
 }
 records["generic"]=generic
 tray:=current;tray.ID="com.example.ordinary";tray.Tray=appshell.TrayManifest{Enabled:true,
  Icons:appshell.TrayIcons{Windows:"assets/app.ico",MacOS:"assets/app.png"},
  Tooltip:"ordinary app",PrimaryAction:"app.show",Menu:[]appshell.MenuItem{{ID:"open",Label:"Open",Action:"app.show"}}}
 raw,err:=json.Marshal(tray);if err!=nil {panic(err)}
 parsed,err:=appshell.ParseManifest(raw);if err!=nil {panic(err)}
 records["tray"]=parsed.Tray
 encoded,err:=json.Marshal(records);if err!=nil {panic(err)};fmt.Println(string(encoded))
}
`);
  const localGo='/Users/shopme/.local/opt/go1.25.13-amd64/bin/go';
  const go=process.env.OPENDESK_TEST_GO || (fs.existsSync(localGo)?localGo:'go');
  const output=execFileSync(go,['run',source,path.join(root,'apps/codex-prompt-shortcuts/opendesk.app.json'),
    path.join(__dirname,'fixtures')],{cwd:root,encoding:'utf8',timeout:120000});
  results=JSON.parse(output);
});
after(()=>{if(directory)fs.rmSync(directory,{recursive:true,force:true});});

test('the menu package declares the released capability version without changing portable tray semantics',()=>{
  assert.equal(manifest.version,'1.2.0-menubar.12');
  assert.equal(manifest.runtime.minVersion,'2.23.1');
  assert.deepEqual(manifest.tray,{enabled:false});
  assert.equal(results.runtime,fs.readFileSync(path.join(root,'VERSION'),'utf8').trim());
});

test('ordinary menu relaunch targets the same App Mode instance and mounted main window',()=>{
  assert.equal(results.entry,'app-mode.js');
  assert.equal(results.singleInstance,true);
  assert.equal(results.mainId,'promptToolbar');
});

test('Runtime 2.22.0 rejects the new menu package contract',()=>{
  assert.match(results.newOnOld,/APP_RUNTIME_TOO_OLD/);
  assert.match(results.newOnOld,/2\.23\.1/);
});

test('Runtime 2.23.0 rejects the Windows file-lock and storage requirements',()=>{
  assert.match(results.newOnPreviousPatch,/APP_RUNTIME_TOO_OLD/);
});

test('Runtime 2.23.1 accepts the new menu package contract',()=>{
  assert.equal(results.newOnNew,'');
});

test('the dock.4 compatibility floor remains accepted on both Runtime releases',()=>{
  assert.equal(results.oldOnOld,'');
  assert.equal(results.oldOnNew,'');
});

test('ordinary schema v1 and legacy packages retain their package loader contract',()=>{
  assert.deepEqual(results.generic.map(({name,schema,compatible})=>({name,schema,compatible})),[
    {name:'valid-v1',schema:1,compatible:''},
    {name:'valid-legacy',schema:0,compatible:''},
  ]);
});

test('ordinary applications retain their explicitly authored portable tray action',()=>{
  assert.equal(results.tray.enabled,true);
  assert.equal(results.tray.tooltip,'ordinary app');
  assert.deepEqual(results.tray.menu,[{id:'open',label:'Open',action:'app.show'}]);
});
