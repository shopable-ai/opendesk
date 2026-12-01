#!/usr/bin/env python3
"""Independent Voice Input v1 simulator. Synthetic fixtures only; never prints credentials."""
import argparse
import hashlib
import http.client
import json
import os
import pathlib
import socket
import sqlite3
import ssl
import stat
import sys
import time
import urllib.parse
import uuid

def digest(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def private_json(path):
    p = pathlib.Path(path)
    if os.name == "posix":
        require(stat.S_IMODE(p.stat().st_mode) & 0o077 == 0, "configuration must have mode 0600")
    return json.loads(p.read_text(encoding="utf-8"))

def safe_write(path, obj):
    p = pathlib.Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    # No credential material is written into the report.
    with p.open("x", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")

def der_tlv(data, pos):
    start = pos
    require(pos+2 <= len(data), "bad DER")
    tag = data[pos]
    n = data[pos+1]
    pos += 2
    if n & 128:
        count = n & 127
        require(1 <= count <= 4 and pos+count <= len(data), "bad DER length")
        n = int.from_bytes(data[pos:pos+count], "big")
        pos += count
    require(pos+n <= len(data), "truncated DER")
    return tag, start, pos, pos+n

def cert_spki_hash(der):
    tag, _, root, end = der_tlv(der, 0)
    require(tag == 0x30 and end == len(der), "invalid certificate")
    tag, _, p, tbs_end = der_tlv(der, root)
    require(tag == 0x30, "invalid TBSCertificate")
    tag, _, _, nextpos = der_tlv(der, p)
    if tag == 0xa0:
        p = nextpos
    # serialNumber, signature, issuer, validity, subject
    for _ in range(5):
        _, _, _, p = der_tlv(der, p)
    tag, start, _, end = der_tlv(der, p)
    require(tag == 0x30 and end <= tbs_end, "invalid subjectPublicKeyInfo")
    return hashlib.sha256(der[start:end]).hexdigest()

class Client:
    def __init__(self, config):
        self.c = config
        self.peer = config["peer"]
        self.transport = config["transport"]
        self.url = urllib.parse.urlsplit(config["url"])
        require(not self.url.username and not self.url.password and not self.url.query and not self.url.fragment, "invalid endpoint")
        if self.transport == "loopback-webhook":
            require(self.url.scheme == "http" and self.url.hostname == "127.0.0.1" and self.url.port, "loopback only")
        elif self.transport == "lan-https":
            require(self.url.scheme == "https" and self.url.port and self.url.path in ("","/"), "HTTPS origin required")
            require(len(config["spkiSha256"]) == 64, "trusted SPKI pin required")
            self.context = ssl.create_default_context(cafile=config["caFile"])
            self.context.minimum_version = ssl.TLSVersion.TLSv1_3
        else:
            raise RuntimeError("unknown transport")

    def wire(self, method, path, body, unauthorized=False, wrong_epoch=False):
        epoch = str(uuid.uuid4()) if wrong_epoch else self.peer["pairingEpoch"]
        if self.transport == "loopback-webhook":
            headers = dict(self.c["headers"])
            # Application-level durable dedupe is the oracle; never request the
            # transient transport cache for these calls.
            headers = {k:v for k,v in headers.items() if k.lower() != "x-opendesk-delivery-id"}
            if unauthorized:
                headers = {k:v for k,v in headers.items() if k.lower() != "authorization"}
            envelope = dict(method=method,path=path,senderId=self.peer["senderId"],pairingEpoch=epoch)
            if body is not None:
                envelope["body"] = body
            return "POST", self.url.path or "/", json.dumps(envelope,ensure_ascii=False).encode("utf-8"), headers
        headers = {"Content-Type":"application/json","X-Voice-Pairing-Epoch":epoch}
        if not unauthorized:
            headers["Authorization"] = "Bearer " + self.c["token"]
        return method, path, None if body is None else json.dumps(body,ensure_ascii=False).encode("utf-8"), headers

    def connection(self):
        if self.transport == "loopback-webhook":
            return http.client.HTTPConnection(self.url.hostname,self.url.port,timeout=12)
        conn = http.client.HTTPSConnection(self.url.hostname,self.url.port,timeout=12,context=self.context)
        try:
            conn.connect()
            # CA chain/hostname and trusted SPKI must both pass BEFORE any bearer or body.
            require(cert_spki_hash(conn.sock.getpeercert(binary_form=True)) == self.c["spkiSha256"],"TLS pin mismatch")
            return conn
        except BaseException:
            conn.close()
            raise

    def request(self,method,path,body=None,unauthorized=False,wrong_epoch=False,discard=False):
        args = self.wire(method,path,body,unauthorized,wrong_epoch)
        conn = self.connection()
        try:
            conn.request(*args)
            if discard:
                # Deliberately close after full request write, before reading ACK.
                # Sender cannot infer whether the receiver committed.
                return None,None
            res = conn.getresponse()
            raw = res.read(262145)
            require(len(raw) <= 262144,"oversized response")
            try:
                data = json.loads(raw)
            except (ValueError,UnicodeError):
                data = {}
            return res.status,data
        finally:
            conn.close()

    def check(self, method, path, body=None, expected=(200,), **kw):
        code, result = self.request(method,path,body,**kw)
        require(code in expected, f"{method} {path}: expected {expected}, got {code}")
        return result

    def health(self,apply=True):
        h=self.check("GET","/v1/health")
        require(h["deviceId"]==self.peer["targetDeviceId"] and h["senderId"]==self.peer["senderId"] and h["pairingEpoch"]==self.peer["pairingEpoch"],"health identity mismatch")
        if apply:
            require(h["receiveReady"] and h["applyReady"],"locally enable and bind the controlled editor first")
        return h

    def delivery(self,sequence,payload,kind="segment"):
        return {"version":1,"deliveryId":str(uuid.uuid4()),"segmentId":str(uuid.uuid4()),**self.peer,
                "sequence":sequence,"kind":kind,"formatVersion":1,"payload":payload,"payloadHash":digest(payload)}

    def verify_receipt(self,d,r):
        for k in ("version","deliveryId","segmentId","senderId","targetDeviceId","pairingEpoch","sequence","payloadHash"):
            require(d[k]==r[k],"receipt identity/hash mismatch: "+k)
        require(r["state"]=="APPLIED" and r["applyStatus"]=="PROVED" and r["revision"]>=2,"controlled editor not proven applied")

def oracle(dbpath):
    p=pathlib.Path(dbpath).resolve()
    db=sqlite3.connect(p.as_uri()+"?mode=ro",uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        row=db.execute("SELECT content,revision FROM editor WHERE id=1").fetchone()
        require(row is not None,"editor row absent")
        return row[0],row[1]
    finally:
        db.close()

def oracle_report(dbpath,report):
    text,rev=oracle(dbpath)
    require(digest(text)==report["expectedDocumentSha256"],"actual persisted editor text mismatch")
    require(rev==report["expectedDocumentRevision"],"actual editor revision mismatch")
    p=pathlib.Path(dbpath).resolve()
    db=sqlite3.connect(p.as_uri()+"?mode=ro",uri=True)
    try:
        for r in report["receipts"]:
            row=db.execute("SELECT receipt FROM deliveries WHERE sender=? AND epoch=? AND delivery_id=?",
                (r["senderId"],r["pairingEpoch"],r["deliveryId"])).fetchone()
            require(row is not None and json.loads(row[0])==r,"persisted receipt mismatch")
    finally:
        db.close()
    return {"oracle":"PASS","documentSha256":digest(text),"revision":rev,"verifiedReceipts":len(report["receipts"])}

def basic(client,args):
    client.health()
    base,rev=oracle(client.c["dbPath"]) if client.transport=="loopback-webhook" else ("",0)
    require(client.transport=="loopback-webhook" or args.empty_remote,"remote basic requires an empty, revision-zero test document and --empty-remote")
    seq=args.sequence or client.c["nextSequence"]
    root="/v1/voice-input/segments"
    receipts=[]
    sent=[]
    payloads=["# 标题\n你好🕊\r\n","- [ ] 项目\n> 引用\n**加粗**\n","- [ ] 项目\n> 引用\n**加粗**\n","全文快照（显式作为文本追加）\n"]
    expected=base
    for i,payload in enumerate(payloads):
        d=client.delivery(seq+i,payload,"draft" if i==3 else "segment")
        r=client.check("POST",root,d,expected=(202,))
        client.verify_receipt(d,r)
        require(client.check("GET",root+"/"+d["deliveryId"])==r,"query receipt mismatch")
        expected+=payload
        if client.transport=="loopback-webhook":
            require(oracle(client.c["dbPath"])==(expected,rev+i+1),"actual editor append mismatch")
        sent.append(d);receipts.append(r)
    d=sent[-1];r=receipts[-1]
    require(client.check("POST",root,d)==r,"duplicate receipt changed")
    conflict=dict(d,payload="different",payloadHash=digest("different"))
    client.check("POST",root,conflict,expected=(409,))
    client.check("POST",root,client.delivery(seq,"late"),expected=(409,))
    client.check("POST",root,client.delivery(seq+4,"bad auth"),expected=(401,403),unauthorized=True)
    client.check("POST",root,client.delivery(seq+4,"bad epoch"),expected=(401,403),wrong_epoch=True)
    client.check("POST","/v1/execute",{"command":"not allowed"},expected=(404,405))
    def undo(d,r):
        return dict(version=1,operationId=str(uuid.uuid4()),deliveryId=d["deliveryId"],targetDeviceId=d["targetDeviceId"],pairingEpoch=d["pairingEpoch"],expectedReceiptRevision=r["revision"],payloadHash=d["payloadHash"],appliedAnchor=r["appliedAnchor"])
    client.check("POST",root+"/"+sent[0]["deliveryId"]+"/undo",undo(sent[0],receipts[0]),expected=(409,))
    u=undo(d,r)
    path=root+"/"+d["deliveryId"]+"/undo"
    op=client.check("POST",path,u)
    require(op["receipt"]["state"]=="UNDONE","undo not proved")
    require(client.check("POST",path,u)==op,"undo duplicate changed")
    require(client.check("GET","/v1/voice-input/operations/"+u["operationId"])==op,"operation query mismatch")
    receipts[-1]=op["receipt"]
    expected=expected[:-len(d["payload"])]
    # Use a fresh id to simulate a lost reply. Query first; when no receipt
    # appears, resend the SAME request, never a new effect.
    lost=client.delivery(seq+4,"丢回执测试\n")
    client.request("POST",root,lost,discard=True)
    found=None
    for _ in range(10):
        time.sleep(.15)
        code,rr=client.request("GET",root+"/"+lost["deliveryId"])
        if code==200:
            found=rr;break
        require(code==404,"unexpected lost-response query")
    # If the receiver committed but caller left before apply, receipt can be
    # RECEIVED; do not silently reapply. Exercise replay, preserve exact outcome.
    replay=client.check("POST",root,lost,expected=(200,202))
    if found is not None:
        require(replay==found,"lost-response replay changed receipt")
    require(replay["state"] in ("RECEIVED","APPLIED"),"unexpected lost-response state")
    if replay["state"]=="APPLIED":
        client.verify_receipt(lost,replay);expected+=lost["payload"]
    receipts.append(replay)
    report={"scenario":"basic","transport":client.transport,"protocol":"PASS",
            "expectedDocumentSha256":digest(expected),"expectedDocumentRevision":rev+5+(replay["state"]=="APPLIED"),
            "receipts":receipts,"replayDelivery":lost,"replayReceipt":replay,"nextSequence":seq+5}
    if client.transport=="loopback-webhook":
        report.update(oracle_report(client.c["dbPath"],report))
    else:
        report["oracle"]="PENDING_RECEIVER_SIDE"
    return report

def main():
    p=argparse.ArgumentParser()
    p.add_argument("scenario",choices=["basic","health","held","paused","revoked","replay","oracle"])
    p.add_argument("--config");p.add_argument("--db");p.add_argument("--sequence",type=int);p.add_argument("--report");p.add_argument("--prior");p.add_argument("--empty-remote",action="store_true")
    args=p.parse_args()
    if args.scenario=="oracle":
        require(args.db and args.prior,"--db and --prior required")
        result=oracle_report(args.db,json.loads(pathlib.Path(args.prior).read_text(encoding="utf-8")))
    else:
        require(args.config,"--config required")
        client=Client(private_json(args.config))
        if args.scenario=="basic":
            require(args.report,"--report required")
            result=basic(client,args)
        elif args.scenario=="health":
            h=client.health(apply=False);result={"receiveReady":h["receiveReady"],"applyReady":h["applyReady"]}
        elif args.scenario=="held":
            h=client.health(apply=False);require(h["receiveReady"] and not h["applyReady"],"enable without binding first")
            seq=args.sequence or client.c["nextSequence"];d=client.delivery(seq,"未绑定取消测试\n");root="/v1/voice-input/segments"
            before=oracle(client.c["dbPath"]) if client.transport=="loopback-webhook" else None
            r=client.check("POST",root,d,expected=(202,));require(r["state"]=="RECEIVED","held receipt wrong")
            u=dict(version=1,operationId=str(uuid.uuid4()),deliveryId=d["deliveryId"],targetDeviceId=d["targetDeviceId"],pairingEpoch=d["pairingEpoch"],expectedReceiptRevision=r["revision"],payloadHash=r["payloadHash"])
            op=client.check("POST",root+"/"+d["deliveryId"]+"/undo",u);require(op["receipt"]["state"]=="CANCELLED","held cancellation wrong")
            if before is not None:require(oracle(client.c["dbPath"])==before,"held request modified editor")
            result={"protocol":"PASS","oracle":"PASS" if before is not None else "PENDING_RECEIVER_SIDE"}
        elif args.scenario=="paused":
            h=client.health(apply=False);require(not h["receiveReady"] and not h["applyReady"],"pause locally first")
            before=oracle(client.c["dbPath"]) if client.transport=="loopback-webhook" else None
            d=client.delivery(args.sequence or client.c["nextSequence"],"must not appear")
            client.check("POST","/v1/voice-input/segments",d,expected=(503,))
            if before is not None:require(oracle(client.c["dbPath"])==before,"paused request modified editor")
            result={"protocol":"PASS","oracle":"PASS" if before is not None else "PENDING_RECEIVER_SIDE"}
        elif args.scenario=="revoked":
            # An old listener may be closed, or an authenticated request refused.
            # Connection refusal alone cannot prove revocation; verify fresh
            # config independently and old epoch rejection.
            try:code,_=client.request("GET","/v1/health")
            except (ConnectionRefusedError,ConnectionResetError):result={"oldEndpoint":"CLOSED","revocation":"REQUIRES_FRESH_EPOCH_VERIFICATION"}
            else:
                require(code in (401,403),"old authorization unexpectedly accepted")
                result={"oldEndpoint":"REJECTED","revocation":"REQUIRES_FRESH_EPOCH_VERIFICATION"}
        else:
            require(args.prior,"--prior required")
            report=json.loads(pathlib.Path(args.prior).read_text(encoding="utf-8"))
            client.health(apply=False)
            d=report["replayDelivery"]
            r=client.check("POST","/v1/voice-input/segments",d)
            require(r==report["replayReceipt"],"restart replay changed result")
            result={"protocol":"PASS"}
            if client.transport=="loopback-webhook":result.update(oracle_report(client.c["dbPath"],report))
    if args.report:
        safe_write(args.report,result)
    # Reports contain synthetic fixtures/IDs only. Console never prints auth or real text.
    print(json.dumps({k:v for k,v in result.items() if k not in ("receipts","replayDelivery","replayReceipt")},ensure_ascii=False))
if __name__=="__main__":
    try:main()
    except Exception as exc:
        # Avoid exception text that may contain token, headers, or private paths.
        print("FAIL: "+(str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__),file=sys.stderr)
        sys.exit(1)
