// ─────────────────────────────────────────────────────────────────────────────
// 전송 큐 — 전체 노드 빠진 데이터 채우기 (ADR-0024)
//
// 노드 상세의 "처음부터 다시 보내기"(ADR-0023)를 전송 큐 페이지에서 여러 노드에 한 번에 돌린다.
//   창 하나에서 노드 고르기 → 보내는 중 → 결과. 못 보내는 노드는 처음부터 막고 이유를 보인다.
// 같이 고친 것: "전체 재전송"·줄의 "재전송"은 표시만 바꾸고 실제로 보내지 않았다 → 실제 전송.
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';

const WATERMARK = Date.parse('2026-09-15T10:00:00.000Z'); // 서버가 마지막으로 받은 시각
const HOUR = 3600000;

/**
 * 감시폴더 파일 3개(node-1~3, 각 3행: 워터마크 앞 2행 + 뒤 1행) + 같은 ID의 백엔드 노드 3개.
 * node-3 은 계측기 종류가 없어 보낼 수 없다(전송 전제조건 미달).
 * @param {object} [o]
 * @param {Record<string, number>} [o.inserted]  노드별 ingest 응답 inserted
 * @param {Record<string, number>} [o.fail]      노드별로 파일 전체 전송을 앞에서 몇 번 실패시킬지
 * @param {number} [o.delay]                    ingest 1건마다 지연(ms)
 * @param {boolean} [o.unconfigured]            ingest 가 "백엔드 미설정"을 돌려준다
 */
function mock(page, o = {}) {
  return page.addInitScript(({ watermark, hour, o }) => {
    try { window.localStorage.setItem('pulse:guideSeen', '1'); } catch { /* noop */ }
    window.__ingest = [];
    window.__reads = [];
    const ids = ['node-1', 'node-2', 'node-3'];
    const header = ['DateTime', '1'];
    const sample = ['2026-09-15 08:00:00', '1.0'];
    const rows = [
      { at: '2026-09-15 08:00', ts: watermark - 2 * hour, cells: ['2026-09-15 08:00', '1.0'] },
      { at: '2026-09-15 09:00', ts: watermark - hour, cells: ['2026-09-15 09:00', '1.1'] },
      { at: '2026-09-15 11:00', ts: watermark + hour, cells: ['2026-09-15 11:00', '1.3'] },
    ];
    const files = ids.map((id) => ({
      fileName: `${id}.txt`, fullPath: `C:\\pulse\\incoming\\${id}.txt`,
      rowCount: 3, lastModified: new Date().toISOString(), header, sampleRow: sample,
    }));
    const failLeft = { ...(o.fail || {}) };
    window.electronAPI = {
      getDefaultFolder: async () => 'C:\\pulse',
      getRootFolder: async () => 'C:\\pulse\\incoming',
      setRootFolder: async (p) => p,
      resetToDefault: async () => 'C:\\pulse',
      validateFolder: async () => ({ exists: true, accessible: true, txtCount: 3, error: null }),
      pickFolder: async () => null,
      scanFolder: async () => files,
      analyzeFile: async () => ({
        encoding: 'UTF-8', rowCount: 3, columnCount: 2, delimiter: '쉼표 (,)',
        intervalGuess: 60, preview: [header, sample],
      }),
      getBackendConfig: async () => ({ url: 'https://example.test', hasKey: true }),
      listNodes: async () => ({ ok: true, status: 200, nodes: ids.map((id) => ({
        node_code: id, name: id, report_interval_min: 60,
        last_seen: new Date(watermark).toISOString(),
        channels: [{ ch: 1, code: 'WL-1', ...(id === 'node-3' ? {} : { sensor_type: 'water_level' }) }],
      })) }),
      // 실제 메인 프로세스와 같은 규칙: sinceTs 보다 뒤(>) 행만
      readMeasurements: async (fullPath, sinceTs = 0) => {
        const id = (fullPath.match(/node-\d/) || [''])[0];
        window.__reads.push([id, sinceTs]);
        return { ok: true, columnCount: 2, head: header, sample, rows: rows.filter((r) => r.ts > sinceTs) };
      },
      ingest: async (p) => {
        window.__ingest.push(p);
        if (o.delay) await new Promise((r) => setTimeout(r, o.delay));
        if (o.unconfigured) return { ok: false, error: 'unconfigured' };
        if (failLeft[p.nodeId] > 0 && p.measurements.length === 3) {
          failLeft[p.nodeId] -= 1;
          return { ok: false, status: 500, error: 'http_500' };
        }
        const ins = o.inserted?.[p.nodeId];
        return ins === undefined ? { ok: true, status: 200 } : { ok: true, status: 200, inserted: ins };
      },
    };
  }, { watermark: WATERMARK, hour: HOUR, o });
}

