// Headless fixture contract tests. No app bundle, signing, AX interaction or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(__dirname, 'tools/support-chat/main.swift'), 'utf8');

test('real Swift fixture model: roles, unique IDs, send counts, unknown delivery and scoped actions', {skip: process.platform !== 'darwin'}, () => {
  const model = source.split('// BEGIN HEADLESS FIXTURE MODEL (also exercised without launching AppKit)')[1]
    ?.split('// END HEADLESS FIXTURE MODEL')[0];
  assert.ok(model, 'test must execute the model from main.swift');
  const parent = path.join(root, '.runtime/tests/custom-ui');
  fs.mkdirSync(parent, {recursive: true});
  const dir = fs.mkdtempSync(path.join(parent, 'support-chat-fixture-'));
  try {
    const script = path.join(dir, 'contract.swift');
    fs.writeFileSync(script, 'import Foundation\n' + model + String.raw`
let boundary = SupportChatFixture()
precondition(boundary.send(String(repeating: "字", count: 4000), selected: 0, mode: .success).status == "sent")
precondition(boundary.send(String(repeating: "😀", count: 2001), selected: 0, mode: .success).status == "failed")
let burstFixture = SupportChatFixture()
let burst = burstFixture.customerBurst("同文突发", selected: 1)
precondition(burst.count == 8 && Set(burst.map { $0.id }).count == 8)
precondition(burst.map { $0.id } == (1...8).map { "t2-m\($0)" })
precondition(burst.allSatisfy { $0.who == "customer" && $0.text == "同文突发" })
precondition(burstFixture.messages[1].count == 8 && burstFixture.messages[0].isEmpty && burstFixture.messages[2].isEmpty)
precondition(burstFixture.sendActions == 0 && burstFixture.sendResults.isEmpty)
let afterBurst = burstFixture.send("合并一次", selected: 1, mode: .success)
precondition(afterBurst.messageID == "t2-m9" && burstFixture.sendActions == 1)
let fixture = SupportChatFixture()
precondition(fixture.sendActions == 0 && fixture.sendResults.isEmpty)
precondition(fixture.messages.allSatisfy { $0.isEmpty })
let customer = fixture.append("同文", who: "customer", selected: 0)
let first = fixture.send("同文", selected: 0, mode: .success)
let second = fixture.send("同文", selected: 0, mode: .success)
precondition(first.status == "sent" && first.delivered)
precondition(first.messageID != second.messageID && first.messageID != customer.id)
precondition(fixture.messages[0].map { $0.who } == ["customer", "agent", "agent"])
let before = fixture.messages[0].count
let failed = fixture.send("应失败", selected: 0, mode: .failure)
precondition(failed.status == "failed" && !failed.delivered && failed.messageID == nil)
precondition(fixture.messages[0].count == before)
let delivered = fixture.send("未知回复", selected: 1, mode: .unknownDelivered)
let absent = fixture.send("未知回复", selected: 2, mode: .unknownNotDelivered)
precondition(delivered.status == "unknown" && absent.status == "unknown")
precondition(delivered.delivered && !absent.delivered)
precondition(delivered.reason == absent.reason && delivered.reason == "receipt-unavailable")
precondition(!delivered.receipt.contains("delivered") && !absent.receipt.contains("not-delivered"))
precondition(fixture.messages[1].count == 1 && fixture.messages[1][0].id == delivered.messageID)
precondition(fixture.messages[2].isEmpty && absent.messageID == nil)
for mode in FixtureSendMode.allCases {
    let empty = fixture.send(" \n ", selected: 0, mode: mode)
    let long = fixture.send(String(repeating: "字", count: 4001), selected: 0, mode: mode)
    precondition(empty.status == "failed" && long.status == "failed")
    precondition(!empty.delivered && !long.delivered && empty.reason == "invalid-draft")
}
precondition(fixture.sendActions == 13)
precondition(fixture.sendResults.map { $0.action } == Array(1...13))
let snapshots: [[String: Any]] = (0..<3).map { i in
    ["session": "t\(i+1)", "messages": fixture.messages[i].map { $0.oracle },
     "nodes": fixture.messages[i].map { ["identifier": $0.axIdentifier, "value": $0.axValue] }]
}
for _ in 0..<35 { fixture.append("保留上限", who: "customer", selected: 0) }
precondition(fixture.messages[0].count == 30)
let final = fixture.send("同文", selected: 0, mode: .success)
precondition(final.messageID == "t1-m40")
let draftFixture = SupportChatFixture()
draftFixture.append("退货进度", who: "customer", selected: 0)
draftFixture.append("补充问题", who: "customer", selected: 0)
var compose = ["", "", ""]
var writes = 0
var editorReads = 0
func apply(_ id: String, epoch: Int = 0, pid: Int = 42, window: Int = 80, customer: String = "t1",
           messages: [FixtureMessage]? = nil) throws -> String {
    let body = try JSONEncoder().encode(messages ?? draftFixture.messages[0])
    let command: [String: Any] = ["op": "apply", "fillId": id, "pid": pid, "windowId": window,
        "epoch": epoch, "customerId": customer, "messages": try JSONSerialization.jsonObject(with: body),
        "text": "只填人工确认的草稿"]
    return String(decoding: try JSONSerialization.data(withJSONObject: command), as: UTF8.self)
}
func deliver(_ raw: String, selected: Int = 0, active: Bool = true, composing: Bool = false) {
    draftFixture.handleDraft(raw, pid: 42, windowId: 80, selected: selected, editor: {
        editorReads += 1
        return (active, compose[selected], composing)
    }) { text in
        writes += 1
        compose[selected] = text
    }
}
let staleHuman = try apply("stale-human") // Captured while empty, then the human types.
compose[0] = "人工草稿"
deliver(staleHuman)
precondition(draftFixture.draftState.receipt?.reason == "human-draft")
precondition(compose == ["人工草稿", "", ""] && writes == 0)
compose[0] = ""
deliver(staleHuman)
precondition(compose[0].isEmpty && writes == 0) // Refusal consumes the ID.
deliver(try apply("composition"), composing: true)
precondition(draftFixture.draftState.receipt?.reason == "human-draft" && writes == 0)
deliver(try apply("wrong-customer"), selected: 1)
deliver(try apply("wrong-window", window: 81))
deliver(try apply("wrong-pid", pid: 43))
deliver(try apply("old-turn", messages: Array(draftFixture.messages[0].dropLast())))
deliver(try apply("inactive"), active: false)
precondition(writes == 0 && draftFixture.draftState.receipt?.reason == "stale-binding")
let oldEpoch = try apply("away-back")
draftFixture.breakDraftContinuity()
deliver(oldEpoch) // Same session, window, transcript and value after return.
precondition(draftFixture.draftState.receipt?.reason == "stale-binding" && writes == 0)
let delayed = try apply("delayed", epoch: 1)
let readsBeforeSeal = editorReads
deliver(#"{"op":"seal","fillId":"delayed"}"#, active: false)
deliver(delayed)
precondition(draftFixture.draftState.receipt?.status == "sealed" && writes == 0 && editorReads == readsBeforeSeal)
let good = try apply("good", epoch: 1)
deliver(good)
precondition(compose == ["只填人工确认的草稿", "", ""] && writes == 1)
deliver(#"{"op":"seal","fillId":"good"}"#, active: false)
precondition(draftFixture.draftState.receipt?.status == "applied")
compose[0] = ""
deliver(good)
precondition(compose[0].isEmpty && writes == 1)
precondition(draftFixture.sendActions == 0 && draftFixture.messages[0].count == 2)
for fault in [FixtureDraftFault.unknownWritten, .unknownNotWritten] {
    let model = SupportChatFixture(draftFault: fault)
    model.append("测试客户消息", who: "customer", selected: 0)
    let command = try apply("unknown-mode", messages: model.messages[0])
    var value = ""
    func submitFault(_ raw: String) -> Bool {
        model.handleDraft(raw, pid: 42, windowId: 80, selected: 0, editor: { (true, value, false) }) { text in
            value = text
        }
    }
    let written = fault == .unknownWritten
    let applied = submitFault(command)
    precondition(applied == written && value == (written ? "只填人工确认的草稿" : ""))
    precondition(model.draftState.receipt?.status == (written ? "applied" : "refused"))
    precondition(model.axState(pid: 42, windowId: 80, selected: 0, active: true).receipt == nil)
    let sealed = submitFault(#"{"op":"seal","fillId":"unknown-mode"}"#)
    precondition(!sealed && model.draftState.receipt?.status == (written ? "applied" : "refused"))
    value = ""
    let replay = submitFault(command)
    precondition(!replay && value.isEmpty && model.draftApplyActions == 2 && model.draftWrites == (written ? 1 : 0))
    precondition(model.sendActions == 0 && model.messages[0].count == 1)
}
let continuity = SupportChatFixture()
let firstActive = continuity.append("同一内容", who: "customer", selected: 0, active: true)
continuity.breakDraftContinuity() // The app lost focus.
let inactive = continuity.append("同一内容", who: "customer", selected: 0, active: false)
let returned = continuity.append("同一内容", who: "customer", selected: 0, active: true)
let activeState = continuity.axState(pid: 42, windowId: 80, selected: 0, active: true)
precondition(activeState.epoch == 1 && activeState.active && activeState.customerId == "t1")
precondition(activeState.arrivals.map { $0.messageId } == [firstActive.id, inactive.id, returned.id])
precondition(activeState.arrivals.map { $0.epoch } == [0, nil, 1])
continuity.breakDraftContinuity() // The active contact changed.
let other = continuity.customerBurst("客户二同批", selected: 1, active: true)
let otherState = continuity.axState(pid: 42, windowId: 80, selected: 1, active: true)
precondition(otherState.epoch == 2 && otherState.customerId == "t2")
precondition(otherState.arrivals.map { $0.messageId } == other.map { $0.id })
precondition(otherState.arrivals.allSatisfy { $0.epoch == 2 })
continuity.breakDraftContinuity()
let returnState = continuity.axState(pid: 42, windowId: 80, selected: 0, active: true)
precondition(returnState.epoch == 3 && returnState.arrivals.map { $0.epoch } == [0, nil, 1])
// Exercise the production receiver's synchronous boundary, not a second JS guard.
final class ScopedActionHarness {
    let fixture = SupportChatFixture()
    let reply = "经审核的本地测试回复"
    var selected = 0
    var drafts = ["", "人工草稿：不得发给客户 B", ""]
    var active = true
    var composing = false
    var performCalls: [String] = []
    var copied: [String] = []

    init() {
        fixture.append("客户 A 的待答问题", who: "customer", selected: 0, active: true)
        fixture.append("客户 B 的待答问题", who: "customer", selected: 1, active: true)
        drafts[0] = reply // An automatic send must exactly match the verified live draft.
    }

    var ax: FixtureAXState { fixture.axState(pid: 42, windowId: 80, selected: selected, active: active) }

    func select(_ next: Int) {
        if selected != next { fixture.breakDraftContinuity() } // Same continuity event as selectContact.
        selected = next
    }

    func capture(_ op: String, _ id: String, pid: Int = 42, windowId: Int = 80,
                 customerId: String? = nil) throws -> String {
        // Match the native Host's wire shape: message ID, role and text, no oracle metadata.
        let command: [String: Any] = ["op": op, "actionId": id, "pid": pid, "windowId": windowId,
            "epoch": ax.epoch, "customerId": customerId ?? ax.customerId,
            "messages": fixture.messages[selected].map { $0.oracle }, "text": reply]
        return String(decoding: try JSONSerialization.data(withJSONObject: command), as: UTF8.self)
    }

    func deliver(_ raw: String, succeeds: Bool = true) throws -> [String: String] {
        _ = fixture.handleScopedAction(raw, pid: 42, windowId: 80, selected: selected, editor: {
            (self.active, self.drafts[self.selected], self.composing)
        }, perform: { op, text in
            let operation = String(describing: op)
            self.performCalls.append(operation)
            precondition(text == self.reply, "scoped action changed the payload")
            guard succeeds else { return false }
            if operation == "copy" {
                self.copied.append(text) // No system clipboard access.
                return true
            }
            precondition(operation == "send")
            // Preserve the old button's behavior at invocation: the fixture would
            // send whichever conversation and draft are live at this instant.
            return self.fixture.send(self.drafts[self.selected], selected: self.selected, mode: .success).status == "sent"
        })
        let wire = try JSONSerialization.jsonObject(with: JSONEncoder().encode(ax)) as? [String: Any]
        guard let receipt = wire?["actionReceipt"] as? [String: String] else {
            preconditionFailure("missing actionReceipt for scoped command")
        }
        return receipt
    }

    func rejects(_ raw: String, _ op: String, _ id: String) throws {
        let beforeCalls = performCalls, beforeCopied = copied, beforeDrafts = drafts
        let beforeSends = fixture.sendActions, beforeMessages = fixture.messages
        let receipt = try deliver(raw)
        precondition(performCalls == beforeCalls && copied == beforeCopied && fixture.sendActions == beforeSends &&
                     fixture.messages == beforeMessages && drafts == beforeDrafts, "action escaped guard: \(id)")
        precondition(receipt["actionId"] == id && receipt["operation"] == op, "unbound receipt: \(id)")
        precondition(receipt["status"] == "refused", "not refused: \(id)")
    }
}

for op in ["copy", "send"] {
    let good = ScopedActionHarness()
    let positiveID = "positive-" + op
    let receipt = try good.deliver(good.capture(op, positiveID))
    precondition(receipt["actionId"] == positiveID && receipt["operation"] == op && receipt["status"] == "applied")
    precondition(good.performCalls == [op])
    precondition(good.copied == (op == "copy" ? [good.reply] : []))
    precondition(good.fixture.sendActions == (op == "send" ? 1 : 0))
    if op == "send" {
        precondition(good.fixture.messages[0].last?.who == "agent" && good.fixture.messages[0].last?.text == good.reply)
        precondition(good.fixture.messages[1].count == 1)
        good.fixture.append("另一轮待答问题", who: "customer", selected: 0, active: true)
    }
    // Re-encode a valid packet with current AX context: only ID reuse makes it invalid.
    try good.rejects(good.capture(op, positiveID), op, positiveID)

    let invalid = ScopedActionHarness()
    try invalid.rejects(invalid.capture(op, "wrong-pid", pid: 43), op, "wrong-pid")
    try invalid.rejects(invalid.capture(op, "wrong-pid"), op, "wrong-pid") // Corrected scope cannot reuse a refused ID.
    try invalid.rejects(invalid.capture(op, "wrong-window", windowId: 81), op, "wrong-window")
    try invalid.rejects(invalid.capture(op, "wrong-customer", customerId: "t2"), op, "wrong-customer")
    invalid.active = false
    try invalid.rejects(invalid.capture(op, "inactive"), op, "inactive")

    let race = ScopedActionHarness()
    let pending = try race.capture(op, "switch-during-last-await") // Old Host observes A and serializes the command.
    race.select(1) // The AppKit main thread switches to B while the last Host await is pending.
    try race.rejects(pending, op, "switch-during-last-await") // Deliver the original A command as-is, never recapture.
    precondition(race.drafts[1] == "人工草稿：不得发给客户 B" && race.fixture.sendActions == 0 && race.copied.isEmpty)

    let aba = ScopedActionHarness()
    let originalEpoch = aba.ax.epoch, originalMessages = aba.fixture.messages[0], originalDraft = aba.drafts[0]
    let awayAndBack = try aba.capture(op, "aba-epoch")
    aba.select(1)
    aba.select(0)
    precondition(aba.ax.epoch == originalEpoch + 2 && aba.fixture.messages[0] == originalMessages && aba.drafts[0] == originalDraft)
    try aba.rejects(awayAndBack, op, "aba-epoch")

    let newTurn = ScopedActionHarness()
    let oldTurn = try newTurn.capture(op, "old-turn")
    newTurn.fixture.append("客户 A 的待答问题", who: "customer", selected: 0, active: true) // Same text, new ID.
    try newTurn.rejects(oldTurn, op, "old-turn")
}

let changedDraft = ScopedActionHarness()
let pendingSend = try changedDraft.capture("send", "human-edited-draft")
changedDraft.drafts[0] = "人工改写的非空草稿" // Same conversation, epoch, and transcript; only the live draft changed.
try changedDraft.rejects(pendingSend, "send", "human-edited-draft")

let failedAction = ScopedActionHarness()
let failedPacket = try failedAction.capture("copy", "perform-failed")
let failedReceipt = try failedAction.deliver(failedPacket, succeeds: false)
precondition(failedReceipt["actionId"] == "perform-failed" && failedReceipt["operation"] == "copy" && failedReceipt["status"] == "failed")
precondition(failedAction.performCalls == ["copy"] && failedAction.copied.isEmpty && failedAction.fixture.sendActions == 0)
try failedAction.rejects(failedPacket, "copy", "perform-failed")

for op in ["send", "copy"] {
    let ime = ScopedActionHarness()
    let oldHostPacket = try ime.capture(op, "ime-" + op)
    ime.composing = true // IME starts while the serialized request is in flight.
    try ime.rejects(oldHostPacket, op, "ime-" + op)
}
let payload: [String: Any] = ["snapshots": snapshots, "sendResults": fixture.sendResults.map { $0.oracle }]
let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
`);
    const run = spawnSync('swift', [script], {cwd: root, encoding: 'utf8', timeout: 60000});
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const result = JSON.parse(run.stdout);
    const sends = result.sendResults;
    assert.equal(sends[2].messageId, null);
    assert.equal(sends[2].mode, 'failure');
    assert.equal(sends[3].status, 'unknown');
    assert.equal(sends[3].delivered, true);
    assert.equal(sends[4].status, 'unknown');
    assert.equal(sends[4].delivered, false);
    // Existing production parser reads the fixture's actual AX text/ID contract.
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(root, 'examples/ai-customer-support/desktop/native-adapter.js'), 'utf8'), context);
    for (const [i, snapshot] of result.snapshots.entries()) {
      const names = ['林女士', '陈先生', '周女士'];
      const parsed = context.OpenDeskSupportNative.parse({complete: true, truncated: false, root: {children: [
        {identifier: 'support.session', value: snapshot.session + ' · ' + names[i]},
        {identifier: 'support.draft.' + snapshot.session, value: ''}, ...snapshot.nodes,
      ]}});
      assert.deepEqual(JSON.parse(JSON.stringify(parsed.messages)), snapshot.messages);
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('fixture UI preserves legacy entry points and clears drafts only on a confirmed local send', () => {
  for (const id of ['support.session', 'support.clear-draft', 'support.customer-input', 'support.add-message', 'support.add-burst',
    'support.fixture.send-mode', 'support.fixture.send', 'support.fixture.send-result']) {
    assert.ok(source.includes('"' + id + '"'), id);
  }
  assert.ok(source.includes(String.raw`support.draft.t\(i+1)`));
  assert.ok(source.includes(String.raw`support.contact.t\(i+1)`));
  assert.ok(source.includes('OpenDesk R2.3 Test Chat'));
  assert.ok(source.includes('opendesk-support-test-chat'));
  assert.ok(source.includes('let names = ["林女士", "陈先生", "周女士"]'));
  assert.ok(source.includes('if result.status == "sent" { drafts[selected] = "" }'));
  assert.ok(source.includes('"sendActions": fixture.sendActions'));
  assert.ok(source.includes('"sendResults": fixture.sendResults.map { $0.oracle }'));
  assert.ok(source.includes('"fixture": "local-only-not-wechat"'));
  assert.ok(source.includes('fixture.customerBurst(text, selected: selected, active: isActiveWindow)'));
  assert.ok(source.includes('fixture.append(text, who: "customer", selected: selected, active: isActiveWindow)'));
  assert.ok(source.includes('receiver.setAccessibilityIdentifier("support.fixture.draft-command-v1")'));
  assert.ok(source.includes('guard Thread.isMainThread, let command = accessibilityValue as? String'));
  assert.ok(source.includes('draft.hasMarkedText()'));
});
