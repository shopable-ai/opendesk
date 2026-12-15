import { useState } from 'react';
import { ArrowUp, RefreshCw, Sparkles } from 'lucide-react';
import './WechatDraft.css';

const modes = ['synthetic', 'wechat'] as const;
const statuses = ['idle', 'ready', 'stopped', 'handoff', 'drafted', 'unknown'] as const;
const directions = ['incoming', 'outgoing', 'unknown'] as const;
const boundaries = ['unknown', 'reached'] as const;

export interface WechatDraftState {
  mode: typeof modes[number];
  revision: number;
  conversationName: string;
  observation: {
    conversations: { state: string; items: { name: string | null; selected?: boolean }[] };
    history: {
      state: string;
      items: { id: string | null; direction: typeof directions[number]; kind: string; text: string }[];
      olderBoundary: typeof boundaries[number];
      latestBoundary: typeof boundaries[number];
    };
  } | null;
  latestMessage: { id: string; text: string } | null;
  recommendation: { text: string; source: 'rule' | 'knowledge'; evidenceId: string | number; reviewId: string } | null;
  status: typeof statuses[number];
  reason: string | null;
  draftText?: string;
  canWrite: boolean;
  canScroll: boolean;
}

export type WechatDraftAction =
  | { type: 'support.wechat.refresh' }
  | { type: 'support.wechat.scroll' }
  | { type: 'support.wechat.write'; reviewId: string };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.some(option => option === value);
}

function stringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function validObservation(value: unknown): value is WechatDraftState['observation'] {
  if (value === null) return true;
  if (!record(value)) return false;
  const { conversations, history } = value;
  return record(conversations) && typeof conversations.state === 'string' && Array.isArray(conversations.items) &&
    conversations.items.every(item => record(item) && stringOrNull(item.name) &&
      (item.selected === undefined || typeof item.selected === 'boolean')) &&
    record(history) && typeof history.state === 'string' && Array.isArray(history.items) &&
    oneOf(history.olderBoundary, boundaries) && oneOf(history.latestBoundary, boundaries) &&
    history.items.every(item => record(item) && stringOrNull(item.id) && oneOf(item.direction, directions) &&
      typeof item.kind === 'string' && typeof item.text === 'string');
}

function validState(value: unknown): value is WechatDraftState {
  if (!record(value)) return false;
  const { latestMessage, recommendation, revision } = value;
  return oneOf(value.mode, modes) && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 &&
    typeof value.conversationName === 'string' && validObservation(value.observation) &&
    (latestMessage === null || (record(latestMessage) && typeof latestMessage.id === 'string' &&
      typeof latestMessage.text === 'string')) &&
    (recommendation === null || (record(recommendation) && typeof recommendation.text === 'string' &&
      oneOf(recommendation.source, ['rule', 'knowledge']) &&
      (typeof recommendation.evidenceId === 'string' || Number.isFinite(recommendation.evidenceId)) &&
      typeof recommendation.reviewId === 'string' && recommendation.reviewId.trim().length > 0)) &&
    oneOf(value.status, statuses) && stringOrNull(value.reason) &&
    (value.draftText === undefined || typeof value.draftText === 'string') &&
    typeof value.canWrite === 'boolean' && typeof value.canScroll === 'boolean';
}

export function parseWechatDraftState(input: unknown): WechatDraftState | null {
  try {
    const envelope: unknown = typeof input === 'string' ? JSON.parse(input) : input;
    return record(envelope) && envelope.type === 'support.wechat.state' && validState(envelope.state)
      ? envelope.state : null;
  } catch {
    return null;
  }
}

const statusLabels: Record<WechatDraftState['status'], string> = {
  idle: '等待读取', ready: '待审阅', stopped: '已停止', handoff: '请人工处理', drafted: '已填入草稿', unknown: '待人工确认',
};

