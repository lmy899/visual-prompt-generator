// 视觉提示词生成 · 前端
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state = { conversations: [], favorites: [], logic: null, configured: false };
let view = 'chat', activeId = null, kind = 'auto', attachments = [], sending = false, favFilter = 'all', favSearch = '';
const KIND_LABEL = { auto: '自动判断', image: '图片', video: '视频', reverse: '反推' };
const LOGIC_SECTIONS = [
  ['imageFramework','图片框架'],['videoFramework','视频框架'],['formula','文生视频公式'],
  ['fillTrimRules','补齐与裁剪'],['soundRule','声音默认'],['consistencyRule','一致性锁定'],
  ['checklistRules','检查清单'],['extraNotes','自由补充'],
];

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 2200);
}
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}
async function loadState() {
  try { state = await api('/api/state'); }
  catch (e) { toast('加载失败：' + e.message); }
  renderAll();
}
function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  return (d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '年' : '') + `${d.getMonth()+1}月${d.getDate()}日 ${hm}`;
}
function isFav(payload, sourceMessageId) {
  return state.favorites.some(f => f.sourceMessageId === sourceMessageId ||
    (f.payload.promptZh === payload.promptZh && f.payload.promptEn === payload.promptEn));
}

// ---------- 提示词卡片 ----------
function cardHtml(payload, sourceMessageId) {
  const fav = isFav(payload, sourceMessageId);
  return `<div class="card" data-card>
    <div class="card-head">
      <span class="tag-kind ${payload.kind === 'video' ? 'tag-video' : 'tag-image'}">${payload.kind === 'video' ? '🎬 视频' : '🖼 图片'}</span>
      <h3>${esc(payload.title)}</h3>
      ${payload.aspectRatio ? `<span class="chip">${esc(payload.aspectRatio)}${payload.duration ? ' · ' + esc(payload.duration) : ''}</span>` : ''}
      <button class="icon-round ${fav ? '' : 'ghost'}" data-act="fav" title="${fav ? '取消收藏' : '收藏'}">${fav ? '★' : '☆'}</button>
      <span style="position:relative"><button class="icon-round" data-act="copy" title="复制">⧉</button><span class="copy-slot"></span></span>
    </div>
    <div class="lang-switch"><button data-lang="zh" class="active">中文版</button><button data-lang="en">English版</button></div>
    <div class="prompt-text">${esc(payload.promptZh)}</div>
    <div class="negative"><div class="neg-label">负面提示词（中文版）</div><div class="neg-text">${esc(payload.negativeZh)}</div></div>
    ${payload.tags?.length ? `<div class="tags">${payload.tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    ${payload.tips ? `<div class="tips">💡 ${esc(payload.tips)}</div>` : ''}
  </div>`;
}
function bindCard(el, payload, sourceMessageId) {
  let lang = 'zh';
  el.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => {
    lang = b.dataset.lang;
    el.querySelectorAll('[data-lang]').forEach(x => x.classList.toggle('active', x === b));
    el.querySelector('.prompt-text').textContent = lang === 'zh' ? payload.promptZh : payload.promptEn;
    el.querySelector('.neg-label').textContent = lang === 'zh' ? '负面提示词（中文版）' : '负面提示词（English版）';
    el.querySelector('.neg-text').textContent = lang === 'zh' ? payload.negativeZh : payload.negativeEn;
  });
  const favBtn = el.querySelector('[data-act=fav]');
  if (favBtn) favBtn.onclick = async () => {
    const r = await api('/api/favorites/toggle', { method: 'POST', body: JSON.stringify({ payload, sourceMessageId }) });
    state.favorites = r.favorites; toast(r.saved ? '已收藏' : '已取消收藏'); renderAll();
  };
  const copyBtn = el.querySelector('[data-act=copy]');
  copyBtn.onclick = () => {
    const slot = el.querySelector('.copy-slot');
    if (slot.innerHTML) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<div class="menu" style="right:0;left:auto;bottom:auto;top:40px">
      <button data-c="all">复制全部（完整+负面）</button>
      <button data-c="prompt">只复制完整提示词</button>
      <button data-c="neg">只复制负面提示词</button></div>`;
    slot.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => {
      const prompt = lang === 'zh' ? payload.promptZh : payload.promptEn;
      const neg = lang === 'zh' ? payload.negativeZh : payload.negativeEn;
      const text = b.dataset.c === 'all'
        ? (lang === 'zh' ? `完整提示词：\n${prompt}\n\n负面提示词：\n${neg}` : `Full prompt:\n${prompt}\n\nNegative prompt:\n${neg}`)
        : b.dataset.c === 'prompt' ? prompt : neg;
      await navigator.clipboard.writeText(text);
      toast('已复制' + (lang === 'zh' ? '（中文版）' : '（English版）'));
      slot.innerHTML = '';
    });
  };
}

