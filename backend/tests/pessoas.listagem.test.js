const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

function carregar(responder) {
  const banco = criarBancoFalso(responder);
  stubBanco(banco);
  return { banco, repository: freshRequire("modules/pessoas/pessoas.repository.js") };
}

test("listagem de alunos filtra pessoas sem vínculo ativo de aluno", async () => {
  const { banco, repository } = carregar(() => []);

  await repository.findAll();
  await repository.findAll("aluno");

  const [todas, soAlunos] = banco.consultas();
  assert.doesNotMatch(todas.sql, /exists/i);
  assert.match(soAlunos.sql, /exists \(select 1 from "aluno" where \("aluno"\."pessoa_id" = "pessoa"\."id" and "aluno"\."deleted_at" is null\)\)/);
  assert.match(todas.sql, /"pessoa"\."deleted_at" is null/);
  assert.match(todas.sql, /order by "pessoa"\."created_at" desc nulls last, "pessoa"\."id" desc/);
});

test("listagem monta aluno, assinatura mais recente, plano e funcionário com 4 consultas no máximo", async () => {
  const { banco, repository } = carregar((chamada) => {
    if (/from "pessoa"/.test(chamada.sql)) {
      return [
        linha(schema.pessoa, { id: "p1", nome: "Ana", cpf: "11111111111", dataNascimento: "1990-05-17", createdAt: "2026-10-01 10:00:00+00", password: "hash" }),
        linha(schema.pessoa, { id: "p2", nome: "Beto", cpf: "22222222222" }),
      ];
    }
    if (/from "aluno"/.test(chamada.sql)) {
      return [linha(schema.aluno, { id: "al1", pessoaId: "p1", status: "ativo", dataMatricula: "2026-09-10" })];
    }
    if (/from "funcionario"/.test(chamada.sql)) {
      return [linha(schema.funcionario, { id: "f2", pessoaId: "p2", cargoId: "c1", dataAdmissao: "2025-01-02", status: "Ativo" })];
    }
    if (/from "assinatura"/.test(chamada.sql)) {
      // as duas assinaturas do aluno chegam da mais recente para a mais antiga; vale a primeira
      return [
        [...linha(schema.assinatura, { id: "s2", alunoId: "al1", planoId: "pl1", statusAssinatura: "Ativo", dataAssinatura: "2026-10-01", dataInicio: "2026-10-01" }), "Plano Ouro"],
        [...linha(schema.assinatura, { id: "s1", alunoId: "al1", planoId: "pl0", statusAssinatura: "Cancelado", dataAssinatura: "2026-09-10" }), "Plano Prata"],
      ];
    }
    return [];
  });

  const pessoas = await repository.findAll();

  assert.equal(banco.consultas().length, 4);
  assert.match(banco.consultas()[1].sql, /"pessoa_id" in \(\$1, \$2\)/);
  const [ana, beto] = pessoas;

  assert.equal(ana.nome, "Ana");
  assert.equal(ana.dataNascimento.toISOString(), "1990-05-17T00:00:00.000Z");
  assert.equal(ana.alunos.length, 1);
  assert.equal(ana.alunos[0].dataMatricula.toISOString(), "2026-09-10T00:00:00.000Z");
  assert.equal(ana.alunos[0].assinaturas.length, 1);
  assert.equal(ana.alunos[0].assinaturas[0].id, "s2");
  assert.deepEqual(ana.alunos[0].assinaturas[0].plano, { nomePlano: "Plano Ouro" });
  assert.equal(ana.alunos[0].assinaturas[0].dataAssinatura.toISOString(), "2026-10-01T00:00:00.000Z");
  assert.deepEqual(ana.funcionarios, []);

  assert.deepEqual(beto.alunos, []);
  assert.equal(beto.funcionarios[0].dataAdmissao.toISOString(), "2025-01-02T00:00:00.000Z");

  // O serializer existente consome exatamente esse formato.
  const serializer = freshRequire("modules/pessoas/pessoas.serializer.js");
  const item = serializer.toListItem(ana);
  assert.equal(item.plano, "Plano Ouro");
  assert.equal(item.matricula, "2026-09-10");
  assert.equal(item.dataNascimento, "1990-05-17");
  assert.equal(item.isAluno, true);
});

