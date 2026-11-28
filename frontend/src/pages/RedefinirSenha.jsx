import React, { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Lock, Eye, EyeOff } from "lucide-react";
import "../styles/auth.css";
import authService from "../services/authService";

// Tela aberta pelo link do e-mail: /redefinir-senha?token=...
export default function RedefinirSenha() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";

  const [senha, setSenha] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [showSenha, setShowSenha] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErro("");

    if (senha.length < 6) {
      setErro("A senha deve ter pelo menos 6 caracteres.");
      return;
    }
    if (senha !== confirmar) {
      setErro("As senhas não coincidem.");
      return;
    }

    try {
      setEnviando(true);
      await authService.redefinirSenha({ token, senha, confirmar });
      setShowSuccess(true);
    } catch (error) {
      setErro(error.response?.data?.erro || "Erro ao redefinir a senha.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="auth-container">

      {/* ESQUERDA */}
      <div className="auth-left">
        <div className="auth-logo">GymIO</div>

        <h1>Gerencie sua academia com inteligência</h1>
        <p>
          Sistema completo para controle de alunos, financeiro, acesso e
          equipamentos.
        </p>
      </div>

      {/* DIREITA */}
      <div className="auth-right">
        <div className="auth-box">
          <h2>Redefinir senha</h2>

          {!token ? (
            <>
              <p>Link inválido. Solicite um novo na tela de login.</p>
              <button className="auth-button" onClick={() => navigate("/")}>
                Voltar para o login
              </button>
            </>
          ) : (
            <>
              <p>Crie uma nova senha para acessar o sistema</p>

              <form onSubmit={handleSubmit}>

                <div className="auth-input-group">
                  <Lock />
                  <input
                    type={showSenha ? "text" : "password"}
                    placeholder="Nova senha (mín. 6 caracteres)"
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                  />
                  <span onClick={() => setShowSenha(!showSenha)}>
                    {showSenha ? <EyeOff size={18} /> : <Eye size={18} />}
                  </span>
                </div>

                <div className="auth-input-group">
                  <Lock />
                  <input
                    type={showSenha ? "text" : "password"}
                    placeholder="Confirme a nova senha"
                    value={confirmar}
                    onChange={(e) => setConfirmar(e.target.value)}
                  />
                </div>

                {erro && <p className="auth-erro">{erro}</p>}

                <div className="auth-link" onClick={() => navigate("/")}>
                  Voltar para o login
                </div>

                <button className="auth-button" disabled={enviando}>
                  {enviando ? "Salvando..." : "Salvar nova senha"}
                </button>

              </form>
            </>
          )}
        </div>
      </div>

      {/* MODAL SUCESSO */}
      {showSuccess && (
        <div className="modal-overlay">
          <div className="modal-success">

            <div className="check">✔</div>

            <h3>Senha redefinida!</h3>
            <p>Agora é só entrar com a sua nova senha.</p>

            <button
              className="btn-primary"
              onClick={() => navigate("/", { replace: true })}
            >
              Ir para o login
            </button>

          </div>
        </div>
      )}

    </div>
  );
}
