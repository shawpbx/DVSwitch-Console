import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ConsoleUserRole = 'admin' | 'operator';

export interface StoredUserRecord {
  username: string;
  role: ConsoleUserRole;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface LegacyAuthRecord {
  username: string;
  passwordHash: string;
  updatedAt: string;
}

interface UsersFileEnvelope {
  version: 1;
  users: StoredUserRecord[];
}

interface UsersCacheEntry {
  filePath: string;
  mtimeMs: number;
  size: number;
  users: StoredUserRecord[];
}

const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

let usersCache: UsersCacheEntry | null = null;

export function getUsersFilePath(baseDir: string): string {
  const override = (process.env.DVSWITCH_USERS_FILE ?? '').trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(baseDir, 'dvswitch-users.json');
}

export function validateUsername(username: string): string | null {
  const clean = username.trim();
  if (!USERNAME_RE.test(clean)) {
    return 'Username must be 2–32 characters using letters, numbers, dots, underscores, or hyphens.';
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (password.length < 8 || password.length > 128) {
    return 'Password must be between 8 and 128 characters.';
  }
  return null;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyEnvPassword(input: string, expected: string): boolean {
  const inputDigest = crypto.createHash('sha256').update(input, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(inputDigest, expectedDigest);
}

function normalizeUserRecord(raw: unknown): StoredUserRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const username = typeof obj.username === 'string' ? obj.username.trim() : '';
  const passwordHash = typeof obj.passwordHash === 'string' ? obj.passwordHash : '';
  if (!username || !passwordHash.startsWith('scrypt$')) return null;
  const role: ConsoleUserRole = obj.role === 'admin' ? 'admin' : 'operator';
  const nowIso = new Date().toISOString();
  const createdAt = typeof obj.createdAt === 'string' ? obj.createdAt : nowIso;
  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : createdAt;
  return { username, role, passwordHash, createdAt, updatedAt };
}

export function saveUsersFile(filePath: string, users: StoredUserRecord[]): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload: UsersFileEnvelope = {
    version: 1,
    users,
  };
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Non-fatal on platforms without POSIX chmod support
  }
  usersCache = null;
}

export function loadUsersFile(
  filePath: string,
  legacyAuth?: LegacyAuthRecord | null
): StoredUserRecord[] {
  try {
    const stat = fs.statSync(filePath);
    if (
      usersCache &&
      usersCache.filePath === filePath &&
      usersCache.mtimeMs === stat.mtimeMs &&
      usersCache.size === stat.size
    ) {
      return usersCache.users;
    }

    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as
      | UsersFileEnvelope
      | StoredUserRecord[];
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.users)
      ? parsed.users
      : [];

    const users: StoredUserRecord[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      const normalized = normalizeUserRecord(item);
      if (!normalized) continue;
      const key = normalized.username.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      users.push(normalized);
    }

    usersCache = {
      filePath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      users,
    };
    return users;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      // One-time automatic migration from legacy single-admin record in state.json
      if (legacyAuth?.username && legacyAuth?.passwordHash) {
        const migrated: StoredUserRecord[] = [
          {
            username: legacyAuth.username.trim(),
            role: 'admin',
            passwordHash: legacyAuth.passwordHash,
            createdAt: legacyAuth.updatedAt || new Date().toISOString(),
            updatedAt: legacyAuth.updatedAt || new Date().toISOString(),
          },
        ];
        try {
          saveUsersFile(filePath, migrated);
        } catch {
          // Non-fatal in read-only sandboxes
        }
        return migrated;
      }
      usersCache = null;
      return [];
    }
    return usersCache?.users ?? [];
  }
}

export function findUserByUsername(
  users: StoredUserRecord[],
  username: string
): StoredUserRecord | undefined {
  const needle = username.trim().toLowerCase();
  if (!needle) return undefined;
  return users.find((u) => u.username.toLowerCase() === needle);
}