const reasons: Readonly<Record<string, string>> = {
  observation_unavailable: '暂时无法读取聊天，请重新读取。',
  target_missing: '尚未绑定目标会话。',
  account_unconfirmed: '无法确认当前微信账号。',
  window_changed: '微信窗口已变化，请核对窗口后重新读取。',
  window_not_foreground: '微信窗口不在前台，请切回目标窗口后重新读取。',
  conversation_not_found: '未找到绑定的会话。',
  conversation_ambiguous: '发现同名会话，无法唯一确认目标。',
  conversation_mismatch: '当前打开的会话与绑定的私聊不符。',
  conversation_changed: '当前会话已变化，请重新读取。',
  session_identity_unconfirmed: '无法确认当前会话的身份。',
  latest_message_not_incoming_text: '最新消息不是可确认的客户文本来信。',
  message_instance_unconfirmed: '无法确认这条消息的唯一实例。',
  message_changed: '最新来信已变化，请重新读取并审阅。',
  history_boundary_unconfirmed: '无法确认消息列表的边界。',
  history_page_observed: '已合并可确认的历史消息。审阅草稿前请返回最新来信并重新读取。',
  overlap_unconfirmed: '无法确认两次读取的重叠消息。',
  scroll_capability_unavailable: '当前无法向上滚动读取历史。',
  write_capability_unavailable: '当前无法填入草稿。',
  draft_unreadable: '无法读取当前输入框。',
  existing_draft: '输入框已有草稿，原内容已保留。',
  decision_in_progress: '正在为这条来信匹配回复。',
  decision_unavailable: '暂时无法生成有依据的回复。',
  write_in_progress: '这条来信的草稿正在处理。',
  observation_changed_before_write: '写入前会话状态已变化，请重新读取。',
  write_outcome_unknown: '无法确认是否已填入，请先人工核对输入框。',
  previous_write_unknown: '上次写入结果未知，请先人工核对输入框。',
  previous_write_unverified: '上次草稿未通过回读核验，请先人工核对输入框。',
  draft_unverified: '草稿回读未通过核验，请先人工核对输入框。',
  duplicate_message: '这条来信已处理。',
  invalid_review: '审阅记录已失效，请重新读取并审阅。',
  review_required: '请先审阅并确认草稿全文和来源。',
  verified_draft: '已回读输入框，草稿全文与审阅内容一致。',
  invalid_message: '来信内容为空或不可用。',
  sensitive_message: '来信涉及敏感事项，请人工处理。',
  sensitive_reply: '候选回复涉及敏感事项，请人工处理。',
  invalid_config: '已批准的规则或知识配置不可用。',
  ambiguous_rule: '匹配到多条规则，请人工判断。',
  ambiguous_knowledge: '匹配到多条知识条目，请人工判断。',
  unclear_match: '现有资料仅匹配来信的一部分，请人工处理。',
  no_match: '没有匹配的已批准规则或知识条目。',
};

const directionLabels: Record<typeof directions[number], string> = {
  incoming: '客户来信', outgoing: '客服消息', unknown: '方向未知',
};

const observationLabels: Readonly<Record<string, string>> = {
  'visible-only': '仅当前可见范围', merged: '已合并历史页',
  'visual-overlap': '已按画面重叠合并候选行', 'overlap-unconfirmed': '分页重叠未确认',
  'movement-unconfirmed': '未确认向上滚动', 'opposite-direction': '检测到向下滚动',
  'viewport-mismatch': '消息区已变化', unavailable: '无法读取',
};

function observationLabel(state: string) {
  return Object.hasOwn(observationLabels, state) ? observationLabels[state] : state || '未知';
}

function ReviewControls({ disabled, synthetic, onWrite }: {
  disabled: boolean; synthetic: boolean; onWrite: () => void;
}) {
  const [approved, setApproved] = useState(false);
  return <div className="wechat-review">
    <label><input type="checkbox" checked={approved} disabled={disabled}
      onChange={event => setApproved(event.target.checked)} />我已核对草稿全文和来源</label>
    <button className="wechat-primary" type="button" disabled={disabled || !approved} onClick={() => {
      setApproved(false);
      onWrite();
    }}>{synthetic ? '填入草稿' : '填入微信草稿'}</button>
  </div>;
}

