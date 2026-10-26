const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

function carregar(modulo, responder) {
  const banco = criarBancoFalso(responder);
  stubBanco(banco);
  return { banco, repository: freshRequire(modulo) };
}

test("auth: login busca por e-mail sem diferenciar caixa, só pessoa não excluída, e anexa o funcionário com cargo", async () => {
  const { banco, repository } = carregar("modules/auth/auth.repository.js", (c) => {
    if (/from "pessoa"/.test(c.sql)) return [linha(schema.pessoa, { id: "p1", nome: "Ana", email: "ana@x.com", password: "hash", dataNascimento: "1990-05-17" })];
    if (/from "funcionario"/.test(c.sql)) {
      return [[...linha(schema.funcionario, { id: "f1", pessoaId: "p1", cargoId: "c1", status: "Ativo", dataAdmissao: "2025-01-02" }), "c1", "Gerente", "1500.00", null]];
    }
    return [];
  });

  const pessoa = await repository.findPessoaByEmail("ANA@x.com");

  const [consultaPessoa, consultaFunc] = banco.consultas();
  assert.match(consultaPessoa.sql, /lower\("pessoa"\."email"\) = lower\(\$1\)/);
  assert.match(consultaPessoa.sql, /"pessoa"\."deleted_at" is null/);
  assert.deepEqual(consultaPessoa.values, ["ANA@x.com", 1]);
  assert.match(consultaFunc.sql, /left join "cargo" on "cargo"\."id" = "funcionario"\."cargo_id"/);
  assert.equal(pessoa.password, "hash");
  assert.equal(pessoa.funcionarios[0].status, "Ativo");
  assert.deepEqual(pessoa.funcionarios[0].cargo, { id: "c1", nomeCargo: "Gerente" });
  assert.equal(pessoa.funcionarios[0].dataAdmissao.toISOString(), "2025-01-02T00:00:00.000Z");
});

test("auth: e-mail inexistente devolve null sem consultar funcionários", async () => {
  const { banco, repository } = carregar("modules/auth/auth.repository.js", () => []);
  assert.equal(await repository.findPessoaByEmail("nao@existe.com"), null);
  assert.equal(banco.consultas().length, 1);
});

test("auth: cadastro cria pessoa e funcionário na mesma transação", async () => {
  const { banco, repository } = carregar("modules/auth/auth.repository.js", (c) => {
    if (/^insert into "pessoa"/.test(c.sql)) return [linha(schema.pessoa, { id: "p1", nome: "Ana", cpf: "111", email: "ana@x.com", telefone: "9", password: "hash" })];
    if (/^insert into "funcionario"/.test(c.sql)) return [linha(schema.funcionario, { id: "f1", pessoaId: "p1" })];
    return [];
  });

  const criada = await repository.createPessoaFuncionario({
    pessoa: { nome: "Ana", cpf: "111", email: "ana@x.com", telefone: "9", password: "hash" },
    funcionario: { cargoId: "c1", status: "Ativo", dataAdmissao: new Date("2026-10-23T00:00:00.000Z") },
  });

  assert.deepEqual(banco.chamadas.map((c) => c.sql.split(" ").slice(0, 3).join(" ")), ["begin", 'insert into "pessoa"', 'insert into "funcionario"', "commit"]);
  assert.ok(banco.chamadas[2].values.includes("2026-10-23"));
  assert.ok(banco.chamadas[2].values.includes("p1"));
  assert.deepEqual(criada, { id: "p1", nome: "Ana", cpf: "111", email: "ana@x.com", telefone: "9" });
  assert.ok(!("password" in criada));
});

test("auth: falha ao criar o funcionário desfaz a pessoa (rollback)", async () => {
  const { banco, repository } = carregar("modules/auth/auth.repository.js", (c) => {
    if (/^insert into "pessoa"/.test(c.sql)) return [linha(schema.pessoa, { id: "p1" })];
    if (/^insert into "funcionario"/.test(c.sql)) throw Object.assign(new Error("fk"), { code: "23503" });
    return [];
  });
  await assert.rejects(repository.createPessoaFuncionario({ pessoa: { nome: "A" }, funcionario: { cargoId: "x" } }));
  assert.equal(banco.chamadas.at(-1).sql, "rollback");
});

test("funcionários: lista só ativos de pessoas ativas e devolve pessoa/cargo aninhados", async () => {
  const { banco, repository } = carregar("modules/funcionarios/funcionarios.repository.js", () => [[
    ...linha(schema.funcionario, { id: "f1", pessoaId: "p1", cargoId: "c1", status: "Ativo", dataAdmissao: "2025-01-02", ctps: "123" }),
    "p1", "Ana", "111", "1990-05-17", "9", "ana@x.com", "Rua A",
    ...linha(schema.cargo, { id: "c1", nomeCargo: "Gerente", salarioBase: "1500.00" }),
  ]]);

  const [func] = await repository.findAll();

  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /inner join "pessoa" on "pessoa"\."id" = "funcionario"\."pessoa_id" left join "cargo"/);
  assert.match(consulta.sql, /"funcionario"\."deleted_at" is null and "pessoa"\."deleted_at" is null/);
  assert.equal(func.ctps, "123");
  assert.equal(func.dataAdmissao.toISOString(), "2025-01-02T00:00:00.000Z");
  assert.equal(func.pessoa.nome, "Ana");
  assert.equal(func.pessoa.dataNascimento.toISOString(), "1990-05-17T00:00:00.000Z");
  assert.deepEqual(func.cargo, { id: "c1", nomeCargo: "Gerente" });

  const serializer = freshRequire("modules/funcionarios/funcionarios.serializer.js");
  const detalhe = serializer.toDetalhe(func);
  assert.equal(detalhe.data_admissao, "2025-01-02");
  assert.equal(detalhe.pessoa.data_nascimento, "1990-05-17");
  assert.deepEqual(detalhe.cargo, { id: "c1", nome_cargo: "Gerente" });
});

test("funcionários: exclusão lógica grava deletedAt e status Inativo; id inexistente -> 404", async () => {
  const achou = carregar("modules/funcionarios/funcionarios.repository.js", () => [linha(schema.funcionario, { id: "f1", status: "Inativo" })]);
  await achou.repository.softDelete("f1");
  assert.match(achou.banco.consultas()[0].sql, /^update "funcionario" set "deleted_at" = \$1, "status" = \$2 where/);
  assert.equal(achou.banco.consultas()[0].values[1], "Inativo");

  const nao = carregar("modules/funcionarios/funcionarios.repository.js", () => []);
  await assert.rejects(nao.repository.softDelete("x"), (e) => e.status === 404);
});
