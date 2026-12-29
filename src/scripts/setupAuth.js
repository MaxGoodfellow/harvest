// Asks for the DM's username and password and writes them to .env (password as
// a bcrypt hash). Turns the login on and creates a session secret if needed.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const bcrypt = require('bcryptjs');

const ENV = path.join(__dirname, '..', '..', '.env');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
    if (hidden) rl._writeToOutput = () => {}; // eslint-disable-line no-underscore-dangle
  });
}

async function main() {
  let text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  const current = require('dotenv').parse(text);
  const username = (await ask(`Username [${current.ADMIN_USERNAME || 'gm'}]: `)).trim() || current.ADMIN_USERNAME || 'gm';
  const password = await ask('Password (not shown, at least 10 characters): ', { hidden: true });
  if (password.length < 10) throw new Error('Password too short, nothing changed.');
  if ((await ask('Repeat password: ', { hidden: true })) !== password) throw new Error('Passwords differ, nothing changed.');

  const values = {
    AUTH_ENABLED: 'true',
    ADMIN_USERNAME: username,
    ADMIN_PASSWORD_HASH: await bcrypt.hash(password, 12),
  };
  if (!current.SESSION_SECRET || current.SESSION_SECRET.startsWith('change-me')) {
    values.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  }
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}='${value}'`;
    const pattern = new RegExp(`^${key}=.*$`, 'm');
    if (pattern.test(text)) text = text.replace(pattern, () => line);
    else text = `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
  }
  fs.writeFileSync(ENV, text, { mode: 0o600 });
  console.log(`Login is on for "${username}". Restart the app.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
