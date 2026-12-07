const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const DIAS_CURTOS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const STATUS = { confirmado: 'Confirmado', pendente: 'Aguardando', cancelado: 'Cancelado', faltou: 'Não veio' };
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDate = (d) => { const x = new Date(`${d}T12:00:00`); return `${DIAS[x.getDay()]}, ${x.getDate()} de ${MESES[x.getMonth()]}`; };
const fmtShort = (d) => { const x = new Date(`${d}T12:00:00`); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}`; };
const fmtPrice = (p) => (p == null ? '' : Number(p).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtPhone = (v) => {
  const d = String(v || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const waLink = (num, text) => { let d = String(num).replace(/\D/g, ''); if (d.length <= 11) d = `55${d}`; return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; };

function toast(msg, isError = false) {
  const t = document.createElement('div');
  t.className = `toast${isError ? ' err' : ''}`;
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') { showLogin(); throw new Error(data.error || 'Entre de novo.'); }
  if (!r.ok) { const e = new Error(data.error || 'Erro de conexão.'); e.code = data.code; throw e; }
  return data;
}

const state = { tab: 'agenda', day: ymd(new Date()), services: [], settings: {}, pros: [], me: null, proFilter: 'all', hoursPro: 1 };
const isOwner = () => state.me?.role === 'owner';
const activePros = () => state.pros.filter((p) => p.active);
const multiPro = () => activePros().length > 1;
const proById = (id) => state.pros.find((p) => p.id === Number(id));
const proDot = (p) => `<i class="pro-dot" style="background:${esc(p?.color || '#999')}"></i>`;

// =============== login ===============
async function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  try {
    const { staff } = await api('/api/staff');
    const sel = $('#login-form [name=who]');
    sel.innerHTML = staff.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    const last = localStorage.getItem('painel-quem');
    if (last && staff.some((p) => String(p.id) === last)) sel.value = last;
    $('#who-field').hidden = staff.length < 2;
  } catch { /* segue só com a senha */ }
  $('#login-form [name=password]').focus();
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  const who = e.target.who.value || '1';
  try {
    await api('/api/login', 'POST', { professional_id: Number(who), password: e.target.password.value });
    localStorage.setItem('painel-quem', who);
    e.target.password.value = '';
    startApp();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
});
$('#logout').addEventListener('click', async () => { await api('/api/logout', 'POST').catch(() => {}); showLogin(); });

async function startApp() {
  state.me = await api('/api/me');
  if (!state.me.admin) return showLogin();
  $('#login').hidden = true;
  $('#app').hidden = false;
  $$('#tabs [data-owner]').forEach((b) => { b.hidden = !isOwner(); });
  if (!isOwner()) { state.proFilter = String(state.me.professional_id); if (!['agenda', 'ajustes'].includes(state.tab)) state.tab = 'agenda'; }
  await Promise.all([loadServices(), loadSettings(), loadPros()]);
  openTab(state.tab);
}
async function loadServices() { state.services = (await api('/api/admin/services')).services; }
async function loadPros() { state.pros = (await api('/api/admin/pros')).pros; }
async function loadSettings() {
  state.settings = (await api('/api/admin/settings')).settings;
  document.documentElement.style.setProperty('--accent', state.settings.color);
  $('#top-name').textContent = isOwner() ? state.settings.studio_name : `${state.settings.studio_name} · ${state.me.name}`;
}

// =============== abas ===============
const RENDER = {
  agenda: renderAgenda, clientes: renderCustomers, servicos: renderServices, horarios: renderHours,
  folgas: renderBlocks, equipe: renderTeam, ajustes: renderSettings,
};
function openTab(tab) {
  state.tab = tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.panel > section').forEach((s) => { s.hidden = s.id !== `tab-${tab}`; });
  RENDER[tab]();
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) openTab(b.dataset.tab); });

// Seletor de profissional em forma de botões
function proChips(current, act, withAll = true) {
  const list = activePros();
  return `<div class="pro-chips" role="group" aria-label="Profissional">
    ${withAll ? `<button type="button" class="chip ${current === 'all' ? 'on' : ''}" data-act="${act}" data-pro="all">Todas</button>` : ''}
    ${list.map((p) => `<button type="button" class="chip ${String(current) === String(p.id) ? 'on' : ''}" data-act="${act}" data-pro="${p.id}">${proDot(p)}${esc(p.name)}</button>`).join('')}
  </div>`;
}

// =============== AGENDA ===============
// Laçinho marrom (marca os dias com cliente marcada)
const BOW = `<svg class="bow-icon" viewBox="0 0 24 16" aria-hidden="true"><path fill="currentColor" d="M12 6.2C10.3 3.3 6.9.6 3.6 1.4 1.2 2 .4 5.2 1.4 7.7c1 2.5 4 3.5 7 2.3L6.6 15.4l3.1-1.4L12 9.7l2.3 4.3 3.1 1.4-1.8-5.4c3 1.2 6 .2 7-2.3 1-2.5.2-5.7-2.2-6.3-3.3-.8-6.7 1.9-8.4 4.8z"/><circle cx="12" cy="7.2" r="2.1" fill="currentColor" opacity=".75"/></svg>`;
const MESES_CAP = MESES.map((m) => m[0].toUpperCase() + m.slice(1));

function monthCalendar(monthKey, days, selected) {
  const [y, m] = monthKey.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const today = ymd(new Date());
  let cells = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => `<span class="dow">${x}</span>`).join('');
  cells += '<span></span>'.repeat(first.getDay());
  for (const [date, info] of Object.entries(days)) {
    const n = Number(date.slice(8));
    const cls = ['mcal-day', info.total ? 'has' : '', info.open ? '' : 'closed', date === today ? 'today' : '', date === selected ? 'sel' : ''].join(' ');
    const label = `${fmtDate(date)}: ${info.total ? `${info.total} cliente(s)` : 'nenhuma cliente'}${info.pending ? `, ${info.pending} aguardando` : ''}`;
    cells += `<button class="${cls}" data-act="pick" data-date="${date}" aria-label="${label}">
      <span class="num">${n}</span>
      ${info.total ? `<span class="bow">${BOW}${info.total > 1 ? `<b>${info.total}</b>` : ''}</span>` : ''}
      ${info.pending ? '<i class="pend-dot" title="Aguardando confirmação"></i>' : ''}
    </button>`;
  }
  return `<div class="mcal">
    <div class="mcal-head">
      <button class="ghost" data-act="cal-prev" aria-label="Mês anterior">‹</button>
      <strong>${MESES_CAP[m - 1]} ${y}</strong>
      <button class="ghost" data-act="cal-next" aria-label="Próximo mês">›</button>
    </div>
    <div class="mcal-grid">${cells}</div>
    <div class="mcal-legend">
      <span class="item"><span class="bow">${BOW}</span> tem cliente</span>
      <span class="item"><i class="pend-dot"></i> aguardando confirmação</span>
      <span class="item"><span class="closed-sample">12</span> fechado</span>
    </div>
  </div>`;
}

async function renderAgenda() {
  const el = $('#tab-agenda');
  const d = state.day;
  if (!state.calMonth) state.calMonth = d.slice(0, 7);
  const pro = state.proFilter;
  const [day, pend, month] = await Promise.all([
    api(`/api/admin/day?date=${d}&pro=${pro}`), api(`/api/admin/pending?pro=${pro}`), api(`/api/admin/month?month=${state.calMonth}&pro=${pro}`),
  ]);
  const today = ymd(new Date());
  const rel = d === today ? 'Hoje' : d === addDays(today, 1) ? 'Amanhã' : d === addDays(today, -1) ? 'Ontem' : '';
  const active = day.appointments.filter((a) => !['cancelado', 'faltou'].includes(a.status));
  const total = active.reduce((s, a) => s + (a.price || 0), 0);

  const anyOpen = day.open.some((o) => o.intervals.length);
  const fmtIv = (iv) => iv.map(([s, e]) => `${s} às ${e}`).join(', ');
  let openTxt;
  if (day.open.length === 1) {
    openTxt = anyOpen ? `Atendimento neste dia: ${fmtIv(day.open[0].intervals)}` : 'Dia fechado para as clientes (sem horário de atendimento ou bloqueado). Você ainda pode encaixar alguém.';
  } else {
    openTxt = day.open.map((o) => `${proDot(o)}<b>${esc(o.name)}:</b> ${o.intervals.length ? fmtIv(o.intervals) : 'não atende'}`).join('<br>');
  }

  el.innerHTML = `
    ${isOwner() && multiPro() ? proChips(pro, 'filter') : ''}
    ${pend.appointments.length ? `<div class="pending-box">
      <h3>${pend.appointments.length} pedido(s) aguardando sua confirmação</h3>
      ${pend.appointments.map((a) => `<div class="pending-item">
        <span><b>${esc(a.client_name)}</b> · ${esc(a.service_name)}${multiPro() ? ` · com ${esc(a.professional)}` : ''}<br><small>${fmtDate(a.date)} às ${a.start_time}</small></span>
        <span class="row"><button class="sm ok" data-act="confirm" data-id="${a.id}">Confirmar</button>
        <button class="sm ghost" data-act="goto" data-date="${a.date}">Ver dia</button></span>
      </div>`).join('')}
    </div>` : ''}
    <div class="agenda-grid">
    ${monthCalendar(state.calMonth, month.days, d)}
    <div>
    <div class="day-nav">
      <button class="ghost" data-act="prev" aria-label="Dia anterior">‹</button>
      <label class="day-pick"><strong>${fmtDate(d)}</strong><small>${rel || 'Toque para escolher outra data'}</small>
        <input type="date" id="pick-day" value="${d}" aria-label="Escolher data"></label>
      <button class="ghost" data-act="next" aria-label="Próximo dia">›</button>
    </div>
    <div class="row" style="justify-content:space-between">
      ${d !== today ? '<button class="ghost sm" data-act="today">Ir para hoje</button>' : '<span></span>'}
      <button data-act="new">+ Novo agendamento</button>
    </div>
    <p class="open-info ${anyOpen ? '' : 'closed'}">${openTxt}</p>
    <div class="stack">
      ${day.appointments.length ? day.appointments.map(apptCard).join('') : '<p class="empty">Nenhuma cliente marcada neste dia.</p>'}
    </div>
    ${active.length ? `<p class="muted small" style="margin-top:1rem">${active.length} atendimento(s)${total ? ` · previsto ${fmtPrice(total)}` : ''}</p>` : ''}
    </div>
    </div>`;

  $('#pick-day').addEventListener('change', (e) => {
    if (e.target.value) { state.day = e.target.value; state.calMonth = state.day.slice(0, 7); renderAgenda(); }
  });
  state.dayAppointments = day.appointments;
}

function apptCard(a) {
  const withPro = multiPro() ? ` com ${a.professional}` : '';
  const msg = `Olá, ${a.client_name.split(' ')[0]}! Seu horário de ${a.service_name}${withPro} está confirmado para ${fmtDate(a.date)} às ${a.start_time}. Te espero!`;
  const past = a.date <= ymd(new Date());
  return `<article class="appt ${a.status}" style="--pro:${esc(a.professional_color || 'transparent')}">
    <div class="appt-time">${a.start_time}<small>até ${a.end_time}</small></div>
    <div class="appt-body">
      <strong>${esc(a.client_name)}</strong><span class="badge ${a.status}">${STATUS[a.status] || a.status}</span>
      ${multiPro() || a.professional_id !== 1 ? `<div class="pro-tag">${proDot({ color: a.professional_color })}com ${esc(a.professional || '—')}</div>` : ''}
      <div class="line">${esc(a.service_name)}${a.price != null ? ` · ${fmtPrice(a.price)}` : ''}${a.client_phone ? ` · ${fmtPhone(a.client_phone)}` : ''}</div>
      ${a.reward_service ? `<div class="reward-line">🎁 Procedimento grátis da fidelidade: <b>${esc(a.reward_service)}</b></div>` : ''}
      ${a.notes ? `<div class="notes">${esc(a.notes)}</div>` : ''}
      <div class="appt-actions">
        ${a.status === 'pendente' ? `<button class="sm ok" data-act="confirm" data-id="${a.id}">Confirmar</button>` : ''}
        ${a.client_phone ? `<a class="btn sm ghost" href="${waLink(a.client_phone, msg)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        <button class="sm ghost" data-act="edit" data-id="${a.id}">Editar</button>
        ${a.status === 'confirmado' && past ? `<button class="sm ghost" data-act="noshow" data-id="${a.id}">Não veio</button>` : ''}
        ${['cancelado', 'faltou'].includes(a.status)
          ? `<button class="sm ghost" data-act="restore" data-id="${a.id}">Reativar</button>
             <button class="sm danger" data-act="delete" data-id="${a.id}">Apagar</button>`
          : `<button class="sm danger" data-act="cancel" data-id="${a.id}">Cancelar</button>`}
      </div>
    </div>
  </article>`;
}

