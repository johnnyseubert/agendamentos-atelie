// Servidor do sistema de agendamento. Sem dependências externas: só Node.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  db, getSettings, setSetting, setPassword, verifyPassword, hashSecret, checkSecret, normPhone,
  backupNow, listBackups, dailyBackupIfNeeded,
} from './src/db.js';
import {
  availableSlots, slotsByTime, daysWithSlots, eligiblePros, openIntervals, overlapsAppointment, toHHMM, toMin, ymd,
} from './src/slots.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const SESSION_DAYS = 30;
const CUSTOMER_SESSION_DAYS = 180;
const STATUSES = ['pendente', 'confirmado', 'cancelado', 'faltou'];

// ================= utilitários =================
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 100_000) fail(413, 'Dados grandes demais.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'Dados inválidos.'); }
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(req, res, name, value, maxAgeSec) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure}`);
}

const clientIp = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;

const hits = new Map();
function rateLimit(key, max, windowMs, msg = 'Muitas tentativas. Aguarde alguns minutos e tente de novo.') {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) fail(429, msg);
  list.push(now);
  hits.set(key, list);
}
setInterval(() => hits.clear(), 6 * 3600e3).unref();

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(`${s}T12:00:00`));
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const nowHM = () => { const d = new Date(); return toHHMM(d.getHours() * 60 + d.getMinutes()); };

// ================= sessões =================
// Equipe (painel): dona ("owner") ou profissional ("pro")
function createStaffSession(role, pid) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token, expires, role, professional_id) VALUES(?, ?, ?, ?)')
    .run(token, Date.now() + SESSION_DAYS * 864e5, role, pid);
  return token;
}
function staffOf(req) {
  const token = parseCookies(req).sessao;
  if (!token) return null;
  const row = db.prepare('SELECT expires, role, professional_id FROM sessions WHERE token = ?').get(token);
  if (!row || row.expires < Date.now()) return null;
  if (row.role === 'pro') {
    const pro = db.prepare('SELECT active, password FROM professionals WHERE id = ?').get(row.professional_id);
    if (!pro || !pro.active || !pro.password) return null;
  }
  return { role: row.role, pid: row.professional_id };
}

// Clientes
function createCustomerSession(cid) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO customer_sessions(token, customer_id, expires) VALUES(?, ?, ?)')
    .run(token, cid, Date.now() + CUSTOMER_SESSION_DAYS * 864e5);
  return token;
}
function customerOf(req) {
  const token = parseCookies(req).cliente;
  if (!token) return null;
  return db.prepare(`SELECT c.* FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
      WHERE s.token = ? AND s.expires > ?`).get(token, Date.now()) || null;
}

// ================= rotas =================
const routes = [];
const route = (method, pattern, handler, opts = {}) =>
  routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler, ...opts });
const staffOnly = { staff: true };
const ownerOnly = { staff: true, owner: true };

// ---- serviços e combinações ----
function getService(id, onlyActive) {
  const svc = db.prepare('SELECT * FROM services WHERE id = ?').get(Number(id));
  if (!svc || (onlyActive && !svc.active)) fail(404, 'Serviço não encontrado.');
  return svc;
}
// Vários serviços no mesmo horário: soma as durações e os preços.
function getCombo(raw, onlyActive) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  const ids = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) fail(400, 'Escolha pelo menos um serviço.');
  if (ids.length > 6) fail(400, 'Escolha no máximo 6 serviços.');
  const services = ids.map((id) => getService(id, onlyActive));
  const prices = services.map((s) => s.price).filter((p) => p != null);
  return {
    ids,
    services,
    name: services.map((s) => s.name).join(' + '),
    duration: services.reduce((t, s) => t + s.duration, 0),
    price: prices.length ? prices.reduce((a, b) => a + b, 0) : null,
  };
}
const comboParam = (query) => query.get('services') || query.get('service');

// ---- profissionais ----
const proName = (id) => db.prepare('SELECT name FROM professionals WHERE id = ?').get(id)?.name || '';
const proServiceIds = (pid) => db.prepare('SELECT service_id FROM professional_services WHERE professional_id = ?').all(pid).map((r) => r.service_id);
const activeProIds = () => db.prepare('SELECT id FROM professionals WHERE active = 1 ORDER BY sort, id').all().map((r) => r.id);

// A cliente precisa escolher a profissional (se só uma faz os serviços, já vale essa)
function proChoice(raw, combo) {
  const eligible = eligiblePros(combo.ids);
  if (!eligible.length) fail(409, 'Nenhuma profissional faz todos esses serviços juntos. Tente marcar em horários separados.', 'no_pro');
  if (!raw || raw === 'any') {
    if (eligible.length === 1) return eligible;
    fail(400, 'Escolha com qual profissional você quer agendar.', 'choose_pro');
  }
  const id = Number(raw);
  if (!eligible.includes(id)) fail(400, 'Essa profissional não faz todos os serviços escolhidos.');
  return [id];
}

// Quais profissionais a pessoa logada no painel pode ver
function scopePros(staff, requested) {
  if (staff.role === 'pro') return [staff.pid];
  if (!requested || requested === 'all') return null; // todas
  return [Number(requested)];
}
const inClause = (ids) => (ids ? ` AND a.professional_id IN (${ids.map(Number).join(',')})` : '');

// ---- fidelidade ----
function loyaltyOf(phone) {
  const s = getSettings();
  const every = Math.max(1, Number(s.loyalty_every) || 5);
  const today = ymd(new Date());
  // Conta só atendimentos REALIZADOS (confirmados e que já aconteceram), sem contar os que foram brinde
  const done = Number(db.prepare(`SELECT COUNT(*) n FROM appointments WHERE client_phone = ? AND status = 'confirmado'
      AND reward_used = 0 AND (date < ? OR (date = ? AND end_time <= ?))`).get(phone, today, today, nowHM()).n);
  const used = Number(db.prepare(`SELECT COUNT(*) n FROM appointments WHERE client_phone = ? AND reward_used = 1
      AND status != 'cancelado'`).get(phone).n);
  const earned = Math.floor(done / every);
  return { enabled: s.loyalty_enabled === '1', every, done, progress: done % every, earned, used, available: Math.max(0, earned - used) };
}
// O brinde vale para o serviço mais caro (entre os escolhidos) que a Lihn marcou como "vale como brinde"
const rewardPick = (combo) => combo.services.filter((s) => s.reward_ok).sort((a, b) => (b.price ?? 0) - (a.price ?? 0))[0] || null;

// ================= ÁREA PÚBLICA (clientes) =================
route('GET', '/api/public/info', () => {
  const s = getSettings();
  const pros = db.prepare('SELECT id, name, color FROM professionals WHERE active = 1 ORDER BY sort, id').all()
    .map((p) => ({ ...p, services: proServiceIds(p.id) }));
  return {
    studio_name: s.studio_name,
    welcome_text: s.welcome_text,
    whatsapp: s.whatsapp,
    address: s.address,
    instagram: s.instagram,
    payment_info: s.payment_info,
    color: s.color,
    max_days_ahead: Number(s.max_days_ahead),
    require_approval: s.require_approval === '1',
    loyalty: { enabled: s.loyalty_enabled === '1', every: Number(s.loyalty_every) || 5 },
    professionals: pros,
    services: db.prepare('SELECT id, category, name, description, duration, price, reward_ok FROM services WHERE active = 1 ORDER BY sort, id').all(),
  };
});

route('GET', '/api/public/days', ({ query }) => {
  const combo = getCombo(comboParam(query), true);
  const pids = proChoice(query.get('pro'), combo);
  const month = query.get('month') || '';
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, 'Mês inválido.');
  return { days: daysWithSlots(month, combo.duration, pids) };
});

route('GET', '/api/public/slots', ({ query }) => {
  const combo = getCombo(comboParam(query), true);
  const pids = proChoice(query.get('pro'), combo);
  const date = query.get('date');
  if (!isDate(date)) fail(400, 'Data inválida.');
  return { slots: [...slotsByTime(date, combo.duration, pids).keys()] };
});

route('POST', '/api/public/book', async ({ req, res }) => {
  rateLimit(`book:${clientIp(req)}`, 8, 3600e3);
  const b = await readBody(req);
  const combo = getCombo(b.service_ids ?? b.service_id, true);
  const pids = proChoice(b.professional_id, combo);
  if (!isDate(b.date) || !isTime(b.time)) fail(400, 'Escolha um dia e um horário.');

  const customer = customerOf(req);
  const name = customer ? customer.name : str(b.name, 80);
  const phone = customer ? customer.phone : normPhone(b.phone);
  if (name.length < 2) fail(400, 'Digite seu nome.');
  if (phone.length < 10 || phone.length > 11) fail(400, 'Digite um WhatsApp válido, com DDD.');
  const pin = customer ? '' : String(b.pin ?? '').trim();
  if (pin && !/^\d{4}$/.test(pin)) fail(400, 'A senha precisa ter exatamente 4 números.');

  // Confere de novo na hora de gravar e escolhe a profissional livre
  const pid = pids.find((p) => availableSlots(b.date, combo.duration, { pid: p }).includes(b.time));
  if (!pid) fail(409, 'Esse horário acabou de ser ocupado. Escolha outro, por favor.', 'taken');

  // Procedimento grátis da fidelidade
  let price = combo.price;
  let rewardService = null;
  if (b.use_reward) {
    if (!customer) fail(401, 'Entre na sua conta para usar o procedimento grátis.');
    const lo = loyaltyOf(phone);
    if (!lo.enabled || lo.available < 1) fail(400, 'Você ainda não tem procedimento grátis disponível.');
    const svc = rewardPick(combo);
    if (!svc) fail(400, 'Nenhum dos serviços escolhidos vale como procedimento grátis.');
    price = Math.max(0, (price ?? 0) - (svc.price ?? 0));
    rewardService = svc.name;
  }

  // Cria a conta da cliente, se ela pediu (senha de 4 números)
  let accountCreated = false;
  let accountExists = false;
  if (pin) {
    const existing = db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
    if (existing && existing.pin) accountExists = true;
    else {
      let cid = existing?.id;
      if (existing) db.prepare('UPDATE customers SET name = ?, pin = ? WHERE id = ?').run(name, hashSecret(pin), cid);
      else cid = Number(db.prepare('INSERT INTO customers(phone, name, pin) VALUES (?, ?, ?)').run(phone, name, hashSecret(pin)).lastInsertRowid);
      setCookie(req, res, 'cliente', createCustomerSession(cid), CUSTOMER_SESSION_DAYS * 86400);
      accountCreated = true;
    }
  }

  const status = getSettings().require_approval === '1' ? 'pendente' : 'confirmado';
  const end = toHHMM(toMin(b.time) + combo.duration);
  const r = db.prepare(`INSERT INTO appointments
      (service_id, service_ids, service_name, duration, price, client_name, client_phone, date, start_time, end_time,
       status, notes, origin, professional_id, reward_used, reward_service)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cliente', ?, ?, ?)`)
    .run(combo.ids[0], combo.ids.join(','), combo.name, combo.duration, price, name, phone, b.date, b.time, end,
      status, str(b.notes, 500), pid, rewardService ? 1 : 0, rewardService);
  return {
    id: Number(r.lastInsertRowid), status, date: b.date, time: b.time, end, service: combo.name, price, full_price: combo.price,
    duration: combo.duration, professional_id: pid, professional: proName(pid), reward_service: rewardService,
    account_created: accountCreated, account_exists: accountExists,
  };
});

