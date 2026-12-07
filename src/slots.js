// Cálculo dos horários livres de um dia, para cada profissional.
import { db, getSettings } from './db.js';

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toMin = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
export const toHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

function subtract(intervals, [cs, ce]) {
  const out = [];
  for (const [s, e] of intervals) {
    if (ce <= s || cs >= e) { out.push([s, e]); continue; }
    if (cs > s) out.push([s, cs]);
    if (ce < e) out.push([ce, e]);
  }
  return out;
}

// Profissionais ativas que fazem TODOS os serviços escolhidos (na ordem da equipe)
export function eligiblePros(serviceIds) {
  const pros = db.prepare('SELECT id FROM professionals WHERE active = 1 ORDER BY sort, id').all().map((p) => p.id);
  if (!serviceIds.length) return pros;
  const ph = serviceIds.map(() => '?').join(',');
  const ok = new Set(db.prepare(`SELECT professional_id pid FROM professional_services
      WHERE service_id IN (${ph}) GROUP BY professional_id HAVING COUNT(DISTINCT service_id) = ?`)
    .all(...serviceIds, serviceIds.length).map((r) => r.pid));
  return pros.filter((id) => ok.has(id));
}

// Faixas de atendimento de UMA profissional no dia: horário semanal + dias extras − folgas/bloqueios
export function openIntervals(date, pid = 1) {
  const weekday = new Date(`${date}T12:00:00`).getDay();
  let iv = [
    ...db.prepare('SELECT start_time s, end_time e FROM work_hours WHERE weekday = ? AND professional_id = ?').all(weekday, pid),
    ...db.prepare('SELECT start_time s, end_time e FROM extra_hours WHERE date = ? AND professional_id = ?').all(date, pid),
  ].map((r) => [toMin(r.s), toMin(r.e)]);

  iv.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const x of iv) {
    const last = merged[merged.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else merged.push([...x]);
  }
  iv = merged;

  // Bloqueio sem profissional = vale para todas (ex.: feriado)
  const blocks = db.prepare(`SELECT start_time s, end_time e FROM blocks
      WHERE ? BETWEEN date_from AND date_to AND (professional_id IS NULL OR professional_id = ?)`).all(date, pid);
  for (const b of blocks) {
    iv = subtract(iv, b.s && b.e ? [toMin(b.s), toMin(b.e)] : [0, 24 * 60]);
  }
  return iv;
}

function busy(date, pid, excludeId) {
  return db
    .prepare("SELECT id, start_time s, end_time e FROM appointments WHERE date = ? AND professional_id = ? AND status NOT IN ('cancelado', 'faltou')")
    .all(date, pid)
    .filter((a) => a.id !== excludeId)
    .map((a) => [toMin(a.s), toMin(a.e)]);
}

export function overlapsAppointment(date, start, end, excludeId = null, pid = 1) {
  return busy(date, pid, excludeId).some(([s, e]) => start < e && end > s);
}

// Horários livres de UMA profissional.
// admin = true ignora antecedência mínima e limite de dias (para encaixes pelo painel)
export function availableSlots(date, duration, { pid = 1, excludeId = null, admin = false } = {}) {
  const st = getSettings();
  const step = Math.max(5, Number(st.slot_step) || 30);
  const now = new Date();

  if (!admin) {
    if (date < ymd(now)) return [];
    const max = new Date(now);
    max.setDate(max.getDate() + (Number(st.max_days_ahead) || 60));
    if (date > ymd(max)) return [];
  }
  const minStart = admin ? -Infinity : now.getTime() + (Number(st.min_advance_hours) || 0) * 3600e3;

  // "Janelas livres" do dia = horário de atendimento − horários já marcados.
  // Em cada janela, oferecemos (sempre cabendo o serviço INTEIRO):
  //   1. o início da janela: logo que a cliente anterior termina (sem buraco);
  //   2. os horários "redondos" de sempre (de 30 em 30 min, por exemplo);
  //   3. o horário que termina exatamente quando a próxima cliente começa.
  const taken = busy(date, pid, excludeId);
  const busyStarts = new Set(taken.map(([bs]) => bs));
  let free = openIntervals(date, pid);
  for (const t of taken) free = subtract(free, t);

  const out = [];
  for (const [s, e] of free) {
    const candidates = new Set([s]);
    for (let t = Math.ceil(s / step) * step; t + duration <= e; t += step) candidates.add(t);
    if (busyStarts.has(e)) candidates.add(e - duration);
    for (const t of [...candidates].sort((a, b) => a - b)) {
      if (t < s || t + duration > e) continue;
      if (new Date(`${date}T${toHHMM(t)}:00`).getTime() < minStart) continue;
      out.push(toHHMM(t));
    }
  }
  return out;
}

// Horários livres juntando várias profissionais: { '09:00': [1, 2], ... }
export function slotsByTime(date, duration, pids) {
  const map = new Map();
  for (const pid of pids) {
    for (const t of availableSlots(date, duration, { pid })) {
      if (!map.has(t)) map.set(t, []);
      map.get(t).push(pid);
    }
  }
  return new Map([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function daysWithSlots(month, duration, pids) {
  const [y, m] = month.split('-').map(Number);
  const total = new Date(y, m, 0).getDate();
  const out = [];
  for (let d = 1; d <= total; d++) {
    const date = `${month}-${pad(d)}`;
    if (pids.some((pid) => availableSlots(date, duration, { pid }).length)) out.push(date);
  }
  return out;
}
