// Uso: node reset-senha.js NOVA_SENHA
// Troca a senha do painel e desconecta todos os aparelhos.
import { db, setPassword } from './src/db.js';

const nova = process.argv[2];
if (!nova || nova.length < 6) {
  console.log('Uso: node reset-senha.js NOVA_SENHA   (mínimo 6 caracteres)');
  process.exit(1);
}
setPassword(nova);
db.exec('DELETE FROM sessions');
console.log('Senha do painel trocada com sucesso.');