// ================= CONTA DA CLIENTE =================
const failedPins = new Map(); // telefone -> { n, until }
function checkPinLock(phone) {
  const f = failedPins.get(phone);
  if (f && f.until > Date.now()) fail(429, 'Muitas tentativas com senha errada. Aguarde 15 minutos ou fale com o ateliê pelo WhatsApp.');
}
function pinFailed(phone) {
  const f = failedPins.get(phone) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; }
  failedPins.set(phone, f);
}

route('POST', '/api/cliente/cadastro', async ({ req, res }) => {
  rateLimit(`cad:${clientIp(req)}`, 10, 3600e3);
  const b = await readBody(req);
  const name = str(b.name, 80);
  const phone = normPhone(b.phone);
  const pin = String(b.pin ?? '').trim();
  if (name.length < 2) fail(400, 'Digite seu nome.');
  if (phone.length < 10 || phone.length > 11) fail(400, 'Digite um WhatsApp válido, com DDD.');
  if (!/^\d{4}$/.test(pin)) fail(400, 'A senha precisa ter exatamente 4 números.');
  const existing = db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
  if (existing && existing.pin) fail(409, 'Esse WhatsApp já tem conta. Entre com a sua senha.', 'exists');
  let cid = existing?.id;
  if (existing) db.prepare('UPDATE customers SET name = ?, pin = ? WHERE id = ?').run(name, hashSecret(pin), cid);
  else cid = Number(db.prepare('INSERT INTO customers(phone, name, pin) VALUES (?, ?, ?)').run(phone, name, hashSecret(pin)).lastInsertRowid);
  setCookie(req, res, 'cliente', createCustomerSession(cid), CUSTOMER_SESSION_DAYS * 86400);
  return { ok: true };
});

