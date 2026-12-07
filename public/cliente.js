const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const pad = (n) => String(n).padStart(2, '0');
const fmtPrice = (p) => (p == null ? '' : Number(p).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtDur = (m) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? pad(r) : ''}` : `${r} min`; };
const fmtDate = (d) => { const x = new Date(`${d}T12:00:00`); return `${DIAS[x.getDay()]}, ${x.getDate()} de ${MESES[x.getMonth()]}`; };
const fmtShort = (d) => { const x = new Date(`${d}T12:00:00`); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}/${x.getFullYear()}`; };
const waLink = (num, text) => { let d = String(num).replace(/\D/g, ''); if (d.length <= 11) d = `55${d}`; return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; };
const fmtPhone = (v) => {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const BOW = `<svg class="bow-icon" viewBox="0 0 24 16" aria-hidden="true"><path fill="currentColor" d="M12 6.2C10.3 3.3 6.9.6 3.6 1.4 1.2 2 .4 5.2 1.4 7.7c1 2.5 4 3.5 7 2.3L6.6 15.4l3.1-1.4L12 9.7l2.3 4.3 3.1 1.4-1.8-5.4c3 1.2 6 .2 7-2.3 1-2.5.2-5.7-2.2-6.3-3.3-.8-6.7 1.9-8.4 4.8z"/><circle cx="12" cy="7.2" r="2.1" fill="currentColor" opacity=".75"/></svg>`;

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Não foi possível conectar. Tente de novo.'); e.code = data.code; throw e; }
  return data;
}

// state.service = a "combinação" escolhida: { id: '1,4', ids, name, duration, price }
// state.pro = o número da profissional escolhida (null = ainda não escolheu)
// state.me = conta da cliente (quando ela entrou)
const state = { info: null, picked: new Set(), service: null, pro: null, month: null, date: null, time: null, me: { logged: false }, step: 1, backTo: 1 };

const prosFor = (ids) => state.info.professionals.filter((p) => ids.every((id) => p.services.includes(id)));
const proName = (id) => state.info.professionals.find((p) => p.id === Number(id))?.name || '';
const manyPros = () => state.info.professionals.length > 1;

// Ordem das telas, para a transição deslizar para frente ou para trás
const ORDER = { 1: 1, 2: 2, 3: 3, 4: 4, done: 5, login: 6, account: 6 };
let lastShown = null;
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function show(step) {
  if (typeof step === 'number') state.step = step;
  const dir = lastShown == null ? 'fade' : ORDER[step] >= ORDER[lastShown] ? 'fwd' : 'back';
  const first = lastShown == null;
  lastShown = step;
  document.querySelectorAll('.step').forEach((s) => {
    const on = s.id === `step-${step}`;
    s.hidden = !on;
    if (on) {
      s.classList.remove('enter-fwd', 'enter-back', 'enter-fade');
      void s.offsetWidth; // reinicia a animação
      s.classList.add(`enter-${dir}`);
    }
  });
  document.querySelectorAll('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('active', n === step);
    li.classList.toggle('done', typeof step === 'number' && n < step);
  });
  $('#steps').hidden = typeof step !== 'number';
  $('#continue-bar').hidden = step !== 1 || !state.service;
  renderSummary(step);
  // Rola até o começo do conteúdo (o cabeçalho com a logo fica acima)
  if (!first) window.scrollTo({ top: Math.max(0, $('main').offsetTop - 6), behavior: reduceMotion() ? 'auto' : 'smooth' });
}

