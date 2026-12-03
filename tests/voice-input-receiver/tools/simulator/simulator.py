#!/usr/bin/env python3
"""Independent Voice Input v1 simulator. Synthetic fixtures only; never prints credentials."""
import argparse
import hashlib
import http.client
import json
import os
import pathlib
import select
import ssl
import stat
import sys
import time
import urllib.parse
import uuid

SEGMENTS = "/v1/voice-input/segments"

def digest(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def require_error(result, code):
    require(result.get("error", {}).get("code") == code, "expected error " + code)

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
        self.binding_id = None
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

    def wire(self, method, path, body, unauthorized=False, wrong_epoch=False, pairing_epoch=None):
        epoch = str(uuid.uuid4()) if wrong_epoch else (pairing_epoch or self.peer["pairingEpoch"])
        if self.transport == "loopback-webhook":
            headers = dict(self.c["headers"])
            # Receiver-session dedupe is the oracle; never request the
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

    def request(self,method,path,body=None,unauthorized=False,wrong_epoch=False,discard=False,pairing_epoch=None):
        args = self.wire(method,path,body,unauthorized,wrong_epoch,pairing_epoch)
        conn = self.connection()
        try:
            conn.request(*args)
            if discard:
                # Drop the unread response after the server starts to reply.
                # Disconnecting while it is still working can cancel the action.
                readable, _, _ = select.select([conn.sock], [], [], 12)
                require(readable, "No response to discard")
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
            require(h["receiveReady"] and h["applyReady"],"locally enable and bind the TextEdit window first")
        return h

    def delivery(self,sequence,payload,kind="segment"):
        return {"version":1,"deliveryId":str(uuid.uuid4()),"segmentId":str(uuid.uuid4()),**self.peer,
                **({"bindingId": self.binding_id} if self.binding_id else {}),
                "sequence":sequence,"kind":kind,"formatVersion":1,"payload":payload,"payloadHash":digest(payload)}

    def verify_receipt(self,d,r,state="APPLIED",status="PROVED",revision=None):
        for k in ("version","deliveryId","segmentId","senderId","targetDeviceId","pairingEpoch","sequence","payloadHash"):
            require(d[k]==r[k],"receipt identity/hash mismatch: "+k)
        require(d.get("bindingId") == r.get("bindingId"), "receipt binding mismatch")
        require(r["state"]==state and r["applyStatus"]==status,"unexpected receipt state or apply status")
        require(r["revision"]>=2 if revision is None else r["revision"]==revision,"unexpected receipt revision")

def run_basic(client, sequence):
    client.health()
    payloads = ["# Heading 标题\nHello, 你好🕊\n\n",
                "- 列表 item\n- [ ] 待办\n- [x] Done ✅\n> 引用\n**加粗**\n",
                "尾段 after lost response 🔚\n"]
    receipts = []
    for offset, payload in enumerate(payloads):
        delivery = client.delivery(sequence + offset + 1, payload)
        path = f"{SEGMENTS}/{delivery['deliveryId']}"
        if offset == len(payloads) - 1:
            client.request("POST", SEGMENTS, delivery, discard=True)
            for _ in range(30):
                status, receipt = client.request("GET", path)
                if status == 200:
                    break
                require(status == 404, f"Unexpected lookup status {status}")
                time.sleep(0.1)
            else:
                raise RuntimeError("No receipt after discarded response")
        else:
            receipt = client.check("POST", SEGMENTS, delivery, expected=(202,))
        client.verify_receipt(delivery, receipt, revision=2)
        require(client.check("POST", SEGMENTS, delivery) == receipt, "Retry changed receipt")
        require(client.check("GET", path) == receipt, "Lookup changed receipt")
        receipts.append(receipt)
        if offset == 0:
            changed = dict(delivery, payload="different payload", payloadHash=digest("different payload"))
            require_error(client.check("POST", SEGMENTS, changed, expected=(409,)), "ID_CONFLICT")
            stale = client.delivery(sequence, "STALE MUST NOT APPEAR\n")
            require_error(client.check("POST", SEGMENTS, stale, expected=(409,)), "STALE_SEQUENCE")
            unauthorized = client.delivery(sequence + 100, "UNAUTHORIZED MUST NOT APPEAR\n")
            client.check("POST", SEGMENTS, unauthorized, expected=(401, 403), unauthorized=True)
            require_error(client.check("POST", SEGMENTS, unauthorized, expected=(403,), wrong_epoch=True), "EPOCH_REVOKED")
    return {"protocol": "PASS", "expectedInsertion": "".join(payloads), "receipts": receipts}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("scenario", choices=["health", "basic", "send", "held", "reject", "closed"])
    parser.add_argument("--config", required=True)
    parser.add_argument("--sequence", type=int)
    parser.add_argument("--text", default="Single delivery 单次输入 😀\n")
    parser.add_argument("--status", type=int)
    parser.add_argument("--code")
    parser.add_argument("--report")
    args = parser.parse_args()
    if args.report:
        require(not pathlib.Path(args.report).exists(), "--report path already exists")
    client = Client(private_json(args.config))
    if args.scenario != "closed" and client.transport == "loopback-webhook":
        client.binding_id = client.health(apply=False).get("bindingId")
    sequence = args.sequence if args.sequence is not None else client.c["nextSequence"]
    if args.scenario == "health":
        health = client.health(apply=False)
        result = {"receiveReady": health["receiveReady"], "applyReady": health["applyReady"],
                  "capabilities": health["capabilities"]}
    elif args.scenario == "basic":
        result = run_basic(client, sequence)
    elif args.scenario == "closed":
        try:
            status, _ = client.request("GET", "/v1/health")
        except ConnectionRefusedError:
            result = {"closed": True, "evidence": "connection refused"}
        else:
            require(status in (401, 403, 404, 410), f"Endpoint unexpectedly returned {status}")
            result = {"closed": True, "status": status}
    else:
        delivery = client.delivery(sequence, args.text)
        if args.scenario in ("send", "held"):
            receipt = client.check("POST", SEGMENTS, delivery, expected=(202,))
            if args.scenario == "held":
                client.verify_receipt(delivery, receipt, state="RECEIVED", status="NOT_REQUESTED", revision=1)
                require(client.check("POST", SEGMENTS, delivery) == receipt, "Held retry changed receipt")
                result = {"protocol": "PASS", "held": True, "receipts": [receipt]}
            else:
                client.verify_receipt(delivery, receipt, revision=2)
                result = {"protocol": "PASS", "expectedInsertion": args.text, "receipts": [receipt]}
        else:
            require(args.status and args.code, "reject requires --status and --code")
            rejected = client.check("POST", SEGMENTS, delivery, expected=(args.status,))
            require_error(rejected, args.code)
            client.check("GET", f"{SEGMENTS}/{delivery['deliveryId']}", expected=(404,))
            result = {"protocol": "PASS", "status": args.status, "rejected": args.code}
    if args.report:
        safe_write(args.report, result)
    print(json.dumps({key: value for key, value in result.items() if key != "receipts"}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("FAIL: " + (str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
