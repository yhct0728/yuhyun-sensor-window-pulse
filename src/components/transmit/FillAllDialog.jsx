// ─────────────────────────────────────────────────────────────────────────────
// FillAllDialog — 빠진 데이터 채우기 창 (전송 큐 · 여러 노드, ADR-0024)
//   창 하나에서 1. 노드 고르기 → 2. 보내는 중 → 3. 결과.
//   노드마다 syncNode(node, { fromStart: true }) 를 차례로 부른다(ADR-0023). 서버 ingest 가
//   멱등이라 서버에 없는 시각만 채워지고, 몇 번을 돌려도 결과가 같다.
//   못 보내는 노드는 고르기 단계에서 미리 막고 이유를 보인다(해 보고 나서야 "건너뜀"이 뜨지 않게).
// ─────────────────────────────────────────────────────────────────────────────
import React, { useRef, useState } from 'react';
import {
  History, FileText, CirclePlus, ShieldCheck, LoaderCircle, CircleCheck, CircleX, CircleMinus,
  CircleDashed, Square, RefreshCw, TriangleAlert, Info, Check,
} from 'lucide-react';
import Modal from '../ui/Modal.jsx';
import Button from '../ui/Button.jsx';
import Checkbox from '../ui/Checkbox.jsx';
import { sensorTypeLabel } from '../../lib/backendApi.js';
import { fillBlockReason, fillOutcome, tallyFill } from '../../lib/fillAll.js';
import { fmtNum } from '../../lib/format.js';

const STEPS = [['pick', '노드 고르기'], ['run', '보내는 중'], ['done', '결과']];

const FACTS = [
  [FileText, '고른 노드의 파일 전체를 다시 보내요'],
  [CirclePlus, '서버에 없는 시각만 채워져요'],
  [ShieldCheck, '이미 있는 값은 그대로예요'],
];

/**
 * @param {object} p
 * @param {object[]} p.nodes        전체 노드(최신 상태)
 * @param {string[]} p.initialIds   처음에 골라 둘 노드
 * @param {Function} p.syncNode     store.syncNode
 * @param {Function} p.onClose
 * @param {(running:boolean)=>void} [p.onRunningChange]
 * @param {(t:ReturnType<typeof tallyFill>)=>void} [p.onFinish]
 */
