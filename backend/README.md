# GymIO — Backend

Node.js + Express + Drizzle ORM, conectado **diretamente** ao PostgreSQL (Supabase).

```
Routes → Controllers → Services → Repositories → Drizzle → PostgreSQL
```

## Como rodar

```bash
cd backend
npm install
npm run dev                 # http://localhost:3002  (Swagger em /api-docs)
npm test                    # testes unitários (não precisam de banco)
```

Nunca versione o `.env`. O `.env.example` só tem placeholders.

## Estrutura

```
db/schema.js               schema Drizzle = espelho do banco real (fonte única; ver aviso abaixo)
db/index.js                 ÚNICA conexão: Pool pg + Drizzle (todos os módulos usam `db` daqui)
src/config/                 env.js
src/middlewares/            authMiddleware, errorMiddleware
src/utils/                  AppError, asyncHandler, validators, date (fuso da academia)
src/modules/<modulo>/       index.js, *.routes, *.controller, *.service, *.repository
```

Cada módulo expõe `index.js` com `{ basePath, router }`; o `src/server.js` carrega os módulos automaticamente.
Regras de negócio ficam no **service**; acesso ao banco só no **repository**. Um módulo usa outro
**pelo service** dele, nunca pelo repository.

## Módulos migrados para a nova arquitetura

| Módulo | Base | Responsável |
|---|---|---|
| Auth | `/api/auth` (login, logout, me, register*) | Ryan |
| Pessoas | `/api/pessoas` | Ryan |
| Funcionários | `/api/funcionarios` | Ryan |
| Controle de Acesso | `/api/acesso` (`/`, `/hoje`, `/aluno/:id`, `/entrada`, `/saida`) | Emanuel |
| Dashboard | `/api/dashboard` (`/resumo`, `/alunos`, `/financeiro`) | Emanuel |

\* `register` exige sessão ativa (só quem já está logado cadastra outro funcionário).

Ainda no formato legado (pastas `controllers/`, `routes/`, `models/`, `db/`; montados pelo bloco `LEGADO`
do `src/server.js`): Planos/Matrículas, Financeiro, Relatórios, Equipamentos, Manutenções. Ao migrar um módulo,
crie `src/modules/<modulo>/`, apague os arquivos legados correspondentes e remova a linha do `LEGADO`.

## Pontos de integração pendentes

- `acesso.repository.findAssinaturasDoAluno` e `dashboard.repository` leem assinaturas/financeiro direto do banco.
  Quando Matrículas (Marjory) e Financeiro (Samara) forem migrados, trocar por chamadas aos services deles.
- `config/database.js` (legado, usado por `models/conta.js` e `models/movimentacaoFinanceira.js`) abre OUTRO pool `pg` lendo `DB_HOST/DB_USER/...`.
  Para ter uma única conexão, trocar nesses models `require("../config/database")` por `require("../db")` (também exporta `pool`).

## Observações de comportamento

- "Hoje", "últimos 7 dias" e "mês atual" usam `APP_TIMEZONE` (padrão `America/Sao_Paulo`), não UTC.
- Acesso: entrada exige aluno `Ativo` + assinatura vigente; tentativas negadas ficam como `bloqueado`;
  após uma saída há intervalo mínimo de 5 min. Registros do mesmo aluno são serializados (lock no Postgres).
- Dashboard conta só **entradas liberadas** como "acessos"; "vencendo hoje" ignora assinaturas canceladas.
- Editar pessoa com a senha vazia ou mascarada (`••••••••`) **mantém** a senha atual.

## Drizzle: schema e migrations

`db/schema.js` espelha o banco real (UUID em todas as tabelas, tipos de data/hora e políticas RLS idênticos).
Quando ele e o banco estão iguais, `npm run db:generate` responde **"No schema changes, nothing to migrate"**.
Se gerar um arquivo `.sql` novo em `drizzle/`, leia-o antes de qualquer coisa: algo no schema divergiu do banco.

- Para mudar o banco: edite `db/schema.js`, rode `npm run db:generate`, **revise o SQL** e aplique com backup.
- **Nunca** rode `drizzle-kit push` no banco compartilhado: ele reescreve colunas e pode apagar dados.
- Colunas `date` chegam como texto `"AAAA-MM-DD"`; os repositories convertem de/para `Date` (`src/utils/dbHelpers.js`).
- `numeric` chega como texto: converta com `Number()` ao responder.
- Colunas `timestamp` **sem fuso** (`hora_entrada`, `hora_saida`) são lidas e gravadas como UTC.

## Esqueci a senha

Rotas: `POST /api/auth/esqueci-senha` e `POST /api/auth/redefinir-senha` (tela no front: `/redefinir-senha?token=...`).

O link vale 30 minutos e só pode ser usado uma vez; no banco fica só o hash (SHA-256) do token,
nas colunas `password_reset_token` e `passeword_reset_expires` da tabela `pessoa`.

**Sem servidor de e-mail (padrão em desenvolvimento):** o link aparece no console do backend e
no modal de sucesso do login ("Modo de teste").

**Para enviar e-mail de verdade:** `npm install nodemailer` e adicione no `.env`:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=seuemail@gmail.com
SMTP_PASS=senha-de-app-do-google
SMTP_FROM="GymIO <seuemail@gmail.com>"
# opcional: RESET_SENHA_MINUTOS=30
```
(No Gmail, `SMTP_PASS` é uma "senha de app", não a senha normal da conta.)
