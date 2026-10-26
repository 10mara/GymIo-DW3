const env = require("./config/env");

// ⚠️ Use `npm run db:generate` (só gera SQL para revisão). NÃO rode `drizzle-kit push` no banco compartilhado.
module.exports = {
  schema: "./db/schema.js",

  out: "./drizzle",

  dialect: "postgresql",

  dbCredentials: {
    url: env.databaseUrl,
  },

  strict: true,

  verbose: true,
};