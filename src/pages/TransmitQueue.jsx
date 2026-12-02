// ─────────────────────────────────────────────────────────────────────────────
// TransmitQueue — 전송 큐 페이지 (ADR-0024 개편)
//   위에서 아래로: 지금 상태(한 줄 + 색 막대) → 할 일 2가지 → 노드 목록.
//     · 새 데이터 보내기   = syncAll (평소 1분 자동 전송을 지금 한 번)
//     · 빠진 데이터 채우기 = FillAllDialog (노드마다 파일 전체 재전송, ADR-0023)
//   예전 "전체 재전송"·줄의 "재전송"은 표시만 "전송 완료"로 바꾸고 실제로 보내지 않았다 → 실제 전송으로 교체.
//   현장-블라인드: 페이로드엔 노드 ID·채널·ts·값만. 현장 stamp 는 백엔드.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useEffect, useMemo, useState } from 'react';
import { Send, History, ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react';
import PageHeader from '../components/layout/PageHeader.jsx';
import Button from '../components/ui/Button.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import { TxPill } from '../components/ui/StatusPill.jsx';
import FillAllDialog from '../components/transmit/FillAllDialog.jsx';
import { usePulse, SYNC_INTERVAL_MS } from '../lib/store.jsx';
import { TX_RANK } from '../lib/reception.js';
import { fillBlockReason } from '../lib/fillAll.js';
import { sensorTypeLabel } from '../lib/backendApi.js';
import { timeAgo, fmtNum, fmtDateTime, everyLabel } from '../lib/format.js';
import { useTick } from '../hooks/useTick.js';
import * as folderApi from '../lib/folderApi.js';
import { showToast } from '../components/ui/Toast.jsx';

/** 노드 한 줄의 큰 분류 — 상태 막대·범례·"확인 필요" 필터가 같은 기준을 쓴다. */
function category(n) {
  if (n.txIssue || fillBlockReason(n)) return 'bad'; // 보낼 수 없음(이유 있음)이 먼저 — "전송 완료"로 가리지 않는다
  if (n.transmit === 'sent') return 'sent';
  if (n.transmit === 'failed') return 'bad';
  if (n.transmit === 'retry') return 'retry';
  return 'queued';
}

const LEGEND = [
  ['sent', '전송 완료', 'bg-emerald-500'],
  ['queued', '대기', 'bg-zinc-300 dark:bg-zinc-600'],
  ['retry', '재전송', 'bg-amber-400'],
  ['bad', '전송 불가', 'bg-red-500'],
];

function hostOf(url) {
  try { return new URL(url).host; } catch { return url; }
}

export default function TransmitQueue({ dark, setDark, onOpenNode }) {
  const { nodes, syncAll, syncNode, syncing, lastSyncAt } = usePulse();
  const now = useTick(15_000);
  const [filter, setFilter] = useState('all'); // all | need
  const [fill, setFill] = useState(null);      // 열린 채우기 창 { key, ids }
  const [filling, setFilling] = useState(false);
  const [lastFill, setLastFill] = useState(null); // { at, filled, fail } — 메모리(앱을 켠 뒤)
  const [sendingId, setSendingId] = useState(null);
  const [server, setServer] = useState(null);  // { url, hasKey }

  useEffect(() => {
    let alive = true;
    folderApi.getBackendConfig().then((c) => { if (alive) setServer(c); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const queue = useMemo(
    () => [...nodes].sort((a, b) => (TX_RANK[a.transmit] ?? 9) - (TX_RANK[b.transmit] ?? 9)),
    [nodes],
  );
  const cats = useMemo(() => {
    const c = { sent: 0, queued: 0, retry: 0, bad: 0 };
    for (const n of nodes) c[category(n)] += 1;
    return c;
  }, [nodes]);
  const need = nodes.length - cats.sent;
  const fillable = nodes.filter((n) => !fillBlockReason(n));
  const list = filter === 'need' ? queue.filter((n) => category(n) !== 'sent') : queue;
  const busy = syncing || filling || !!sendingId;
  const configured = !!(server?.url && server?.hasKey);

  const onSendAll = async () => {
    if (busy) return;
    const s = await syncAll();
    if (s?.sent) showToast(`측정값 ${s.sent}건 전송 (${s.nodes}개 노드)`);
    else showToast('새로 보낼 측정값이 없습니다');
  };

  const onSendOne = async (n) => {
    if (busy) return;
    setSendingId(n.id);
    let r;
    try { r = await syncNode(n); } catch { r = { ok: false }; } finally { setSendingId(null); }
    if (r?.skipped) showToast(`${n.id} 보낼 수 없습니다 — ${r.error === 'format' ? '원본 형식 깨짐' : r.error}`);
    else if (r?.error === 'unconfigured') showToast('백엔드 미설정 — 설정에서 연결하세요');
    else if (!r?.ok) showToast(`${n.id} 전송 실패 — 다시 시도하세요`);
    else showToast(r.sent ? `${n.id} 측정값 ${r.sent}건 전송` : `${n.id} 전송할 새 데이터가 없습니다`);
  };

  const openFill = (ids) => setFill({ key: Date.now(), ids });

  return (
    <>
      <PageHeader
        title="전송 큐"
        subtitle="노드별 데이터를 서버로 보내는 상태"
        dark={dark}
        setDark={setDark}
        actions={
          server && (
            <span
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md border border-zinc-200 dark:border-zinc-800 text-[12px] text-zinc-600 dark:text-zinc-300"
              title={configured ? server.url : '설정 → 백엔드 연결에서 URL 과 API 키를 넣으세요'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${configured ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
              {configured ? <>서버 <span className="font-mono text-zinc-500 dark:text-zinc-400">{hostOf(server.url)}</span></> : '서버 미설정'}
            </span>
          )
        }
      />

      <div className="flex-1 px-6 py-5 overflow-y-auto space-y-4">
        {nodes.length === 0 ? (
          <EmptyState
            icon={Send}
            title="전송 대기 중인 데이터가 없습니다"
            desc={'노드를 등록하면 노드별 전송 상태가 여기에 표시됩니다.'}
            dashed
          />
        ) : (
          <>
            {/* 지금 상태 */}
            <section aria-label="지금 상태" className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-5 py-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                <div>
                  <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                    {need
                      ? <TriangleAlert size={16} className="text-amber-500 shrink-0" />
                      : <CircleCheck size={16} className="text-emerald-500 shrink-0" />}
                    <span>{need ? `노드 ${nodes.length}개 중 ${need}개 확인 필요` : '모든 노드 전송 완료'}</span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-zinc-500 dark:text-zinc-400">
                    자동 확인 {everyLabel(SYNC_INTERVAL_MS)}마다 · {lastSyncAt ? `${timeAgo(lastSyncAt, now)} 확인함` : '아직 확인 전'}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-zinc-600 dark:text-zinc-300">
                  {LEGEND.map(([k, label, color]) => (
                    <span key={k} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <i className={`w-2 h-2 rounded-[2px] ${color}`} />
                      {label} <b className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{cats[k]}</b>
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-3 flex gap-0.5 h-2 rounded-full overflow-hidden bg-zinc-100 dark:bg-zinc-800" aria-hidden="true">
                {LEGEND.map(([k, , color]) => (cats[k] ? <span key={k} className={`${color} transition-[flex-grow] duration-300`} style={{ flexGrow: cats[k] }} /> : null))}
              </div>
            </section>

            {/* 할 일 2가지 — 언제 누르는지를 제목 바로 밑에 */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <ActionCard
                icon={Send}
                title="새 데이터 보내기"
                when={`평소엔 ${everyLabel(SYNC_INTERVAL_MS)}마다 저절로 돼요`}
                desc="마지막으로 보낸 뒤에 생긴 줄만 보내요. 기다리지 않고 바로 보내고 싶을 때 누르세요."
                meta={cats.queued + cats.retry ? `대기 중인 노드 ${cats.queued + cats.retry}개` : '대기 중인 노드 없음'}
                action={(
                  <Button variant="secondary" size="md" onClick={onSendAll} disabled={busy}>
                    <Send size={14} /> 지금 보내기
                  </Button>
                )}
              />
              <ActionCard
                icon={History}
                title="빠진 데이터 채우기"
                when="서버 그래프에 빈 구간이 보일 때"
                desc="파일 전체를 다시 보내서 서버에 없는 시각만 채워요. 이미 있는 값은 그대로라 여러 번 눌러도 안전해요."
                meta={lastFill
                  ? `마지막 채우기 ${timeAgo(lastFill.at, now)} · ${fmtNum(lastFill.filled, 0)}건 채움${lastFill.fail ? ` · 실패 ${lastFill.fail}` : ''}`
                  : '앱을 켠 뒤 아직 채운 적 없음'}
                action={(
                  <Button variant="primary" size="md" onClick={() => openFill(fillable.map((n) => n.id))} disabled={!fillable.length || busy}>
                    <History size={14} /> 노드 {fillable.length}개 채우기
                  </Button>
                )}
              />
            </div>

            {/* 노드 목록 */}
            <section aria-label="노드 목록" className="pt-1">
              <div className="flex items-center justify-between gap-3 mb-2.5">
                <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">노드</h2>
                <div className="inline-flex p-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800/70 ring-1 ring-inset ring-zinc-200 dark:ring-zinc-700/70" role="group" aria-label="보기">
                  {[['all', `전체 ${nodes.length}`], ['need', `확인 필요 ${need}`]].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={filter === k}
                      onClick={() => setFilter(k)}
                      className={`h-7 px-2.5 rounded-[5px] text-[12px] tabular-nums transition-colors duration-150 ${filter === k
                        ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <table className="w-full min-w-[680px] text-[12.5px]">
                  <thead>
                    <tr className="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 dark:text-zinc-400 text-left">
                      <th className="px-4 py-2 font-medium whitespace-nowrap">노드</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap">전송 상태</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap">마지막 수신</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap text-right">24시간 수신</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap text-right">버퍼 행</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap text-right"><span className="sr-only">동작</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.length === 0 && (
                      <tr className="border-t border-zinc-100 dark:border-zinc-800/70">
                        <td colSpan={6} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">확인이 필요한 노드가 없어요</td>
                      </tr>
                    )}
                    {list.map((n) => {
                      const cat = category(n);
                      const issue = n.txIssue || fillBlockReason(n);
                      const why = issue || ((cat === 'queued' || cat === 'retry') && n.buffer ? `새 행 ${fmtNum(n.buffer, 0)}개 대기` : null);
                      return (
                        <tr key={n.id} className={`border-t border-zinc-100 dark:border-zinc-800/70 ${cat === 'bad' ? 'bg-red-50/40 dark:bg-red-950/15' : ''}`}>
                          <td className="px-4 py-2.5">
                            <button onClick={() => onOpenNode?.(n.id)} className="group text-left" title="노드 상세 열기">
                              <span className="flex items-center gap-1 font-mono font-medium text-zinc-900 dark:text-zinc-100 group-hover:underline">
                                {n.id}<ChevronRight size={12} className="text-zinc-300 dark:text-zinc-600" />
                              </span>
                              <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{sensorTypeLabel(n.sensorType) || '종류 없음'}</span>
                            </button>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <TxPill transmit={n.transmit} count={n.transmit === 'queued' ? n.buffer : n.retry} issue={issue} />
                              {why && <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400">{why}</span>}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                            <span title={timeAgo(n.lastRx, now)}>{fmtDateTime(n.lastRx)}</span>
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-right text-zinc-600 dark:text-zinc-300">{fmtNum(n.rows24h, 0)}</td>
                          <td className="px-4 py-2.5 tabular-nums text-right text-zinc-600 dark:text-zinc-300">{fmtNum(n.buffer, 0)}</td>
                          <td className="px-4 py-2">
                            {!issue && (
                              <div className="flex justify-end gap-0.5">
                                {cat !== 'sent' && (
                                  <Button variant="ghost" size="sm" onClick={() => onSendOne(n)} disabled={busy}>
                                    <Send size={12} /> {sendingId === n.id ? '보내는 중…' : '보내기'}
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => openFill([n.id])} disabled={busy}>
                                  <History size={12} /> 채우기
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        <p className="text-[11px] text-zinc-400">
          전송 페이로드엔 노드 ID·채널·타임스탬프·값만 담깁니다. 현장 stamp 는 백엔드가 부여합니다.
        </p>
      </div>

      {fill && (
        <FillAllDialog
          key={fill.key}
          nodes={nodes}
          initialIds={fill.ids}
          syncNode={syncNode}
          onRunningChange={setFilling}
          onFinish={(t) => setLastFill({ at: Date.now(), filled: t.filled, fail: t.fail })}
          onClose={() => setFill(null)}
        />
      )}
    </>
  );
}

/** 할 일 카드 — 제목 · 언제 누르나 · 설명 · (아래) 상태 한 줄 + 버튼. 두 장의 버튼 높이가 맞도록 아래에 붙인다. */
function ActionCard({ icon: Icon, title, when, desc, meta, action }) {
  return (
    <article className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <span className="inline-grid place-items-center w-8 h-8 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
          <Icon size={16} />
        </span>
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
          <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400">{when}</div>
        </div>
      </div>
      <p className="text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">{desc}</p>
      <div className="mt-auto pt-1.5 flex flex-wrap items-center justify-between gap-2.5">
        <span className="text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400">{meta}</span>
        {action}
      </div>
    </article>
  );
}
