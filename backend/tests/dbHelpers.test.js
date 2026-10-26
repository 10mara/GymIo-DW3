require("./helpers/setup");
const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

const h = freshRequire("utils/dbHelpers.js");

test("datas: Date UTC <-> 'AAAA-MM-DD' sem depender do fuso do servidor", () => {
  const dia = new Date("2026-10-21T00:00:00.000Z");
  assert.equal(h.dataParaBanco(dia), "2026-10-21");
  assert.equal(h.dataParaBanco("2026-10-21"), "2026-10-21");
  assert.equal(h.dataParaBanco(null), null);
  assert.equal(h.dataParaBanco(undefined), undefined);
  assert.equal(h.dataDoBanco("2026-10-21").toISOString(), "2026-10-21T00:00:00.000Z");
  assert.equal(h.dataDoBanco(null), null);
});

test("paraBanco/doBanco convertem só os campos informados e não alteram o original", () => {
  const original = { dataFim: new Date("2026-12-31T00:00:00.000Z"), outro: new Date("2026-01-01T00:00:00.000Z"), nome: "x" };
  const convertido = h.paraBanco(original, ["dataFim", "ausente"]);
  assert.equal(convertido.dataFim, "2026-12-31");
  assert.ok(convertido.outro instanceof Date);
  assert.ok(original.dataFim instanceof Date);
  assert.ok("ausente" in convertido === false);

  const lida = h.doBanco({ dataInicio: "2026-10-01", dataFim: null }, ["dataInicio", "dataFim"]);
  assert.equal(lida.dataInicio.toISOString(), "2026-10-01T00:00:00.000Z");
  assert.equal(lida.dataFim, null);
});

test("a data não muda quando o processo roda em fuso negativo (America/Sao_Paulo)", () => {
  const { spawnSync } = require("node:child_process");
  const codigo = `
    const h = require(${JSON.stringify(require.resolve("../src/utils/dbHelpers.js"))});
    const d = h.dataDoBanco("2026-10-21");
    process.stdout.write(h.dataParaBanco(d));`;
  const saida = spawnSync(process.execPath, ["-e", codigo], { env: { ...process.env, TZ: "America/Sao_Paulo" }, encoding: "utf8" });
  assert.equal(saida.stdout, "2026-10-21");
});

test("igualSemCaixa/contemSemCaixa geram SQL parametrizado", () => {
  const banco = criarBancoFalso(() => []);
  const { PgDialect } = require("drizzle-orm/pg-core");
  const dialeto = new PgDialect();
  const igual = dialeto.sqlToQuery(h.igualSemCaixa(schema.pessoa.email, "A@b.com"));
  assert.equal(igual.sql, 'lower("pessoa"."email") = lower($1)');
  assert.deepEqual(igual.params, ["A@b.com"]);
  const contem = dialeto.sqlToQuery(h.contemSemCaixa(schema.pessoa.nome, "100%_x\\"));
  assert.match(contem.sql, /"pessoa"\."nome" ilike \$1/);
  assert.deepEqual(contem.params, ["%100\\%\\_x\\\\%"]);
  assert.ok(banco);
});

test("atualizarUm: ignora undefined, grava null e devolve 404 quando o id não existe", async () => {
  const banco = criarBancoFalso(() => [linha(schema.aluno, { id: "al1", status: "Ativo", dataMatricula: "2026-10-21" })]);
  const aluno = await h.atualizarUm(banco.db, schema.aluno, "al1", { status: undefined, dataMatricula: new Date("2026-10-21T00:00:00.000Z"), deletedAt: null }, ["dataMatricula"]);
  assert.equal(aluno.dataMatricula.toISOString(), "2026-10-21T00:00:00.000Z");
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /^update "aluno" set "data_matricula" = \$1, "deleted_at" = \$2 where/);
  assert.deepEqual(consulta.values.slice(0, 2), ["2026-10-21", null]);

  const vazio = criarBancoFalso(() => []);
  await assert.rejects(h.atualizarUm(vazio.db, schema.aluno, "x", { status: "Ativo" }), (e) => e.status === 404);
  await assert.rejects(h.atualizarUm(vazio.db, schema.aluno, "x", {}), (e) => e.status === 404);
});

test("inserirUm: campos undefined usam o default do banco", async () => {
  const banco = criarBancoFalso(() => [linha(schema.aluno, { id: "al1" })]);
  await h.inserirUm(banco.db, schema.aluno, { pessoaId: "p1", status: undefined, dataMatricula: undefined });
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /^insert into "aluno" \("id", "pessoa_id", "status", "data_matricula", "deleted_at"\) values \(default, \$1, default, default, default\)/);
  assert.deepEqual(consulta.values, ["p1"]);
});
