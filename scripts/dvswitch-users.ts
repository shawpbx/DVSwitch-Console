#!/usr/bin/env tsx
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  addUser,
  deleteUser,
  getUsersFilePath,
  loadUsersFile,
  resetAdminCredentials,
  updateUserPassword,
  validatePassword,
  validateUsername,
  type ConsoleUserRole,
  type LegacyAuthRecord,
} from '../src/lib/userStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const STATE_FILE = path.join(ROOT_DIR, 'dvswitch-console-state.json');
const USERS_FILE = getUsersFilePath(ROOT_DIR);

function printHelp(): void {
  console.log(`
DVSwitch Console — User & Admin Credential Manager

Usage:
  npm run users -- <command> [arguments] [options]
  npx tsx scripts/dvswitch-users.ts <command> [arguments] [options]

Commands:
  list                                    List all configured console users
  reset-admin [username]                  Reset admin password (or create admin if missing)
  reset-admin --clear                     Clear stored admin login so first-run setup reappears
  add <username> [--role admin|operator]  Add a new console user (default role: operator)
  passwd <username>                       Update an existing user's password
  delete <username>                       Delete a user account

Password Input Options (for reset-admin, add, passwd):
  (interactive)                           Default: securely prompts without echoing characters
  --password <value>                      Supply password non-interactively
  --password-stdin                        Read password from stdin (first line)

Notes:
  • Changes take effect immediately on the running DVSwitch WebGUI server.
  • Updating a password or deleting a user immediately invalidates their active sessions.
  • Credential store: ${USERS_FILE}
`);
}

function readLegacyAuth(): LegacyAuthRecord | null {
  try {
    if (!fs.existsSync(STATE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (
      parsed?.auth &&
      typeof parsed.auth.username === 'string' &&
      typeof parsed.auth.passwordHash === 'string'
    ) {
      return {
        username: parsed.auth.username,
        passwordHash: parsed.auth.passwordHash,
        updatedAt:
          typeof parsed.auth.updatedAt === 'string'
            ? parsed.auth.updatedAt
            : new Date().toISOString(),
      };
    }
  } catch {
    // Ignore unreadable legacy state file
  }
  return null;
}

function promptHidden(promptLabel: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(
        new Error(
          'Interactive terminal not available. Pass --password-stdin or --password <value>.'
        )
      );
      return;
    }

    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(promptLabel);

    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.removeListener('data', onData);
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          // Ctrl+C
          stdin.removeListener('data', onData);
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdout.write('\n');
          reject(new Error('Cancelled by user.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
          }
          continue;
        }
        value += ch;
      }
    };

    stdin.on('data', onData);
  });
}

function readPasswordFromStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    let resolved = false;
    rl.once('line', (line) => {
      resolved = true;
      rl.close();
      resolve(line);
    });
    rl.once('close', () => {
      if (!resolved) {
        reject(new Error('No password received on stdin.'));
      }
    });
  });
}

async function resolvePassword(
  explicitPassword: string | undefined,
  fromStdin: boolean,
  promptPrefix: string
): Promise<string> {
  if (typeof explicitPassword === 'string') {
    const err = validatePassword(explicitPassword);
    if (err) throw new Error(err);
    return explicitPassword;
  }
  if (fromStdin) {
    const pw = await readPasswordFromStdin();
    const err = validatePassword(pw);
    if (err) throw new Error(err);
    return pw;
  }

  const pw = await promptHidden(`${promptPrefix} (min 8 chars): `);
  const err = validatePassword(pw);
  if (err) throw new Error(err);
  const confirm = await promptHidden('Confirm password: ');
  if (pw !== confirm) {
    throw new Error('Passwords do not match.');
  }
  return pw;
}

function parseFlags(args: string[]): {
  positional: string[];
  password?: string;
  passwordStdin: boolean;
  role?: ConsoleUserRole;
  clear: boolean;
} {
  const positional: string[] = [];
  let password: string | undefined;
  let passwordStdin = false;
  let role: ConsoleUserRole | undefined;
  let clear = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--password' || arg === '-p') {
      const next = args[i + 1];
      if (next === undefined) {
        throw new Error(`Missing value after ${arg}`);
      }
      password = next;
      i += 1;
    } else if (arg.startsWith('--password=')) {
      password = arg.slice('--password='.length);
    } else if (arg === '--password-stdin') {
      passwordStdin = true;
    } else if (arg === '--role' || arg === '-r') {
      const next = (args[i + 1] ?? '').toLowerCase();
      if (next === 'admin') {
        role = 'admin';
      } else if (next === 'announcement_manager' || next === 'operator') {
        role = 'announcement_manager';
      } else {
        throw new Error('Role must be "admin" or "announcement_manager".');
      }
      i += 1;
    } else if (arg.startsWith('--role=')) {
      const val = arg.slice('--role='.length).toLowerCase();
      if (val === 'admin') {
        role = 'admin';
      } else if (val === 'announcement_manager' || val === 'operator') {
        role = 'announcement_manager';
      } else {
        throw new Error('Role must be "admin" or "announcement_manager".');
      }
    } else if (arg === '--clear') {
      clear = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  return { positional, password, passwordStdin, role, clear };
}

