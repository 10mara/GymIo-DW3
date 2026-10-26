/**
 * ============================================================
 * SCHEMA DRIZZLE — GymIO
 * ============================================================
 * Espelha o banco REAL do Supabase (introspectado em drizzle/schema.ts e drizzle/meta/0000_snapshot.json):
 * chaves UUID, tipos de data/hora e políticas RLS idênticos ao banco.
 *
 * ⚠️ Não "evolua" este arquivo à mão em direção a um schema novo e rode `drizzle-kit push`
 * no banco compartilhado: o push tenta recriar colunas (ex.: uuid -> serial) e APAGA dados.
 * Para versionar mudanças use `npm run db:generate`, revise o SQL e só então aplique.
 *
 * Convenções de tipo (mantidas por compatibilidade com o código existente):
 *  - date            -> string "AAAA-MM-DD"
 *  - timestamp/tz    -> Date (instantes)
 *  - timestamp s/ tz -> Date, lido e gravado como UTC (hora_entrada, hora_saida, delete_at...)
 *  - numeric         -> string (converta com Number() ao responder)
 */
const {
  pgTable,
  pgPolicy,
  uuid,
  text,
  varchar,
  integer,
  numeric,
  date,
  timestamp,
  foreignKey,
  unique,
} = require("drizzle-orm/pg-core");
const { relations, sql } = require("drizzle-orm");

// Política permissiva "liberar tudo" que já existe no Supabase (precisa constar aqui para o
// drizzle-kit não tentar removê-la).
const liberarTudo = (nome) =>
  pgPolicy(nome, { as: "permissive", for: "all", to: ["public"], using: sql`true`, withCheck: sql`true` });
const liberarTudoSemRegra = (nome) =>
  pgPolicy(nome, { as: "permissive", for: "all", to: ["public"] });

const id = () => uuid("id").defaultRandom().primaryKey().notNull();
const deletedAt = () => timestamp("deleted_at", { withTimezone: true });

/* ------------------------------ cadastro ------------------------------ */

const cargo = pgTable(
  "cargo",
  {
    id: id(),
    nomeCargo: text("nome_cargo").notNull(),
    salarioBase: numeric("salario_base", { precision: 10, scale: 2 }),
    deletedAt: deletedAt(),
  },
  () => [liberarTudo("all")],
);

