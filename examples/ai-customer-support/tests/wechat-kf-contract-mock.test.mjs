// OD-AI-CUSTOMER-SUPPORT-WECHAT-AUTOMATION-R2
// TEST ONLY. In-memory reference model, synthetic adapter verification verdict, no real platform or network.
// This is not a production channel, signature validator, durable database, or AI implementation.
import test from 'node:test';

function mockCases(test) {
  const hour=3600000;
  const copy=x=>JSON.parse(JSON.stringify(x));
  const key=(...x)=>JSON.stringify(x);
  const assert=(condition,message="assertion failed")=>{if(!condition)throw Error(message)};
  const expect=(fn,code)=>{try{fn()}catch(e){assert(e.message===code,`expected ${code}, got ${e.message}`);return}throw Error(`expected ${code}`)};
  function harness(seed) {
    let db=seed?copy(seed):{cursor:{},inbox:{},sessions:{},outbox:{}};
    const allow=new Set([key("corp-a","kf-a"),key("corp-a","kf-b"),key("corp-b","kf-a")]);
    const calls=[];
    const account=(corp,kf)=>{let a=key(corp,kf);assert(allow.has(a),"ACCOUNT_DENIED");return a};
    const session=(corp,kf,user)=>key(corp,kf,user);
    function callback({verified,corp,kf,token},pull,{warmup=false,failCommit=false}={}){
      // verified is a synthetic adapter verdict, NOT platform signature validation.
      assert(verified===true&&typeof token==="string"&&token.length>0,"CALLBACK_DENIED");
      const a=account(corp,kf);
      const previous=db.cursor[a]??null;
      const page=pull({corp,kf,token,cursor:previous});
      assert(page&&typeof page.nextCursor==="string"&&Array.isArray(page.messages),"PAGE_INVALID");
      const next=copy(db);
      for(const m of page.messages){
        assert(m.corp===corp&&m.kf===kf&&typeof m.id==="string"&&m.id&&typeof m.user==="string"&&m.user&&Number.isSafeInteger(m.at),"MESSAGE_SCOPE_INVALID");
        const id=key(corp,kf,m.id), old=next.inbox[id];
        if(old){assert(JSON.stringify(old.message)===JSON.stringify(m),"MESSAGE_ID_CONFLICT");continue}
        next.inbox[id]={message:copy(m),historical:warmup};
        if(warmup||m.origin!=="customer")continue;
        const sk=session(corp,kf,m.user);
        const s=next.sessions[sk]??{owner:"manual",epoch:0,last:null,remaining:0};
        if(s.last===null||m.at>s.last){s.last=m.at;s.remaining=5;s.epoch++}
        next.sessions[sk]=s;
      }
      assert(!failCommit,"COMMIT_FAILED");
      next.cursor[a]=page.nextCursor;
      db=next;
    }
    function owner(corp,kf,user,mode){
      account(corp,kf);const s=db.sessions[session(corp,kf,user)];assert(s,"SESSION_UNKNOWN");
      assert(["manual","auto","human"].includes(mode),"MODE_INVALID");
      s.owner=mode;s.epoch++;return s.epoch;
    }
    function send({corp,kf,user,id,epoch,now,serviceState=1,text,approved},transport){
      account(corp,kf);const sk=session(corp,kf,user), s=db.sessions[sk];
      assert(s,"SESSION_UNKNOWN");
      assert(typeof id==="string"&&id&&typeof text==="string"&&text&&Number.isSafeInteger(now),"SEND_INVALID");
      const oid=key(corp,kf,id);
      if(db.outbox[oid]){
        assert(db.outbox[oid].session===sk&&db.outbox[oid].text===text,"OUTBOX_CONFLICT");
        return db.outbox[oid].status;
      }
      assert(s.owner==="auto"&&s.epoch===epoch&&approved===true,"AUTHORITY_DENIED");
      assert(serviceState===0||serviceState===1,"SERVICE_STATE_DENIED");
      assert(s.last!==null&&now>=s.last&&now-s.last<48*hour&&s.remaining>0,"WINDOW_OR_QUOTA");
      // Unknown consumes a conservative local quota reservation. Never blindly replay.
      const item={session:sk,text,status:"unknown"};db.outbox[oid]=item;s.remaining--;
      calls.push({corp,kf,user,id,text});
      try{
        const result=transport({corp,kf,user,id,text});
        if(result==="accepted")item.status="accepted";
        else if(result==="rejected")item.status="rejected";
      }catch{/* unknown */}
      return item.status;
    }
    return {callback,owner,send,calls,snapshot:()=>copy(db)};
  }
  const at=100*hour;
  const message=(id,over={})=>({corp:"corp-a",kf:"kf-a",user:"u-a",id,at,origin:"customer",text:"测试咨询",...over});
  const notice=(over={})=>({verified:true,corp:"corp-a",kf:"kf-a",token:"fixture-token",...over});
  const page=(messages,nextCursor="c1")=>()=>({messages,nextCursor});
  const prepared=()=>{const h=harness();h.callback(notice(),page([message("m1")]));const epoch=h.owner("corp-a","kf-a","u-a","auto");return {h,epoch}};
  const draft=(epoch,over={})=>({corp:"corp-a",kf:"kf-a",user:"u-a",id:"o1",text:"合成回复",epoch,now:at+1,approved:true,...over});
  test("mock callback pulls page and explicit approved send reaches mock transport once",()=>{const {h,epoch}=prepared();assert(h.send(draft(epoch),()=>"accepted")==="accepted");assert(h.send(draft(epoch),()=>{throw Error("must not call")})==="accepted");assert(h.calls.length===1);assert(Object.keys(h.snapshot().inbox).length===1)});
  test("unverified callback and unknown account do not pull",()=>{const h=harness();let count=0;const pull=()=>{count++;return {messages:[],nextCursor:"x"}};expect(()=>h.callback(notice({verified:false}),pull),"CALLBACK_DENIED");expect(()=>h.callback(notice({kf:"unknown"}),pull),"ACCOUNT_DENIED");assert(count===0)});
  test("repeated page is idempotent; same text with different IDs is preserved",()=>{const h=harness();h.callback(notice(),page([message("m1"),message("m2")]));h.callback(notice(),page([message("m1"),message("m2")],"c2"));assert(Object.keys(h.snapshot().inbox).length===2)});
  test("conflicting duplicate ID fails closed without advancing cursor",()=>{const h=harness();h.callback(notice(),page([message("m1")]));const before=JSON.stringify(h.snapshot());expect(()=>h.callback(notice(),page([message("m1",{text:"changed"})],"c2")),"MESSAGE_ID_CONFLICT");assert(JSON.stringify(h.snapshot())===before)});
  test("commit interruption leaves page and cursor unchanged",()=>{const h=harness();h.callback(notice(),page([message("m1")]));const before=JSON.stringify(h.snapshot());expect(()=>h.callback(notice(),page([message("m2")],"c2"),{failCommit:true}),"COMMIT_FAILED");assert(JSON.stringify(h.snapshot())===before);h.callback(notice(),args=>{assert(args.cursor==="c1");return {messages:[message("m2")],nextCursor:"c2"}});assert(Object.keys(h.snapshot().inbox).length===2)});
  test("scope isolation across customer, account and corp",()=>{const {h,epoch}=prepared();h.callback(notice({kf:"kf-b"}),page([message("m1",{kf:"kf-b"})]));h.callback(notice({corp:"corp-b"}),page([message("m1",{corp:"corp-b"})]));assert(Object.keys(h.snapshot().inbox).length===3);expect(()=>h.send(draft(epoch,{user:"u-b"}),()=>"accepted"),"SESSION_UNKNOWN");expect(()=>h.send(draft(epoch,{kf:"kf-b"}),()=>"accepted"),"AUTHORITY_DENIED");expect(()=>h.send(draft(epoch,{corp:"corp-b"}),()=>"accepted"),"AUTHORITY_DENIED");expect(()=>h.callback(notice(),page([message("x",{corp:"corp-b"})])),"MESSAGE_SCOPE_INVALID");assert(h.calls.length===0)});
  test("warmup and noncustomer events cannot start automatic reply",()=>{const h=harness();h.callback(notice(),page([message("old")]),{warmup:true});h.callback(notice(),page([message("staff",{origin:"staff"})],"c2"));expect(()=>h.send(draft(0),()=>"accepted"),"SESSION_UNKNOWN");assert(h.calls.length===0)});
  test("restart snapshot retains cursor, inbox and accepted outbound",()=>{const {h,epoch}=prepared();h.send(draft(epoch),()=>"accepted");const r=harness(h.snapshot());r.callback(notice(),args=>{assert(args.cursor==="c1");return {messages:[message("m1")],nextCursor:"c2"}});assert(r.send(draft(epoch),()=>"accepted")==="accepted");assert(r.calls.length===0&&Object.keys(r.snapshot().inbox).length===1)});
  test("unknown outcome is not replayed after restart",()=>{const {h,epoch}=prepared();assert(h.send(draft(epoch),()=>{throw Error("timeout")})==="unknown");const r=harness(h.snapshot());assert(r.send(draft(epoch),()=>"accepted")==="unknown"&&r.calls.length===0)});
  test("five-message limit, 48h boundary and fresh customer message",()=>{const {h,epoch}=prepared();for(let i=0;i<5;i++)assert(h.send(draft(epoch,{id:`out${i}`}),()=>"accepted")==="accepted");expect(()=>h.send(draft(epoch,{id:"six"}),()=>"accepted"),"WINDOW_OR_QUOTA");h.callback(notice(),page([message("fresh",{at:at+2})],"c2"));const s=Object.values(h.snapshot().sessions)[0];expect(()=>h.send(draft(s.epoch,{now:at+2+48*hour}),()=>"accepted"),"WINDOW_OR_QUOTA");assert(h.send(draft(s.epoch,{now:at+3}),()=>"accepted")==="accepted")});
  test("human takeover and stale epochs block pending drafts; explicit recovery required",()=>{const {h,epoch}=prepared();h.owner("corp-a","kf-a","u-a","human");expect(()=>h.send(draft(epoch),()=>"accepted"),"AUTHORITY_DENIED");const next=h.owner("corp-a","kf-a","u-a","auto");expect(()=>h.send(draft(epoch),()=>"accepted"),"AUTHORITY_DENIED");assert(h.send(draft(next),()=>"accepted")==="accepted")});
  test("platform state and approval gates block send",()=>{const {h,epoch}=prepared();for(const state of [2,3,4])expect(()=>h.send(draft(epoch,{serviceState:state}),()=>"accepted"),"SERVICE_STATE_DENIED");expect(()=>h.send(draft(epoch,{approved:false}),()=>"accepted"),"AUTHORITY_DENIED");assert(h.calls.length===0)});
  test("outbound ID cannot be reused for different payload",()=>{const {h,epoch}=prepared();h.send(draft(epoch),()=>"accepted");expect(()=>h.send(draft(epoch,{text:"另一条"}),()=>"accepted"),"OUTBOX_CONFLICT");assert(h.calls.length===1)});
}

mockCases(test);