// ---------- 对话视图 ----------
const EXAMPLES = ['治愈系小镇跨年夜，竖屏壁纸','香水瓶水花环绕的产品视频','樱花树下少女头像','雨夜便利店门口的猫','山间云海日出延时视频','复古胶片感的海边公路'];
function renderChat() {
  const box = $('#viewChat');
  const conv = state.conversations.find(c => c.id === activeId);
  if (!conv) {
    box.innerHTML = `<div class="column home">
      <h1>视觉提示词生成</h1>
      <div class="sub">你负责想象，我负责把想象写成提示词。</div>
      <div class="framework">图片：时间+主体+场景+风格<br>视频：主体+动作+效果+节奏</div>
      ${state.configured ? '' : '<div class="tips" style="margin-top:16px">尚未配置 API Key：复制 .env.example 为 .env 填入后重启服务。</div>'}
      <div class="examples">${EXAMPLES.map(e => `<button class="example">${e}</button>`).join('')}</div>
    </div>`;
    box.querySelectorAll('.example').forEach(b => b.onclick = () => { $('#composer').value = b.textContent; send(); });
    return;
  }
  box.innerHTML = '<div class="column"></div>';
  const col = box.firstElementChild;
  conv.messages.forEach(m => {
    if (m.role === 'user') {
      const d = document.createElement('div'); d.className = 'msg-user';
      d.innerHTML = (m.images || []).map(i => `<img src="${i.dataUrl}">`).join('') +
        (m.documents || []).map(doc => `📄 ${esc(doc.name)}\n`).join('') + esc(m.text || '');
      col.appendChild(d);
      const r = document.createElement('button'); r.className = 'recall'; r.textContent = '撤回';
      r.onclick = async () => {
        const res = await api('/api/recall', { method: 'POST', body: JSON.stringify({ conversationId: conv.id, messageId: m.id }) });
        $('#composer').value = res.recalled.text || '';
        attachments = [...(res.recalled.images || []).map(i => ({ type: 'image', ...i })),
                       ...(res.recalled.documents || []).map(d2 => ({ type: 'doc', ...d2 }))];
        renderAttach();
        if (res.conversation) { const i = state.conversations.findIndex(c => c.id === conv.id); state.conversations[i] = res.conversation; }
        else { state.conversations = state.conversations.filter(c => c.id !== conv.id); activeId = null; }
        renderAll(); toast('已撤回，可修改后重发');
      };
      col.appendChild(r);
    } else {
      const wrap = document.createElement('div');
      wrap.innerHTML = cardHtml(m.payload, m.id);
      bindCard(wrap.firstElementChild, m.payload, m.id);
      col.appendChild(wrap.firstElementChild);
      if (m.payload.suggestions?.length && m === conv.messages[conv.messages.length - 1]) {
        const s = document.createElement('div'); s.className = 'suggestions';
        s.innerHTML = m.payload.suggestions.map(x => `<button>${esc(x)}</button>`).join('');
        s.querySelectorAll('button').forEach(b => b.onclick = () => { $('#composer').value = b.textContent; kind = 'auto'; syncKind(); send(); });
        col.appendChild(s);
      }
    }
  });
  box.scrollTop = box.scrollHeight;
}

