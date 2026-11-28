# GymIO — migração Prisma → Drizzle

O backend passa a usar **somente Drizzle** (Pool `pg` + `drizzle-orm`), numa única conexão: `backend/db/index.js`.

## Como aplicar
Na pasta `backend`:
   ```powershell
   npm install        # remove o Prisma do node_modules e atualiza o package-lock.json (faça commit dele)
   npm test           # 91 testes
   npm run db:check   # conecta no banco real
   npm run dev
   ```


## O que mudou
- `db/schema.js` foi reescrito para **espelhar o banco real** (antes tinha IDs `serial` e colunas que não existem no banco).
  Conferido com `drizzle-kit generate`: "No schema changes" contra o snapshot do banco.
- Repositories de `auth`, `pessoas`, `funcionarios`, `acesso` e `dashboard` reescritos em Drizzle.

## Atenção
- **Nunca rode `drizzle-kit push`** no banco compartilhado. Use `npm run db:generate` e revise o SQL.
