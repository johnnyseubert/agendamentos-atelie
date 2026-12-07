# Agenda do Ateliê Lihn

Sistema de agendamento online. Tem duas páginas:

| Endereço | Para quem | O que faz |
|---|---|---|
| `/` | Clientes | Escolhem serviço, profissional, dia e horário e agendam. Podem criar conta (WhatsApp + senha de 4 números) para ver horários e a fidelidade |
| `/admin` | A Lihn e a equipe (cada uma com sua senha) | A Lihn vê e ajusta tudo; outra profissional vê só a própria agenda |

É um programa Node.js sem dependências externas. Os dados ficam num arquivo SQLite dentro de um volume do Docker.

---

## Para quem vai instalar no servidor

> ### ⚠️ Os agendamentos das clientes NÃO podem ser perdidos
> Eles ficam no volume Docker **`agenda-atelie-dados`**, separado do código. Regras de ouro:
> - O volume é **externo**: `docker compose down -v` **não** consegue apagá-lo. Mesmo assim, **nunca** rode `docker volume rm agenda-atelie-dados` nem `docker volume prune` sem conferir.
> - **Nunca** apague a pasta `/data` de dentro do container.
> - Atualizações de código que mexem na estrutura do banco são feitas por **migrações** (`src/db.js`, lista `MIGRATIONS`): só se **adiciona** no final, nunca se altera ou apaga uma existente.
> - Se o código for **mais antigo** que o banco (voltar versão), o sistema se recusa a iniciar em vez de estragar os dados.

### Servidor com outros sistemas: cuidado com o `docker prune`
- `docker system prune`, `docker system prune -a`, `docker image prune -a`, `docker builder prune`: **seguros** para a agenda (não tocam em volumes com nome). Se apagarem a imagem, o próximo `docker compose up -d --build` refaz.
- `docker system prune --volumes` e `docker volume prune` (sem `-a`): **seguros** no Docker 23 ou mais novo (só apagam volumes anônimos). Confira a versão com `docker version`.
- `docker volume prune -a` (ou `--all`): **PERIGOSO**. Apaga todo volume com nome que não esteja ligado a um container, e isso inclui a agenda se ela estiver parada nesse momento. Se precisar usar, rode **sempre** com o filtro:
  ```bash
  docker volume prune -a --filter "label!=manter"
  ```
  O volume da agenda é criado com a etiqueta `manter=sim` (passo 1), então esse filtro o deixa em paz. Use a mesma etiqueta nos volumes dos outros sistemas que não podem ser apagados.

### 1. Subir (primeira vez)
Copie a pasta inteira para o servidor e, dentro dela:

```bash
cp .env.example .env
nano .env                                  # troque ADMIN_PASSWORD por uma senha boa
docker volume create --label manter=sim agenda-atelie-dados   # cria o "cofre" dos dados (só uma vez, nunca mais)
docker compose up -d --build
```

O sistema fica em `http://IP-DO-SERVIDOR:3000`. Para mudar a porta, edite `ports` no `docker-compose.yml` (ex.: `"8080:3000"`).

> A senha do `.env` só vale na **primeira** subida. Depois, a Lihn troca pelo painel (aba **Ajustes**).

### 2. Colocar no ar com endereço e HTTPS (importante)
As clientes vão acessar pela internet, então coloque um proxy reverso com HTTPS na frente (Caddy, Nginx Proxy Manager, Traefik ou Cloudflare Tunnel). Exemplo com Caddy:

```
agenda.seudominio.com.br {
    reverse_proxy localhost:3000
}
```

O proxy precisa repassar o cabeçalho `X-Forwarded-Proto` (Caddy e NPM já fazem isso). Assim o cookie de login fica marcado como seguro.

### 3. Atualizar depois de mudanças no código
Substitua os arquivos do código (pode sobrescrever a pasta, o `.env` fica) e rode:
```bash
docker compose up -d --build
```
O que acontece sozinho:
1. O container antigo é desligado com calma (termina de gravar e fecha o banco).
2. O novo sobe usando **o mesmo volume** `agenda-atelie-dados`, com todos os agendamentos.
3. Se a versão nova mudar a estrutura do banco, o sistema **faz uma cópia de segurança antes** (`backups/agenda_..._antes-da-vN.db`) e só então aplica a mudança.

