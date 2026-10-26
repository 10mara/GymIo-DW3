const { and, eq, isNull } = require("drizzle-orm");
const { db, schema } = require("../../../db");
const { CAMPOS_DATA, doBanco, primeiro, inserirUm, atualizarUm } = require("../../utils/dbHelpers");

const { funcionario, pessoa, cargo } = schema;

// Funcionário ativo cuja pessoa também não foi excluída (inner join: a pessoa precisa existir).
const consultaDetalhada = () =>
  db
    .select({
      f: funcionario,
      p: {
        id: pessoa.id, nome: pessoa.nome, cpf: pessoa.cpf, dataNascimento: pessoa.dataNascimento,
        telefone: pessoa.telefone, email: pessoa.email, endereco: pessoa.endereco,
      },
      c: cargo,
    })
    .from(funcionario)
    .innerJoin(pessoa, eq(pessoa.id, funcionario.pessoaId))
    .leftJoin(cargo, eq(cargo.id, funcionario.cargoId));

// { ...funcionario, pessoa: {...}, cargo: { id, nomeCargo } | null }
const paraDetalhe = ({ f, p, c }) => ({
  ...doBanco(f, CAMPOS_DATA.funcionario),
  pessoa: doBanco(p, CAMPOS_DATA.pessoa),
  cargo: c ? { id: c.id, nomeCargo: c.nomeCargo } : null,
});

const ativos = and(isNull(funcionario.deletedAt), isNull(pessoa.deletedAt));

const findAll = async () => (await consultaDetalhada().where(ativos)).map(paraDetalhe);

const findById = async (id) => {
  const linha = primeiro(await consultaDetalhada().where(and(eq(funcionario.id, id), ativos)).limit(1));
  return linha ? paraDetalhe(linha) : null;
};

const findAtivoBasico = async (id) =>
  primeiro(
    await db
      .select({ id: funcionario.id })
      .from(funcionario)
      .where(and(eq(funcionario.id, id), isNull(funcionario.deletedAt)))
      .limit(1),
  );

const findPessoaAtiva = async (id) =>
  primeiro(await db.select({ id: pessoa.id }).from(pessoa).where(and(eq(pessoa.id, id), isNull(pessoa.deletedAt))).limit(1));

const findCargoAtivo = async (id) =>
  primeiro(await db.select({ id: cargo.id }).from(cargo).where(and(eq(cargo.id, id), isNull(cargo.deletedAt))).limit(1));

const findFuncionarioDaPessoa = async (pessoaId) =>
  primeiro(
    await db
      .select({ id: funcionario.id })
      .from(funcionario)
      .where(and(eq(funcionario.pessoaId, pessoaId), isNull(funcionario.deletedAt)))
      .limit(1),
  );

const create = (data) => inserirUm(db, funcionario, data, CAMPOS_DATA.funcionario);

const update = (id, data) => atualizarUm(db, funcionario, id, data, CAMPOS_DATA.funcionario);

const softDelete = (id) => atualizarUm(db, funcionario, id, { deletedAt: new Date(), status: "Inativo" });

module.exports = {
  findAll, findById, findAtivoBasico, findPessoaAtiva, findCargoAtivo,
  findFuncionarioDaPessoa, create, update, softDelete,
};