async function openQueue(page) {
  await page.goto('/');
  await expect(page.getByText('node-1').first()).toBeVisible();
  await page.getByRole('button', { name: '전송 큐' }).click();
  await expect(page.getByRole('heading', { name: '빠진 데이터 채우기' })).toBeVisible();
}

const dialog = (page) => page.getByRole('dialog', { name: '빠진 데이터 채우기' });
const row = (page, id) => page.getByRole('row').filter({ hasText: id });
const ingestedNodes = (page) => page.evaluate(() => window.__ingest.map((c) => c.nodeId));

async function openFill(page) {
  await page.getByRole('button', { name: /노드 \d+개 채우기/ }).click();
  await expect(dialog(page)).toBeVisible();
}

test.describe('전송 큐 — 할 일 두 가지', () => {
  test('지금 상태를 한 줄로 보여 주고, "지금 보내기"는 실제로 새 행을 보낸다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await expect(page.getByText('새 데이터 보내기')).toBeVisible();
    await expect(page.getByText(/노드 3개 중 3개 확인 필요/)).toBeVisible();

    await page.getByRole('button', { name: '지금 보내기' }).click();
    await page.waitForFunction(() => (window.__ingest || []).length >= 2);
    await expect(page.getByText(/노드 3개 중 1개 확인 필요/)).toBeVisible(); // node-3 만 남음(종류 없음)

    const calls = await page.evaluate(() => window.__ingest);
    expect(calls.map((c) => c.nodeId).sort()).toEqual(['node-1', 'node-2']);
    for (const c of calls) expect(c.measurements.map((m) => m.value)).toEqual([1.3]); // 새 행만
  });

  test('노드 줄의 "보내기"는 그 노드만 실제로 보낸다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await row(page, 'node-1').getByRole('button', { name: '보내기' }).click();
    await page.waitForFunction(() => (window.__ingest || []).length >= 1);
    await expect(row(page, 'node-1')).toContainText('전송 완료');
    expect(await ingestedNodes(page)).toEqual(['node-1']);
  });

  test('못 보내는 노드는 줄에 이유가 보이고 보내기·채우기 버튼이 없다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await expect(row(page, 'node-3')).toContainText('계측기 종류 미지정');
    await expect(row(page, 'node-3').getByRole('button', { name: '채우기' })).toHaveCount(0);
    await expect(row(page, 'node-3').getByRole('button', { name: '보내기' })).toHaveCount(0);
  });
});

