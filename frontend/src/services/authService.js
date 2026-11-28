import api from "./api";


const authService = {
  login: async ({ email, senha }) => {
    const response = await api.post("/auth/login", {
      email,
      senha,
    });

    return response.data;
  },

  register: async (dados) => {
    const response = await api.post("/auth/register", dados);

    return response.data;
  },

  // Esqueci a senha: envia o link de redefinição para o e-mail
  esqueciSenha: async (email) => {
    const response = await api.post("/auth/esqueci-senha", { email });

    return response.data;
  },

  // Redefine a senha usando o token que veio no link
  redefinirSenha: async ({ token, senha, confirmar }) => {
    const response = await api.post("/auth/redefinir-senha", {
      token,
      senha,
      confirmar,
    });

    return response.data;
  },
};

export default authService;