function warnIfEnvAdminPasswordSet(): void {
  if ((process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim().length > 0) {
    const envUser = (process.env.DVSWITCH_ADMIN_USER ?? '').trim() || 'admin';
    console.warn(
      `\n[Note] DVSWITCH_ADMIN_PASSWORD is set in the environment (.env or systemd unit) for "${envUser}".`
    );
    console.warn(
      '       That environment password takes precedence for that username until unset/updated.\n'
    );
  }
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const command = (rawArgs[0] ?? 'help').toLowerCase();

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  // Ensure any legacy single-admin record from state.json is migrated first
  loadUsersFile(USERS_FILE, readLegacyAuth());

  const { positional, password, passwordStdin, role, clear } = parseFlags(rawArgs.slice(1));

  switch (command) {
    case 'list':
    case 'ls': {
      const users = loadUsersFile(USERS_FILE);
      if (users.length === 0) {
        console.log('No console users stored in dvswitch-users.json.');
        if ((process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim().length > 0) {
          const envUser = (process.env.DVSWITCH_ADMIN_USER ?? '').trim() || 'admin';
          console.log(`Environment admin active: ${envUser} (via DVSWITCH_ADMIN_PASSWORD)`);
        } else {
          console.log('The WebGUI will prompt to create an initial admin account on first visit.');
        }
        return;
      }
      console.log('USERNAME'.padEnd(24) + 'ROLE'.padEnd(12) + 'UPDATED');
      console.log('-'.repeat(62));
      for (const u of users) {
        console.log(u.username.padEnd(24) + u.role.padEnd(12) + u.updatedAt);
      }
      warnIfEnvAdminPasswordSet();
      return;
    }

    case 'reset-admin': {
      const targetUsername = positional[0];
      if (clear) {
        const res = resetAdminCredentials(USERS_FILE, {
          username: targetUsername,
          clear: true,
          stateFilePath: STATE_FILE,
        });
        console.log(
          `Cleared ${res.removedCount ?? 0} admin account(s). Visit the WebGUI to set up a new admin account.`
        );
        warnIfEnvAdminPasswordSet();
        return;
      }

      if (targetUsername) {
        const userErr = validateUsername(targetUsername);
        if (userErr) throw new Error(userErr);
      }

      const newPassword = await resolvePassword(
        password,
        passwordStdin,
        `New admin password${targetUsername ? ` for ${targetUsername}` : ''}`
      );
      const res = resetAdminCredentials(USERS_FILE, {
        username: targetUsername,
        password: newPassword,
        stateFilePath: STATE_FILE,
      });
      console.log(
        res.action === 'created'
          ? `Created admin account "${res.username}".`
          : `Reset admin password for "${res.username}". Active sessions for this account have been revoked.`
      );
      warnIfEnvAdminPasswordSet();
      return;
    }

    case 'add':
    case 'create': {
      const username = positional[0];
      if (!username) {
        throw new Error('Usage: npm run users -- add <username> [--role admin|announcement_manager]');
      }
      const userErr = validateUsername(username);
      if (userErr) throw new Error(userErr);

      const newPassword = await resolvePassword(
        password,
        passwordStdin,
        `Password for ${username}`
      );
      const created = addUser(USERS_FILE, username, newPassword, role ?? 'announcement_manager');
      console.log(`Added user "${created.username}" (role: ${created.role}).`);
      return;
    }

    case 'passwd':
    case 'update-password':
    case 'set-password': {
      const username = positional[0];
      if (!username) {
        throw new Error('Usage: npm run users -- passwd <username>');
      }
      const newPassword = await resolvePassword(
        password,
        passwordStdin,
        `New password for ${username}`
      );
      const updated = updateUserPassword(USERS_FILE, username, newPassword);
      console.log(
        `Updated password for "${updated.username}". Active sessions for this user have been revoked.`
      );
      return;
    }

    case 'delete':
    case 'remove':
    case 'rm': {
      const username = positional[0];
      if (!username) {
        throw new Error('Usage: npm run users -- delete <username>');
      }
      const removed = deleteUser(USERS_FILE, username);
      console.log(
        `Deleted user "${removed.username}" (role: ${removed.role}). Any active sessions have been revoked.`
      );
      return;
    }

    default:
      throw new Error(`Unknown command "${command}". Run "npm run users -- help" for usage.`);
  }
}

main().catch((err: unknown) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