// ---------- 收藏视图 ----------
function renderFav() {
  const box = $('#viewFav');
  let list = state.favorites.filter(f => favFilter === 'all' || f.payload.kind === favFilter);
  if (favSearch) list = list.filter(f => JSON.stringify(f.payload).includes(favSearch));
  box.innerHTML = `<div class="column column-wide">
    <div class="page-head"><button class="back-btn" id="favBack">← 返回对话</button><h2>收藏</h2>
      <input class="search" id="favSearch" placeholder="搜索收藏…" value="${esc(favSearch)}">
      <span style="position:relative"><button class="btn-ghost" id="exportBtn">导出 ▾</button><span id="exportSlot"></span></span></div>
    <div class="filter-row">${[['all','全部'],['image','图片'],['video','视频']].map(([k, l]) =>
      `<button data-f="${k}" class="${favFilter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    ${list.length ? `<div class="fav-grid"></div>` : '<div class="empty">还没有收藏，生成提示词后点星标收藏。</div>'}
  </div>`;
  $('#favBack').onclick = () => switchView('chat');
  $('#favSearch').oninput = e => { favSearch = e.target.value; renderFav(); const s = $('#favSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); };
  box.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { favFilter = b.dataset.f; renderFav(); });
  $('#exportBtn').onclick = () => {
    const slot = $('#exportSlot');
    slot.innerHTML = slot.innerHTML ? '' : `<div class="menu" style="right:0;left:auto;bottom:auto;top:44px">
      <button data-e="all">导出全部</button><button data-e="cur">导出当前筛选</button></div>`;
    slot.querySelectorAll('[data-e]').forEach(b => b.onclick = () => {
      exportMd(b.dataset.e === 'all' ? state.favorites : list); slot.innerHTML = '';
    });
  };
  const grid = box.querySelector('.fav-grid');
  if (!grid) return;
  list.forEach(f => {
    const card = document.createElement('div');
    card.className = 'card fav-card';
    card.innerHTML = `
      <div class="card-head"><span class="tag-kind ${f.payload.kind === 'video' ? 'tag-video' : 'tag-image'}">${f.payload.kind === 'video' ? '🎬 视频' : '🖼 图片'}</span>
      <h3>${esc(f.payload.title)}</h3>
      <span style="position:relative"><button class="icon-round" data-act="copy" title="复制">⧉</button><span class="copy-slot"></span></span></div>
      <div class="fav-preview">${esc(f.payload.promptZh)}</div>
      <div class="fav-foot"><button class="btn-small" data-act="expand">展开全文</button>
      <button class="btn-small" data-act="more">··· 更多</button><span class="more-slot"></span></div>`;
    bindCard(card, f.payload, f.sourceMessageId);
    card.querySelector('[data-act=expand]').onclick = () => openFavModal(f);
    card.querySelector('[data-act=more]').onclick = () => {
      const slot = card.querySelector('.more-slot');
      slot.innerHTML = slot.innerHTML ? '' : `<div class="menu more-menu">
        <button data-m="continue">接着改</button><button data-m="rename">修改标题</button>
        <button data-m="delete" class="danger">删除</button></div>`;
      slot.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
        if (b.dataset.m === 'continue') {
          const r = await api('/api/favorites/continue', { method: 'POST', body: JSON.stringify({ id: f.id }) });
          if (!state.conversations.some(c => c.id === r.conversation.id)) state.conversations.unshift(r.conversation);
          activeId = r.conversation.id; switchView('chat');
        } else if (b.dataset.m === 'rename') {
          const title = prompt('新标题', f.payload.title);
          if (title) { const r = await api('/api/favorites/update', { method: 'POST', body: JSON.stringify({ id: f.id, title }) }); state.favorites = r.favorites; renderAll(); }
        } else if (b.dataset.m === 'delete') {
          if (confirm('确定删除这条收藏？')) {
            const r = await api('/api/favorites/delete', { method: 'POST', body: JSON.stringify({ id: f.id }) });
            state.favorites = r.favorites; renderAll(); toast('已删除');
          }
        }
        slot.innerHTML = '';
      });
    };
    grid.appendChild(card);
  });
}
function openFavModal(f) {
  const modal = $('#modal');
  modal.classList.remove('hidden');
  modal.innerHTML = `<div class="modal-card"><div class="modal-scroll">
    <div style="display:flex;justify-content:flex-end"><button class="icon-round ghost" id="modalClose">✕</button></div>
    <div id="modalCard"></div>
    <textarea class="note-box" id="favNote" placeholder="备注…">${esc(f.note || '')}</textarea>
    <div style="margin-top:10px;text-align:right"><button class="btn-primary" id="noteSave">保存备注</button></div>
  </div></div>`;
  const holder = $('#modalCard');
  holder.innerHTML = cardHtml(f.payload, f.sourceMessageId);
  bindCard(holder.firstElementChild, f.payload, f.sourceMessageId);
  const close = () => { modal.classList.add('hidden'); modal.innerHTML = ''; };
  $('#modalClose').onclick = () => {
    if ($('#favNote').value !== (f.note || '') && !confirm('备注未保存，确定关闭？')) return;
    close();
  };
  modal.onclick = e => { if (e.target === modal) $('#modalClose').click(); };
  $('#noteSave').onclick = async () => {
    const r = await api('/api/favorites/update', { method: 'POST', body: JSON.stringify({ id: f.id, note: $('#favNote').value }) });
    state.favorites = r.favorites; toast('备注已保存'); close(); renderAll();
  };
}
function exportMd(list) {
  if (!list.length) return toast('没有可导出的收藏');
  const md = '# 视觉提示词收藏\n\n' + list.map(f => `## ${f.payload.title}\n\n- 类型：${f.payload.kind === 'video' ? '视频' : '图片'}${f.payload.aspectRatio ? ' · ' + f.payload.aspectRatio : ''}${f.payload.duration ? ' · ' + f.payload.duration : ''}\n- 标签：${(f.payload.tags || []).join('、')}\n${f.note ? `- 备注：${f.note}\n` : ''}\n### 完整提示词（中文）\n${f.payload.promptZh}\n\n### Full prompt (English)\n${f.payload.promptEn}\n\n### 负面提示词（中文）\n${f.payload.negativeZh}\n\n### Negative prompt (English)\n${f.payload.negativeEn}\n`).join('\n---\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `视觉提示词收藏-${new Date().toISOString().slice(0, 10)}.md`;
  a.click(); URL.revokeObjectURL(a.href);
  toast(`已导出 ${list.length} 条为 Markdown`);
}