test("sem pessoas, não faz consultas extras", async () => {
  const { banco, repository } = carregar(() => []);
  assert.deepEqual(await repository.findAll(), []);
  assert.equal(banco.consultas().length, 1);
});

test("criação grava pessoa, aluno e assinatura numa única transação, com datas como AAAA-MM-DD", async () => {
  const { banco, repository } = carregar((chamada) => {
    if (/^insert into "pessoa"/.test(chamada.sql)) return [linha(schema.pessoa, { id: "p1", nome: "Ana", cpf: "11111111111" })];
    if (/^insert into "aluno"/.test(chamada.sql)) return [linha(schema.aluno, { id: "al1", pessoaId: "p1", dataMatricula: "2026-10-21", status: "Ativo" })];
    if (/^insert into "assinatura"/.test(chamada.sql)) return [linha(schema.assinatura, { id: "s1", alunoId: "al1" })];
    return [];
  });
  const dia = new Date("2026-10-21T00:00:00.000Z");

  const criada = await repository.createCompleta({
    pessoa: { nome: "Ana", cpf: "11111111111", dataNascimento: new Date("1990-05-17T00:00:00.000Z") },
    aluno: { status: "Ativo", dataMatricula: dia },
    assinatura: { planoId: "pl1", statusAssinatura: "Ativo", dataInicio: dia, dataAssinatura: dia },
    funcionario: null,
  });

  const sqls = banco.chamadas.map((c) => c.sql.split(" ").slice(0, 3).join(" "));
  assert.deepEqual(sqls, ["begin", "insert into \"pessoa\"", "insert into \"aluno\"", "insert into \"assinatura\"", "commit"]);
  assert.ok(banco.chamadas[1].values.includes("1990-05-17"));
  assert.ok(banco.chamadas[2].values.includes("2026-10-21"));
  assert.ok(banco.chamadas[2].values.includes("p1"));
  assert.equal(criada.id, "p1");
  assert.equal(criada.alunos[0].id, "al1");
  assert.deepEqual(criada.funcionarios, []);
});

test("atualizar sem nenhum campo preenchido apenas lê a linha (o Drizzle recusaria um UPDATE vazio)", async () => {
  const { banco, repository } = carregar(() => [linha(schema.pessoa, { id: "p1", nome: "Ana" })]);

  const pessoa = await repository.updatePessoa("p1", { nome: undefined, email: undefined });

  assert.equal(pessoa.nome, "Ana");
  assert.match(banco.consultas()[0].sql, /^select/);
});

test("exclusão lógica da pessoa propaga para alunos, assinaturas e funcionários", async () => {
  const { banco, repository } = carregar((chamada) => {
    if (/^update "pessoa"/.test(chamada.sql)) return [linha(schema.pessoa, { id: "p1" })];
    if (/^select "id" from "aluno"/.test(chamada.sql)) return [["al1"]];
    if (/^update "aluno"/.test(chamada.sql)) return [linha(schema.aluno, { id: "al1" })];
    return [];
  });
  const agora = new Date("2026-10-23T12:00:00.000Z");

  await repository.transaction((tx) => repository.softDeleteCompleto("p1", agora, tx));

  const tabelas = banco.consultas().map((c) => (c.sql.match(/^(?:update|select .*? from) "(\w+)"/) || [])[1]);
  assert.deepEqual(tabelas, ["pessoa", "aluno", "assinatura", "aluno", "funcionario"]);
  const funcionarios = banco.consultas().at(-1);
  assert.match(funcionarios.sql, /set "deleted_at" = \$1, "status" = \$2 where/);
  assert.deepEqual(funcionarios.values.slice(0, 2), ["2026-10-23T12:00:00.000Z", "Inativo"]);
});

test("serializer mantém datas e IDs ausentes como null", () => {
  const serializer = freshRequire("modules/pessoas/pessoas.serializer.js");
  const item = serializer.toListItem({ id: "pessoa-id", nome: "Ana", alunos: [], funcionarios: [] });

  assert.equal(item.matricula, null);
  assert.equal(item.plano_id, null);
  assert.equal(item.cargo_id, null);
  assert.equal(item.data_admissao, null);
});