// Chuva de glitter rosa (tela final)
function glitterBurst(box) {
  if (reduceMotion()) return;
  const colors = ['#f4a6b7', '#e98da2', '#f9d1da', '#d9a36a', '#ffffff', '#f7b8c6'];
  for (let i = 0; i < 48; i++) {
    const p = document.createElement('i');
    p.className = `glit${i % 3 === 0 ? ' star' : ''}`;
    p.style.setProperty('--x', `${Math.random() * 100}%`);
    p.style.setProperty('--dx', `${Math.round(Math.random() * 120 - 60)}px`);
    p.style.setProperty('--sz', `${(i % 3 === 0 ? 9 : 4) + Math.random() * 5}px`);
    p.style.setProperty('--c', colors[i % colors.length]);
    p.style.setProperty('--dur', `${1.6 + Math.random() * 1.4}s`);
    p.style.setProperty('--delay', `${Math.random() * 0.6}s`);
    box.append(p);
  }
  setTimeout(() => box.querySelectorAll('.glit').forEach((g) => g.remove()), 3800);
}

function renderSummary(step) {
  const chips = [];
  if (typeof step === 'number') {
    if (step > 1 && state.service) {
      chips.push(`${state.service.name} · ${fmtDur(state.service.duration)}${state.service.price != null ? ` · ${fmtPrice(state.service.price)}` : ''}`);
    }
    if (step > 2 && state.pro != null && manyPros()) chips.push(`com ${proName(state.pro)}`);
    if (step > 2 && state.date) chips.push(fmtDate(state.date));
    if (step > 3 && state.time) chips.push(`às ${state.time}`);
  }
  $('#summary').innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('');
}

// ---------- conta da cliente ----------
async function loadMe() {
  try { state.me = await api('/api/cliente/eu'); } catch { state.me = { logged: false }; }
  renderAccountBar();
}
function renderAccountBar() {
  const me = state.me;
  $('#account-bar').innerHTML = me.logged
    ? `<button class="acc-btn" data-account>${BOW}<span>Olá, ${esc(me.name.split(' ')[0])}</span></button>`
    : `<button class="acc-btn" data-login>${state.info.loyalty.enabled ? BOW : ''}<span>Entrar</span></button>`;
}

function openLogin(mode = 'entrar') {
  if (typeof state.step === 'number') state.backTo = state.step;
  setAuthMode(mode);
  const loy = state.info.loyalty;
  $('#auth-intro').innerHTML = loy.enabled
    ? `Com a sua conta você acompanha seus horários e a <b>fidelidade</b>: a cada <b>${loy.every} atendimentos</b>, você ganha <b>1 procedimento grátis</b>!`
    : 'Com a sua conta você acompanha seus horários marcados.';
  $('#forgot').innerHTML = state.info.whatsapp
    ? `Esqueceu a senha? <a href="${waLink(state.info.whatsapp, 'Olá! Esqueci a senha da minha conta de agendamento, pode zerar para mim?')}" target="_blank" rel="noopener">Fale com o ateliê no WhatsApp</a> e peça para zerar.`
    : '';
  const af = $('#auth-form');
  af.phone.value = af.phone.value || $('#form').phone.value;
  af.name.value = af.name.value || $('#form').name.value;
  af.pin.value = '';
  $('#auth-error').hidden = true;
  show('login');
}
function setAuthMode(mode) {
  state.authMode = mode;
  document.querySelectorAll('.seg [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  const signup = mode === 'cadastro';
  $('#auth-title').textContent = signup ? 'Criar minha conta' : 'Entrar na minha conta';
  $('#auth-name').hidden = !signup;
  $('#pin-label').textContent = signup ? 'Crie uma senha de 4 números' : 'Sua senha de 4 números';
  $('#auth-form').pin.autocomplete = signup ? 'new-password' : 'current-password';
  $('#auth-submit').textContent = signup ? 'Criar conta' : 'Entrar';
}
document.querySelector('.seg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode]');
  if (b) { setAuthMode(b.dataset.mode); $('#auth-error').hidden = true; }
});
$('#auth-form').phone.addEventListener('input', (e) => { e.target.value = fmtPhone(e.target.value); });
$('#auth-form').pin.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });

