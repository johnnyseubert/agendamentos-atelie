// Banco de dados (o "caderno de agenda"): um arquivo SQLite dentro da pasta de dados.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || path.resolve('dados');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'agenda.db');
const isNewDatabase = !fs.existsSync(DB_FILE);

export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

// ================= Cópias de segurança =================
const pad = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Faz uma cópia completa e consistente do banco (mesmo com o sistema funcionando).
export function backupNow(reason = 'manual') {
  const file = path.join(BACKUP_DIR, `agenda_${stamp()}_${reason}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  pruneBackups();
  return file;
}

export function listBackups() {
  return fs.readdirSync(BACKUP_DIR)
    .filter((f) => /^agenda_.*\.db$/.test(f))
    .sort()
    .map((f) => ({ file: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size }));
}

// Guarda as cópias dos últimos 60 dias (e sempre pelo menos as 20 mais recentes).
function pruneBackups() {
  const files = listBackups().map((b) => b.file);
  const limit = Date.now() - 60 * 864e5;
  for (const f of files.slice(0, Math.max(0, files.length - 20))) {
    const full = path.join(BACKUP_DIR, f);
    if (fs.statSync(full).mtimeMs < limit) fs.unlinkSync(full);
  }
}

// Uma cópia por dia, automaticamente.
export function dailyBackupIfNeeded() {
  const today = stamp().slice(0, 10);
  if (!listBackups().some((b) => b.file.startsWith(`agenda_${today}`) && b.file.includes('_diario'))) {
    backupNow('diario');
  }
}

// ================= Estrutura do banco (migrações) =================
// Cada item desta lista é uma "versão" da estrutura. Ao atualizar o sistema, só as
// versões novas são aplicadas, SEM apagar nada. Antes disso, é feita uma cópia de segurança.
//
// REGRAS para quem for mexer no código no futuro:
//   1. Nunca altere nem apague uma migração que já existe. Só adicione novas no FINAL.
//   2. Use apenas CREATE TABLE IF NOT EXISTS, ALTER TABLE ... ADD COLUMN, CREATE INDEX, UPDATE.
//   3. Nunca use DROP TABLE ou DELETE em tabelas com dados de clientes.
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((r) => r.name === col);

const MIGRATIONS = [
  // v1: estrutura inicial
  () => db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT DEFAULT '',
    description TEXT DEFAULT '',
    duration INTEGER NOT NULL,
    price REAL,
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS work_hours (
    id INTEGER PRIMARY KEY,
    weekday INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS blocks (
    id INTEGER PRIMARY KEY,
    date_from TEXT NOT NULL,
    date_to TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    reason TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS extra_hours (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    note TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY,
    service_id INTEGER,
    service_name TEXT NOT NULL,
    duration INTEGER NOT NULL,
    price REAL,
    client_name TEXT NOT NULL,
    client_phone TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmado',
    notes TEXT DEFAULT '',
    origin TEXT DEFAULT 'cliente',
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  `),

  // v2: categoria dos serviços (bancos criados antes dela ganham a coluna)
  () => { if (!hasColumn('services', 'category')) db.exec("ALTER TABLE services ADD COLUMN category TEXT DEFAULT ''"); },

  // v3: agendamento com vários serviços (lista de ids, ex.: "1,4")
  () => {
    if (!hasColumn('appointments', 'service_ids')) db.exec("ALTER TABLE appointments ADD COLUMN service_ids TEXT DEFAULT ''");
    db.exec("UPDATE appointments SET service_ids = CAST(service_id AS TEXT) WHERE (service_ids IS NULL OR service_ids = '') AND service_id IS NOT NULL");
  },

  // v4: equipe (mais profissionais), clientes com login e fidelidade
  () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS professionals (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#5a2d1f',
        active INTEGER NOT NULL DEFAULT 1,
        password TEXT,
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS professional_services (
        professional_id INTEGER NOT NULL,
        service_id INTEGER NOT NULL,
        PRIMARY KEY (professional_id, service_id)
      );
      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY,
        phone TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        pin TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE IF NOT EXISTS customer_sessions (token TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_appointments_phone ON appointments(client_phone);
    `);
    const add = (t, c, def) => { if (!hasColumn(t, c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
    add('work_hours', 'professional_id', 'INTEGER NOT NULL DEFAULT 1');
    add('extra_hours', 'professional_id', 'INTEGER NOT NULL DEFAULT 1');
    add('blocks', 'professional_id', 'INTEGER'); // vazio = vale para todas (feriado, por exemplo)
    add('appointments', 'professional_id', 'INTEGER NOT NULL DEFAULT 1');
    add('appointments', 'reward_used', 'INTEGER NOT NULL DEFAULT 0');
    add('appointments', 'reward_service', 'TEXT');
    add('services', 'reward_ok', 'INTEGER NOT NULL DEFAULT 0');
    add('sessions', 'role', "TEXT NOT NULL DEFAULT 'owner'");
    add('sessions', 'professional_id', 'INTEGER NOT NULL DEFAULT 1');
    // A Lihn é a profissional nº 1 e faz todos os serviços que já existem
    if (!db.prepare('SELECT 1 FROM professionals WHERE id = 1').get()) {
      db.prepare("INSERT INTO professionals(id, name, color, sort) VALUES (1, 'Lihn', '#5a2d1f', 0)").run();
    }
    db.exec('INSERT OR IGNORE INTO professional_services(professional_id, service_id) SELECT 1, id FROM services');
    db.exec("UPDATE services SET reward_ok = 1 WHERE category = 'Tradicionais'");
    // Telefones num formato só (sem o 55 do Brasil na frente), para a fidelidade somar certo
    db.exec("UPDATE appointments SET client_phone = substr(client_phone, 3) WHERE length(client_phone) >= 12 AND substr(client_phone, 1, 2) = '55'");
  },

  // ↓ novas migrações entram aqui ↓
];

const currentVersion = Number(db.prepare('PRAGMA user_version').get().user_version);
if (currentVersion > MIGRATIONS.length) {
  throw new Error(
    `O banco de dados é de uma versão MAIS NOVA do sistema (v${currentVersion}) do que este código (v${MIGRATIONS.length}). ` +
    'Para não estragar os dados, o sistema não vai iniciar. Atualize o código para a versão mais recente.'
  );
}
if (currentVersion < MIGRATIONS.length) {
  if (!isNewDatabase) {
    const file = backupNow(`antes-da-v${MIGRATIONS.length}`);
    console.log(`Cópia de segurança feita antes de atualizar a estrutura: ${path.basename(file)}`);
  }
  for (let v = currentVersion; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      MIGRATIONS[v]();
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  console.log(`Estrutura do banco na versão ${MIGRATIONS.length}.`);
}

const DEFAULTS = {
  studio_name: 'Ateliê Lihn',
  welcome_text: 'Beleza, cuidado e autoestima. Escolha o serviço, o dia e o horário que preferir. Será um prazer cuidar de você!',
  whatsapp: '47992626290',
  address: 'Rua Almirante Barroso, nº 45, sala 03 (em cima da Ótica Du & Edu) · Vila Nova · Blumenau/SC',
  instagram: 'lihn.nail',
  payment_info: 'Aceitamos cartões, dinheiro e Pix',
  color: '#5a2d1f',
  slot_step: '30',
  min_advance_hours: '2',
  max_days_ahead: '60',
  require_approval: '1',
  loyalty_enabled: '1',
  loyalty_every: '5',
};

const PRIVATE_KEYS = new Set(['admin_password']);

export function getSettings() {
  const s = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) {
    if (!PRIVATE_KEYS.has(r.key)) s[r.key] = r.value;
  }
  return s;
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

// ---- Senhas (guardadas embaralhadas, nunca em texto puro) ----
export function hashSecret(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(plain), salt, 64).toString('hex')}`;
}
export function checkSecret(plain, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(plain), salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

// Senha da dona (Lihn)
export function setPassword(plain) {
  setSetting('admin_password', hashSecret(plain));
}
export function verifyPassword(plain) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get();
  return checkSecret(plain, row?.value);
}

// Telefone num formato único: só números, sem o 55 do Brasil na frente
export function normPhone(v) {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  return d;
}

// ---- Primeira vez: cria senha, serviços e horários de exemplo ----
const firstRun = !db.prepare("SELECT 1 FROM settings WHERE key = 'admin_password'").get();
if (firstRun) {
  let pw = process.env.ADMIN_PASSWORD;
  if (!pw) {
    pw = crypto.randomBytes(5).toString('hex');
    console.log(`\n==========================================\n  Senha inicial do painel: ${pw}\n==========================================\n`);
  }
  setPassword(pw);

  if (!db.prepare('SELECT 1 FROM services LIMIT 1').get()) {
    // Serviços do catálogo do Ateliê Lihn (editáveis no painel)
    const ins = db.prepare('INSERT INTO services(category, name, description, duration, price, sort) VALUES(?, ?, ?, ?, ?, ?)');
    [
      ['Tradicionais', 'Mão', 'Corte, lixamento no formato desejado, cutilagem, hidratação das cutículas e esmaltação', 45, 30],
      ['Tradicionais', 'Pé', 'Corte, lixamento, cutilagem, hidratação e esmaltação', 60, 45],
      ['Tradicionais', 'Pé e Mão', 'Manicure e pedicure completas, com hidratação e esmaltação', 105, 70],
      ['Tradicionais', 'Spa dos Pés', 'Escalda-pés, esfoliação, remoção de calosidades, máscara hidratante e massagem', 75, 70],
      ['Gel', 'Alongamento Tradicional', 'Alongamento em gel no formato à sua escolha, cor lisa ou francesinha', 150, 100],
      ['Gel', 'Alongamento Decorado', 'Alongamento em gel com nail art personalizada, pedrarias e detalhes', 180, 120],
      ['Gel', 'Blindagem / Esmaltação em Gel', 'Camada de gel fortalecedora sobre a unha natural, com brilho que dura semanas', 90, 80],
    ].forEach((s, i) => ins.run(s[0], s[1], s[2], s[3], s[4], i));
    db.exec('INSERT OR IGNORE INTO professional_services(professional_id, service_id) SELECT 1, id FROM services');
    db.exec("UPDATE services SET reward_ok = 1 WHERE category = 'Tradicionais'");
  }

  if (!db.prepare('SELECT 1 FROM work_hours LIMIT 1').get()) {
    // Segunda a sexta 9h às 18h, sábado 9h às 13h
    const ins = db.prepare('INSERT INTO work_hours(weekday, start_time, end_time) VALUES(?, ?, ?)');
    for (const wd of [1, 2, 3, 4, 5]) ins.run(wd, '09:00', '18:00');
    ins.run(6, '09:00', '13:00');
  }
}

db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
db.prepare('DELETE FROM customer_sessions WHERE expires < ?').run(Date.now());