route('POST', '/api/cliente/entrar', async ({ req, res }) => {
  rateLimit(`clogin:${clientIp(req)}`, 15, 15 * 60e3);
  const b = await readBody(req);
  const phone = normPhone(b.phone);
  checkPinLock(phone);
  const c = db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
  if (!c || !c.pin) fail(404, 'Não encontramos conta com esse WhatsApp. Crie sua conta.', 'no_account');
  if (!checkSecret(String(b.pin ?? ''), c.pin)) { pinFailed(phone); fail(401, 'Senha incorreta.'); }
  failedPins.delete(phone);
  setCookie(req, res, 'cliente', createCustomerSession(c.id), CUSTOMER_SESSION_DAYS * 86400);
  return { ok: true };
});

route('POST', '/api/cliente/sair', ({ req, res }) => {
  const token = parseCookies(req).cliente;
  if (token) db.prepare('DELETE FROM customer_sessions WHERE token = ?').run(token);
  setCookie(req, res, 'cliente', '', 0);
  return { ok: true };
});

route('GET', '/api/cliente/eu', ({ req }) => {
  const c = customerOf(req);
  if (!c) return { logged: false };
  const today = ymd(new Date());
  const list = db.prepare(`SELECT a.id, a.date, a.start_time, a.end_time, a.service_name, a.price, a.status, a.reward_service,
      p.name professional FROM appointments a LEFT JOIN professionals p ON p.id = a.professional_id
      WHERE a.client_phone = ? ORDER BY a.date DESC, a.start_time DESC LIMIT 60`).all(c.phone);
  const upcoming = list.filter((a) => a.date >= today && ['pendente', 'confirmado'].includes(a.status)).reverse();
  const history = list.filter((a) => !upcoming.includes(a)).slice(0, 20);
  return { logged: true, name: c.name, phone: c.phone, loyalty: loyaltyOf(c.phone), upcoming, history };
});