$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $('#auth-error');
  err.hidden = true;
  const phone = f.phone.value.replace(/\D/g, '');
  const pin = f.pin.value;
  const signup = state.authMode === 'cadastro';
  if (signup && f.name.value.trim().length < 2) { err.textContent = 'Digite seu nome.'; err.hidden = false; return; }
  if (phone.length < 10) { err.textContent = 'Digite seu WhatsApp com DDD.'; err.hidden = false; return; }
  if (!/^\d{4}$/.test(pin)) { err.textContent = 'A senha tem 4 números.'; err.hidden = false; return; }
  const btn = $('#auth-submit');
  btn.disabled = true;
  try {
    await api(signup ? '/api/cliente/cadastro' : '/api/cliente/entrar', {
      method: 'POST', body: JSON.stringify({ name: f.name.value.trim(), phone, pin }),
    });
    f.pin.value = '';
    await loadMe();
    afterLogin();
  } catch (ex) {
    if (ex.code === 'no_account') setAuthMode('cadastro');
    if (ex.code === 'exists') setAuthMode('entrar');
    err.textContent = ex.message; err.hidden = false;
  } finally { btn.disabled = false; }
});
// Depois de entrar: se ela estava no meio de um agendamento, volta para onde estava
function afterLogin() {
  if (state.backTo === 4 && state.time) { prepareForm(); show(4); }
  else if (state.backTo > 1 && state.service) goBack();
  else renderAccount();
}
function goBack() {
  const step = state.backTo || 1;
  show(step);
  if (step === 2) renderCalendar();
  if (step === 3) renderTimes();
  if (step === 4) prepareForm();
}
$('#step-login').addEventListener('click', (e) => { if (e.target.closest('[data-back]')) goBack(); });

async function renderAccount() {
  if (typeof state.step === 'number') state.backTo = state.step;
  await loadMe();
  const me = state.me;
  if (!me.logged) return openLogin();
  const lo = me.loyalty;
  const STATUS = { pendente: 'Aguardando confirmação', confirmado: 'Confirmado', cancelado: 'Cancelado', faltou: 'Não compareceu' };
  const apptLine = (a) => `<div class="acc-appt ${a.status}">
      <div><b>${fmtDate(a.date)}</b> às ${a.start_time}<br>
      <span class="muted small">${esc(a.service_name)}${manyPros() && a.professional ? ` · com ${esc(a.professional)}` : ''}</span>
      ${a.reward_service ? '<br><span class="gift-tag">🎁 procedimento grátis</span>' : ''}</div>
      <span class="st ${a.status}">${STATUS[a.status] || a.status}</span>
    </div>`;
  let bows = '';
  for (let i = 0; i < lo.every; i++) bows += `<span class="lbow ${i < lo.progress ? 'on' : ''}">${BOW}</span>`;
  const faltam = lo.every - lo.progress;
  $('#account').innerHTML = `
    <h2>Olá, ${esc(me.name.split(' ')[0])}!</h2>
    ${lo.enabled ? `<div class="loyal-card">
      <p class="loyal-title">Cartão fidelidade</p>
      <div class="lbows">${bows}</div>
      <p class="loyal-txt">${lo.progress} de ${lo.every} atendimentos · ${faltam === 1 ? 'falta <b>1</b>' : `faltam <b>${faltam}</b>`} para o próximo procedimento grátis</p>
      ${lo.available ? `<div class="gift-banner">🎁 Você tem <b>${lo.available} procedimento${lo.available > 1 ? 's' : ''} grátis</b>! É só marcar na hora de agendar.</div>` : ''}
      <p class="muted small" style="margin:.5rem 0 0">Contam os atendimentos já realizados. Até hoje: ${lo.done} atendimento${lo.done === 1 ? '' : 's'}${lo.earned ? ` · ${lo.earned} grátis ganho${lo.earned > 1 ? 's' : ''}` : ''}.</p>
    </div>` : ''}
    <button class="block" data-new style="margin:1rem 0 1.5rem">Agendar um horário</button>
    <h3>Próximos horários</h3>
    <div class="card acc-list">${me.upcoming.length ? me.upcoming.map(apptLine).join('') : '<p class="muted" style="margin:0">Nenhum horário marcado.</p>'}</div>
    ${me.history.length ? `<h3 style="margin-top:1.5rem">Histórico</h3><div class="card acc-list">${me.history.map(apptLine).join('')}</div>` : ''}
    <p class="muted small" style="margin-top:1rem">Precisa remarcar ou cancelar? Fale com o ateliê pelo WhatsApp.</p>
    <div class="row" style="justify-content:space-between;margin-top:1rem">
      <button class="ghost sm" data-back-acc>← Voltar</button>
      <button class="ghost sm" data-logout>Sair da conta</button>
    </div>`;
  show('account');
}
$('#account').addEventListener('click', async (e) => {
  if (e.target.closest('[data-new]')) { resetBooking(); return; }
  if (e.target.closest('[data-back-acc]')) { goBack(); return; }
  if (e.target.closest('[data-logout]')) {
    await api('/api/cliente/sair', { method: 'POST' }).catch(() => {});
    await loadMe();
    resetBooking();
  }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-login]')) openLogin();
  else if (e.target.closest('[data-account]')) renderAccount();
});