Conferir depois de atualizar:
```bash
docker compose logs --tail 20 agenda
```

### 4. Cópias de segurança
**Automáticas (já funcionando):** uma por dia, uma ao atualizar a estrutura e uma a cada download pelo painel. Ficam em `/data/backups` dentro do volume, guardadas por 60 dias.

**Fora do servidor (recomendado):** as cópias automáticas ficam no mesmo disco. Para se proteger de pane no disco, copie para outro lugar 1x por semana (ou ponha no `crontab`):
```bash
docker run --rm -v agenda-atelie-dados:/data -v "$PWD":/b alpine \
  tar czf /b/agenda-backup-$(date +%F).tar.gz -C /data .
```
A Lihn também pode baixar uma cópia pelo painel (**Ajustes → Seus dados**).

**Restaurar uma cópia:**
```bash
docker compose stop agenda
docker compose run --rm agenda node restaurar-backup.js                  # lista as cópias
docker compose run --rm agenda node restaurar-backup.js agenda_2026-12-20_030000_diario.db
docker compose up -d
```
O banco atual é guardado antes de restaurar, então dá para voltar atrás.

Para restaurar o arquivo `.tar.gz` de fora do servidor:
```bash
docker compose stop agenda
docker run --rm -v agenda-atelie-dados:/data -v "$PWD":/b alpine tar xzf /b/agenda-backup-AAAA-MM-DD.tar.gz -C /data
docker compose up -d
```

### 5. Esqueceu a senha do painel?
```bash
docker compose exec agenda node reset-senha.js NovaSenha123
```
Isso troca a senha da **Lihn**. A senha de outra profissional a Lihn troca pelo painel (aba **Equipe**). Se uma **cliente** esquecer a senha de 4 números, a Lihn toca em **Zerar senha** na aba **Clientes** e a cliente cria outra.

### 6. Ver erros
```bash
docker compose logs -f agenda
```

---

## Para a Lihn: como usar o painel

Entre em **seusite/admin** com a sua senha. Dica: no celular, abra o painel e use "Adicionar à tela inicial" para ele virar um ícone, como um aplicativo.

- **Agenda**: o calendário mostra um laçinho nos dias com cliente. Toque num dia para ver a lista. Toque em **+ Novo agendamento** para marcar alguém que te chamou no WhatsApp. Cada agendamento tem os botões WhatsApp, Editar, Cancelar e, depois do dia, **Não veio** (não conta para a fidelidade). Com mais de uma profissional, os botões **Todas / Lihn / …** no topo filtram a agenda.
- **Clientes**: lista de todas as clientes, com o cartão fidelidade de cada uma (🎁 quando tem procedimento grátis). Aqui você liga/desliga a **fidelidade** e escolhe **a cada quantos atendimentos** a cliente ganha um grátis (padrão: 5). Só contam atendimentos **confirmados que já aconteceram**.
- **Serviços**: mude nome, preço, duração e descrição. Desmarque "Mostrar para as clientes" para esconder um serviço sem apagar. Marque **"Vale como procedimento grátis"** nos serviços que podem ser o brinde da fidelidade.
- **Horários**: o expediente de cada dia da semana. Pode ter mais de uma faixa por dia (ex.: pausa para almoço). Com mais de uma profissional, escolha de quem são os horários no topo.
- **Folgas**: feche um dia inteiro (feriado, férias) ou só algumas horas. Escolha **para quem**: todas (o ateliê fecha) ou só uma profissional. Também dá para **abrir um dia extra** (ex.: um domingo).
- **Equipe**: cadastre outra profissional, escolha **os serviços que ela faz** e crie uma **senha** para ela. Ela entra no mesmo painel escolhendo o nome dela e vê **só a agenda dela**. Se ela sair do ateliê, desmarque **"Atendendo"** (o histórico continua guardado).
- **Ajustes**: nome, WhatsApp, endereço, cor, regras da agenda, e o **link para mandar às clientes**. Aqui você também escolhe se quer **aprovar cada agendamento** antes de confirmar.