// ================= LOGIN DO PAINEL =================
route('GET', '/api/staff', () => ({
  staff: db.prepare('SELECT id, name FROM professionals WHERE active = 1 AND (id = 1 OR password IS NOT NULL) ORDER BY sort, id').all(),
}));

route('POST', '/api/login', async ({ req, res }) => {
  rateLimit(`login:${clientIp(req)}`, 10, 15 * 60e3);
  const b = await readBody(req);
  const pid = Number(b.professional_id) || 1;
  const pw = String(b.password || '');
  let role;
  if (pid === 1) {
    if (!verifyPassword(pw)) fail(401, 'Senha incorreta.');
    role = 'owner';
  } else {
    const pro = db.prepare('SELECT * FROM professionals WHERE id = ? AND active = 1').get(pid);
    if (!pro || !checkSecret(pw, pro.password)) fail(401, 'Senha incorreta.');
    role = 'pro';
  }
  setCookie(req, res, 'sessao', createStaffSession(role, pid), SESSION_DAYS * 86400);
  return { ok: true };
});
route('POST', '/api/logout', ({ req, res }) => {
  const token = parseCookies(req).sessao;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  setCookie(req, res, 'sessao', '', 0);
  return { ok: true };
});
route('GET', '/api/me', ({ req }) => {
  const s = staffOf(req);
  return s ? { admin: true, role: s.role, professional_id: s.pid, name: proName(s.pid) } : { admin: false };
});

// ================= PAINEL: AGENDA =================
const APPT_SELECT = `SELECT a.*, p.name professional, p.color professional_color
  FROM appointments a LEFT JOIN professionals p ON p.id = a.professional_id`;

route('GET', '/api/admin/day', ({ query, staff }) => {
  const date = query.get('date');
  if (!isDate(date)) fail(400, 'Data inválida.');
  const ids = scopePros(staff, query.get('pro'));
  const pros = db.prepare('SELECT id, name, color FROM professionals WHERE active = 1 ORDER BY sort, id').all()
    .filter((p) => !ids || ids.includes(p.id));
  return {
    appointments: db.prepare(`${APPT_SELECT} WHERE a.date = ?${inClause(ids)} ORDER BY a.start_time`).all(date),
    open: pros.map((p) => ({ professional_id: p.id, name: p.name, color: p.color, intervals: openIntervals(date, p.id).map(([s, e]) => [toHHMM(s), toHHMM(e)]) })),
  };
}, staffOnly);

// Resumo do mês para o calendário do painel: quantas clientes em cada dia.
route('GET', '/api/admin/month', ({ query, staff }) => {
  const month = query.get('month') || '';
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, 'Mês inválido.');
  const ids = scopePros(staff, query.get('pro'));
  const counts = {};
  for (const r of db.prepare(`SELECT a.date, COUNT(*) total, SUM(a.status = 'pendente') pending FROM appointments a
      WHERE a.date LIKE ? AND a.status NOT IN ('cancelado', 'faltou')${inClause(ids)} GROUP BY a.date`).all(`${month}-%`)) {
    counts[r.date] = { total: Number(r.total), pending: Number(r.pending) };
  }
  const proIds = ids || activeProIds();
  const [y, m] = month.split('-').map(Number);
  const days = {};
  for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    days[date] = { ...(counts[date] || { total: 0, pending: 0 }), open: proIds.some((pid) => openIntervals(date, pid).length > 0) };
  }
  return { days };
}, staffOnly);

route('GET', '/api/admin/pending', ({ query, staff }) => ({
  appointments: db.prepare(`${APPT_SELECT} WHERE a.status = 'pendente' AND a.date >= ?${inClause(scopePros(staff, query.get('pro')))}
      ORDER BY a.date, a.start_time`).all(ymd(new Date())),
}), staffOnly);

route('GET', '/api/admin/slots', ({ query, staff }) => {
  const combo = getCombo(comboParam(query), false);
  const date = query.get('date');
  if (!isDate(date)) fail(400, 'Data inválida.');
  const pid = staff.role === 'pro' ? staff.pid : Number(query.get('pro')) || 1;
  const duration = Number(query.get('duration')) || combo.duration;
  return { slots: availableSlots(date, duration, { pid, admin: true, excludeId: Number(query.get('exclude')) || null }) };
}, staffOnly);