// ---------- 1. serviços ----------
function renderServices() {
  const list = state.info.services;
  if (!list.length) { $('#services').innerHTML = '<p class="empty">Nenhum serviço disponível no momento.</p>'; return; }
  let lastCat = null;
  $('#services').innerHTML = list.map((s, i) => {
    const cat = s.category || '';
    const header = cat !== lastCat && cat ? `<span class="category">${esc(cat)}</span>` : '';
    lastCat = cat;
    const on = state.picked.has(s.id);
    return `${header}
    <button class="service ${on ? 'sel' : ''}" data-id="${s.id}" aria-pressed="${on}" style="--i:${i}">
      <span class="tick" aria-hidden="true"></span>
      <span class="info"><strong>${esc(s.name)}</strong>${s.description ? `<span class="desc">${esc(s.description)}</span>` : ''}</span>
      <span class="meta">${s.price != null ? `<b>${fmtPrice(s.price)}</b>` : ''}aprox. ${fmtDur(s.duration)}</span>
    </button>`;
  }).join('');
  updateCombo();
}

// Junta os serviços marcados (na ordem do catálogo) e soma duração e preço.
function updateCombo() {
  const list = state.info.services.filter((s) => state.picked.has(s.id));
  const prices = list.map((s) => s.price).filter((p) => p != null);
  state.service = list.length ? {
    ids: list.map((s) => s.id),
    id: list.map((s) => s.id).join(','),
    name: list.map((s) => s.name).join(' + '),
    duration: list.reduce((t, s) => t + s.duration, 0),
    price: prices.length ? prices.reduce((a, b) => a + b, 0) : null,
  } : null;

  const bar = $('#continue-bar');
  bar.hidden = !state.service;
  if (state.service) {
    const n = list.length;
    const nobody = !prosFor(state.service.ids).length;
    $('#combo-text').innerHTML = nobody
      ? '<span class="error">Nenhuma profissional faz todos esses serviços juntos. Tire algum ou marque em outro horário.</span>'
      : `<b>${n} serviço${n > 1 ? 's' : ''}</b> · aprox. ${fmtDur(state.service.duration)}${state.service.price != null ? ` · <b>${fmtPrice(state.service.price)}</b>` : ''}`;
    $('#continue').disabled = nobody;
  }
}

$('#services').addEventListener('click', (e) => {
  const b = e.target.closest('.service');
  if (!b) return;
  const id = Number(b.dataset.id);
  if (state.picked.has(id)) state.picked.delete(id); else state.picked.add(id);
  b.classList.toggle('sel', state.picked.has(id));
  b.setAttribute('aria-pressed', state.picked.has(id));
  updateCombo();
});

$('#continue').addEventListener('click', () => {
  if (!state.service) return;
  const pros = prosFor(state.service.ids);
  if (!pros.length) return;
  if (pros.length === 1) state.pro = pros[0].id;
  else if (!pros.some((p) => p.id === state.pro)) state.pro = null; // ela precisa escolher
  state.date = state.time = null;
  const now = new Date();
  state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  show(2);
  renderProPick();
  renderCalendar();
});

