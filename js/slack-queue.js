// ============================================================
//  slack-queue.js — 슬랙에서 누른 [✅ 완료] 를 앱에 반영
//  ------------------------------------------------------------
//  report/slack-listen.js 가 대기열 파일에 적어두면, 여기서 5초마다 꺼내
//  DB 에 반영한다. (앱이 데이터를 통째로 저장하므로 반드시 앱 안에서 써야 안전)
//  · Electron 에서만 동작. 읽기전용(대표님 웹/공유)에서는 아무것도 하지 않음.
// ============================================================
(function () {
  if (!window.mm || !window.mm.slackQueueTake) return;   // 웹/공유 모드
  if (window.DB && window.DB.READONLY) return;

  const INTERVAL = 5000;
  let busy = false;

  function toast(msg) { try { window.UI.toast(msg); } catch { } }

  async function applyOne(it) {
    if (it.kind === 'task') {
      const rows = await window.DB.list('task_checks', { id: it.id });
      if (!rows.length) return { ok: false, why: '항목을 찾지 못했습니다' };
      if (rows[0].done) return { ok: true, dup: true };
      await window.DB.update('task_checks', it.id, { done: true });
      return { ok: true };
    }
    if (it.kind === 'add_task') {
      const title = String(it.title || '').trim();
      if (!title) return { ok: false, why: '내용이 비어 있습니다' };
      const date = it.date || new Date().toISOString().slice(0, 10);
      const all = await window.DB.list('task_checks');
      // 같은 날 같은 제목이 이미 있으면 중복 추가하지 않음(버튼 두 번 눌림 대비)
      if (all.some(ch => ch.date === date && ch.title === title)) return { ok: true, dup: true };
      const cnt = all.filter(ch => !ch.routine_id && ch.date === date).length;
      await window.DB.insert('task_checks', {
        routine_id: null, person: it.person || '나', title, date, done: false, sort_order: 500 + cnt + 1
      });
      return { ok: true, added: true };
    }
    if (it.kind === 'task_defer') {
      const rows = await window.DB.list('task_checks', { id: it.id });
      if (!rows.length) return { ok: false, why: '항목을 찾지 못했습니다' };
      if (rows[0].date === it.date) return { ok: true, dup: true };
      const same = (await window.DB.list('task_checks')).filter(ch => !ch.routine_id && ch.date === it.date).length;
      await window.DB.update('task_checks', it.id, { date: it.date, sort_order: 500 + same + 1 });
      return { ok: true, moved: true };
    }
    if (it.kind === 'set_due' || it.kind === 'proc_defer') {
      const rows = await window.DB.list('processes', { id: it.id });
      if (!rows.length) return { ok: false, why: '단계를 찾지 못했습니다' };
      const next = it.date || null;
      if (String(rows[0].end_date || '') === String(next || '')) return { ok: true, dup: true };
      await window.DB.update('processes', it.id, { end_date: next });
      return { ok: true, moved: true };
    }
    if (it.kind === 'proc') {
      const rows = await window.DB.list('processes', { id: it.id });
      if (!rows.length) return { ok: false, why: '단계를 찾지 못했습니다' };
      if (rows[0].status === '종료') return { ok: true, dup: true };
      await window.DB.update('processes', it.id, { status: '종료' });
      if (it.company_id && window.Detail && window.Detail.syncCompanyStatus) {
        try { await window.Detail.syncCompanyStatus(it.company_id); } catch (e) { console.error(e); }
      }
      return { ok: true };
    }
    return { ok: false, why: '알 수 없는 항목' };
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const items = await window.mm.slackQueueTake();
      if (!items || !items.length) return;

      let done = 0, added = 0, moved = 0, failed = 0;
      for (const it of items) {
        try {
          const r = await applyOne(it);
          if (r.ok && !r.dup) { if (r.added) added++; else if (r.moved) moved++; else done++; }
          else if (!r.ok) { failed++; console.warn('슬랙 반영 실패', it, r.why); }
        } catch (e) { failed++; console.error('슬랙 반영 오류', it, e); }
      }

      if (done || added || moved) {
        if (window.App) { window.App.refresh(); window.App.refreshSidebar(); }
        const msg = [done ? `${done}건 완료 처리` : '', added ? `${added}건 추가` : '', moved ? `${moved}건 일정 변경` : ''].filter(Boolean).join(', ');
        toast(`슬랙에서 ${msg}했습니다`);
      }
      if (failed) toast(`슬랙 항목 ${failed}건은 반영하지 못했습니다`);
    } catch (e) {
      console.error('슬랙 대기열 읽기 실패', e);
    } finally {
      busy = false;
    }
  }

  // 앱이 데이터를 다 읽은 뒤부터 시작
  setTimeout(() => { tick(); setInterval(tick, INTERVAL); }, 3000);
})();