// ---------- 底层逻辑视图 ----------
function renderLogic() {
  const box = $('#viewLogic');
  box.innerHTML = `<div class="column">
    <div class="page-head"><button class="back-btn" id="logicBack">← 返回对话</button><h2>底层逻辑</h2></div>
    <div style="color:var(--muted)">改完保存，下次生成立即生效。</div>
    ${LOGIC_SECTIONS.map(([k, l]) => `<div class="logic-card"><h4>${l}</h4>
      <textarea data-logic="${k}">${esc(state.logic?.[k] || '')}</textarea></div>`).join('')}
    <div class="save-bar"><span id="logicStatus"></span>
      <button class="btn-ghost" id="logicReset">恢复默认</button>
      <button class="btn-primary" id="logicSave">保存</button></div>
  </div>`;
  $('#logicBack').onclick = () => switchView('chat');
  box.querySelectorAll('[data-logic]').forEach(t => t.oninput = () => $('#logicStatus').textContent = '有未保存的修改');
  $('#logicSave').onclick = async () => {
    const logic = {};
    box.querySelectorAll('[data-logic]').forEach(t => logic[t.dataset.logic] = t.value);
    await api('/api/logic', { method: 'PUT', body: JSON.stringify({ logic }) });
    state.logic = logic; $('#logicStatus').textContent = '已保存'; toast('底层逻辑已保存');
  };
  $('#logicReset').onclick = async () => {
    if (!confirm('恢复为笔记原版逻辑？')) return;
    const r = await api('/api/logic/reset', { method: 'POST', body: '{}' });
    state.logic = r.logic; renderLogic(); toast('已恢复默认');
  };
}

// ---------- 历史与导航 ----------
function renderHistory() {
  const box = $('#history');
  box.innerHTML = state.conversations.length ? '' : '<div class="empty" style="padding:16px 0">暂无对话</div>';
  state.conversations.forEach(c => {
    const b = document.createElement('button');
    b.className = 'hist-item' + (c.id === activeId ? ' active' : '');
    b.innerHTML = `<span><div class="hist-title">${esc(c.title)}</div><div class="hist-time">${fmtTime(c.updatedAt || c.createdAt)}</div></span>
      <span class="hist-del" title="删除对话">🗑</span>`;
    b.onclick = () => { activeId = c.id; switchView('chat'); };
    b.querySelector('.hist-del').onclick = async e => {
      e.stopPropagation();
      if (!confirm('确定删除这条对话？')) return;
      await api('/api/conversations/delete', { method: 'POST', body: JSON.stringify({ id: c.id }) });
      state.conversations = state.conversations.filter(x => x.id !== c.id);
      if (activeId === c.id) activeId = null;
      renderAll();
    };
    box.appendChild(b);
  });
}
function switchView(v) {
  view = v;
  $('#viewChat').classList.toggle('hidden', v !== 'chat');
  $('#viewFav').classList.toggle('hidden', v !== 'fav');
  $('#viewLogic').classList.toggle('hidden', v !== 'logic');
  $('#composerWrap').classList.toggle('hidden', v !== 'chat');
  $('#navFav').classList.toggle('active', v === 'fav');
  $('#navLogic').classList.toggle('active', v === 'logic');
  renderAll();
}
function renderAll() { renderHistory(); renderChat(); renderFav(); renderLogic(); }

