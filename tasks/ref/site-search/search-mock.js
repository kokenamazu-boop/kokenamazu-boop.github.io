(function () {
  const css = `
  .sx-box{position:absolute;top:50%;right:84px;transform:translateY(-50%);width:280px;z-index:60}
  .sx-field{display:flex;align-items:center;height:40px;background:#fff;border-radius:20px;padding:0 14px 0 12px;gap:8px;box-shadow:inset 0 0 0 2px #fff}
  .sx-field:focus-within{box-shadow:inset 0 0 0 2px #7fb2e0}
  .sx-field svg{flex:none;width:18px;height:18px;color:#526a82}
  .sx-field input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;font-size:15px;color:#102438}
  .sx-field input::placeholder{color:#7a8ea3}
  .sx-pop{position:absolute;right:0;top:calc(100% + 8px);width:380px;background:#fff;border:2px solid #14233F;border-radius:8px;box-shadow:4px 4px 0 #14233F;overflow:hidden;display:none}
  .sx-pop.open{display:block}
  .sx-item{display:flex;gap:10px;align-items:flex-start;padding:11px 14px;text-decoration:none;color:#102438;border-bottom:1px solid #e3ecf5;font-size:15px;line-height:1.5}
  .sx-item:hover,.sx-item.on{background:#eef5fc}
  .sx-kind{flex:none;font-size:11px;font-weight:700;color:#fff;background:#0d4f8c;border-radius:4px;padding:2px 7px;margin-top:2px;min-width:58px;text-align:center}
  .sx-kind.k-sb{background:#2b72b5}.sx-kind.k-mv{background:#526a82}
  .sx-title{overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .sx-title mark{background:#fde58a;color:inherit;border-radius:2px;padding:0 1px}
  .sx-more{display:block;padding:11px 14px;font-size:14px;font-weight:700;color:#0d4f8c;text-decoration:none;background:#f6f9fc}
  .sx-none{padding:14px;font-size:14px;color:#526a82}
  .sx-open{display:none;position:absolute;top:50%;right:66px;transform:translateY(-50%);width:44px;height:44px;border:0;background:none;color:#fff;cursor:pointer;align-items:center;justify-content:center}
  .sx-open svg{width:26px;height:26px}
  .sx-close{display:none}
  @media (max-width:760px){
    .sx-open{display:flex}
    .sx-box{display:none}
    html.sx-sp .sx-box{display:flex;align-items:center;gap:6px;left:14px;right:14px;width:auto}
    html.sx-sp .sx-box .sx-field{flex:1}
    html.sx-sp .sx-close{display:flex;width:44px;height:44px;border:0;background:none;color:#fff;font-size:28px;line-height:1;align-items:center;justify-content:center;cursor:pointer}
    html.sx-sp .site-header .site-logo,html.sx-sp .menu-toggle,html.sx-sp .sx-open{visibility:hidden}
    .sx-pop{left:0;right:0;width:auto}
    html.sx-sp .sx-pop{right:50px}
  }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
  const header = document.querySelector('header.site-header');
  const box = document.createElement('div');
  box.className = 'sx-box';
  box.innerHTML = `<label class="sx-field">${icon}<input type="search" placeholder="サイト内を探す" aria-label="サイト内を探す"></label><button class="sx-close" type="button" aria-label="閉じる">×</button><div class="sx-pop"></div>`;
  const openBtn = document.createElement('button');
  openBtn.className = 'sx-open'; openBtn.type = 'button'; openBtn.setAttribute('aria-label', '検索'); openBtn.innerHTML = icon;
  header.appendChild(box); header.appendChild(openBtn);
  const input = box.querySelector('input'); const pop = box.querySelector('.sx-pop');
  openBtn.onclick = () => { document.documentElement.classList.add('sx-sp'); input.focus(); };
  box.querySelector('.sx-close').onclick = () => { document.documentElement.classList.remove('sx-sp'); pop.classList.remove('open'); };

  let index = [];
  async function grab(url, kind, sel) {
    try {
      const html = await (await fetch(url)).text();
      const d = new DOMParser().parseFromString(html, 'text/html');
      d.querySelectorAll(sel).forEach((a) => index.push({ kind, title: a.textContent.trim(), href: a.getAttribute('href') }));
    } catch {}
  }
  const ready = Promise.all([
    grab('/posts/', '記事', '.card h3 a'),
    grab('/scrapbox/', 'Scrapbox', '.card h3 a'),
    grab('/works/', '動画', '.card h3 a'),
  ]);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function mark(t, q) {
    const i = t.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(t);
    return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  }
  async function render() {
    await ready;
    const q = input.value.trim();
    if (!q) { pop.classList.remove('open'); return; }
    const hits = index.filter((x) => x.title.toLowerCase().includes(q.toLowerCase()));
    const kc = (k) => (k === 'Scrapbox' ? 'k-sb' : k === '動画' ? 'k-mv' : '');
    pop.innerHTML = hits.length
      ? hits.slice(0, 8).map((x, i) => `<a class="sx-item${i === 0 ? ' on' : ''}" href="${esc(x.href)}"><span class="sx-kind ${kc(x.kind)}">${x.kind}</span><span class="sx-title">${mark(x.title, q)}</span></a>`).join('') +
        `<a class="sx-more" href="#">「${esc(q)}」の結果をすべて見る(${hits.length}件) →</a>`
      : `<div class="sx-none">「${esc(q)}」は見つかりませんでした</div>`;
    pop.classList.add('open');
  }
  input.addEventListener('input', render);
  window.__sxDemo = async (q, sp) => { if (sp) openBtn.click(); input.value = q; await render(); };
})();