test.describe('전송 큐 — 빠진 데이터 채우기 창', () => {
  test('보낼 수 있는 노드는 전부 골라져 있고, 못 보내는 노드는 이유와 함께 막혀 있다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await openFill(page);
    const d = dialog(page);
    await expect(d.getByRole('checkbox', { name: 'node-1' })).toHaveAttribute('aria-checked', 'true');
    await expect(d.getByRole('checkbox', { name: 'node-2' })).toHaveAttribute('aria-checked', 'true');
    await expect(d.getByRole('checkbox', { name: 'node-3' })).toBeDisabled();
    await expect(d).toContainText('계측기 종류 미지정');
  });

  test('채우기 시작 → 고른 노드의 파일 전체를 보내고 채운 건수를 보여 준다', async ({ page }) => {
    await mock(page, { inserted: { 'node-1': 2, 'node-2': 0 } });
    await openQueue(page);
    await openFill(page);
    await dialog(page).getByRole('button', { name: '채우기 시작' }).click();

    const d = dialog(page);
    await expect(d.getByText('2건 채웠어요')).toBeVisible();
    await expect(d.getByRole('listitem').filter({ hasText: 'node-1' })).toContainText('+2건 채움');
    await expect(d.getByRole('listitem').filter({ hasText: 'node-2' })).toContainText('빠진 값 없음');

    const calls = await page.evaluate(() => window.__ingest);
    expect(calls.map((c) => c.nodeId)).toEqual(['node-1', 'node-2']);
    for (const c of calls) expect(c.measurements.map((m) => m.value)).toEqual([1.0, 1.1, 1.3]); // 파일 전체
    const reads = await page.evaluate(() => window.__reads);
    expect(reads.filter(([, since]) => since === 0).map(([id]) => id)).toEqual(['node-1', 'node-2']);

    // 닫으면 카드에 마지막 결과가 남는다
    await d.getByRole('button', { name: '닫기' }).last().click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByText(/마지막 채우기 .*2건 채움/)).toBeVisible();
  });

  test('고르기에서 뺀 노드는 보내지 않는다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await openFill(page);
    await dialog(page).getByRole('checkbox', { name: 'node-2' }).click();
    await expect(dialog(page).getByText('노드 1개 선택')).toBeVisible();
    await dialog(page).getByRole('button', { name: '채우기 시작' }).click();
    await expect(dialog(page).getByRole('button', { name: '닫기' }).last()).toBeEnabled();
    await expect(dialog(page).getByText(/노드 1개 중 1개 성공/)).toBeVisible();
    expect(await ingestedNodes(page)).toEqual(['node-1']);
  });

  test('실패한 노드만 다시 보낼 수 있다', async ({ page }) => {
    await mock(page, { inserted: { 'node-1': 2, 'node-2': 1 }, fail: { 'node-2': 1 } });
    await openQueue(page);
    await openFill(page);
    const d = dialog(page);
    await d.getByRole('button', { name: '채우기 시작' }).click();
    await expect(d.getByRole('listitem').filter({ hasText: 'node-2' })).toContainText('실패');
    await expect(d.getByText(/실패 1개/)).toBeVisible();

    await d.getByRole('button', { name: '실패한 1개만 다시' }).click();
    await expect(d.getByText('3건 채웠어요')).toBeVisible();
    await expect(d.getByRole('listitem').filter({ hasText: 'node-2' })).toContainText('+1건 채움');
    expect(await ingestedNodes(page)).toEqual(['node-1', 'node-2', 'node-2']);
  });

  test('멈추면 지금 노드까지만 하고, 남은 노드는 이어서 할 수 있다', async ({ page }) => {
    await mock(page, { delay: 1200, inserted: { 'node-1': 0, 'node-2': 0 } });
    await openQueue(page);
    await openFill(page);
    const d = dialog(page);
    await d.getByRole('button', { name: '채우기 시작' }).click();
    await d.getByRole('button', { name: '멈추기' }).click();
    await expect(d.getByRole('listitem').filter({ hasText: 'node-2' })).toContainText('처리 안 함');
    expect(await ingestedNodes(page)).toEqual(['node-1']);

    await d.getByRole('button', { name: '남은 1개 이어서' }).click();
    await expect(d.getByRole('listitem').filter({ hasText: 'node-2' })).toContainText('빠진 값 없음', { timeout: 10000 });
    expect(await ingestedNodes(page)).toEqual(['node-1', 'node-2']);
  });

  test('노드 줄의 "채우기"는 그 노드만 골라 창을 연다', async ({ page }) => {
    await mock(page);
    await openQueue(page);
    await row(page, 'node-2').getByRole('button', { name: '채우기' }).click();
    const d = dialog(page);
    await expect(d.getByRole('checkbox', { name: 'node-2' })).toHaveAttribute('aria-checked', 'true');
    await expect(d.getByRole('checkbox', { name: 'node-1' })).toHaveAttribute('aria-checked', 'false');
  });

  test('백엔드 미설정이면 더 보내지 않고 설정하라고 알린다', async ({ page }) => {
    await mock(page, { unconfigured: true });
    await openQueue(page);
    await openFill(page);
    await dialog(page).getByRole('button', { name: '채우기 시작' }).click();
    await expect(dialog(page).getByText(/백엔드 미설정/).first()).toBeVisible();
    expect(await ingestedNodes(page)).toEqual(['node-1']); // 첫 노드에서 멈춤
  });
});