// ---------- 输入区 ----------
function syncKind() {
  $('#kindBtn').textContent = `✦ ${KIND_LABEL[kind]} ▾`;
  $('#composer').placeholder = kind === 'reverse'
    ? '传一张图片或文档反推提示词…'
    : '想要什么画面？点加号可添加图片或文档…';
  if (kind === 'reverse') {
    const imgs = attachments.filter(a => a.type === 'image');
    if (imgs.length > 1) { attachments = attachments.filter(a => a.type !== 'image').concat(imgs[0]); renderAttach(); toast('反推只接受单张图片，已保留第一张'); }
  }
}
function renderAttach() {
  $('#attachPreview').innerHTML = attachments.map((a, i) =>
    `<div class="attach">${a.type === 'image' ? `<img src="${a.dataUrl}">` : `<div class="doc">📄 ${esc(a.name)}</div>`}
     <button class="rm" data-rm="${i}">✕</button></div>`).join('');
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { attachments.splice(+b.dataset.rm, 1); renderAttach(); });
}
async function addFiles(files) {
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      if (attachments.filter(a => a.type === 'image').length >= (kind === 'reverse' ? 1 : 4)) { toast(kind === 'reverse' ? '反推只接受单张图片' : '图片最多4张'); continue; }
      const dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
      attachments.push({ type: 'image', name: file.name, dataUrl });
    } else if (/\.(txt|md|csv|json)$/i.test(file.name)) {
      if (attachments.filter(a => a.type === 'doc').length >= 2) { toast('文档最多2份'); continue; }
      attachments.push({ type: 'doc', name: file.name, text: await file.text() });
    } else toast(`不支持的文件：${file.name}（图片或 txt/md/csv/json）`);
  }
  renderAttach();
}
async function send() {
  const text = $('#composer').value.trim();
  if (sending || (!text && !attachments.length)) return;
  sending = true; $('#sendBtn').disabled = true;
  const started = Date.now();
  const timer = setInterval(() => $('#genStatus').textContent = `生成中…已等待 ${Math.round((Date.now() - started) / 1000)} 秒`, 500);
  $('#genStatus').textContent = '生成中…';
  try {
    const r = await api('/api/send', { method: 'POST', body: JSON.stringify({
      conversationId: activeId, kind, text,
      images: attachments.filter(a => a.type === 'image'),
      documents: attachments.filter(a => a.type === 'doc'),
    }) });
    const i = state.conversations.findIndex(c => c.id === r.conversation.id);
    if (i >= 0) state.conversations[i] = r.conversation; else state.conversations.unshift(r.conversation);
    activeId = r.conversation.id;
    $('#composer').value = ''; attachments = []; renderAttach();
    if (kind === 'reverse') { kind = 'auto'; syncKind(); }
    renderAll();
  } catch (e) { toast(e.message); }
  finally { clearInterval(timer); $('#genStatus').textContent = ''; sending = false; $('#sendBtn').disabled = false; }
}

$('#addBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#kindBtn').onclick = e => { e.stopPropagation(); $('#kindMenu').classList.toggle('hidden'); };
document.addEventListener('click', () => $('#kindMenu').classList.add('hidden'));
document.querySelectorAll('#kindMenu button').forEach(b => b.onclick = () => { kind = b.dataset.kind; syncKind(); });
$('#sendBtn').onclick = send;
$('#composer').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
$('#composer').addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
$('#newChat').onclick = () => { activeId = null; switchView('chat'); };
$('#navFav').onclick = () => switchView('fav');
$('#navLogic').onclick = () => switchView('logic');
syncKind();
loadState();