// ---------- 2. com quem + calendário ----------
function renderProPick() {
  const pros = prosFor(state.service.ids);
  const box = $('#pro-pick');
  box.hidden = pros.length < 2;
  if (pros.length < 2) return;
  box.innerHTML = `<h2 class="fancy"><span>Agora escolha</span>Com quem?</h2>
    <p class="muted small">Escolha a profissional para ver os dias e horários livres dela.</p>
    <div class="pro-opts">
      ${pros.map((p, i) => `<button class="pro-opt ${state.pro === p.id ? 'sel' : ''}" data-pro="${p.id}" aria-pressed="${state.pro === p.id}" style="--i:${i}">
        <b><i class="pro-dot" style="background:${esc(p.color)}"></i>${esc(p.name)}</b></button>`).join('')}
    </div>`;
}
$('#pro-pick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pro]');
  if (!b) return;
  state.pro = Number(b.dataset.pro);
  state.date = state.time = null;
  renderProPick();
  renderSummary(2);
  renderCalendar();
});

async function renderCalendar() {
  const cal = $('#calendar');
  // Sem profissional escolhida ainda: o calendário só aparece depois da escolha
  $('#day-title').hidden = state.pro == null;
  cal.hidden = state.pro == null;
  if (state.pro == null) return;
  const m = state.month;
  const monthKey = `${m.getFullYear()}-${pad(m.getMonth() + 1)}`;
  const now = new Date();
  const firstMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastDay = new Date(now); lastDay.setDate(lastDay.getDate() + state.info.max_days_ahead);
  const lastMonth = new Date(lastDay.getFullYear(), lastDay.getMonth(), 1);
  const canPrev = m > firstMonth;
  const canNext = m < lastMonth;

  const head = `<div class="cal-head">
      <button class="ghost" data-nav="-1" ${canPrev ? '' : 'disabled'} aria-label="Mês anterior">‹</button>
      <strong>${MESES[m.getMonth()]} ${m.getFullYear()}</strong>
      <button class="ghost" data-nav="1" ${canNext ? '' : 'disabled'} aria-label="Próximo mês">›</button>
    </div>`;
  cal.innerHTML = `${head}<p class="loading">Procurando dias livres…</p>`;

  const pro = state.pro;
  let days;
  try { ({ days } = await api(`/api/public/days?service=${state.service.id}&month=${monthKey}&pro=${pro}`)); }
  catch (err) { cal.innerHTML = `${head}<p class="error">${esc(err.message)}</p>`; return; }
  if (state.month !== m || state.pro !== pro) return;
  const free = new Set(days);

  const total = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  let cells = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => `<span class="dow">${d}</span>`).join('');
  cells += '<span></span>'.repeat(m.getDay());
  for (let d = 1; d <= total; d++) {
    const date = `${monthKey}-${pad(d)}`;
    const ok = free.has(date);
    cells += `<button data-date="${date}" ${ok ? '' : 'disabled'} class="${state.date === date ? 'sel' : ''}"
      aria-label="${fmtDate(date)}${ok ? '' : ' (indisponível)'}">${d}</button>`;
  }
  cal.innerHTML = `${head}<div class="cal-grid">${cells}</div>
    ${free.size ? '<p class="cal-legend"><i></i> Dias com horário livre</p>' : '<p class="muted small" style="margin-top:.75rem">Nenhum dia livre neste mês. Veja o próximo ›</p>'}`;
}
$('#calendar').addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav && !nav.disabled) {
    state.month = new Date(state.month.getFullYear(), state.month.getMonth() + Number(nav.dataset.nav), 1);
    return renderCalendar();
  }
  const day = e.target.closest('[data-date]');
  if (day && !day.disabled) {
    state.date = day.dataset.date;
    state.time = null;
    show(3);
    renderTimes();
  }
});

