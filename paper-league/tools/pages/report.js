export function feedback(rows) {
  const form = document.createElement('dialog');
  form.style.cssText = 'margin:auto;padding:22px;background:#fff9ec;border:2px solid #312740;border-radius:18px;color:#312740;width:min(420px,94vw);font:600 16px/1.4 system-ui';
  form.innerHTML = `<h2>How did it play?</h2>
    <p>Describe your game, device and what you expected. Skip names and room codes.</p>
    <textarea maxlength="700" rows="5" aria-label="Game feedback" placeholder="In Grand Prix on my iPhone…" style="width:100%;margin:16px 0;padding:10px;font:inherit"></textarea>
    <label><input type="checkbox"> Include this screen’s anonymous motion counts</label>
    <p style="margin:15px 0">Review your public report on GitHub before submitting. GitHub sign-in required.</p>
    <button class="btn primary">Review on GitHub</button> <button class="btn">Close</button>`;
  document.body.append(form);
  const input = form.querySelector('textarea');
  const check = form.querySelector('input');
  check.parentElement.hidden = !rows.length;
  form.querySelector('button').onclick = () => {
    if (!input.value.trim()) return input.focus();
    let body = input.value.trim();
    if (check.checked) {
      const counts = {};
      for (const {game, tag, gaps, changes} of rows) {
        const tally = counts[game] ||= {gaps:0, changes:0, missed:0, 'false-trigger':0, good:0};
        tally.gaps += gaps;
        tally.changes += changes;
        if (['good','missed','false-trigger'].includes(tag)) tally[tag]++;
      }
      body += '\n\nSession counts\n' + JSON.stringify(counts);
    }
    const args = new URLSearchParams({title:'Paper League playtest',body});
    window.open('https://github.com/AhadHashmani/AhadHashmani/issues/new?' + args, '_blank', 'noopener,noreferrer');
  };
  form.lastElementChild.onclick = () => form.close();
  form.onclose = () => form.remove();
  form.showModal();
}