$('#tab-agenda').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = Number(b.dataset.id);
  const setStatus = (status) => api(`/api/admin/appointments/${id}/status`, 'PUT', { status });
  try {
    switch (b.dataset.act) {
      case 'filter': state.proFilter = b.dataset.pro; break;
      case 'prev': state.day = addDays(state.day, -1); state.calMonth = state.day.slice(0, 7); break;
      case 'next': state.day = addDays(state.day, 1); state.calMonth = state.day.slice(0, 7); break;
      case 'today': state.day = ymd(new Date()); state.calMonth = state.day.slice(0, 7); break;
      case 'goto': case 'pick': state.day = b.dataset.date; state.calMonth = state.day.slice(0, 7); break;
      case 'cal-prev': case 'cal-next': {
        const [y, m] = state.calMonth.split('-').map(Number);
        const nd = new Date(y, m - 1 + (b.dataset.act === 'cal-next' ? 1 : -1), 1);
        state.calMonth = `${nd.getFullYear()}-${pad(nd.getMonth() + 1)}`;
        break;
      }
      case 'new': return openApptDialog(null);
      case 'edit': return openApptDialog(state.dayAppointments.find((a) => a.id === id));
      case 'confirm': await setStatus('confirmado'); toast('Confirmado!'); break;
      case 'restore': await setStatus('confirmado'); toast('Agendamento reativado.'); break;
      case 'noshow':
        if (!confirm('Marcar que a cliente não veio? Esse atendimento não conta para a fidelidade dela.')) return;
        await setStatus('faltou'); toast('Marcado como "não veio".'); break;
      case 'cancel':
        if (!confirm('Cancelar este agendamento? O horário volta a ficar livre para as clientes.')) return;
        await setStatus('cancelado'); toast('Agendamento cancelado.'); break;
      case 'delete':
        if (!confirm('Apagar de vez este agendamento? Isso não pode ser desfeito.')) return;
        await api(`/api/admin/appointments/${id}`, 'DELETE'); toast('Apagado.'); break;
      default: return;
    }
    renderAgenda();
  } catch (ex) { toast(ex.message, true); }
});