// ---------- 3. horários ----------
async function renderTimes() {
  const box = $('#times');
  box.innerHTML = '<p class="loading">Carregando horários…</p>';
  let slots;
  try { ({ slots } = await api(`/api/public/slots?service=${state.service.id}&date=${state.date}&pro=${state.pro}`)); }
  catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  if (!slots.length) { box.innerHTML = '<p class="empty">Esse dia acabou de lotar. Escolha outro dia, por favor.</p>'; return; }
  const groups = [['Manhã', (h) => h < 12], ['Tarde', (h) => h >= 12 && h < 18], ['Noite', (h) => h >= 18]];
  let k = 0;
  box.innerHTML = groups.map(([label, fn]) => {
    const list = slots.filter((t) => fn(Number(t.slice(0, 2))));
    return list.length ? `<div class="period"><h3>${label}</h3><div class="times">${list.map((t) => `<button data-time="${t}" style="--i:${Math.min(k++, 14)}">${t}</button>`).join('')}</div></div>` : '';
  }).join('');
}
$('#times').addEventListener('click', (e) => {
  const b = e.target.closest('[data-time]');
  if (!b) return;
  state.time = b.dataset.time;
  prepareForm();
  show(4);
  if (!state.me.logged) $('#form [name=name]').focus();
});

// ---------- 4. dados e confirmação ----------
const form = $('#form');
form.phone.addEventListener('input', () => { form.phone.value = fmtPhone(form.phone.value); });
form.pin.addEventListener('input', () => { form.pin.value = form.pin.value.replace(/\D/g, '').slice(0, 4); });
form.make_account.addEventListener('change', () => { $('#pin-field').hidden = !form.make_account.checked; if (form.make_account.checked) form.pin.focus(); });
try {
  const saved = JSON.parse(localStorage.getItem('cliente') || 'null');
  if (saved) { form.name.value = saved.name || ''; form.phone.value = saved.phone || ''; }
} catch { /* sem memória local, tudo bem */ }

// O serviço que sai de graça: o mais caro entre os escolhidos que vale como brinde
function rewardCandidate() {
  const list = state.info.services.filter((s) => state.service.ids.includes(s.id) && s.reward_ok);
  return list.sort((a, b) => (b.price ?? 0) - (a.price ?? 0))[0] || null;
}

function prepareForm() {
  const me = state.me;
  const loy = state.info.loyalty;
  $('#logged-as').hidden = !me.logged;
  $('#guest-fields').hidden = me.logged;
  if (me.logged) {
    $('#logged-as').innerHTML = `Agendando como <b>${esc(me.name)}</b> · ${fmtPhone(me.phone)}
      <button type="button" class="link" data-switch>Não é você?</button>`;
  }
  // Procedimento grátis
  const cand = me.logged && loy.enabled && me.loyalty?.available > 0 ? rewardCandidate() : null;
  const rb = $('#reward-box');
  rb.hidden = !(me.logged && loy.enabled && me.loyalty?.available > 0);
  if (!rb.hidden) {
    rb.innerHTML = cand
      ? `<label class="check"><input type="checkbox" name="use_reward"> <span>🎁 Usar meu procedimento grátis: <b>${esc(cand.name)}</b>
          ${cand.price != null ? `<small class="muted">(desconta ${fmtPrice(cand.price)})</small>` : ''}</span></label>`
      : '<p class="small" style="margin:0">🎁 Você tem procedimento grátis! Ele vale para: '
        + `${esc(state.info.services.filter((s) => s.reward_ok).map((s) => s.name).join(', ') || 'serviços escolhidos pelo ateliê')}.</p>`;
  }
  // Criar conta junto com o agendamento
  $('#pin-box').hidden = me.logged;
  $('#pin-box-text').innerHTML = loy.enabled
    ? `Criar minha conta para juntar pontos da <b>fidelidade</b> (a cada ${loy.every}, 1 grátis)`
    : 'Criar minha conta para acompanhar meus horários';
}
form.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-switch]')) return;
  await api('/api/cliente/sair', { method: 'POST' }).catch(() => {});
  await loadMe();
  prepareForm();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('#form-error');
  errBox.hidden = true;
  const logged = state.me.logged;
  const name = logged ? state.me.name : form.name.value.trim();
  const phone = logged ? state.me.phone : form.phone.value.replace(/\D/g, '');
  if (!logged && name.length < 2) { errBox.textContent = 'Digite seu nome.'; errBox.hidden = false; return; }
  if (!logged && phone.length < 10) { errBox.textContent = 'Digite seu WhatsApp com DDD.'; errBox.hidden = false; return; }
  const pin = !logged && form.make_account.checked ? form.pin.value : '';
  if (!logged && form.make_account.checked && !/^\d{4}$/.test(pin)) {
    errBox.textContent = 'Crie uma senha com 4 números (ou desmarque a opção de criar conta).'; errBox.hidden = false; return;
  }

  const btn = $('#submit');
  btn.disabled = true; btn.textContent = 'Agendando…';
  try {
    const r = await api('/api/public/book', {
      method: 'POST',
      body: JSON.stringify({
        service_ids: state.service.ids, date: state.date, time: state.time, professional_id: state.pro,
        name, phone, notes: form.notes.value, pin, use_reward: !!form.use_reward?.checked,
      }),
    });
    if (!logged) { try { localStorage.setItem('cliente', JSON.stringify({ name, phone: form.phone.value })); } catch { /* ok */ } }
    form.pin.value = '';
    form.make_account.checked = false;
    $('#pin-field').hidden = true;
    if (r.account_created) await loadMe();
    renderDone(r, name, phone, form.notes.value.trim());
  } catch (err) {
    if (err.code === 'taken') {
      alert(err.message);
      show(3);
      renderTimes();
    } else {
      errBox.textContent = err.message; errBox.hidden = false;
    }
  } finally {
    btn.disabled = false; btn.textContent = 'Confirmar agendamento';
  }
});