export function addUser(
  filePath: string,
  username: string,
  password: string,
  role: ConsoleUserRole = 'operator'
): StoredUserRecord {
  const cleanUser = username.trim();
  const userErr = validateUsername(cleanUser);
  if (userErr) throw new Error(userErr);
  const passErr = validatePassword(password);
  if (passErr) throw new Error(passErr);

  const users = [...loadUsersFile(filePath)];
  if (findUserByUsername(users, cleanUser)) {
    throw new Error(`User "${cleanUser}" already exists.`);
  }

  const nowIso = new Date().toISOString();
  const record: StoredUserRecord = {
    username: cleanUser,
    role,
    passwordHash: hashPassword(password),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  users.push(record);
  saveUsersFile(filePath, users);
  return record;
}

export function updateUserPassword(
  filePath: string,
  username: string,
  newPassword: string
): StoredUserRecord {
  const cleanUser = username.trim();
  const passErr = validatePassword(newPassword);
  if (passErr) throw new Error(passErr);

  const users = [...loadUsersFile(filePath)];
  const idx = users.findIndex((u) => u.username.toLowerCase() === cleanUser.toLowerCase());
  if (idx === -1) {
    throw new Error(`User "${cleanUser}" was not found.`);
  }

  const updated: StoredUserRecord = {
    ...users[idx],
    passwordHash: hashPassword(newPassword),
    updatedAt: new Date().toISOString(),
  };
  users[idx] = updated;
  saveUsersFile(filePath, users);
  return updated;
}

export function deleteUser(filePath: string, username: string): StoredUserRecord {
  const cleanUser = username.trim();
  const users = [...loadUsersFile(filePath)];
  const idx = users.findIndex((u) => u.username.toLowerCase() === cleanUser.toLowerCase());
  if (idx === -1) {
    throw new Error(`User "${cleanUser}" was not found.`);
  }

  const [removed] = users.splice(idx, 1);
  saveUsersFile(filePath, users);
  return removed;
}

export function resetAdminCredentials(
  filePath: string,
  options: {
    username?: string;
    password?: string;
    clear?: boolean;
    stateFilePath?: string;
  }
): { action: 'cleared' | 'reset' | 'created'; username?: string; removedCount?: number } {
  const users = [...loadUsersFile(filePath)];

  // Clear any legacy auth field in state.json so cleared admin accounts do not re-migrate
  const clearLegacyAuthInState = () => {
    if (!options.stateFilePath) return;
    try {
      if (!fs.existsSync(options.stateFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(options.stateFilePath, 'utf8'));
      if (raw && typeof raw === 'object' && raw.auth) {
        raw.auth = null;
        fs.writeFileSync(options.stateFilePath, JSON.stringify(raw, null, 2), 'utf8');
      }
    } catch {
      // Non-fatal
    }
  };

  if (options.clear) {
    const remaining = options.username?.trim()
      ? users.filter((u) => u.username.toLowerCase() !== options.username!.trim().toLowerCase())
      : users.filter((u) => u.role !== 'admin');
    const removedCount = users.length - remaining.length;
    saveUsersFile(filePath, remaining);
    clearLegacyAuthInState();
    return { action: 'cleared', removedCount };
  }

  const password = options.password ?? '';
  const passErr = validatePassword(password);
  if (passErr) throw new Error(passErr);

  const requestedUsername = options.username?.trim();
  if (requestedUsername) {
    const userErr = validateUsername(requestedUsername);
    if (userErr) throw new Error(userErr);
  }

  const nowIso = new Date().toISOString();
  const targetIdx = requestedUsername
    ? users.findIndex((u) => u.username.toLowerCase() === requestedUsername.toLowerCase())
    : users.findIndex((u) => u.role === 'admin');

  if (targetIdx !== -1) {
    const updated: StoredUserRecord = {
      ...users[targetIdx],
      role: 'admin',
      passwordHash: hashPassword(password),
      updatedAt: nowIso,
    };
    users[targetIdx] = updated;
    saveUsersFile(filePath, users);
    clearLegacyAuthInState();
    return { action: 'reset', username: updated.username };
  }

  const newUsername = requestedUsername || 'admin';
  const created: StoredUserRecord = {
    username: newUsername,
    role: 'admin',
    passwordHash: hashPassword(password),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  users.unshift(created);
  saveUsersFile(filePath, users);
  clearLegacyAuthInState();
  return { action: 'created', username: created.username };
}