export function WechatDraft({ state, pending, onAction }: {
  state: WechatDraftState; pending: 'busy' | 'unconfirmed' | null; onAction: (action: WechatDraftAction) => void;
}) {
  const { observation, latestMessage, recommendation, status, reason } = state;
  const synthetic = state.mode === 'synthetic';
  const canReview = status === 'ready' && state.canWrite && recommendation && latestMessage;
  const busy = pending === 'busy';

  return <div id="od-r12" data-native="true">
    <main className="wechat-draft" aria-labelledby="wechat-title">
      <header className="wechat-header">
        <span className="wechat-mark"><Sparkles size={17} aria-hidden="true" /></span>
        <div>
          <h1 id="wechat-title">微信 AI 客服</h1>
          <p>{synthetic ? '合成会话' : '真实微信'} · {state.conversationName || '会话未确认'}</p>
        </div>
      </header>

      <div className="wechat-tools">
        <button type="button" disabled={busy} onClick={() => onAction({ type: 'support.wechat.refresh' })}>
          <RefreshCw size={14} aria-hidden="true" />重新读取
        </button>
        <button type="button" disabled={!!pending || !state.canScroll}
          onClick={() => onAction({ type: 'support.wechat.scroll' })}>
          <ArrowUp size={14} aria-hidden="true" />{synthetic ? '向上读取历史' : '读取上滚后的历史'}
        </button>
      </div>
      {!synthetic && state.canScroll && <p className="wechat-meta">先在微信消息区向上滚动，再点「读取上滚后的历史」。</p>}
      <div className="wechat-status" role="status" data-status={status}>
        <strong>{busy ? '等待主机返回' : pending ? '主机未确认操作结果' :
          reason === 'history_page_observed' ? '已读取历史' : statusLabels[status]}</strong>
        {pending === 'unconfirmed' && <div>请重新读取。若刚请求填入，请先在微信中核对输入框。</div>}
        {reason && <div>{Object.hasOwn(reasons, reason) ? reasons[reason] : <>主机原因（{reason}）</>}</div>}
        {status === 'drafted' && <div>草稿未发送。</div>}
        {status === 'unknown' && <div>请人工核对当前输入框。</div>}
      </div>

      <section className="wechat-card" aria-labelledby="wechat-incoming">
        <h2 id="wechat-incoming">最新来信</h2>
        {latestMessage ? <p className="wechat-text">{latestMessage.text}</p> : <p className="wechat-meta">暂无已确认的来信</p>}
      </section>
      <section className="wechat-card wechat-candidate" aria-labelledby="wechat-candidate">
        <h2 id="wechat-candidate">建议草稿</h2>
        {recommendation ? <>
          <p className="wechat-text">{recommendation.text}</p>
          <p className="wechat-meta">来源 · {recommendation.source === 'rule' ? '已批准规则' : '知识库 FAQ'} · {recommendation.evidenceId}</p>
        </> : <p className="wechat-meta">暂无可审阅的草稿</p>}
        {canReview && <ReviewControls key={JSON.stringify([
          state.mode, state.conversationName, latestMessage.id, latestMessage.text, status,
          recommendation.reviewId, recommendation.text, recommendation.source, recommendation.evidenceId,
        ])} disabled={!!pending} synthetic={synthetic}
          onWrite={() => onAction({ type: 'support.wechat.write', reviewId: recommendation.reviewId })} />}
      </section>
      {state.draftText !== undefined && <section className="wechat-card" aria-labelledby="wechat-readback">
        <h2 id="wechat-readback">输入框回读</h2>
        {state.draftText === '' ? <p className="wechat-meta">输入框为空</p> : <p className="wechat-text">{state.draftText}</p>}
      </section>}

      <section className="wechat-card" aria-labelledby="wechat-history">
        <h2 id="wechat-history">消息区</h2>
        {observation ? <>
          <p className="wechat-meta">读取状态 · {observationLabel(observation.history.state)}</p>
          <p className="wechat-meta">历史起点{observation.history.olderBoundary === 'reached' ? '已到达' : '未确认'}
            <span aria-hidden="true"> · </span>最新边界{observation.history.latestBoundary === 'reached' ? '已到达' : '未确认'}</p>
          {observation.history.items.length ? <ol className="wechat-messages" aria-label="可见消息">
            {observation.history.items.map((item, index) => <li key={index} data-direction={item.direction}>
              <div className="wechat-meta">{directionLabels[item.direction]} · {item.kind === 'text' ? '文本' :
                item.kind === 'time-label' ? '时间标记' : item.kind || '类型未知'}</div>
              <p className="wechat-text">{item.text || '无可读文本'}</p>
              <div className="wechat-meta">{item.id ? '消息 ID · ' + item.id : '消息实例未确认'}</div>
            </li>)}
          </ol> : <p className="wechat-meta">暂无可见消息</p>}
        </> : <p className="wechat-meta">尚未取得会话观察结果</p>}
      </section>
      {observation && <details className="wechat-card wechat-conversations">
        <summary>可见会话（{observation.conversations.items.length}）</summary>
        <p className="wechat-meta">读取状态 · {observationLabel(observation.conversations.state)}</p>
        {observation.conversations.items.length > 0 && <ul>
          {observation.conversations.items.map((item, index) => <li key={index} aria-current={item.selected || undefined}>
            {item.name || '会话名称未确认'}{item.selected && <strong> · 当前选中</strong>}
          </li>)}
        </ul>}
      </details>}
    </main>
  </div>;
}