const pessoa = pgTable(
  "pessoa",
  {
    id: id(),
    nome: text("nome").notNull(),
    cpf: varchar("cpf", { length: 14 }).notNull(),
    dataNascimento: date("data_nascimento"),
    telefone: text("telefone"),
    email: text("email"),
    endereco: text("endereco"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    deletedAt: deletedAt(),
    password: text("password"),
    passwordResetToken: text("password_reset_token"),
    // O nome da coluna no banco tem este erro de digitação ("passeword"); mantido para espelhar o banco.
    passwordResetExpires: timestamp("passeword_reset_expires"),
    authId: uuid("auth_id"),
  },
  (t) => [
    unique("pessoa_cpf_key").on(t.cpf),
    unique("pessoa_email_key").on(t.email),
    liberarTudo("Liberar tudo pessoa"),
    liberarTudoSemRegra("liberar tudo pessoa"),
  ],
);

const plano = pgTable(
  "plano",
  {
    id: id(),
    nomePlano: text("nome_plano").notNull(),
    descricao: text("descricao"),
    valor: numeric("valor", { precision: 10, scale: 2 }).notNull(),
    duracaoMeses: integer("duracao_meses"),
    deletedAt: deletedAt(),
  },
  () => [liberarTudo("liberar tudo plano")],
);

const aluno = pgTable(
  "aluno",
  {
    id: id(),
    pessoaId: uuid("pessoa_id"),
    status: text("status").default("ativo"),
    dataMatricula: date("data_matricula").default(sql`CURRENT_DATE`),
    deletedAt: deletedAt(),
  },
  (t) => [
    foreignKey({ columns: [t.pessoaId], foreignColumns: [pessoa.id], name: "aluno_pessoa_id_fkey" }).onDelete("cascade"),
    liberarTudo("Liberar tudo aluno"),
    liberarTudoSemRegra("liberar tudo aluno"),
  ],
);

const funcionario = pgTable(
  "funcionario",
  {
    id: id(),
    pessoaId: uuid("pessoa_id"),
    cargoId: uuid("cargo_id"),
    dataAdmissao: date("data_admissao").default(sql`CURRENT_DATE`),
    ctps: varchar("ctps", { length: 20 }),
    deletedAt: deletedAt(),
    status: text("status"),
  },
  (t) => [
    foreignKey({ columns: [t.cargoId], foreignColumns: [cargo.id], name: "funcionario_cargo_id_fkey" }),
    foreignKey({ columns: [t.pessoaId], foreignColumns: [pessoa.id], name: "funcionario_pessoa_id_fkey" }).onDelete("cascade"),
    liberarTudo("all"),
  ],
);

const assinatura = pgTable(
  "assinatura",
  {
    id: id(),
    alunoId: uuid("aluno_id"),
    planoId: uuid("plano_id"),
    dataInicio: date("data_inicio").default(sql`CURRENT_DATE`),
    dataFim: date("data_fim"),
    statusAssinatura: text("status_assinatura"),
    deletedAt: deletedAt(),
    dataAssinatura: date("data_assinatura"),
  },
  (t) => [
    foreignKey({ columns: [t.alunoId], foreignColumns: [aluno.id], name: "assinatura_aluno_id_fkey" }),
    foreignKey({ columns: [t.planoId], foreignColumns: [plano.id], name: "assinatura_plano_id_fkey" }),
    liberarTudo("Liberar tudo assinatura"),
    liberarTudoSemRegra("liberar tudo assinatura"),
  ],
);

/* ------------------------------ operação ------------------------------ */

const acesso = pgTable(
  "acesso",
  {
    id: id(),
    alunoId: uuid("aluno_id"),
    dataHoraAcesso: timestamp("data_hora_acesso", { withTimezone: true }).defaultNow(),
    tipoAcesso: text("tipo_acesso"),
    deletedAt: deletedAt(),
    // `timestamp` SEM fuso no banco: o Drizzle lê/grava como UTC.
    horaEntrada: timestamp("hora_entrada"),
    horaSaida: timestamp("hora_saida"),
  },
  (t) => [
    foreignKey({ columns: [t.alunoId], foreignColumns: [aluno.id], name: "acesso_aluno_id_fkey" }),
    liberarTudo("all"),
  ],
);

const controlePonto = pgTable(
  "controle_ponto",
  {
    id: id(),
    funcionarioId: uuid("funcionario_id"),
    entrada: timestamp("entrada", { withTimezone: true }).defaultNow(),
    saida: timestamp("saida", { withTimezone: true }),
    deletedAt: deletedAt(),
  },
  (t) => [
    foreignKey({ columns: [t.funcionarioId], foreignColumns: [funcionario.id], name: "controle_ponto_funcionario_id_fkey" }),
    liberarTudo("all"),
  ],
);

const equipamento = pgTable(
  "equipamento",
  {
    id: id(),
    nomeEquipamento: text("nome_equipamento").notNull(),
    dataAquisicao: date("data_aquisicao"),
    statusConservacao: text("status_conservacao"),
    deletedAt: deletedAt(),
    codigo: text("codigo"),
    categoria: text("categoria"),
    fabricante: text("fabricante"),
    modelo: text("modelo"),
    garantia: date("garantia"),
    localizacao: text("localizacao"),
    observacoes: text("observacoes"),
  },
  () => [liberarTudo("all")],
);

const manutencaoEquipamento = pgTable(
  "manutencao_equipamento",
  {
    id: id(),
    equipamentoId: uuid("equipamento_id"),
    funcionarioId: uuid("funcionario_id"),
    dataManutencao: date("data_manutencao").default(sql`CURRENT_DATE`),
    descricaoServico: text("descricao_servico"),
    custo: numeric("custo", { precision: 10, scale: 2 }),
    deletedAt: deletedAt(),
    dataFinalizacao: date("data_finalizacao"),
    tipoManutencao: text("tipo_manutencao"),
    tecnico: text("tecnico"),
  },
  (t) => [
    foreignKey({ columns: [t.equipamentoId], foreignColumns: [equipamento.id], name: "manutencao_equipamento_equipamento_id_fkey" }),
    foreignKey({ columns: [t.funcionarioId], foreignColumns: [funcionario.id], name: "manutencao_equipamento_funcionario_id_fkey" }),
    liberarTudo("all"),
  ],
);

/* ------------------------------ financeiro ------------------------------ */

// RLS ligado no banco, porém sem políticas (por isso o .enableRLS() explícito).
const conta = pgTable("conta", {
  id: id(),
  saldo: numeric("saldo").notNull(),
  data: date("data"),
  deleteAt: timestamp("delete_at"),
}).enableRLS();

const movimentacaoFinanceira = pgTable(
  "movimentacao_financeira",
  {
    id: id(),
    tipoMovimentacao: text("tipo_movimentacao"),
    valor: numeric("valor", { precision: 10, scale: 2 }).notNull(),
    dataMovimentacao: timestamp("data_movimentacao", { withTimezone: true }).defaultNow(),
    descricao: text("descricao"),
    assinaturaId: uuid("assinatura_id"),
    manutencaoId: uuid("manutencao_id"),
    deletedAt: deletedAt(),
    contaId: uuid("conta_id").notNull(),
    alunoId: uuid("aluno_id"),
    vencimento: date("vencimento"),
    status: text("status").default("Pendente"),
    categoria: text("categoria"),
  },
  (t) => [
    foreignKey({ columns: [t.alunoId], foreignColumns: [aluno.id], name: "movimentacao_financeira_aluno_id_fkey" }),
    foreignKey({ columns: [t.assinaturaId], foreignColumns: [assinatura.id], name: "movimentacao_financeira_assinatura_id_fkey" }),
    foreignKey({ columns: [t.contaId], foreignColumns: [conta.id], name: "movimentacao_financeira_conta_id_fkey" }),
    foreignKey({ columns: [t.manutencaoId], foreignColumns: [manutencaoEquipamento.id], name: "movimentacao_financeira_manutencao_id_fkey" }),
  ],
).enableRLS();

/* ------------------------------ relações ------------------------------ */

const pessoaRelations = relations(pessoa, ({ many }) => ({
  alunos: many(aluno),
  funcionarios: many(funcionario),
}));

const cargoRelations = relations(cargo, ({ many }) => ({
  funcionarios: many(funcionario),
}));

const planoRelations = relations(plano, ({ many }) => ({
  assinaturas: many(assinatura),
}));

const alunoRelations = relations(aluno, ({ one, many }) => ({
  pessoa: one(pessoa, { fields: [aluno.pessoaId], references: [pessoa.id] }),
  assinaturas: many(assinatura),
  acessos: many(acesso),
  movimentacoes: many(movimentacaoFinanceira),
}));

const funcionarioRelations = relations(funcionario, ({ one, many }) => ({
  pessoa: one(pessoa, { fields: [funcionario.pessoaId], references: [pessoa.id] }),
  cargo: one(cargo, { fields: [funcionario.cargoId], references: [cargo.id] }),
  pontos: many(controlePonto),
  manutencoes: many(manutencaoEquipamento),
}));

const assinaturaRelations = relations(assinatura, ({ one, many }) => ({
  aluno: one(aluno, { fields: [assinatura.alunoId], references: [aluno.id] }),
  plano: one(plano, { fields: [assinatura.planoId], references: [plano.id] }),
  movimentacoes: many(movimentacaoFinanceira),
}));

const acessoRelations = relations(acesso, ({ one }) => ({
  aluno: one(aluno, { fields: [acesso.alunoId], references: [aluno.id] }),
}));

const controlePontoRelations = relations(controlePonto, ({ one }) => ({
  funcionario: one(funcionario, { fields: [controlePonto.funcionarioId], references: [funcionario.id] }),
}));

const equipamentoRelations = relations(equipamento, ({ many }) => ({
  manutencoes: many(manutencaoEquipamento),
}));

const manutencaoEquipamentoRelations = relations(manutencaoEquipamento, ({ one, many }) => ({
  equipamento: one(equipamento, { fields: [manutencaoEquipamento.equipamentoId], references: [equipamento.id] }),
  funcionario: one(funcionario, { fields: [manutencaoEquipamento.funcionarioId], references: [funcionario.id] }),
  movimentacoes: many(movimentacaoFinanceira),
}));

const contaRelations = relations(conta, ({ many }) => ({
  movimentacoes: many(movimentacaoFinanceira),
}));

const movimentacaoFinanceiraRelations = relations(movimentacaoFinanceira, ({ one }) => ({
  aluno: one(aluno, { fields: [movimentacaoFinanceira.alunoId], references: [aluno.id] }),
  assinatura: one(assinatura, { fields: [movimentacaoFinanceira.assinaturaId], references: [assinatura.id] }),
  conta: one(conta, { fields: [movimentacaoFinanceira.contaId], references: [conta.id] }),
  manutencao: one(manutencaoEquipamento, { fields: [movimentacaoFinanceira.manutencaoId], references: [manutencaoEquipamento.id] }),
}));

module.exports = {
  cargo,
  pessoa,
  plano,
  aluno,
  funcionario,
  assinatura,
  acesso,
  controlePonto,
  equipamento,
  manutencaoEquipamento,
  conta,
  movimentacaoFinanceira,

  pessoaRelations,
  cargoRelations,
  planoRelations,
  alunoRelations,
  funcionarioRelations,
  assinaturaRelations,
  acessoRelations,
  controlePontoRelations,
  equipamentoRelations,
  manutencaoEquipamentoRelations,
  contaRelations,
  movimentacaoFinanceiraRelations,
};
