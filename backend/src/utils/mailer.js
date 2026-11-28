/**
 * Envio de e-mail do sistema (hoje: só o link de "esqueci a senha").
 *
 * - Com SMTP configurado no .env (SMTP_HOST, SMTP_USER, SMTP_PASS...) e o pacote `nodemailer`
 *   instalado (`npm install nodemailer`), o e-mail é enviado de verdade.
 * - Sem isso (caso comum em desenvolvimento), o conteúdo é mostrado no console do backend,
 *   para dar para testar o fluxo inteiro sem servidor de e-mail.
 */
const env = require("../config/env");

let transporter = null;

function criarTransporter() {
  if (!env.smtp.host) return null;
  let nodemailer;
  try {
    nodemailer = require("nodemailer");
  } catch {
    console.warn("SMTP_HOST definido, mas o pacote nodemailer não está instalado (npm install nodemailer).");
    return null;
  }
  return nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
  });
}

/** true quando o e-mail sai de verdade (SMTP configurado e nodemailer instalado). */
function emailConfigurado() {
  if (!transporter) transporter = criarTransporter();
  return Boolean(transporter);
}

async function enviarEmail({ para, assunto, texto, html }) {
  if (!emailConfigurado()) {
    console.log(`\n[E-MAIL NÃO ENVIADO — SMTP não configurado]\nPara: ${para}\nAssunto: ${assunto}\n${texto}\n`);
    return { enviado: false };
  }
  await transporter.sendMail({ from: env.smtp.from, to: para, subject: assunto, text: texto, html });
  return { enviado: true };
}

module.exports = { enviarEmail, emailConfigurado };