// ---- janela de novo/editar agendamento ----
const dlg = $('#dlg');
const af = $('#appt-form');
let editing = null;

function openApptDialog(a) {
  editing = a;
  $('#dlg-title').textContent = a ? 'Editar agendamento' : 'Novo agendamento';
  $('#dlg-error').hidden = true;
  $('#status-field').hidden = !a;
  // Profissional (só a dona escolhe; cada profissional marca na própria agenda)
  const showPro = isOwner() && (multiPro() || (a && a.professional_id !== 1));
  $('#pro-field').hidden = !showPro;
  const proOpts = state.pros.filter((p) => p.active || p.id === a?.professional_id);
  af.pro.innerHTML = proOpts.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  af.pro.value = String(a ? a.professional_id : (state.proFilter !== 'all' ? state.proFilter : (isOwner() ? 1 : state.me.professional_id)));
  $('#dlg-reward').hidden = !a?.reward_service;
  $('#dlg-reward').textContent = a?.reward_service ? `🎁 Procedimento grátis da fidelidade: ${a.reward_service}` : '';

  const chosen = new Set(a ? String(a.service_ids || a.service_id || '').split(',').map(Number) : []);
  if (!a) {
    const offered = proById(af.pro.value)?.services || [];
    const first = state.services.find((x) => x.active && offered.includes(x.id)) || state.services.find((x) => x.active);
    if (first) chosen.add(first.id);
  }
  renderSvcPick(chosen);
  const missing = a && [...chosen].some((id) => id && !state.services.some((s) => s.id === id));
  $('#dlg-error').textContent = missing ? `Um serviço deste agendamento ("${a.service_name}") foi excluído. Marque os serviços de novo para salvar.` : '';
  $('#dlg-error').hidden = !missing;
  if (a) {
    af.date.value = a.date;
    af.time.value = a.start_time;
    af.duration.value = a.duration;
    af.price.value = a.price ?? '';
    af.name.value = a.client_name;
    af.phone.value = fmtPhone(a.client_phone);
    af.notes.value = a.notes || '';
    af.status.value = a.status;
  } else {
    const keepPro = af.pro.value;
    af.reset();
    af.pro.value = keepPro;
    af.date.value = state.day;
    recalcCombo();
  }
  dlg.showModal();
  loadFreeSlots();
}
function renderSvcPick(chosen) {
  const offered = proById(af.pro.value)?.services || [];
  $('#svc-pick').innerHTML = state.services.map((s) => `
    <label class="check pick"><input type="checkbox" value="${s.id}" ${chosen.has(s.id) ? 'checked' : ''}>
      <span>${esc(s.name)}${s.active ? '' : ' <small>(escondido)</small>'}${offered.includes(s.id) ? '' : ' <small class="muted">(ela não costuma fazer)</small>'}</span>
      <small class="muted">${s.duration} min${s.price != null ? ` · ${fmtPrice(s.price)}` : ''}</small></label>`).join('');
}
const pickedIds = () => $$('#svc-pick input:checked').map((i) => Number(i.value));
// Soma duração e preço dos serviços marcados.
function recalcCombo() {
  const list = state.services.filter((s) => pickedIds().includes(s.id));
  af.duration.value = list.reduce((t, s) => t + s.duration, 0) || '';
  const prices = list.map((s) => s.price).filter((p) => p != null);
  af.price.value = prices.length ? prices.reduce((x, y) => x + y, 0) : '';
}
$('#svc-pick').addEventListener('change', () => { recalcCombo(); loadFreeSlots(); });
af.pro.addEventListener('change', () => { renderSvcPick(new Set(pickedIds())); loadFreeSlots(); });
af.date.addEventListener('change', loadFreeSlots);
af.duration.addEventListener('change', loadFreeSlots);
af.phone.addEventListener('input', () => { af.phone.value = fmtPhone(af.phone.value); });