function appointmentInput(b, staff, existingId = null) {
  const combo = getCombo(b.service_ids ?? b.service_id, false);
  const pid = staff.role === 'pro' ? staff.pid : Number(b.professional_id) || 1;
  if (!db.prepare('SELECT 1 FROM professionals WHERE id = ?').get(pid)) fail(400, 'Profissional não encontrada.');
  if (!isDate(b.date) || !isTime(b.time)) fail(400, 'Informe o dia e o horário.');
  const name = str(b.name, 80);
  if (!name) fail(400, 'Informe o nome da cliente.');
  const duration = Math.round(Number(b.duration)) || combo.duration;
  if (duration < 5 || duration > 720) fail(400, 'Duração inválida.');
  const start = toMin(b.time);
  if (start + duration > 24 * 60) fail(400, 'Esse horário passa da meia-noite.');
  const status = STATUSES.includes(b.status) ? b.status : 'confirmado';
  if (!['cancelado', 'faltou'].includes(status) && !b.force && overlapsAppointment(b.date, start, start + duration, existingId, pid)) {
    fail(409, `Já existe outra cliente marcada com ${proName(pid)} nesse horário.`, 'conflict');
  }
  const price = b.price === '' || b.price == null ? combo.price : Number(String(b.price).replace(',', '.'));
  return [combo.ids[0], combo.ids.join(','), combo.name, duration, Number.isFinite(price) ? price : null, name, normPhone(b.phone),
    b.date, b.time, toHHMM(start + duration), status, str(b.notes, 500), pid];
}
function ownAppointment(id, staff) {
  const a = db.prepare('SELECT * FROM appointments WHERE id = ?').get(Number(id));
  if (!a) fail(404, 'Agendamento não encontrado.');
  if (staff.role === 'pro' && a.professional_id !== staff.pid) fail(403, 'Esse agendamento é de outra profissional.');
  return a;
}

route('POST', '/api/admin/appointments', async ({ req, staff }) => {
  const v = appointmentInput(await readBody(req), staff);
  const r = db.prepare(`INSERT INTO appointments
      (service_id, service_ids, service_name, duration, price, client_name, client_phone, date, start_time, end_time, status, notes,
       professional_id, origin)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manicure')`).run(...v);
  return { id: Number(r.lastInsertRowid) };
}, staffOnly);

route('PUT', '/api/admin/appointments/:id', async ({ req, params, staff }) => {
  const a = ownAppointment(params.id, staff);
  const v = appointmentInput(await readBody(req), staff, a.id);
  db.prepare(`UPDATE appointments SET service_id=?, service_ids=?, service_name=?, duration=?, price=?, client_name=?, client_phone=?,
      date=?, start_time=?, end_time=?, status=?, notes=?, professional_id=? WHERE id=?`).run(...v, a.id);
  return { ok: true };
}, staffOnly);

route('PUT', '/api/admin/appointments/:id/status', async ({ req, params, staff }) => {
  const a = ownAppointment(params.id, staff);
  const { status } = await readBody(req);
  if (!STATUSES.includes(status)) fail(400, 'Situação inválida.');
  db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, a.id);
  return { ok: true };
}, staffOnly);

route('DELETE', '/api/admin/appointments/:id', ({ params, staff }) => {
  const a = ownAppointment(params.id, staff);
  db.prepare('DELETE FROM appointments WHERE id = ?').run(a.id);
  return { ok: true };
}, staffOnly);

