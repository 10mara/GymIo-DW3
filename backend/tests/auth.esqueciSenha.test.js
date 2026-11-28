/**
 * Esqueci a senha, de ponta a ponta: HTTP real -> controller -> service -> repository -> Drizzle.
 * O "banco" falso guarda a senha e o token em memória para dar para seguir o fluxo inteiro:
 * pedir link -> redefinir -> logar com a senha nova.
 */
const { stubBanco, freshRequire } = require("./helpers/setup");
const { criarBancoFalso, linha, schema } = require("./helpers/fakeDb");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const ANA = { id: "22222222-2222-4222-8222-222222222222", nome: "Ana", email: "ana@x.com", telefone: "9", cpf: "11111111111" };

const estado = {};
function reiniciar() {
  Object.assign(estado, { password: "senha-antiga", token: null, expira: null, statusFuncionario: "Ativo" });
}
reiniciar();

const linhaAna = () => linha(schema.pessoa, { ...ANA, password: estado.password, passwordResetToken: estado.token, passwordResetExpires: estado.expira });

/** Lê `set "col" = $1, "col2" = $2` e aplica no estado. */
function aplicarUpdate(c) {
  const colunas = [...c.sql.split(" where ")[0].matchAll(/"(\w+)" = \$(\d+)/g)];
  for (const [, coluna, n] of colunas) {
    const valor = c.values[Number(n) - 1];
    if (coluna === "password") estado.password = valor;
    if (coluna === "password_reset_token") estado.token = valor;
    // Como o Postgres faz com `timestamp` (sem fuso): descarta o "Z" e devolve "AAAA-MM-DD HH:MM:SS.mmm".
    if (coluna === "passeword_reset_expires") {
      estado.expira = valor == null ? null : String(valor).replace("T", " ").replace("Z", "");
    }
  }
}

const banco = criarBancoFalso((c) => {
  if (/^update "pessoa"/.test(c.sql)) {
    aplicarUpdate(c);
    return [linhaAna()];
  }
  if (/from "pessoa"/.test(c.sql) && /lower\("pessoa"\."email"\) = lower\(\$1\)/.test(c.sql)) {
    return c.values[0].toLowerCase() === ANA.email ? [linhaAna()] : [];
  }
  if (/from "pessoa"/.test(c.sql) && /"pessoa"\."password_reset_token" = \$1/.test(c.sql)) {
    return estado.token && c.values[0] === estado.token ? [linhaAna()] : [];
  }
  if (/from "pessoa"/.test(c.sql) && /"pessoa"\."id" = \$1/.test(c.sql)) {
    return c.values[0] === ANA.id ? [linhaAna()] : [];
  }
  if (/from "funcionario" left join "cargo"/.test(c.sql)) {
    return [[...linha(schema.funcionario, { id: "f1", pessoaId: ANA.id, cargoId: "c1", status: estado.statusFuncionario, dataAdmissao: "2025-01-02" }), "c1", "Gerente", "1500", null]];
  }
  return [];
});
stubBanco(banco);

const { app } = freshRequire("server.js");
let servidor;
let base;