async function loadFreeSlots() {
  const box = $('#free-slots');
  box.innerHTML = '';
  if (!pickedIds().length || !af.date.value) return;
  try {
    const q = new URLSearchParams({
      services: pickedIds().join(','), date: af.date.value, duration: af.duration.value || '', exclude: editing?.id || '', pro: af.pro.value || '',
    });
    const { slots } = await api(`/api/admin/slots?${q}`);
    box.innerHTML = slots.length
      ? `<span class="lbl">Horários livres (toque para escolher):</span>${slots.map((t) => `<button type="button" data-t="${t}">${t}</button>`).join('')}`
      : '<span class="lbl">Sem horário livre dentro do expediente neste dia. Você pode digitar um horário para encaixar.</span>';
  } catch { /* só sugestão */ }
}
$('#free-slots').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) af.time.value = b.dataset.t; });
$('#dlg-cancel').addEventListener('click', () => dlg.close());

af.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#dlg-error');
  err.hidden = true;
  if (!pickedIds().length) { err.textContent = 'Marque pelo menos um serviço.'; err.hidden = false; return; }
  const body = {
    service_ids: pickedIds(), date: af.date.value, time: af.time.value, professional_id: Number(af.pro.value) || undefined,
    duration: Number(af.duration.value), price: af.price.value, name: af.name.value, phone: af.phone.value,
    notes: af.notes.value, status: editing ? af.status.value : 'confirmado',
  };
  const save = () => (editing
    ? api(`/api/admin/appointments/${editing.id}`, 'PUT', body)
    : api('/api/admin/appointments', 'POST', body));
  try {
    try { await save(); } catch (ex) {
      if (ex.code !== 'conflict') throw ex;
      if (!confirm(`${ex.message}\nQuer marcar mesmo assim (encaixe)?`)) return;
      body.force = true;
      await save();
    }
    dlg.close();
    toast('Agendamento salvo!');
    state.day = body.date;
    state.calMonth = body.date.slice(0, 7);
    renderAgenda();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
});

// =============== CLIENTES E FIDELIDADE ===============
function loyaltyBows(lo) {
  let out = '';
  for (let i = 0; i < lo.every; i++) out += `<span class="lbow ${i < lo.progress ? 'on' : ''}">${BOW}</span>`;
  return `<span class="lbows" title="${lo.progress} de ${lo.every}">${out}</span>`;
}
async function renderCustomers() {
  const s = state.settings;
  const el = $('#tab-clientes');
  el.innerHTML = `
    <h2>Programa de fidelidade</h2>
    <form class="card" id="loyalty-form">
      <label class="check"><input type="checkbox" name="loyalty_enabled" ${s.loyalty_enabled === '1' ? 'checked' : ''}> Fidelidade ligada</label>
      <label>A cada quantos atendimentos a cliente ganha um procedimento grátis?
        <input type="number" name="loyalty_every" min="1" max="50" value="${esc(s.loyalty_every || 5)}"></label>
      <p class="muted small">Só contam atendimentos <b>confirmados que já aconteceram</b> (cancelados e "não veio" não contam).
        Quais serviços podem ser o brinde você escolhe na aba <b>Serviços</b> ("Vale como procedimento grátis").
        A cliente acompanha tudo entrando na conta dela, na página de agendamento.</p>
      <button class="sm">Salvar fidelidade</button>
    </form>

    <h2 style="margin-top:2rem">Clientes</h2>
    <p class="intro">Todas que já marcaram horário. Procure pelo nome ou pelo WhatsApp.</p>
    <input type="search" id="cust-q" placeholder="Buscar cliente…" value="${esc(state.custQ || '')}">
    <div class="card" id="cust-list" style="margin-top:.75rem"><p class="muted" style="margin:0">Carregando…</p></div>`;
  loadCustomers();
}
async function loadCustomers() {
  const box = $('#cust-list');
  if (!box) return;
  try {
    const { customers } = await api(`/api/admin/customers?q=${encodeURIComponent(state.custQ || '')}`);
    box.innerHTML = customers.length ? customers.map((c) => `<div class="cust-item">
      <div class="cust-main">
        <b>${esc(c.name)}</b>${c.loyalty.available ? ` <span class="badge gift">🎁 ${c.loyalty.available} grátis</span>` : ''}
        <small>${fmtPhone(c.phone)} · ${c.total} agendamento(s)${c.last ? ` · último ${fmtShort(c.last)}` : ''}
          · ${c.account ? (c.has_pin ? 'tem conta' : 'conta sem senha') : 'sem conta'}</small>
        ${c.loyalty.enabled ? `<div class="cust-loyal">${loyaltyBows(c.loyalty)} <small>${c.loyalty.progress} de ${c.loyalty.every} para o próximo brinde · ${c.loyalty.done} realizados${c.loyalty.used ? ` · ${c.loyalty.used} brinde(s) usado(s)` : ''}</small></div>` : ''}
      </div>
      <div class="row">
        <a class="btn sm ghost" href="${waLink(c.phone, `Olá, ${c.name.split(' ')[0]}!`)}" target="_blank" rel="noopener">WhatsApp</a>
        ${c.has_pin ? `<button class="sm ghost" data-reset="${c.phone}" data-name="${esc(c.name)}">Zerar senha</button>` : ''}
      </div>
    </div>`).join('') : '<p class="muted" style="margin:0">Nenhuma cliente encontrada.</p>';
  } catch (ex) { box.innerHTML = `<p class="error">${esc(ex.message)}</p>`; }
}
let custTimer;
$('#tab-clientes').addEventListener('input', (e) => {
  if (e.target.id !== 'cust-q') return;
  state.custQ = e.target.value;
  clearTimeout(custTimer);
  custTimer = setTimeout(loadCustomers, 300);
});
$('#tab-clientes').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-reset]');
  if (!b) return;
  if (!confirm(`Zerar a senha de ${b.dataset.name}? Ela vai criar uma senha nova na próxima vez que entrar (o histórico e a fidelidade continuam).`)) return;
  try { await api('/api/admin/customers/reset-pin', 'POST', { phone: b.dataset.reset }); toast('Senha zerada.'); loadCustomers(); } catch (ex) { toast(ex.message, true); }
});
$('#tab-clientes').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/admin/settings', 'PUT', { loyalty_enabled: f.loyalty_enabled.checked, loyalty_every: f.loyalty_every.value });
    await loadSettings();
    toast('Fidelidade salva!');
    renderCustomers();
  } catch (ex) { toast(ex.message, true); }
});

