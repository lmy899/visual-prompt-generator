// 视觉提示词生成 · 本地服务（零依赖，仅用 Node 内置模块）
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILE = path.join(ROOT, 'data', 'db.json');
const DEFAULT_LOGIC = JSON.parse(fs.readFileSync(path.join(__dirname, 'default-logic.json'), 'utf8'));

// ---- 读取 .env（简单解析，不依赖 dotenv）----
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();
const PORT = Number(process.env.PORT || 3000);
// 默认只监听本机：接口无登录验证，绑到局域网会让同网段的人能读对话/收藏并消耗你的 API 额度。确需局域网访问时在 .env 里设 HOST=0.0.0.0，并自行承担风险。
const HOST = process.env.HOST || '127.0.0.1';
const API_BASE = (process.env.LLM_API_BASE || 'https://maas-api.antdigital.com/v1').replace(/\/$/, '');
const API_KEY = process.env.LLM_API_KEY || '';
const MODEL = process.env.LLM_MODEL || '';

// ---- 本地数据（JSON 文件）----
function loadDb() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { conversations: [], favorites: [], logic: null, seq: 1 }; }
}
function saveDb(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
let db = loadDb();
const nextId = () => db.seq++;

// ---- 调用大模型（OpenAI 兼容接口）----
function systemPrompt(logic, kind) {
  const mode = kind === 'reverse'
    ? '当前是反推模式：用户上传单张图片或含现成提示词的文档。图片按时间+主体+场景+风格拆回写成能复刻的提示词；文档里的现成提示词按底层逻辑重写为规范版。看不清、推不准的细节不要瞎编，在 tips 里标明哪些是推测。'
    : '当前是生成模式：按用户需求写提示词。kind 为 image 写图片提示词，video 写文生视频提示词（静态段+动态段），auto 自行判断。';
  return `你是视觉提示词生成助手。${mode}
严格按以下底层逻辑工作（用户可在页面编辑，保存后立即生效）：
【图片框架】${logic.imageFramework}
【视频框架】${logic.videoFramework}
【文生视频公式】${logic.formula}
【补齐与裁剪】${logic.fillTrimRules}
【声音】${logic.soundRule}
【一致性】${logic.consistencyRule}
【检查清单】${logic.checklistRules}
【补充】${logic.extraNotes || '无'}
只输出一个 JSON 对象，不要 markdown 代码块，不要解释。字段：
{"title":"简短标题","kind":"image或video","promptZh":"中文完整提示词","promptEn":"英文完整提示词","negativeZh":"中文负面词","negativeEn":"英文负面词","aspectRatio":"如竖屏9:16","duration":"视频时长如10秒，图片填null","tags":["标签"],"tips":"一句小贴士","suggestions":["接着改的建议1","建议2","建议3"]}`;
}

async function callLlm(messages) {
  if (!API_KEY) throw new Error('还没有配置 API Key：把 .env.example 复制为 .env，填入 LLM_API_KEY 和 LLM_MODEL 后重启服务。');
  if (!MODEL) throw new Error('还没有配置模型名：在 .env 里填 LLM_MODEL 后重启服务。');
  const res = await fetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.7 }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`模型接口报错（${res.status}）：${text.slice(0, 300)}`);
  let data; try { data = JSON.parse(text); } catch { throw new Error('模型接口返回不是 JSON：' + text.slice(0, 200)); }
  const content = data.choices?.[0]?.message?.content || '';
  const jsonText = content.replace(/```json|```/g, '').trim();
  try { return JSON.parse(jsonText); }
  catch { throw new Error('模型没有按 JSON 格式返回，请重试。原文：' + content.slice(0, 200)); }
}

