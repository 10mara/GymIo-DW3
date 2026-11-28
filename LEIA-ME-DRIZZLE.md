# GymIO — migração Prisma → Drizzle

O backend passa a usar **somente Drizzle** (Pool `pg` + `drizzle-orm`), numa única conexão: `backend/db/index.js`.

## Como aplicar
1. Aplique o zip por cima do repositório, **sobrescrevendo todos os arquivos** (ele só traz arquivos que devem ser trocados).
   Na raiz do repositório (`...\GymIo-DW3`), no PowerShell:
   ```powershell
   tar -xf "$HOME\Downloads\gymio-drizzle.zip" -C .
   ```
   Isso substitui os arquivos do zip e não apaga nenhum outro. Evite copiar e colar pastas inteiras: o Windows pode
   perguntar arquivo por arquivo e deixar os antigos (foi assim que `db/schema.js`, `db/index.js`, `server.js` e
   `errorMiddleware.js` ficaram para trás).
   Se faltar algum arquivo do projeto original: `git ls-files -d | ForEach-Object { git restore -- $_ }`.
2. **Apague** o que sobrou do Prisma:
   - `backend/prisma/` (pasta inteira)
   - `backend/src/config/prisma.js`
3. Na pasta `backend`:
   ```powershell
   npm install        # remove o Prisma do node_modules e atualiza o package-lock.json (faça commit dele)
   npm test           # 91 testes
   npm run db:check   # conecta no banco real
   npm run dev
   ```
4. No `.env` nada é obrigatório mudar. Se você usava `?schema=public&connection_limit=2` na `DATABASE_URL`, continua funcionando
   (`connection_limit` vira o tamanho do pool; `schema` é ignorado). Veja `backend/.env.example`.

## O que mudou
- `db/schema.js` foi reescrito para **espelhar o banco real** (antes tinha IDs `serial` e colunas que não existem no banco).
  Conferido com `drizzle-kit generate`: "No schema changes" contra o snapshot do banco.
- Repositories de `auth`, `pessoas`, `funcionarios`, `acesso` e `dashboard` reescritos em Drizzle.
  **Services, controllers, rotas e serializers não mudaram** (mesmas funções, mesmos formatos de resposta).
- `src/utils/dbHelpers.js`: conversão `Date` ⇄ `"AAAA-MM-DD"` nas bordas dos repositories.
- `errorMiddleware`: traduz erros do Postgres (CPF/e-mail duplicado → 409 etc.) e **não vaza** query/parâmetros nos logs.
- `server.js` exporta `app` (usado nos testes de integração) e só sobe com `node src/server.js`.
- Testes: 43 → 91. Os que simulavam o Prisma agora rodam o Drizzle de verdade sobre um driver falso (`tests/helpers/fakeDb.js`).

## Atenção
- **Nunca rode `drizzle-kit push`** no banco compartilhado. Use `npm run db:generate` e revise o SQL.
- **Não testado contra o Supabase real** (o ambiente de desenvolvimento aqui não tem rede): rode `npm run db:check` e navegue pelas telas.
- Se aparecer erro de certificado SSL, veja o comentário `DB_SSL_REJECT_UNAUTHORIZED` no `.env.example`.
- `config/database.js` (legado) ainda abre um 2º pool lendo `DB_HOST/DB_USER/...` e é usado por `models/conta.js` e
  `models/movimentacaoFinanceira.js`. Para ter uma conexão só, troque nesses dois models `require("../config/database")`
  por `require("../db")`.