// =============== SERVIÇOS ===============
function svcCard(s) {
  return `<form class="card svc-card ${s.active ? '' : 'off'}" data-id="${s.id ?? ''}">
    <label>Nome do serviço <input name="name" value="${esc(s.name)}" required maxlength="80"></label>
    <label>Categoria <span class="hint">Ex.: Tradicionais, Gel</span>
      <input name="category" value="${esc(s.category)}" maxlength="40" list="cat-list"></label>
    <label class="full">Descrição <span class="hint">Aparece para a cliente. Opcional.</span>
      <input name="description" value="${esc(s.description)}" maxlength="300"></label>
    <label>Duração (minutos) <span class="hint">Ex.: 90 = 1h30</span>
      <input name="duration" type="number" min="5" max="720" step="5" value="${s.duration}" required></label>
    <label>Preço (R$) <span class="hint">Deixe vazio para não mostrar</span>
      <input name="price" inputmode="decimal" value="${s.price ?? ''}"></label>
    <label>Ordem na lista <span class="hint">Menor aparece primeiro</span>
      <input name="sort" type="number" value="${s.sort ?? 0}"></label>
    <div class="svc-checks">
      <label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Mostrar para as clientes</label>
      <label class="check"><input type="checkbox" name="reward_ok" ${s.reward_ok ? 'checked' : ''}> 🎁 Vale como procedimento grátis</label>
    </div>
    <div class="svc-actions">
      ${s.id ? '<button type="button" class="sm danger" data-del>Excluir</button>' : '<span></span>'}
      <button class="sm">Salvar</button>
    </div>
  </form>`;
}
async function renderServices() {
  await loadServices();
  $('#tab-servicos').innerHTML = `
    <h2>Serviços</h2>
    <p class="intro">O que você oferece. A duração é usada para calcular quantos horários cabem no dia.
    ${multiPro() ? 'Quem faz cada serviço você escolhe na aba <b>Equipe</b>.' : ''}</p>
    <button id="svc-add" style="margin-bottom:1rem">+ Adicionar serviço</button>
    <datalist id="cat-list">${[...new Set(state.services.map((s) => s.category).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <div class="stack" id="svc-list">${state.services.map(svcCard).join('') || '<p class="empty">Nenhum serviço ainda.</p>'}</div>`;
}
$('#tab-servicos').addEventListener('click', async (e) => {
  if (e.target.id === 'svc-add') {
    $('#svc-list').insertAdjacentHTML('afterbegin', svcCard({ name: '', category: '', description: '', duration: 60, price: null, active: 1, sort: 0, reward_ok: 0 }));
    $('#svc-list form [name=name]').focus();
    return;
  }
  if (e.target.matches('[data-del]')) {
    const f = e.target.closest('form');
    if (!confirm('Excluir este serviço? Agendamentos já feitos continuam na agenda.\nDica: se for só pausar, desmarque "Mostrar para as clientes".')) return;
    try { await api(`/api/admin/services/${f.dataset.id}`, 'DELETE'); toast('Serviço excluído.'); renderServices(); } catch (ex) { toast(ex.message, true); }
  }
});
$('#tab-servicos').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    name: f.name.value, category: f.category.value, description: f.description.value, duration: f.duration.value,
    price: f.price.value, sort: f.sort.value, active: f.active.checked, reward_ok: f.reward_ok.checked,
  };
  try {
    if (f.dataset.id) await api(`/api/admin/services/${f.dataset.id}`, 'PUT', body);
    else await api('/api/admin/services', 'POST', body);
    toast('Serviço salvo!');
    await loadPros();
    renderServices();
  } catch (ex) { toast(ex.message, true); }
});

