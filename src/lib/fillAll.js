// ─────────────────────────────────────────────────────────────────────────────
// 빠진 데이터 채우기 (전송 큐 · 전체 노드, ADR-0024) — 판정 규칙
//   한 노드를 채우는 일은 store 의 syncNode(node, { fromStart: true }) 가 한다(ADR-0023).
//   여기는 "누구를 보낼 수 있나"와 "결과를 사람 말로 어떻게 부르나"만 정한다.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 전송 전제조건 — syncNode 가 보내기 전에 확인하는 것. 못 갖췄으면 이유, 갖췄으면 null.
 * syncNode 와 채우기 창이 같은 함수를 써서 "창에선 된다더니 보내 보니 안 됨"이 없게 한다.
 */
export function setupIssue(node) {
  if (!node?.sourceFile) return '원본 파일 없음';
  if (!node.sensorType) return '계측기 종류 미지정';
  if (!(Array.isArray(node.sensors) && node.sensors.length)) return '센서 구성 없음';
  return null;
}

/**
 * 채우기 창에서 고를 수 없는 이유. 전제조건 + 이미 알려진 원본 문제.
 * ⚠️ formatError·tombstone 은 syncNode 의 전제조건에 넣지 않는다 — 평소 전송은 매번 파일을
 *    다시 읽어 형식이 돌아오면 저절로 재개해야 하기 때문. 여기서는 "지금 보내 봐야 건너뛴다"만 미리 알린다.
 */
export function fillBlockReason(node) {
  if (node?.tombstone) return '원본 파일 없음';
  return setupIssue(node) || (node?.formatError ? '원본 형식 깨짐' : null);
}

/**
 * syncNode(fromStart) 결과 → 노드 한 줄의 결과.
 * @returns {{type:'filled'|'none'|'sent'|'empty'|'fail'|'skip', n?:number, sent?:number, msg?:string, fatal?:boolean}}
 *   fatal = 다음 노드도 똑같이 실패할 것(백엔드 미설정) → 거기서 멈춘다.
 */
export function fillOutcome(r) {
  if (r?.error === 'unconfigured' || r?.error === 'no_electron') return { type: 'fail', msg: '백엔드 미설정', fatal: true };
  if (r?.skipped) return { type: 'skip', msg: r.error === 'format' ? '원본 형식 깨짐' : (r.error || '보낼 수 없음') };
  if (!r?.ok) return { type: 'fail', msg: r?.error === 'read_failed' ? '원본 파일을 못 읽음' : '서버에 못 보냄' };
  if (!r.sent) return { type: 'empty' };
  if (r.inserted == null) return { type: 'sent', sent: r.sent }; // 서버가 새로 저장한 건수를 안 알려 줌
  if (r.inserted === 0) return { type: 'none', sent: r.sent };
  return { type: 'filled', n: r.inserted, sent: r.sent };
}

const OK_TYPES = new Set(['filled', 'none', 'sent', 'empty']);

/** 노드별 결과 묶음 → 합계. ok = 실패·건너뜀·미처리가 아닌 노드 수. */
export function tallyFill(results, ids) {
  const t = { filled: 0, filledNodes: 0, ok: 0, fail: 0, skip: 0, stopped: 0, unknown: 0 };
  for (const id of ids) {
    const f = results[id];
    if (!f) continue;
    if (OK_TYPES.has(f.type)) t.ok += 1;
    if (f.type === 'filled') { t.filled += f.n; t.filledNodes += 1; }
    else if (f.type === 'sent') t.unknown += 1;
    else if (f.type === 'fail') t.fail += 1;
    else if (f.type === 'skip') t.skip += 1;
    else if (f.type === 'stopped') t.stopped += 1;
  }
  return t;
}
