const { and, eq, isNull, or, asc, desc } = require("drizzle-orm");
const { db, schema } = require("../../../db");
const { CAMPOS_DATA, doBanco, primeiro, igualSemCaixa, inserirUm, atualizarUm } = require("../../utils/dbHelpers");

const { pessoa, funcionario, cargo } = schema;

/** Funcionário mais recente (não excluído) da pessoa, com o cargo: { ...funcionario, cargo: { id, nomeCargo } | null } */
async function funcionarioAtual(pessoaId) {
  const linha = primeiro(
    await db
      .select({ f: funcionario, c: cargo })
      .from(funcionario)
      .leftJoin(cargo, eq(cargo.id, funcionario.cargoId))
      .where(and(eq(funcionario.pessoaId, pessoaId), isNull(funcionario.deletedAt)))
      .orderBy(desc(funcionario.dataAdmissao), asc(funcionario.id))
      .limit(1),
  );
  if (!linha) return null;
  return {
    ...doBanco(linha.f, CAMPOS_DATA.funcionario),
    cargo: linha.c ? { id: linha.c.id, nomeCargo: linha.c.nomeCargo } : null,
  };
}

/** Anexa `funcionarios: [...]` à pessoa (mesmo formato que o service espera). */
async function comFuncionario(linhaPessoa) {
  if (!linhaPessoa) return null;
  const atual = await funcionarioAtual(linhaPessoa.id);
  return { ...doBanco(linhaPessoa, CAMPOS_DATA.pessoa), funcionarios: atual ? [atual] : [] };
}

const findPessoaByEmail = async (email) =>
  comFuncionario(
    primeiro(
      await db
        .select()
        .from(pessoa)
        .where(and(igualSemCaixa(pessoa.email, email), isNull(pessoa.deletedAt)))
        .limit(1),
    ),
  );

const findPessoaById = async (id) =>
  comFuncionario(
    primeiro(await db.select().from(pessoa).where(and(eq(pessoa.id, id), isNull(pessoa.deletedAt))).limit(1)),
  );

// Inclui excluídos de propósito: CPF/e-mail são únicos no banco mesmo após exclusão lógica.
const findPessoaByCpfOrEmail = async (cpf, email) =>
  primeiro(
    await db
      .select({ id: pessoa.id })
      .from(pessoa)
      .where(or(eq(pessoa.cpf, cpf), igualSemCaixa(pessoa.email, email)))
      .limit(1),
  );

const findCargoByName = async (nome) =>
  primeiro(
    await db
      .select({ id: cargo.id, nomeCargo: cargo.nomeCargo })
      .from(cargo)
      .where(and(igualSemCaixa(cargo.nomeCargo, nome), isNull(cargo.deletedAt)))
      .limit(1),
  );

const updatePasswordHash = async (id, hash) => {
  await atualizarUm(db, pessoa, id, { password: hash });
  return { id };
};

/* ----------------------------- esqueci a senha ----------------------------- */

/** Grava o hash (SHA-256) do token de redefinição e quando ele expira. O token puro nunca vai ao banco. */
const salvarTokenRedefinicao = async (id, tokenHash, expiraEm) => {
  await atualizarUm(db, pessoa, id, { passwordResetToken: tokenHash, passwordResetExpires: expiraEm });
  return { id };
};

/** Pessoa (não excluída) dona do token, com o funcionário anexado. A validade é conferida no service. */
const findPessoaByResetToken = async (tokenHash) =>
  comFuncionario(
    primeiro(
      await db
        .select()
        .from(pessoa)
        .where(and(eq(pessoa.passwordResetToken, tokenHash), isNull(pessoa.deletedAt)))
        .limit(1),
    ),
  );

/** Troca a senha e invalida o token (uso único). */
const redefinirSenha = async (id, hash) => {
  await atualizarUm(db, pessoa, id, { password: hash, passwordResetToken: null, passwordResetExpires: null });
  return { id };
};

// Criação atômica: pessoa + funcionário (ou nada).
const createPessoaFuncionario = ({ pessoa: dadosPessoa, funcionario: dadosFuncionario }) =>
  db.transaction(async (tx) => {
    const criada = await inserirUm(tx, pessoa, dadosPessoa, CAMPOS_DATA.pessoa);
    await inserirUm(tx, funcionario, { pessoaId: criada.id, ...dadosFuncionario }, CAMPOS_DATA.funcionario);
    return { id: criada.id, nome: criada.nome, cpf: criada.cpf, email: criada.email, telefone: criada.telefone };
  });

module.exports = {
  findPessoaByEmail,
  findPessoaById,
  findPessoaByCpfOrEmail,
  findCargoByName,
  updatePasswordHash,
  createPessoaFuncionario,
  salvarTokenRedefinicao,
  findPessoaByResetToken,
  redefinirSenha,
};