// =============== HORÁRIOS ===============
function intervalRow(s = '09:00', e = '18:00') {
  return `<div class="interval"><input type="time" value="${s}" data-s> <span>às</span> <input type="time" value="${e}" data-e>
    <button type="button" class="ghost" data-rm aria-label="Remover faixa">×</button></div>`;
}
async function renderHours() {
  if (!proById(state.hoursPro)?.active) state.hoursPro = 1;
  const pid = state.hoursPro;
  const { hours } = await api(`/api/admin/hours?pro=${pid}`);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const name = proById(pid)?.name || '';
  $('#tab-horarios').innerHTML = `
    <h2>Horário de atendimento${multiPro() ? ` de ${esc(name)}` : ''}</h2>
    ${multiPro() ? `<p class="muted small" style="margin-bottom:.4rem">De quem você quer ver os horários?</p>${proChips(pid, 'hours-pro', false)}` : ''}
    <p class="intro">O expediente normal de cada semana. Use mais de uma faixa para fazer pausa (ex.: 09:00 às 12:00 e 13:00 às 18:00).
    Para folgas e feriados, use a aba <b>Folgas</b>.</p>
    <div class="card" id="week">
      ${order.map((wd) => {
        const list = hours.filter((h) => h.weekday === wd);
        return `<div class="weekday" data-wd="${wd}">
          <label class="check"><input type="checkbox" data-on ${list.length ? 'checked' : ''}> ${DIAS_CURTOS[wd]}</label>
          <div>
            <div class="intervals">${list.map((h) => intervalRow(h.start_time, h.end_time)).join('')}</div>
            <p class="closed-label" ${list.length ? 'hidden' : ''}>Não atende</p>
            <button type="button" class="link" data-add ${list.length ? '' : 'hidden'}>+ adicionar faixa</button>
          </div>
        </div>`;
      }).join('')}
    </div>
    <div class="row" style="margin-top:1rem; justify-content:flex-end"><button id="hours-save">Salvar horários${multiPro() ? ` de ${esc(name)}` : ''}</button></div>`;
}
$('#tab-horarios').addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-act="hours-pro"]');
  if (chip) { state.hoursPro = Number(chip.dataset.pro); renderHours(); return; }
  const row = e.target.closest('.weekday');
  if (e.target.matches('[data-add]')) $('.intervals', row).insertAdjacentHTML('beforeend', intervalRow('13:00', '18:00'));
  if (e.target.matches('[data-rm]')) {
    e.target.closest('.interval').remove();
    if (!$('.interval', row)) { $('[data-on]', row).checked = false; syncDay(row); }
  }
  if (e.target.id === 'hours-save') {
    const hours = $$('.weekday').flatMap((r) => ($('[data-on]', r).checked
      ? $$('.interval', r).map((i) => ({ weekday: Number(r.dataset.wd), start: $('[data-s]', i).value, end: $('[data-e]', i).value }))
      : []));
    try { await api('/api/admin/hours', 'PUT', { hours, professional_id: state.hoursPro }); toast('Horários salvos!'); renderHours(); } catch (ex) { toast(ex.message, true); }
  }
});
$('#tab-horarios').addEventListener('change', (e) => {
  if (!e.target.matches('[data-on]')) return;
  const row = e.target.closest('.weekday');
  if (e.target.checked && !$('.interval', row)) $('.intervals', row).innerHTML = intervalRow('09:00', '12:00') + intervalRow('13:00', '18:00');
  if (!e.target.checked) $('.intervals', row).innerHTML = '';
  syncDay(row);
});
function syncDay(row) {
  const on = $('[data-on]', row).checked;
  $('.closed-label', row).hidden = on;
  $('[data-add]', row).hidden = !on;
}

// =============== FOLGAS ===============
async function renderBlocks() {
  const { blocks, extras } = await api('/api/admin/blocks');
  const today = ymd(new Date());
  const multi = multiPro();
  const proOptions = activePros().map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  $('#tab-folgas').innerHTML = `
    <h2>Folgas e bloqueios</h2>
    <p class="intro">Feche um dia inteiro (folga, feriado, férias) ou só algumas horas (médico, compromisso). As clientes não verão esses horários.</p>
    <form class="card" id="block-form">
      <label ${multi ? '' : 'hidden'}>Para quem?
        <select name="pro"><option value="">Todas (o ateliê fecha)</option>${proOptions}</select></label>
      <div class="grid2 stack-sm">
        <label>De <input type="date" name="date_from" min="${today}" value="${today}" required></label>
        <label>Até <span class="hint">Deixe vazio se for só um dia</span><input type="date" name="date_to" min="${today}"></label>
      </div>
      <label class="check"><input type="checkbox" name="whole_day" checked> Dia inteiro</label>
      <div class="grid2" id="block-times" hidden style="margin-top:.9rem">
        <label>Das <input type="time" name="start" value="12:00"></label>
        <label>Até <input type="time" name="end" value="14:00"></label>
      </div>
      <label style="margin-top:.9rem">Motivo <span class="hint">Só a equipe vê</span><input name="reason" maxlength="120" placeholder="Ex.: Férias"></label>
      <button>Bloquear</button>
    </form>
    <h3 style="margin-top:1.5rem">Próximos bloqueios</h3>
    <div class="card">${blocks.length ? blocks.map((b) => `<div class="list-item">
      <span><b>${b.date_from === b.date_to ? fmtDate(b.date_from) : `${fmtShort(b.date_from)} até ${fmtShort(b.date_to)}`}</b>
      <small>${multi ? `${b.professional ? esc(b.professional) : 'Todas'} · ` : ''}${b.start_time ? `das ${b.start_time} às ${b.end_time}` : 'Dia inteiro'}${b.reason ? ` · ${esc(b.reason)}` : ''}</small></span>
      <button class="sm danger" data-del-block="${b.id}">Remover</button></div>`).join('') : '<p class="muted" style="margin:0">Nenhum bloqueio marcado.</p>'}</div>

    <h2 style="margin-top:2.5rem">Dias extras</h2>
    <p class="intro">Vai atender num dia que normalmente não atende (ex.: um domingo antes do Natal)? Abra aqui.</p>
    <form class="card" id="extra-form">
      <label ${multi ? '' : 'hidden'}>Quem vai atender? <select name="pro">${proOptions}</select></label>
      <label>Dia <input type="date" name="date" min="${today}" required></label>
      <div class="grid2">
        <label>Das <input type="time" name="start" value="09:00" required></label>
        <label>Até <input type="time" name="end" value="14:00" required></label>
      </div>
      <label>Anotação <input name="note" maxlength="120" placeholder="Opcional"></label>
      <button>Abrir dia</button>
    </form>
    <h3 style="margin-top:1.5rem">Dias extras marcados</h3>
    <div class="card">${extras.length ? extras.map((x) => `<div class="list-item">
      <span><b>${fmtDate(x.date)}</b><small>${multi ? `${esc(x.professional || '')} · ` : ''}das ${x.start_time} às ${x.end_time}${x.note ? ` · ${esc(x.note)}` : ''}</small></span>
      <button class="sm danger" data-del-extra="${x.id}">Remover</button></div>`).join('') : '<p class="muted" style="margin:0">Nenhum dia extra.</p>'}</div>`;

  const bf = $('#block-form');
  bf.whole_day.addEventListener('change', () => { $('#block-times').hidden = bf.whole_day.checked; });
}
$('#tab-folgas').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    if (f.id === 'block-form') {
      await api('/api/admin/blocks', 'POST', {
        date_from: f.date_from.value, date_to: f.date_to.value, whole_day: f.whole_day.checked, start: f.start.value, end: f.end.value,
        reason: f.reason.value, professional_id: f.pro.value || null,
      });
      toast('Bloqueio salvo!');
    } else {
      await api('/api/admin/extras', 'POST', { date: f.date.value, start: f.start.value, end: f.end.value, note: f.note.value, professional_id: Number(f.pro.value) || 1 });
      toast('Dia extra aberto!');
    }
    renderBlocks();
  } catch (ex) { toast(ex.message, true); }
});
$('#tab-folgas').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del-block],[data-del-extra]');
  if (!b) return;
  try {
    if (b.dataset.delBlock) await api(`/api/admin/blocks/${b.dataset.delBlock}`, 'DELETE');
    else await api(`/api/admin/extras/${b.dataset.delExtra}`, 'DELETE');
    toast('Removido.');
    renderBlocks();
  } catch (ex) { toast(ex.message, true); }
});