// ================= PAINEL: SERVIÇOS =================
function serviceInput(b) {
  const name = str(b.name, 80);
  if (!name) fail(400, 'Dê um nome ao serviço.');
  const duration = Math.round(Number(b.duration));
  if (!(duration >= 5 && duration <= 720)) fail(400, `Duração inválida em "${name}".`);
  const price = b.price === '' || b.price == null ? null : Number(String(b.price).replace(',', '.'));
  if (price !== null && !(price >= 0)) fail(400, `Preço inválido em "${name}".`);
  return [name, str(b.category, 40), str(b.description, 300), duration, price, b.active === false ? 0 : 1,
    Math.round(Number(b.sort)) || 0, b.reward_ok ? 1 : 0];
}
route('GET', '/api/admin/services', () => ({
  services: db.prepare('SELECT * FROM services ORDER BY sort, id').all(),
}), staffOnly);
route('POST', '/api/admin/services', async ({ req }) => {
  const r = db.prepare('INSERT INTO services(name, category, description, duration, price, active, sort, reward_ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...serviceInput(await readBody(req)));
  const id = Number(r.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO professional_services(professional_id, service_id) VALUES (1, ?)').run(id);
  return { id };
}, ownerOnly);
route('PUT', '/api/admin/services/:id', async ({ req, params }) => {
  db.prepare('UPDATE services SET name=?, category=?, description=?, duration=?, price=?, active=?, sort=?, reward_ok=? WHERE id=?')
    .run(...serviceInput(await readBody(req)), Number(params.id));
  return { ok: true };
}, ownerOnly);
route('DELETE', '/api/admin/services/:id', ({ params }) => {
  db.prepare('DELETE FROM services WHERE id = ?').run(Number(params.id));
  db.prepare('DELETE FROM professional_services WHERE service_id = ?').run(Number(params.id));
  return { ok: true };
}, ownerOnly);

// ================= PAINEL: EQUIPE =================
route('GET', '/api/admin/pros', () => ({
  pros: db.prepare('SELECT id, name, color, active, sort, password IS NOT NULL has_login FROM professionals ORDER BY sort, id').all()
    .map((p) => ({
      ...p,
      has_login: p.id === 1 ? true : !!p.has_login,
      services: proServiceIds(p.id),
      future: Number(db.prepare("SELECT COUNT(*) n FROM appointments WHERE professional_id = ? AND date >= ? AND status IN ('pendente','confirmado')")
        .get(p.id, ymd(new Date())).n),
    })),
}), staffOnly);

function saveProServices(pid, services) {
  if (!Array.isArray(services)) return;
  db.prepare('DELETE FROM professional_services WHERE professional_id = ?').run(pid);
  const ins = db.prepare('INSERT OR IGNORE INTO professional_services(professional_id, service_id) VALUES (?, ?)');
  for (const sid of services.map(Number).filter((n) => n > 0)) ins.run(pid, sid);
}
function proPasswordInput(v) {
  const pw = String(v ?? '');
  if (pw && pw.length < 6) fail(400, 'A senha da profissional precisa ter pelo menos 6 caracteres.');
  return pw;
}

route('POST', '/api/admin/pros', async ({ req }) => {
  const b = await readBody(req);
  const name = str(b.name, 60);
  if (!name) fail(400, 'Informe o nome da profissional.');
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#b98a5e';
  const pw = proPasswordInput(b.password);
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 n FROM professionals').get().n);
  const id = Number(db.prepare('INSERT INTO professionals(name, color, active, password, sort) VALUES (?, ?, 1, ?, ?)')
    .run(name, color, pw ? hashSecret(pw) : null, sort).lastInsertRowid);
  saveProServices(id, b.services);
  return { id };
}, ownerOnly);

route('PUT', '/api/admin/pros/:id', async ({ req, params }) => {
  const id = Number(params.id);
  const pro = db.prepare('SELECT * FROM professionals WHERE id = ?').get(id);
  if (!pro) fail(404, 'Profissional não encontrada.');
  const b = await readBody(req);
  const name = str(b.name, 60);
  if (!name) fail(400, 'Informe o nome da profissional.');
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : pro.color;
  const active = id === 1 ? 1 : (b.active === false ? 0 : 1);
  db.prepare('UPDATE professionals SET name = ?, color = ?, active = ? WHERE id = ?').run(name, color, active, id);
  if (id !== 1) {
    const pw = proPasswordInput(b.password);
    if (pw) db.prepare('UPDATE professionals SET password = ? WHERE id = ?').run(hashSecret(pw), id);
    if (b.remove_login) db.prepare('UPDATE professionals SET password = NULL WHERE id = ?').run(id);
    if (pw || b.remove_login || !active) db.prepare("DELETE FROM sessions WHERE role = 'pro' AND professional_id = ?").run(id);
  }
  saveProServices(id, b.services);
  return { ok: true };
}, ownerOnly);

route('DELETE', '/api/admin/pros/:id', ({ params }) => {
  const id = Number(params.id);
  if (id === 1) fail(400, 'A dona do ateliê não pode ser excluída.');
  if (db.prepare('SELECT 1 FROM appointments WHERE professional_id = ? LIMIT 1').get(id)) {
    fail(400, 'Ela já tem agendamentos no histórico. Em vez de excluir, desmarque "Atendendo" para desativá-la.');
  }
  for (const sql of ['DELETE FROM professional_services WHERE professional_id = ?', 'DELETE FROM work_hours WHERE professional_id = ?',
    'DELETE FROM extra_hours WHERE professional_id = ?', 'DELETE FROM blocks WHERE professional_id = ?',
    "DELETE FROM sessions WHERE role = 'pro' AND professional_id = ?", 'DELETE FROM professionals WHERE id = ?']) {
    db.prepare(sql).run(id);
  }
  return { ok: true };
}, ownerOnly);

// ================= PAINEL: HORÁRIOS (por profissional) =================
route('GET', '/api/admin/hours', ({ query }) => ({
  hours: db.prepare('SELECT weekday, start_time, end_time FROM work_hours WHERE professional_id = ? ORDER BY weekday, start_time')
    .all(Number(query.get('pro')) || 1),
}), ownerOnly);
route('PUT', '/api/admin/hours', async ({ req }) => {
  const b = await readBody(req);
  const pid = Number(b.professional_id) || 1;
  if (!db.prepare('SELECT 1 FROM professionals WHERE id = ?').get(pid)) fail(400, 'Profissional não encontrada.');
  if (!Array.isArray(b.hours)) fail(400, 'Dados inválidos.');
  const rows = b.hours.map((h) => {
    const wd = Number(h.weekday);
    if (!(wd >= 0 && wd <= 6) || !isTime(h.start) || !isTime(h.end) || toMin(h.end) <= toMin(h.start)) {
      fail(400, 'Confira os horários: o fim precisa ser depois do início.');
    }
    return [wd, h.start, h.end, pid];
  });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM work_hours WHERE professional_id = ?').run(pid);
    const ins = db.prepare('INSERT INTO work_hours(weekday, start_time, end_time, professional_id) VALUES (?, ?, ?, ?)');
    for (const r of rows) ins.run(...r);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { ok: true };
}, ownerOnly);

// ================= PAINEL: FOLGAS E DIAS EXTRAS =================
route('GET', '/api/admin/blocks', () => ({
  blocks: db.prepare(`SELECT b.*, p.name professional FROM blocks b LEFT JOIN professionals p ON p.id = b.professional_id
      WHERE b.date_to >= ? ORDER BY b.date_from, b.start_time`).all(ymd(new Date())),
  extras: db.prepare(`SELECT x.*, p.name professional FROM extra_hours x LEFT JOIN professionals p ON p.id = x.professional_id
      WHERE x.date >= ? ORDER BY x.date, x.start_time`).all(ymd(new Date())),
}), ownerOnly);
route('POST', '/api/admin/blocks', async ({ req }) => {
  const b = await readBody(req);
  const from = b.date_from;
  const to = b.date_to || b.date_from;
  if (!isDate(from) || !isDate(to) || to < from) fail(400, 'Confira as datas.');
  let start = null, end = null;
  if (!b.whole_day) {
    if (!isTime(b.start) || !isTime(b.end) || toMin(b.end) <= toMin(b.start)) fail(400, 'Confira os horários do bloqueio.');
    start = b.start; end = b.end;
  }
  const pid = b.professional_id ? Number(b.professional_id) : null; // vazio = todas
  db.prepare('INSERT INTO blocks(date_from, date_to, start_time, end_time, reason, professional_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(from, to, start, end, str(b.reason, 120), pid);
  return { ok: true };
}, ownerOnly);
route('DELETE', '/api/admin/blocks/:id', ({ params }) => {
  db.prepare('DELETE FROM blocks WHERE id = ?').run(Number(params.id));
  return { ok: true };
}, ownerOnly);
route('POST', '/api/admin/extras', async ({ req }) => {
  const b = await readBody(req);
  if (!isDate(b.date)) fail(400, 'Escolha a data.');
  if (!isTime(b.start) || !isTime(b.end) || toMin(b.end) <= toMin(b.start)) fail(400, 'Confira os horários.');
  db.prepare('INSERT INTO extra_hours(date, start_time, end_time, note, professional_id) VALUES (?, ?, ?, ?, ?)')
    .run(b.date, b.start, b.end, str(b.note, 120), Number(b.professional_id) || 1);
  return { ok: true };
}, ownerOnly);
route('DELETE', '/api/admin/extras/:id', ({ params }) => {
  db.prepare('DELETE FROM extra_hours WHERE id = ?').run(Number(params.id));
  return { ok: true };
}, ownerOnly);

// ================= PAINEL: CLIENTES E FIDELIDADE =================
route('GET', '/api/admin/customers', ({ query }) => {
  const q = str(query.get('q'), 60).toLowerCase();
  const qDigits = digits(q);
  const byPhone = new Map();
  for (const r of db.prepare(`SELECT client_phone phone, client_name name, MAX(date) last, COUNT(*) total FROM appointments
      WHERE client_phone != '' GROUP BY client_phone`).all()) byPhone.set(r.phone, { ...r, account: false });
  for (const c of db.prepare('SELECT phone, name, pin IS NOT NULL has_pin FROM customers').all()) {
    const cur = byPhone.get(c.phone) || { phone: c.phone, name: c.name, last: null, total: 0 };
    byPhone.set(c.phone, { ...cur, name: c.name, account: true, has_pin: !!c.has_pin });
  }
  const list = [...byPhone.values()]
    .filter((c) => !q || c.name.toLowerCase().includes(q) || (qDigits && c.phone.includes(qDigits)))
    .sort((a, b) => String(b.last || '').localeCompare(String(a.last || '')))
    .slice(0, 200)
    .map((c) => ({ ...c, loyalty: loyaltyOf(c.phone) }));
  return { customers: list };
}, ownerOnly);

route('POST', '/api/admin/customers/reset-pin', async ({ req }) => {
  const phone = normPhone((await readBody(req)).phone);
  const c = db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
  if (!c) fail(404, 'Essa cliente ainda não tem conta.');
  db.prepare('UPDATE customers SET pin = NULL WHERE id = ?').run(c.id);
  db.prepare('DELETE FROM customer_sessions WHERE customer_id = ?').run(c.id);
  return { ok: true };
}, ownerOnly);

// ================= PAINEL: AJUSTES =================
const SETTING_RULES = {
  studio_name: (v) => str(v, 80) || fail(400, 'Informe o nome do ateliê.'),
  welcome_text: (v) => str(v, 400),
  whatsapp: (v) => digits(v).slice(0, 13),
  address: (v) => str(v, 200),
  instagram: (v) => str(v, 60).replace(/^@/, ''),
  payment_info: (v) => str(v, 120),
  color: (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : fail(400, 'Cor inválida.')),
  slot_step: (v) => ([10, 15, 20, 30, 45, 60].includes(Number(v)) ? Number(v) : fail(400, 'Intervalo inválido.')),
  min_advance_hours: (v) => { const n = Number(v); return n >= 0 && n <= 168 ? n : fail(400, 'Antecedência inválida.'); },
  max_days_ahead: (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 365 ? n : fail(400, 'Prazo inválido.'); },
  require_approval: (v) => (v === true || v === '1' ? '1' : '0'),
  loyalty_enabled: (v) => (v === true || v === '1' ? '1' : '0'),
  loyalty_every: (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 50 ? n : fail(400, 'Número de atendimentos inválido.'); },
};
route('GET', '/api/admin/settings', () => ({ settings: getSettings() }), staffOnly);
route('PUT', '/api/admin/settings', async ({ req }) => {
  const b = await readBody(req);
  const clean = {};
  for (const [k, rule] of Object.entries(SETTING_RULES)) if (k in b) clean[k] = rule(b[k]);
  for (const [k, v] of Object.entries(clean)) setSetting(k, v);
  return { settings: getSettings() };
}, ownerOnly);
route('POST', '/api/admin/password', async ({ req, staff }) => {
  const b = await readBody(req);
  if (String(b.next || '').length < 6) fail(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
  if (staff.role === 'owner') {
    if (!verifyPassword(String(b.current || ''))) fail(400, 'A senha atual está errada.');
    setPassword(String(b.next));
  } else {
    const pro = db.prepare('SELECT password FROM professionals WHERE id = ?').get(staff.pid);
    if (!checkSecret(String(b.current || ''), pro?.password)) fail(400, 'A senha atual está errada.');
    db.prepare('UPDATE professionals SET password = ? WHERE id = ?').run(hashSecret(String(b.next)), staff.pid);
  }
  return { ok: true };
}, staffOnly);

// ================= PAINEL: CÓPIAS DE SEGURANÇA E PLANILHA =================
route('GET', '/api/admin/backups', () => {
  const list = listBackups();
  const last = list[list.length - 1];
  return { count: list.length, last: last ? last.file : null };
}, ownerOnly);

route('GET', '/api/admin/backup/download', ({ res }) => {
  const file = backupNow('download');
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="agenda-atelie_${ymd(new Date())}.db"`,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
}, ownerOnly);

route('GET', '/api/admin/export/agendamentos.csv', ({ res }) => {
  const rows = db.prepare(`${APPT_SELECT} ORDER BY a.date, a.start_time`).all();
  const LABEL = { confirmado: 'Confirmado', pendente: 'Aguardando', cancelado: 'Cancelado', faltou: 'Não veio' };
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Data', 'Início', 'Fim', 'Profissional', 'Cliente', 'WhatsApp', 'Serviços', 'Valor', 'Brinde fidelidade', 'Situação', 'Observações', 'Marcado por', 'Criado em']
      .map(cell).join(';'),
    ...rows.map((a) => [
      a.date.split('-').reverse().join('/'), a.start_time, a.end_time, a.professional, a.client_name, a.client_phone, a.service_name,
      a.price == null ? '' : String(a.price).replace('.', ','), a.reward_service || '', LABEL[a.status] || a.status, a.notes, a.origin, a.created_at,
    ].map(cell).join(';')),
  ];
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="agendamentos_${ymd(new Date())}.csv"`,
    'Cache-Control': 'no-store',
  });
  res.end(`﻿${lines.join('\r\n')}`);
}, ownerOnly);

// ================= arquivos das páginas =================
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
function serveStatic(pathname, res) {
  let p = pathname;
  if (p === '/') p = '/index.html';
  else if (p === '/admin' || p === '/admin/') p = '/admin.html';
  const file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(p)));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(404); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Página não encontrada');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// ================= servidor =================
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  const url = new URL(req.url, 'http://localhost');

  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(url.pathname, res);
  }

  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) return sendJson(res, 404, { error: 'Não encontrado.' });
  try {
    // Proteção extra: toda alteração precisa vir do próprio site (JSON)
    if (req.method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) fail(415, 'Requisição inválida.');
    let staff = null;
    if (r.staff) {
      staff = staffOf(req);
      if (!staff) fail(401, 'Sua sessão expirou. Entre de novo.');
      if (r.owner && staff.role !== 'owner') fail(403, 'Só a dona do ateliê pode fazer isso.');
    }
    const params = url.pathname.match(r.re).groups || {};
    const out = await r.handler({ req, res, query: url.searchParams, params, staff });
    if (!res.headersSent) sendJson(res, 200, out);
  } catch (e) {
    if (res.headersSent) { console.error(e); return res.end(); }
    if (e instanceof HttpError) sendJson(res, e.status, { error: e.message, code: e.code });
    else { console.error(e); sendJson(res, 500, { error: 'Erro inesperado no servidor.' }); }
  }
});

// Cópia de segurança automática: ao iniciar e uma vez por dia.
function safeDailyBackup() {
  try { dailyBackupIfNeeded(); } catch (e) { console.error('Falha na cópia de segurança diária:', e); }
}
safeDailyBackup();
setInterval(safeDailyBackup, 3600e3).unref();

server.listen(PORT, () => console.log(`Agenda rodando em http://localhost:${PORT}  (painel: /admin)`));

// Desligamento organizado (ao atualizar/reiniciar): termina o que está gravando e fecha o banco.
function shutdown(signal) {
  console.log(`Recebido ${signal}, encerrando com segurança…`);
  server.close(() => {
    try { db.close(); } catch { /* já fechado */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
