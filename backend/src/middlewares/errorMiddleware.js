const AppError = require("../utils/AppError");
const env = require("../config/env");

function notFound(req, res) {
  res.status(404).json({ erro: "Rota não encontrada." });
}

/**
 * O Drizzle embrulha o erro do Postgres em um DrizzleQueryError (o original fica em `.cause`).
 * Aqui procuramos o erro do `pg`: ele é o único com `code` no formato SQLSTATE (5 caracteres).
 */
function erroDoPostgres(err) {
  for (let atual = err, i = 0; atual && i < 5; atual = atual.cause, i += 1) {
    if (typeof atual.code === "string" && /^[0-9A-Z]{5}$/.test(atual.code)) return atual;
  }
  return null;
}

function mensagemUnique(erroPg) {
  const alvo = `${erroPg.constraint ?? ""} ${erroPg.detail ?? ""}`.toLowerCase();
  if (alvo.includes("cpf")) return "Já existe uma pessoa cadastrada com este CPF.";
  if (alvo.includes("email")) return "Já existe uma pessoa cadastrada com este e-mail.";
  return "Já existe um registro com estes dados.";
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ erro: err.message, ...err.extra });
  }

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "JSON inválido no corpo da requisição." });
  }

  const erroPg = erroDoPostgres(err);
  if (erroPg) {
    switch (erroPg.code) {
      case "23505": return res.status(409).json({ erro: mensagemUnique(erroPg) });
      case "23503": return res.status(400).json({ erro: "Referência inválida: registro relacionado não existe." });
      case "22001": return res.status(400).json({ erro: "Algum valor excede o tamanho permitido." });
      case "22P02":
      case "22007":
      case "22008": return res.status(400).json({ erro: "Algum identificador ou valor informado é inválido." });
      case "23502": return res.status(400).json({ erro: "Algum campo obrigatório não foi informado." });
      default: break;
    }
  }

  // Nunca registre/exiba `err.message` de um DrizzleQueryError: ele contém a query e TODOS os
  // parâmetros (CPF, e-mail, hash de senha). Usa-se a causa original, que traz só o motivo.
  const causa = erroPg ?? err.cause ?? err;
  console.error("ERRO NÃO TRATADO:", causa);
  return res.status(500).json({
    erro: "Erro interno do servidor.",
    ...(env.isProd ? {} : { detalhes: causa.message }),
  });
}

module.exports = { notFound, errorHandler };