// =============== EQUIPE ===============
function proCard(p) {
  const isNew = !p.id;
  const owner = p.id === 1;
  return `<form class="card pro-card ${p.active || isNew ? '' : 'off'}" data-id="${p.id ?? ''}">
    <div class="pro-head">
      ${proDot(p)}<h3>${isNew ? 'Nova profissional' : esc(p.name)}${owner ? ' <small class="muted">(dona do ateliê)</small>' : ''}</h3>
    </div>
    <div class="grid2 stack-sm">
      <label>Nome <span class="hint">Como as clientes vão ver</span><input name="name" value="${esc(p.name)}" required maxlength="60"></label>
      <label>Cor na agenda <input type="color" name="color" value="${esc(p.color || '#b98a5e')}"></label>
    </div>
    <fieldset class="svc-pick">
      <legend>Serviços que ela faz</legend>
      ${state.services.map((s) => `<label class="check pick"><input type="checkbox" name="svc" value="${s.id}" ${(p.services || []).includes(s.id) ? 'checked' : ''}>
        <span>${esc(s.name)}${s.active ? '' : ' <small>(escondido)</small>'}</span><small class="muted">${s.duration} min</small></label>`).join('')}
    </fieldset>
    ${owner ? '<p class="muted small">Sua senha você troca na aba <b>Ajustes</b>.</p>' : `
    <label>Senha para ela entrar no painel <span class="hint">Mínimo 6 caracteres. Ela vê só a agenda dela.</span>
      <input type="text" name="password" autocomplete="off" minlength="6" placeholder="${p.has_login ? 'Deixe vazio para manter a senha atual' : 'Crie uma senha para ela'}"></label>
    ${p.has_login ? '<label class="check"><input type="checkbox" name="remove_login"> Tirar o acesso dela ao painel</label>' : ''}
    ${isNew ? '' : `<label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Atendendo (aparece para as clientes)</label>`}`}
    ${isNew ? '<p class="muted small">Depois de salvar, defina os dias e horários dela na aba <b>Horários</b>.</p>' : ''}
    <div class="svc-actions">
      ${!isNew && !owner ? '<button type="button" class="sm danger" data-del>Excluir</button>' : '<span></span>'}
      <span class="row">
        ${!isNew && p.active ? `<button type="button" class="sm ghost" data-hours="${p.id}">Ver horários dela</button>` : ''}
        <button class="sm">Salvar</button>
      </span>
    </div>
  </form>`;
}
async function renderTeam() {
  await Promise.all([loadPros(), loadServices()]);
  $('#tab-equipe').innerHTML = `
    <h2>Equipe</h2>
    <p class="intro">Cadastre outra profissional, escolha os serviços que ela faz e crie uma senha para ela.
    Os dias e horários de cada uma ficam na aba <b>Horários</b>. Quando as duas puderem atender, a cliente escolhe com quem quer marcar
    (ou "Qualquer uma").</p>
    <button id="pro-add" style="margin-bottom:1rem">+ Adicionar profissional</button>
    <div class="stack" id="pro-list">${state.pros.map(proCard).join('')}</div>`;
}
$('#tab-equipe').addEventListener('click', async (e) => {
  if (e.target.id === 'pro-add') {
    $('#pro-list').insertAdjacentHTML('afterbegin', proCard({ name: '', color: '#b98a5e', active: 1, services: [] }));
    $('#pro-list form [name=name]').focus();
    return;
  }
  const h = e.target.closest('[data-hours]');
  if (h) { state.hoursPro = Number(h.dataset.hours); openTab('horarios'); return; }
  if (e.target.matches('[data-del]')) {
    const f = e.target.closest('form');
    if (!confirm('Excluir esta profissional? Os horários e folgas dela também serão apagados.')) return;
    try { await api(`/api/admin/pros/${f.dataset.id}`, 'DELETE'); toast('Profissional excluída.'); renderTeam(); } catch (ex) { toast(ex.message, true); }
  }
});
$('#tab-equipe').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    name: f.name.value, color: f.color.value,
    services: $$('[name=svc]:checked', f).map((i) => Number(i.value)),
    password: f.password?.value || '', remove_login: !!f.remove_login?.checked,
    active: f.active ? f.active.checked : true,
  };
  try {
    if (f.dataset.id) await api(`/api/admin/pros/${f.dataset.id}`, 'PUT', body);
    else {
      const { id } = await api('/api/admin/pros', 'POST', body);
      state.hoursPro = id;
    }
    toast(f.dataset.id ? 'Profissional salva!' : 'Profissional cadastrada! Agora defina os horários dela.');
    if (!f.dataset.id) { await loadPros(); openTab('horarios'); return; }
    renderTeam();
  } catch (ex) { toast(ex.message, true); }
});

