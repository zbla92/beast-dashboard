'use strict';
FEAT.recall = (() => {
  const LIMIT = 100;
  const browsing = new Map();

  const onFirstLine = ta => ta.selectionStart === ta.selectionEnd && !ta.value.slice(0, ta.selectionStart).includes('\n');
  const onLastLine = ta => ta.selectionStart === ta.selectionEnd && !ta.value.slice(ta.selectionEnd).includes('\n');
  const fill = (ta, text) => {
    ta.value = text;
    ta.setSelectionRange(text.length, text.length);
    ta.dispatchEvent(new Event('input'));
  };

  async function older(name, ta, st) {
    if (st.busy) return;
    if (st.idx < 0) {
      const draft = ta.value;
      st.busy = true;
      try {
        const r = await api(`prompts/${encodeURIComponent(name)}?n=${LIMIT}`);
        st.list = [...(PENDING[name] || []).map(p => FEAT.problems.bodyOf(p.text)).reverse(), ...r.prompts.map(FEAT.problems.bodyOf).filter(Boolean)].filter((t, i, all) => t !== all[i - 1]);
      } catch { return; } finally { st.busy = false; }
      if (ta.value !== draft) return;
      st.draft = draft;
    }
    if (st.idx + 1 >= st.list.length) return;
    st.idx++;
    st.shown = st.list[st.idx];
    fill(ta, st.shown);
  }

  function newer(ta, st) {
    st.idx--;
    st.shown = st.idx < 0 ? st.draft : st.list[st.idx];
    fill(ta, st.shown);
  }

  function bind(ta) {
    if (ta._recall) return;
    ta._recall = true;
    ta.addEventListener('keydown', ev => {
      if (ev.defaultPrevented || ev.isComposing || ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey || UI.menuOpen) return;
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      const name = ta.closest('[data-chat]')?.dataset.chat;
      if (!name) return;
      const st = browsing.get(name) || { list: [], idx: -1, draft: '', shown: null, busy: false };
      browsing.set(name, st);
      if (st.idx >= 0 && st.shown !== ta.value) st.idx = -1;
      if (ev.key === 'ArrowUp' && onFirstLine(ta)) { ev.preventDefault(); older(name, ta, st); }
      else if (ev.key === 'ArrowDown' && st.idx >= 0 && onLastLine(ta)) { ev.preventDefault(); newer(ta, st); }
    });
  }

  return {
    composerShown(box) {
      const ta = box.querySelector(':scope > .cbox2 .creply');
      if (ta) bind(ta);
    },
  };
})();
