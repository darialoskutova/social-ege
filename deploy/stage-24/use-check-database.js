"use strict";
// node -r: the same connection settings as the site, but the temporary database.
const root = process.env.CHECK_BACKEND;
const name = process.env.CHECK_DATABASE;
if (!root || !/^social_ege_stage24_check$/.test(name || "")) throw new Error("check database is not set");
require(`${root}/node_modules/dotenv`).config({ path: `${root}/.env`, quiet: true });
if (process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.href;
}
process.env.DB_NAME = name;
