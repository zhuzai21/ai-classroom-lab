const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 4173);
const ROOT = path.join(__dirname, 'public');

const providers = {
  openai: {
    url: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4.1-mini',
    headers: key => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }),
    body: (model, prompt) => ({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.2 }),
    extract: data => data.choices?.[0]?.message?.content
  },
  deepseek: {
    url: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
    headers: key => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }),
    body: (model, prompt) => ({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.2 }),
    extract: data => data.choices?.[0]?.message?.content
  },
  claude: {
    url: 'https://api.anthropic.com/v1/messages',
    model: 'claude-3-5-haiku-latest',
    headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }),
    body: (model, prompt) => ({ model, max_tokens: 1200, temperature: 0.2, messages: [{ role: 'user', content: prompt }] }),
    extract: data => data.content?.map(x => x.text || '').join('')
  }
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new Error('请求内容过大');
  }
  return JSON.parse(raw || '{}');
}

async function callProvider(name, config, prompt) {
  const p = providers[name];
  if (!p) throw new Error('不支持的模型提供商');
  const key = config.key || process.env[`${name.toUpperCase()}_API_KEY`];
  if (!key) throw new Error('未提供 API Key');
  const response = await fetch(config.url || p.url, {
    method: 'POST',
    headers: p.headers(key),
    body: JSON.stringify(p.body(config.model || p.model, prompt))
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || data.message || `HTTP ${response.status}`);
  return { provider: name, model: config.model || p.model, text: p.extract(data) || '模型未返回文本' };
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/api/compare') {
      const body = await readJson(req);
      const selected = Array.isArray(body.providers) ? body.providers : [];
      const prompt = String(body.prompt || '').trim();
      if (!prompt) return send(res, 400, { error: '请输入演示问题' });
      const results = await Promise.all(selected.map(async name => {
        try { return { ok: true, ...(await callProvider(name, body.config?.[name] || {}, prompt)) }; }
        catch (error) { return { ok: false, provider: name, error: error.message }; }
      }));
      return send(res, 200, { results });
    }

    const requested = req.url === '/' ? '/index.html' : decodeURIComponent(req.url.split('?')[0]);
    const file = path.normalize(path.join(ROOT, requested));
    if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden', 'text/plain');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
    send(res, 200, fs.readFileSync(file), types[ext] || 'application/octet-stream');
  } catch (error) {
    send(res, 500, { error: error.message });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`AI课堂实验台：http://127.0.0.1:${PORT}`));