// Horário de cada procedimento, um depois do outro.
function stepsOf(startTime) {
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const toHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  let t = toMin(startTime);
  return state.service.ids.map((id) => {
    const s = state.info.services.find((x) => x.id === id);
    const item = { name: s.name, price: s.price, from: toHHMM(t), to: toHHMM(t + s.duration) };
    t += s.duration;
    return item;
  });
}

function renderDone(r, name, phone, notes) {
  const info = state.info;
  const items = stepsOf(r.time);
  const multi = items.length > 1;
  const withPro = manyPros() && r.professional;
  const msg = [
    `Olá! Acabei de fazer uma reserva no ${info.studio_name} e gostaria de confirmar:`,
    '',
    `*Nome:* ${name}`,
    `*WhatsApp:* ${fmtPhone(phone)}`,
    `*Dia:* ${fmtDate(r.date)}`,
    `*Horário:* ${r.time} às ${r.end}`,
    ...(withPro ? [`*Com:* ${r.professional}`] : []),
    ...(multi
      ? ['*Serviços:*', ...items.map((i) => `• ${i.from}–${i.to} ${i.name}${i.price != null ? ` (${fmtPrice(i.price)})` : ''}`)]
      : [`*Serviço:* ${r.service}`]),
    ...(r.reward_service ? [`*Procedimento grátis (fidelidade):* ${r.reward_service}`] : []),
    ...(r.price != null ? [`*Valor${multi || r.reward_service ? ' a pagar' : ''}:* ${fmtPrice(r.price)}`] : []),
    ...(notes ? [`*Observação:* ${notes}`] : []),
  ].join('\n');

  $('#done').innerHTML = `
    <img class="done-bow" src="/img/laco.png" alt="" aria-hidden="true">
    <h2>Seu horário foi <em>reservado!</em></h2>
    <div class="confirm-alert" role="alert">
      <p class="ca-title">⚠️ Atenção: ainda falta confirmar!</p>
      <p>Envie a mensagem abaixo para mim pelo WhatsApp, avisando que o seu horário foi reservado, para que eu possa <u>confirmar</u>.</p>
      <p class="ca-strong">Sem a confirmação não é possível agendar.</p>
      ${info.whatsapp ? `<a class="btn block wa-btn" href="${waLink(info.whatsapp, msg)}" target="_blank" rel="noopener">Enviar pelo WhatsApp agora</a>` : ''}
    </div>
    ${r.account_created ? '<p class="ok-note">Sua conta foi criada! Toque em "Olá" lá em cima para ver sua fidelidade.</p>' : ''}
    ${r.account_exists ? '<p class="warn-note">Esse WhatsApp já tem conta. Para juntar a fidelidade, toque em <b>Entrar</b> lá em cima com a sua senha.</p>' : ''}
    <div class="card">
      <dl>
        ${withPro ? `<dt>Com</dt><dd>${esc(r.professional)}</dd>` : ''}
        <dt>${multi ? 'Serviços' : 'Serviço'}</dt><dd>${multi
          ? items.map((i) => `<span class="step-line"><span class="muted">${i.from}–${i.to}</span> ${esc(i.name)}</span>`).join('')
          : esc(r.service)}</dd>
        <dt>Dia</dt><dd>${esc(fmtDate(r.date))}</dd>
        <dt>Horário</dt><dd>${r.time} às ${r.end}</dd>
        ${r.reward_service ? `<dt>Grátis</dt><dd>🎁 ${esc(r.reward_service)}</dd>` : ''}
        ${r.price != null ? `<dt>${multi || r.reward_service ? 'A pagar' : 'Valor'}</dt><dd>${fmtPrice(r.price)}</dd>` : ''}
        ${info.address ? `<dt>Endereço</dt><dd>${esc(info.address)}</dd>` : ''}
      </dl>
    </div>
    <p class="small" style="text-align:left;font-weight:600;margin-bottom:.35rem">Mensagem pronta:</p>
    <pre class="wa-msg">${esc(msg.replace(/\*/g, ''))}</pre>
    <button class="ghost block" id="copy-msg">Copiar mensagem</button>
    <button class="ghost block" id="again" style="margin-top:.6rem">Fazer outro agendamento</button>`;
  $('#copy-msg').onclick = async () => {
    try { await navigator.clipboard.writeText(msg); $('#copy-msg').textContent = 'Mensagem copiada!'; }
    catch { $('#copy-msg').textContent = 'Não deu para copiar. Use o botão do WhatsApp.'; }
  };
  state.backTo = 1;
  show('done');
  glitterBurst($('#done'));
  $('#again').onclick = resetBooking;
}