// =============== AJUSTES ===============
const pwForm = () => `
    <h2 style="margin-top:2rem">Trocar ${isOwner() ? 'senha' : 'minha senha'}</h2>
    <form class="card" id="pw-form">
      <label>Senha atual <input type="password" name="current" autocomplete="current-password" required></label>
      <label>Nova senha <span class="hint">Mínimo 6 caracteres</span><input type="password" name="next" autocomplete="new-password" minlength="6" required></label>
      <button>Trocar senha</button>
    </form>`;

async function renderSettings() {
  await loadSettings();
  if (!isOwner()) {
    $('#tab-ajustes').innerHTML = `<h2>Olá, ${esc(state.me.name)}!</h2>
      <p class="intro">Aqui você troca a sua senha do painel. Horários, folgas e serviços quem ajusta é a dona do ateliê.</p>${pwForm()}`;
    return;
  }
  const s = state.settings;
  const url = `${location.origin}/`;
  $('#tab-ajustes').innerHTML = `
    <h2>Link para as clientes</h2>
    <p class="intro">Mande este link no WhatsApp ou coloque na bio do Instagram.</p>
    <div class="card link-box"><input readonly value="${esc(url)}" id="client-url"><button class="sm" id="copy-url">Copiar</button></div>

    <h2 style="margin-top:2rem">Seu ateliê</h2>
    <form class="card" id="settings-form">
      <label>Nome do ateliê <input name="studio_name" value="${esc(s.studio_name)}" required maxlength="80"></label>
      <label>Mensagem de boas-vindas <textarea name="welcome_text" maxlength="400">${esc(s.welcome_text)}</textarea></label>
      <div class="grid2 stack-sm">
        <label>Seu WhatsApp <input name="whatsapp" type="tel" value="${esc(fmtPhone(s.whatsapp))}" placeholder="(11) 91234-5678"></label>
        <label>Instagram <input name="instagram" value="${esc(s.instagram)}" placeholder="@seuatelie"></label>
      </div>
      <label>Endereço <input name="address" value="${esc(s.address)}" maxlength="200"></label>
      <label>Formas de pagamento <input name="payment_info" value="${esc(s.payment_info)}" maxlength="120"></label>
      <label>Cor principal <input type="color" name="color" value="${esc(s.color)}"></label>

      <h3 style="margin-top:1.5rem">Regras da agenda</h3>
      <div class="grid2 stack-sm">
        <label>Intervalo entre horários <span class="hint">De quanto em quanto tempo aparecem</span>
          <select name="slot_step">${[15, 20, 30, 45, 60].map((n) => `<option value="${n}" ${Number(s.slot_step) === n ? 'selected' : ''}>${n} minutos</option>`).join('')}</select></label>
        <label>Antecedência mínima <span class="hint">Horas antes para poder marcar</span>
          <input type="number" name="min_advance_hours" min="0" max="168" step="1" value="${esc(s.min_advance_hours)}"></label>
      </div>
      <label>Até quantos dias à frente a cliente pode marcar
        <input type="number" name="max_days_ahead" min="1" max="365" value="${esc(s.max_days_ahead)}"></label>
      <label class="check"><input type="checkbox" name="require_approval" ${s.require_approval === '1' ? 'checked' : ''}>
        Quero aprovar cada agendamento antes de confirmar</label>
      <p class="muted small">Se marcado, o pedido da cliente fica "Aguardando" até você tocar em Confirmar. O horário já fica reservado.</p>
      <button style="margin-top:.5rem">Salvar ajustes</button>
    </form>

    <h2 style="margin-top:2rem">Seus dados</h2>
    <div class="card">
      <p>O sistema faz <b>uma cópia de segurança automática por dia</b> e outra antes de cada atualização.
      <span class="muted" id="backup-info"></span></p>
      <p class="muted small">Se quiser guardar uma cópia com você (no computador, pen drive ou Google Drive), use os botões abaixo.</p>
      <div class="row">
        <a class="btn sm" href="/api/admin/export/agendamentos.csv" download>Baixar planilha de agendamentos</a>
        <a class="btn sm ghost" href="/api/admin/backup/download" download>Baixar cópia de segurança completa</a>
      </div>
      <p class="muted small" style="margin:.75rem 0 0">A planilha abre no Excel ou Google Planilhas. A cópia completa serve para restaurar o sistema, se um dia precisar.</p>
    </div>
    ${pwForm()}`;

  api('/api/admin/backups').then(({ count, last }) => {
    const m = last && last.match(/agenda_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/);
    $('#backup-info').textContent = m ? ` Última cópia: ${m[3]}/${m[2]}/${m[1]} às ${m[4]}:${m[5]} (${count} guardadas).` : '';
  }).catch(() => {});
  $('#settings-form [name=whatsapp]').addEventListener('input', (e) => { e.target.value = fmtPhone(e.target.value); });
  $('#copy-url').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); toast('Link copiado!'); } catch { $('#client-url').select(); }
  });
}
$('#tab-ajustes').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    if (f.id === 'settings-form') {
      await api('/api/admin/settings', 'PUT', {
        studio_name: f.studio_name.value, welcome_text: f.welcome_text.value, whatsapp: f.whatsapp.value,
        instagram: f.instagram.value, address: f.address.value, payment_info: f.payment_info.value, color: f.color.value, slot_step: f.slot_step.value,
        min_advance_hours: f.min_advance_hours.value, max_days_ahead: f.max_days_ahead.value, require_approval: f.require_approval.checked,
      });
      toast('Ajustes salvos!');
      renderSettings();
    } else {
      await api('/api/admin/password', 'POST', { current: f.current.value, next: f.next.value });
      f.reset();
      toast('Senha trocada!');
    }
  } catch (ex) { toast(ex.message, true); }
});

// =============== início ===============
(async () => {
  try {
    const { admin } = await api('/api/me');
    if (admin) startApp(); else showLogin();
  } catch { showLogin(); }
})();