export default function FillAllDialog({ nodes, initialIds, syncNode, onClose, onRunningChange, onFinish }) {
  const pickable = nodes.filter((n) => !fillBlockReason(n));
  const blocked = nodes.filter((n) => fillBlockReason(n));

  const [step, setStep] = useState('pick'); // pick | run | done
  const [sel, setSel] = useState(() => new Set(initialIds.filter((id) => pickable.some((n) => n.id === id))));
  const [order, setOrder] = useState([]);   // 이번 창에서 보낸 노드(결과 목록 순서)
  const [res, setRes] = useState({});       // 노드 id → 결과(lib/fillAll.js fillOutcome)
  const [batch, setBatch] = useState([]);   // 지금 도는 묶음(처음 · 실패만 다시 · 남은 것 이어서)
  const [done, setDone] = useState(0);
  const [current, setCurrent] = useState(null);
  const [stopAsked, setStopAsked] = useState(false);
  const [fatal, setFatal] = useState(null); // 더 보내 봐야 똑같이 실패하는 이유(백엔드 미설정)

  // 루프는 await 사이에 화면이 여러 번 바뀌므로 최신 값은 ref 로 읽는다(클로저의 옛 값 방지).
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const resRef = useRef({});
  const orderRef = useRef([]);
  const stopRef = useRef(false);

  const patch = (id, v) => {
    resRef.current = { ...resRef.current, [id]: v };
    setRes(resRef.current);
  };

  const run = async (ids, keep = false) => {
    stopRef.current = false;
    setStopAsked(false);
    setFatal(null);
    if (!keep) { resRef.current = {}; orderRef.current = ids; setOrder(ids); }
    ids.forEach((id) => patch(id, { type: 'wait' }));
    setBatch(ids);
    setDone(0);
    setStep('run');
    onRunningChange?.(true);

    let stopFor = null;
    for (let i = 0; i < ids.length; i += 1) {
      if (stopRef.current || stopFor) break;
      const id = ids[i];
      setCurrent(id);
      patch(id, { type: 'run' });
      const node = nodesRef.current.find((n) => n.id === id);
      let r;
      try {
        r = node ? await syncNode(node, { fromStart: true }) : { ok: false, skipped: true, error: '노드 없음' };
      } catch {
        r = { ok: false };
      }
      const o = fillOutcome(r);
      patch(id, o);
      setDone(i + 1);
      if (o.fatal) stopFor = o.msg;
    }
    ids.forEach((id) => { if (resRef.current[id]?.type === 'wait') patch(id, { type: 'stopped' }); });

    setFatal(stopFor);
    setCurrent(null);
    setStep('done');
    onRunningChange?.(false);
    onFinish?.(tallyFill(resRef.current, orderRef.current));
  };

  const start = () => run(pickable.filter((n) => sel.has(n.id)).map((n) => n.id));
  const stop = () => { stopRef.current = true; setStopAsked(true); };
  const toggle = (id) => setSel((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allOn = pickable.length > 0 && pickable.every((n) => sel.has(n.id));
  const toggleAll = () => setSel(allOn ? new Set() : new Set(pickable.map((n) => n.id)));

  const running = step === 'run';
  const t = tallyFill(res, order);
  const byId = (id) => nodes.find((n) => n.id === id);

  let body;
  let footer;
  if (step === 'pick') {
    body = (
      <>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
          {FACTS.map(([Icon, text]) => (
            <div key={text} className="flex sm:flex-col gap-1.5 rounded-md bg-zinc-50 dark:bg-zinc-800/50 px-3 py-2.5 text-[12px] leading-snug text-zinc-600 dark:text-zinc-300">
              <Icon size={15} className="shrink-0 text-zinc-400 dark:text-zinc-500" />
              <span>{text}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between mb-2 text-[12px]">
          <label className="inline-flex items-center gap-2 text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
            <Checkbox checked={allOn} onChange={toggleAll} disabled={!pickable.length} label="전체 선택" />
            전체 선택
          </label>
          <span className="tabular-nums text-zinc-400 dark:text-zinc-500">{sel.size} / {pickable.length}</span>
        </div>
        <ul className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800/70 overflow-hidden">
          {pickable.map((n) => {
            const on = sel.has(n.id);
            return (
              <li key={n.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={n.id}
                  onClick={() => toggle(n.id)}
                  className="w-full flex items-center gap-3 px-3 h-11 text-left transition-colors duration-150 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 outline-none focus-visible:bg-zinc-50 dark:focus-visible:bg-zinc-800/40"
                >
                  <Box on={on} />
                  <NodeName node={n} />
                </button>
              </li>
            );
          })}
          {blocked.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={false}
                aria-label={n.id}
                disabled
                className="w-full flex items-center gap-3 px-3 h-11 text-left cursor-not-allowed"
              >
                <Box on={false} disabled />
                <NodeName node={n} muted />
                <span className="ml-auto inline-flex items-center gap-1 text-[12px] text-amber-700 dark:text-amber-400 whitespace-nowrap">
                  <TriangleAlert size={13} /> {fillBlockReason(n)} · 보낼 수 없음
                </span>
              </button>
            </li>
          ))}
        </ul>
      </>
    );
    footer = (
      <div className="flex-1 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[12.5px] text-zinc-600 dark:text-zinc-300 tabular-nums">노드 {sel.size}개 선택</span>
        <div className="flex gap-2 ml-auto">
          <Button variant="secondary" size="md" onClick={onClose}>취소</Button>
          <Button variant="primary" size="md" onClick={start} disabled={!sel.size}>
            <History size={14} /> 채우기 시작
          </Button>
        </div>
      </div>
    );
  } else if (step === 'run') {
    const pct = batch.length ? Math.round((done / batch.length) * 100) : 0;
    body = (
      <>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-2.5">
          <div>
            <div className="text-[28px] leading-none font-bold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {Math.min(done + 1, batch.length)}
              <span className="ml-1 text-[14px] font-semibold tracking-normal text-zinc-400 dark:text-zinc-500">/ {batch.length} 노드</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-zinc-600 dark:text-zinc-300">
              <LoaderCircle size={13} className="animate-spin" />
              <span className="font-mono">{current}</span> 보내는 중
            </div>
          </div>
          <div className="text-right text-[12px] text-zinc-500 dark:text-zinc-400">
            새로 채워진 값
            <div className="text-[18px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{fmtNum(t.filled, 0)}건</div>
          </div>
        </div>
        <div
          className="h-2 mb-4 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
          role="progressbar"
          aria-label="채우기 진행"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <ResultList ids={order} res={res} byId={byId} current={current} />
      </>
    );
    footer = (
      <div className="flex-1 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[12.5px] text-zinc-500 dark:text-zinc-400">
          {stopAsked ? '지금 노드까지만 하고 멈춰요' : '끝날 때까지 이 창을 열어 두세요'}
        </span>
        <Button variant="secondary" size="md" onClick={stop} disabled={stopAsked}>
          <Square size={13} /> 멈추기
        </Button>
      </div>
    );
  } else {
    const anyFilled = t.filled > 0;
    const title = anyFilled
      ? `${fmtNum(t.filled, 0)}건 채웠어요`
      : t.ok ? (t.unknown ? '다시 보냈어요' : '빠진 값이 없었어요') : '채우지 못했어요';
    const sub = [
      `노드 ${order.length}개 중 ${t.ok}개 성공`,
      t.fail ? `실패 ${t.fail}개` : '',
      t.skip ? `건너뜀 ${t.skip}개` : '',
      t.stopped ? `처리 안 함 ${t.stopped}개` : '',
      !anyFilled && t.ok && !t.unknown && !t.fail && !t.stopped ? '서버에 이미 다 있어요' : '',
    ].filter(Boolean).join(' · ');
    const HeroIcon = anyFilled || t.ok ? (anyFilled ? CircleCheck : CircleMinus) : CircleX;
    body = (
      <>
        <div className={`flex items-center gap-3.5 mb-4 px-4 py-3.5 rounded-lg ring-1 ring-inset ${anyFilled
          ? 'bg-emerald-50 ring-emerald-200 dark:bg-emerald-950/30 dark:ring-emerald-900'
          : 'bg-zinc-50 ring-zinc-200 dark:bg-zinc-800/40 dark:ring-zinc-700'}`}
        >
          <span className={`inline-grid place-items-center w-9 h-9 rounded-full shrink-0 bg-white dark:bg-zinc-900 ${anyFilled
            ? 'text-emerald-600 dark:text-emerald-400'
            : t.ok ? 'text-zinc-500 dark:text-zinc-400' : 'text-red-600 dark:text-red-400'}`}
          >
            <HeroIcon size={20} />
          </span>
          <div className="min-w-0">
            <div className={`font-bold tracking-tight tabular-nums ${anyFilled
              ? 'text-[24px] leading-tight text-emerald-700 dark:text-emerald-300'
              : 'text-[17px] text-zinc-900 dark:text-zinc-50'}`}
            >
              {title}
            </div>
            <div className="mt-0.5 text-[12.5px] text-zinc-600 dark:text-zinc-300">{sub}</div>
          </div>
        </div>
        <ResultList ids={order} res={res} byId={byId} current={null} />
        {fatal && (
          <p className="mt-3 flex items-start gap-1.5 rounded-md px-3 py-2.5 text-[12px] ring-1 ring-inset bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" />
            {fatal} — 설정에서 백엔드를 연결한 뒤 다시 하세요. 남은 노드는 보내지 않았어요.
          </p>
        )}
        {!fatal && t.fail > 0 && (
          <Note>실패한 노드는 평소 전송 상태를 그대로 뒀어요. 잠시 뒤 다시 시도하세요.</Note>
        )}
        {t.skip > 0 && <Note>건너뛴 노드는 원본 파일을 먼저 확인하세요.</Note>}
        {t.unknown > 0 && <Note>새로 채운 건수를 서버가 알려 주지 않은 노드는 보낸 행 수만 적었어요.</Note>}
      </>
    );
    const failedIds = order.filter((id) => res[id]?.type === 'fail');
    const leftIds = order.filter((id) => res[id]?.type === 'stopped');
    footer = (
      <div className="flex-1 flex flex-wrap items-center justify-end gap-2">
        {!fatal && failedIds.length > 0 && (
          <Button variant="secondary" size="md" onClick={() => run(failedIds, true)}>
            <RefreshCw size={14} /> 실패한 {failedIds.length}개만 다시
          </Button>
        )}
        {!fatal && leftIds.length > 0 && (
          <Button variant="secondary" size="md" onClick={() => run(leftIds, true)}>
            <History size={14} /> 남은 {leftIds.length}개 이어서
          </Button>
        )}
        <Button variant="primary" size="md" onClick={onClose}>닫기</Button>
      </div>
    );
  }

  return (
    <Modal
      open
      title="빠진 데이터 채우기"
      icon={History}
      width={560}
      closable={!running}
      onClose={running ? noop : onClose}
      footer={footer}
    >
      <Steps step={step} />
      {body}
    </Modal>
  );
}

function noop() {}

/** 1. 노드 고르기 → 2. 보내는 중 → 3. 결과 */
function Steps({ step }) {
  const at = STEPS.findIndex(([k]) => k === step);
  return (
    <ol className="flex gap-1.5 mb-4" aria-label="단계">
      {STEPS.map(([k, label], i) => (
        <li key={k} className="flex-1 flex flex-col gap-1.5" aria-current={i === at ? 'step' : undefined}>
          <span className={`h-[3px] rounded-full ${i <= at ? 'bg-emerald-500' : 'bg-zinc-200 dark:bg-zinc-800'}`} />
          <span className={`text-[11.5px] ${i === at
            ? 'font-semibold text-zinc-900 dark:text-zinc-100'
            : i < at ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-400 dark:text-zinc-600'}`}
          >
            {i + 1}. {label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** 고르기 목록의 체크 표시(행 전체가 버튼이라 Checkbox 대신 모양만). */
function Box({ on, disabled = false }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-grid place-items-center w-[18px] h-[18px] rounded-[5px] border shrink-0 ${disabled ? 'opacity-40' : ''} ${on
        ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900'
        : 'bg-white dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700'}`}
    >
      {on && <Check size={12} strokeWidth={3} />}
    </span>
  );
}

function NodeName({ node, muted = false }) {
  return (
    <span className="flex items-baseline gap-2 min-w-0">
      <span className={`font-mono text-[12.5px] font-medium ${muted ? 'text-zinc-400 dark:text-zinc-500' : 'text-zinc-900 dark:text-zinc-100'}`}>{node.id}</span>
      <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">{sensorTypeLabel(node.sensorType) || '종류 없음'}</span>
    </span>
  );
}

function Note({ children }) {
  return (
    <p className="mt-3 flex items-start gap-1.5 text-[12px] text-zinc-500 dark:text-zinc-400">
      <Info size={13} className="mt-0.5 shrink-0" />
      {children}
    </p>
  );
}

/** 보내는 중 · 결과 단계의 노드 목록. 결과는 노드 이름 바로 옆(오른쪽)에 찍는다. */
function ResultList({ ids, res, byId, current }) {
  return (
    <ul className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800/70 overflow-hidden">
      {ids.map((id) => {
        const node = byId(id) || { id };
        return (
          <li key={id} className={`flex items-center gap-3 px-3 h-11 ${current === id ? 'bg-zinc-50 dark:bg-zinc-800/40' : ''}`}>
            <NodeName node={node} />
            <span className="ml-auto flex items-center gap-2 text-[12px] whitespace-nowrap tabular-nums">
              <ResultText r={res[id]} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ResultText({ r }) {
  const muted = 'text-zinc-500 dark:text-zinc-400';
  switch (r?.type) {
    case 'run':
      return <><span className="text-zinc-700 dark:text-zinc-200">보내는 중</span><LoaderCircle size={16} className="animate-spin text-zinc-500" /></>;
    case 'filled':
      return <><span className="font-semibold text-emerald-700 dark:text-emerald-400">+{fmtNum(r.n, 0)}건 채움</span><CircleCheck size={16} className="text-emerald-500" /></>;
    case 'none':
      return <><span className={muted}>빠진 값 없음</span><CircleMinus size={16} className="text-zinc-400" /></>;
    case 'sent':
      return <><span className={muted}>{fmtNum(r.sent, 0)}행 다시 보냄</span><CircleCheck size={16} className="text-zinc-400" /></>;
    case 'empty':
      return <><span className={muted}>파일에 보낼 데이터 없음</span><CircleMinus size={16} className="text-zinc-400" /></>;
    case 'fail':
      return <><span className="text-red-600 dark:text-red-400">실패 · {r.msg}</span><CircleX size={16} className="text-red-500" /></>;
    case 'skip':
      return <><span className="text-amber-700 dark:text-amber-400">건너뜀 · {r.msg}</span><TriangleAlert size={15} className="text-amber-500" /></>;
    case 'stopped':
      return <><span className="text-zinc-400 dark:text-zinc-500">처리 안 함</span><CircleDashed size={16} className="text-zinc-300 dark:text-zinc-600" /></>;
    default:
      return <><span className="text-zinc-400 dark:text-zinc-500">대기</span><CircleDashed size={16} className="text-zinc-300 dark:text-zinc-600" /></>;
  }
}