function resetBooking() {
  state.picked.clear();
  state.service = state.date = state.time = null;
  state.pro = null;
  form.notes.value = '';
  renderServices();
  show(1);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (!b) return;
  const step = Number(b.dataset.go);
  show(step);
  if (step === 2) renderCalendar();
  if (step === 3) renderTimes();
});

// ---------- início ----------
(async () => {
  try {
    state.info = await api('/api/public/info');
  } catch (err) {
    $('#services').innerHTML = `<p class="error">${esc(err.message)}</p>`;
    return;
  }
  const i = state.info;
  document.documentElement.style.setProperty('--accent', i.color);
  document.title = `Agendar · ${i.studio_name}`;
  $('#studio-name').textContent = i.studio_name;
  $('#welcome').textContent = i.welcome_text;
  const links = [];
  if (i.address) links.push(esc(i.address));
  if (i.instagram) links.push(`<a href="https://instagram.com/${encodeURIComponent(i.instagram)}" target="_blank" rel="noopener">@${esc(i.instagram)}</a>`);
  if (i.whatsapp) links.push(`<a href="${waLink(i.whatsapp, 'Olá!')}" target="_blank" rel="noopener">WhatsApp</a>`);
  $('#footer').innerHTML = `<div class="selo" role="img" aria-label="${esc(i.studio_name)}"></div>
    <div class="thanks">Obrigada!</div>
    <div>Será um prazer cuidar de você.</div>
    ${i.payment_info ? `<div class="pay">${esc(i.payment_info)}</div>` : ''}${links.join(' · ')}`;
  renderServices();
  show(1);
  loadMe();
})();