// ---- HTTP 工具 ----
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 30 * 1024 * 1024) reject(new Error('请求体过大')); else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new Error('请求格式错误')); } });
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    // ---------- API ----------
    if (p === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, { conversations: db.conversations, favorites: db.favorites, logic: db.logic || DEFAULT_LOGIC, isCustomLogic: !!db.logic, configured: !!API_KEY && !!MODEL });
    }
    if (p === '/api/logic' && req.method === 'PUT') {
      const body = await readBody(req);
      db.logic = body.logic; saveDb(db);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/logic/reset' && req.method === 'POST') {
      db.logic = null; saveDb(db);
      return sendJson(res, 200, { logic: DEFAULT_LOGIC });
    }
    if (p === '/api/send' && req.method === 'POST') {
      const { conversationId, kind, text, images = [], documents = [] } = await readBody(req);
      const logic = db.logic || DEFAULT_LOGIC;
      let conv = db.conversations.find(c => c.id === conversationId);
      const history = conv ? conv.messages.slice(-8).map(m => m.role === 'user'
        ? { role: 'user', content: m.text || '（附件）' }
        : { role: 'assistant', content: JSON.stringify(m.payload) }) : [];
      const userContent = [];
      let userText = text || '';
      for (const d of documents) userText += `\n\n【文档：${d.name}】\n${(d.text || '').slice(0, 20000)}`;
      userContent.push({ type: 'text', text: userText || '请根据附件生成提示词。' });
      const imgs = kind === 'reverse' ? images.slice(0, 1) : images.slice(0, 4);
      for (const img of imgs) userContent.push({ type: 'image_url', image_url: { url: img.dataUrl } });
      const payload = await callLlm([
        { role: 'system', content: systemPrompt(logic, kind) },
        ...history,
        { role: 'user', content: userContent },
      ]);
      if (!conv) { conv = { id: nextId(), title: payload.title || '新对话', createdAt: Date.now(), messages: [] }; db.conversations.unshift(conv); }
      conv.updatedAt = Date.now();
      const userMsg = { id: nextId(), role: 'user', text, images: imgs.map(i => ({ name: i.name, dataUrl: i.dataUrl })), documents: documents.map(d => ({ name: d.name, text: d.text })), createdAt: Date.now() };
      const asstMsg = { id: nextId(), role: 'assistant', payload, createdAt: Date.now() };
      conv.messages.push(userMsg, asstMsg);
      saveDb(db);
      return sendJson(res, 200, { conversation: conv });
    }
    if (p === '/api/conversations/delete' && req.method === 'POST') {
      const { id } = await readBody(req);
      db.conversations = db.conversations.filter(c => c.id !== id); saveDb(db);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/recall' && req.method === 'POST') {
      const { conversationId, messageId } = await readBody(req);
      const conv = db.conversations.find(c => c.id === conversationId);
      if (!conv) return sendJson(res, 404, { error: '对话不存在' });
      const idx = conv.messages.findIndex(m => m.id === messageId);
      if (idx < 0) return sendJson(res, 404, { error: '消息不存在' });
      const removed = conv.messages[idx];
      conv.messages = conv.messages.slice(0, idx);
      if (!conv.messages.length) db.conversations = db.conversations.filter(c => c.id !== conv.id);
      saveDb(db);
      return sendJson(res, 200, { conversation: conv.messages.length ? conv : null, recalled: removed });
    }
    if (p === '/api/favorites/toggle' && req.method === 'POST') {
      const { payload, sourceMessageId } = await readBody(req);
      const exist = db.favorites.find(f => f.sourceMessageId === sourceMessageId || (f.payload.promptZh === payload.promptZh && f.payload.promptEn === payload.promptEn));
      if (exist) { db.favorites = db.favorites.filter(f => f.id !== exist.id); saveDb(db); return sendJson(res, 200, { favorites: db.favorites, saved: false }); }
      db.favorites.unshift({ id: nextId(), payload, sourceMessageId, note: '', createdAt: Date.now() });
      saveDb(db);
      return sendJson(res, 200, { favorites: db.favorites, saved: true });
    }
    if (p === '/api/favorites/update' && req.method === 'POST') {
      const { id, title, note } = await readBody(req);
      const fav = db.favorites.find(f => f.id === id);
      if (fav) { if (title != null) fav.payload.title = title; if (note != null) fav.note = note; saveDb(db); }
      return sendJson(res, 200, { favorites: db.favorites });
    }
    if (p === '/api/favorites/delete' && req.method === 'POST') {
      const { id } = await readBody(req);
      db.favorites = db.favorites.filter(f => f.id !== id); saveDb(db);
      return sendJson(res, 200, { favorites: db.favorites });
    }
    if (p === '/api/favorites/continue' && req.method === 'POST') {
      const { id } = await readBody(req);
      const fav = db.favorites.find(f => f.id === id);
      if (!fav) return sendJson(res, 404, { error: '收藏不存在' });
      let conv = db.conversations.find(c => c.sourceFavoriteId === id);
      if (!conv) {
        conv = { id: nextId(), title: fav.payload.title, sourceFavoriteId: id, createdAt: Date.now(), updatedAt: Date.now(),
          messages: [{ id: nextId(), role: 'assistant', payload: fav.payload, createdAt: Date.now() }] };
        db.conversations.unshift(conv); saveDb(db);
      }
      return sendJson(res, 200, { conversation: conv });
    }
    if (p.startsWith('/api/')) return sendJson(res, 404, { error: '接口不存在' });

    // ---------- 静态文件 ----------
    const file = p === '/' ? 'index.html' : p.slice(1);
    const filePath = path.join(PUBLIC, file);
    if (!filePath.startsWith(PUBLIC) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); return res.end('Not Found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    sendJson(res, 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`视觉提示词生成已启动：http://localhost:${PORT}`);
  if (!API_KEY || !MODEL) console.log('提示：尚未配置 API Key，复制 .env.example 为 .env 并填入后重启。');
});
