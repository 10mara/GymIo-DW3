const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");

function carregar(responder) {
  const banco = criarBancoFalso(responder);
  stubBanco(banco);
  return { banco, repository: freshRequire("modules/acesso/acesso.repository.js") };
}

test("agrega entradas no banco com intervalo limitado e sem trazer eventos individuais", async () => {
  const { banco, repository } = carregar(() => [{ dia: "2026-10-21", hora: 18, total: 8 }]);
  const desde = new Date("2026-10-15T03:00:00.000Z");
  const ate = new Date("2026-10-22T03:00:00.000Z");

  const resultado = await repository.resumirEntradasDashboard(desde, ate);

  assert.deepEqual(resultado, [{ dia: "2026-10-21", hora: 18, total: 8 }]);
  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /COUNT\(\*\)::int AS total/);
  assert.match(consulta.sql, /data_hora_acesso >= \$3::timestamptz/);
  assert.match(consulta.sql, /data_hora_acesso < \$4::timestamptz/);
  // Instantes vão como ISO UTC com cast explícito: o resultado não depende do fuso do servidor.
  assert.deepEqual(consulta.values, [
    "America/Sao_Paulo", "America/Sao_Paulo", "2026-10-15T03:00:00.000Z", "2026-10-22T03:00:00.000Z",
  ]);
});

test("histórico: junta aluno e pessoa, ordena do mais recente e converte horários para Date (UTC)", async () => {
  const { banco, repository } = carregar(() => [
    [
      ...linha(schema.acesso, {
        id: "a1", alunoId: "al1", dataHoraAcesso: "2026-10-21 18:30:00+00", tipoAcesso: "entrada",
        horaEntrada: "2026-10-21 18:30:00", horaSaida: null,
      }),
      "al1", "ativo", "p1", "Ana Souza", "123.456.789-00",
    ],
    [...linha(schema.acesso, { id: "a2", alunoId: null, tipoAcesso: "bloqueado" }), null, null, null, null, null],
  ]);

  const acessos = await repository.findAll({ tipo: "entrada", busca: "Ana", desde: new Date("2026-10-01T00:00:00.000Z") }, 50);

  const [consulta] = banco.consultas();
  assert.match(consulta.sql, /left join "aluno" on "aluno"\."id" = "acesso"\."aluno_id" left join "pessoa" on "pessoa"\."id" = "aluno"\."pessoa_id"/);
  assert.match(consulta.sql, /"acesso"\."deleted_at" is null/);
  assert.match(consulta.sql, /ilike/);
  assert.match(consulta.sql, /order by "acesso"\."data_hora_acesso" desc nulls last, "acesso"\."id" desc limit \$\d+/);
  assert.ok(consulta.values.includes("%Ana%"));
  assert.ok(consulta.values.includes("entrada"));
  assert.ok(consulta.values.includes("2026-10-01T00:00:00.000Z"));
  assert.equal(consulta.values.at(-1), 50);

  assert.equal(acessos[0].dataHoraAcesso.toISOString(), "2026-10-21T18:30:00.000Z");
  assert.equal(acessos[0].horaEntrada.toISOString(), "2026-10-21T18:30:00.000Z"); // timestamp SEM fuso lido como UTC
  assert.equal(acessos[0].horaSaida, null);
  assert.deepEqual(acessos[0].aluno, {
    id: "al1", status: "ativo", pessoa: { id: "p1", nome: "Ana Souza", cpf: "123.456.789-00" },
  });
  assert.equal(acessos[1].aluno, null);
});

test("busca escapa curingas digitados pelo usuário (% e _)", async () => {
  const { banco, repository } = carregar(() => []);
  await repository.findAll({ busca: "50%_a" });
  assert.ok(banco.consultas()[0].values.includes("%50\\%\\_a%"));
});

test("registrar saída grava horário em UTC e falha com 404 se o acesso não existe", async () => {
  const { banco, repository } = carregar((chamada) =>
    /^update/i.test(chamada.sql) ? [linha(schema.acesso, { id: "a1", horaSaida: "2026-10-21 20:00:00" })] : []);
  const agora = new Date("2026-10-21T20:00:00.000Z");

  const atualizado = await repository.updateSaida("a1", agora);
  assert.equal(atualizado.horaSaida.toISOString(), "2026-10-21T20:00:00.000Z");
  assert.match(banco.consultas()[0].sql, /^update "acesso" set "hora_saida" = \$1 where "acesso"\."id" = \$2 returning/);
  assert.deepEqual(banco.consultas()[0].values, ["2026-10-21T20:00:00.000Z", "a1"]);

  const vazio = carregar(() => []);
  await assert.rejects(vazio.repository.updateSaida("inexistente", agora), (e) => e.status === 404);
});

test("lock por aluno: o lock consultivo roda dentro da transação, antes da função", async () => {
  const { banco, repository } = carregar(() => []);
  const ordem = [];

  const retorno = await repository.comLockDoAluno("aluno-1", async (tx) => {
    ordem.push("fn");
    assert.ok(tx && typeof tx.select === "function");
    return "ok";
  });

  assert.equal(retorno, "ok");
  const sqls = banco.chamadas.map((c) => c.sql);
  assert.equal(sqls[0], "begin");
  assert.match(sqls[1], /pg_advisory_xact_lock\(hashtext\(\$1::text\)\)/);
  assert.deepEqual(banco.chamadas[1].values, ["aluno-1"]);
  assert.equal(sqls.at(-1), "commit");
  assert.deepEqual(ordem, ["fn"]);
});

test("entrada aberta: procura entrada com horaEntrada e sem horaSaida", async () => {
  const { banco, repository } = carregar(() => [["ent-1"]]);
  assert.deepEqual(await repository.findEntradaAberta("al1"), { id: "ent-1" });
  const { sql } = banco.consultas()[0];
  assert.match(sql, /"hora_entrada" is not null/);
  assert.match(sql, /"hora_saida" is null/);
  assert.match(sql, /order by "acesso"\."hora_entrada" desc limit \$3/);
});