test.before(async () => {
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(() => new Promise((ok) => servidor.close(ok)));
test.beforeEach(reiniciar);

// Silencia o "[E-MAIL NÃO ENVIADO]" do mailer durante os testes.
const logOriginal = console.log;
test.before(() => { console.log = () => {}; });
test.after(() => { console.log = logOriginal; });

const post = (caminho, corpo) =>
  fetch(base + caminho, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });

const tokenDoLink = (link) => new URL(link).searchParams.get("token");

test("esqueci-senha: e-mail cadastrado gera link e grava só o HASH do token, com validade", async () => {
  const antes = Date.now();
  const r = await post("/api/auth/esqueci-senha", { email: "ANA@x.com" });
  assert.equal(r.status, 200);
  const corpo = await r.json();

  assert.match(corpo.mensagem, /Se o e-mail estiver cadastrado/);
  assert.match(corpo.linkRedefinicao, /^http:\/\/localhost:5173\/redefinir-senha\?token=[0-9a-f]{64}$/);

  const token = tokenDoLink(corpo.linkRedefinicao);
  assert.equal(estado.token, crypto.createHash("sha256").update(token).digest("hex"));
  assert.notEqual(estado.token, token);
  const expira = new Date(`${estado.expira.replace(" ", "T")}Z`).getTime();
  assert.ok(expira > antes + 29 * 60 * 1000 && expira <= Date.now() + 30 * 60 * 1000 + 1000);
});

test("esqueci-senha: e-mail inexistente responde igual (não revela quem tem conta) e não grava nada", async () => {
  const r = await post("/api/auth/esqueci-senha", { email: "nao@existe.com" });
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.match(corpo.mensagem, /Se o e-mail estiver cadastrado/);
  assert.equal(corpo.linkRedefinicao, undefined);
  assert.equal(estado.token, null);
});

test("esqueci-senha: funcionário inativo não recebe link", async () => {
  estado.statusFuncionario = "Inativo";
  const corpo = await (await post("/api/auth/esqueci-senha", { email: ANA.email })).json();
  assert.equal(corpo.linkRedefinicao, undefined);
  assert.equal(estado.token, null);
});

test("esqueci-senha: e-mail vazio ou inválido -> 400", async () => {
  assert.equal((await post("/api/auth/esqueci-senha", {})).status, 400);
  assert.equal((await post("/api/auth/esqueci-senha", { email: "nao-e-email" })).status, 400);
});

test("fluxo completo: pedir link -> redefinir -> login com a senha nova; token não vale de novo", async () => {
  const { linkRedefinicao } = await (await post("/api/auth/esqueci-senha", { email: ANA.email })).json();
  const token = tokenDoLink(linkRedefinicao);

  const r = await post("/api/auth/redefinir-senha", { token, senha: "nova123", confirmar: "nova123" });
  assert.equal(r.status, 200);
  assert.match((await r.json()).mensagem, /Senha redefinida com sucesso/);
  assert.match(estado.password, /^\$2[aby]\$/, "a senha nova é gravada com bcrypt");
  assert.equal(estado.token, null);
  assert.equal(estado.expira, null);

  const login = await post("/api/auth/login", { email: ANA.email, senha: "nova123" });
  assert.equal(login.status, 200);
  assert.equal((await post("/api/auth/login", { email: ANA.email, senha: "senha-antiga" })).status, 401);

  const deNovo = await post("/api/auth/redefinir-senha", { token, senha: "outra123", confirmar: "outra123" });
  assert.equal(deNovo.status, 400);
});

test("redefinir-senha: token expirado -> 400 e a senha não muda", async () => {
  const { linkRedefinicao } = await (await post("/api/auth/esqueci-senha", { email: ANA.email })).json();
  // Formato em que o pg devolve timestamp sem fuso (UTC): "AAAA-MM-DD HH:MM:SS.mmm"
  estado.expira = new Date(Date.now() - 60 * 1000).toISOString().replace("T", " ").replace("Z", "");

  const r = await post("/api/auth/redefinir-senha", { token: tokenDoLink(linkRedefinicao), senha: "nova123", confirmar: "nova123" });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /inválido ou expirado/);
  assert.equal(estado.password, "senha-antiga");
});

test("redefinir-senha: validações de senha e token", async () => {
  const { linkRedefinicao } = await (await post("/api/auth/esqueci-senha", { email: ANA.email })).json();
  const token = tokenDoLink(linkRedefinicao);

  const casos = [
    [{ senha: "nova123", confirmar: "nova123" }, /Link de redefinição inválido/],
    [{ token: "a".repeat(64), senha: "nova123", confirmar: "nova123" }, /inválido ou expirado/],
    [{ token, senha: "123", confirmar: "123" }, /pelo menos 6/],
    [{ token, senha: "nova123", confirmar: "outra12" }, /não coincidem/],
  ];
  for (const [corpo, erro] of casos) {
    const r = await post("/api/auth/redefinir-senha", corpo);
    assert.equal(r.status, 400);
    assert.match((await r.json()).erro, erro);
  }
  assert.equal(estado.password, "senha-antiga");
});
