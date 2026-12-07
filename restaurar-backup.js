// Restaura uma cópia de segurança. Use com o sistema PARADO.
//   node restaurar-backup.js                -> lista as cópias disponíveis
//   node restaurar-backup.js NOME_DO_ARQUIVO -> restaura aquela cópia
// Antes de restaurar, o banco atual é guardado em backups/ (nada se perde).
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.resolve('dados');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DB_FILE = path.join(DATA_DIR, 'agenda.db');

const files = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort() : [];
const chosen = process.argv[2];

if (!chosen) {
  console.log('Cópias disponíveis (a mais recente por último):');
  for (const f of files) console.log(`  ${f}`);
  console.log('\nPara restaurar: node restaurar-backup.js NOME_DO_ARQUIVO');
  process.exit(0);
}

const source = fs.existsSync(chosen) ? chosen : path.join(BACKUP_DIR, path.basename(chosen));
if (!fs.existsSync(source)) {
  console.error(`Arquivo não encontrado: ${chosen}`);
  process.exit(1);
}

const pad = (n) => String(n).padStart(2, '0');
const d = new Date();
const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

if (fs.existsSync(DB_FILE)) {
  const safety = path.join(BACKUP_DIR, `agenda_${stamp}_antes-de-restaurar.db`);
  fs.copyFileSync(DB_FILE, safety);
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(DB_FILE + ext)) fs.copyFileSync(DB_FILE + ext, safety + ext);
  console.log(`Banco atual guardado em: backups/${path.basename(safety)}`);
}
for (const ext of ['-wal', '-shm']) if (fs.existsSync(DB_FILE + ext)) fs.unlinkSync(DB_FILE + ext);
fs.copyFileSync(source, DB_FILE);
console.log(`Restaurado a partir de: ${path.basename(source)}. Pode iniciar o sistema de novo.`);
