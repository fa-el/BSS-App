import { and, asc, eq, gt, ilike, lt, notInArray } from "drizzle-orm";
import { db } from "../db/client";
import { groupMembers, groups, sessions, users, type Role } from "../db/schema";
import { ApiError, conflict, notFound, unprocessable } from "../errors";

export const SESSION_COOKIE = "bss_session";
export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 4;

/** What a request is allowed to do, resolved from its session cookie. */
export interface Auth {
  userId: number;
  username: string;
  isOwner: boolean;
  sessionId: number;
  groupId: number | null;
  /** role in the active group */
  role: Role | null;
}

/* ---------------------------------------------------------------- permissions */

export type Permission = "read" | "write" | "manage";
const ALLOWED: Record<Permission, Role[]> = {
  read: ["owner", "admin", "user", "guest"],
  // create/edit/delete transactions
  write: ["owner", "admin", "user"],
  // master data, users, reopening finalized transactions
  manage: ["owner", "admin"],
};

export const unauthorized = () => new ApiError(401, "UNAUTHORIZED", "Silakan login terlebih dahulu");
export const forbidden = (msg = "Anda tidak memiliki akses untuk tindakan ini") => new ApiError(403, "FORBIDDEN", msg);

export function requireAuth(auth: Auth | null): Auth {
  if (!auth) throw unauthorized();
  return auth;
}

/** Requires an active group where the user's role grants `permission`. */
export function requireRole(auth: Auth | null, permission: Permission): Auth & { groupId: number; role: Role } {
  const a = requireAuth(auth);
  if (!a.groupId || !a.role) throw new ApiError(409, "NO_GROUP", "Pilih atau buat group terlebih dahulu");
  if (!ALLOWED[permission].includes(a.role)) throw forbidden();
  return a as Auth & { groupId: number; role: Role };
}

/* -------------------------------------------------------------------- tokens */

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Buffer.from(digest).toString("hex");
}

function newToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export async function resolveSession(token: string | undefined): Promise<Auth | null> {
  if (!token) return null;
  const [row] = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      username: users.username,
      isOwner: users.isOwner,
      isActive: users.isActive,
      groupId: sessions.activeGroupId,
      role: groupMembers.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(groupMembers, and(eq(groupMembers.groupId, sessions.activeGroupId), eq(groupMembers.userId, sessions.userId)))
    .where(and(eq(sessions.tokenHash, await sha256(token)), gt(sessions.expiresAt, new Date())));
  if (!row || !row.isActive) return null;
  // membership may have been revoked since the group was selected
  const hasGroup = row.groupId !== null && row.role !== null;
  return {
    sessionId: row.sessionId,
    userId: row.userId,
    username: row.username,
    isOwner: row.isOwner,
    groupId: hasGroup ? row.groupId : null,
    role: hasGroup ? row.role : null,
  };
}

/* --------------------------------------------------------------------- users */

function validateUsername(username: string) {
  const u = username.trim();
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(u)) {
    throw unprocessable("INVALID_USERNAME", "Username 3–50 karakter: huruf, angka, titik, minus, atau garis bawah");
  }
  return u;
}

function validatePassword(password: string) {
  if (password.length < MIN_PASSWORD) throw unprocessable("WEAK_PASSWORD", `Password minimal ${MIN_PASSWORD} karakter`);
  return password;
}

export const hashPassword = (password: string) => Bun.password.hash(validatePassword(password), { algorithm: "argon2id" });

export async function findUserByUsername(username: string) {
  const [row] = await db.select().from(users).where(ilike(users.username, username.trim()));
  return row ?? null;
}

export async function createUser(input: { username: string; password: string; isOwner?: boolean }) {
  const username = validateUsername(input.username);
  if (await findUserByUsername(username)) throw conflict("DUPLICATE_USERNAME", `Username "${username}" sudah dipakai`);
  const [row] = await db
    .insert(users)
    .values({ username, passwordHash: await hashPassword(input.password), isOwner: input.isOwner ?? false })
    .returning();
  return row!;
}

/* ------------------------------------------------------------------- session */

export async function myGroups(userId: number) {
  return db
    .select({ id: groups.id, name: groups.name, role: groupMembers.role })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.userId, userId))
    .orderBy(asc(groups.name));
}

export async function me(auth: Auth) {
  const list = await myGroups(auth.userId);
  const active = list.find((g) => g.id === auth.groupId) ?? null;
  return {
    user: { id: auth.userId, username: auth.username, isOwner: auth.isOwner },
    groups: list,
    activeGroup: active,
  };
}

// verified against when the username does not exist, so response time does not reveal valid usernames
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= Bun.password.hash(newToken(), { algorithm: "argon2id" }));

const INVALID_LOGIN = () => new ApiError(401, "INVALID_LOGIN", "Username atau password salah");

export async function login(username: string, password: string) {
  const user = await findUserByUsername(username);
  const ok = await Bun.password.verify(password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !ok) throw INVALID_LOGIN();
  if (!user.isActive) throw new ApiError(403, "USER_INACTIVE", "Akun dinonaktifkan");

  // restore the last used group, or the only group the user belongs to
  const list = await myGroups(user.id);
  const activeGroupId = list.find((g) => g.id === user.lastGroupId)?.id ?? (list.length === 1 ? list[0]!.id : null);

  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.insert(sessions).values({ tokenHash: await sha256(token), userId: user.id, activeGroupId, expiresAt });
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  return { token, expiresAt };
}

/** Self-registration: the new account is an owner, so it can create its own group. */
export const registrationEnabled = () => process.env.ALLOW_REGISTRATION !== "false";

export async function register(username: string, password: string) {
  if (!registrationEnabled()) throw forbidden("Pendaftaran akun sedang ditutup");
  await createUser({ username, password, isOwner: true });
  return login(username, password);
}

export async function logout(auth: Auth) {
  await db.delete(sessions).where(eq(sessions.id, auth.sessionId));
}

export async function selectGroup(auth: Auth, groupId: number) {
  const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, auth.userId)));
  if (!m) throw forbidden("Anda bukan anggota group ini");
  await db.update(sessions).set({ activeGroupId: groupId }).where(eq(sessions.id, auth.sessionId));
  await db.update(users).set({ lastGroupId: groupId }).where(eq(users.id, auth.userId));
  return me({ ...auth, groupId, role: m.role });
}

export async function changeOwnPassword(auth: Auth, currentPassword: string, newPassword: string) {
  const [user] = await db.select().from(users).where(eq(users.id, auth.userId));
  if (!user || !(await Bun.password.verify(currentPassword, user.passwordHash))) {
    throw unprocessable("WRONG_PASSWORD", "Password lama salah");
  }
  await db.update(users).set({ passwordHash: await hashPassword(newPassword), updatedAt: new Date() }).where(eq(users.id, auth.userId));
  // sign out other devices
  const others = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, auth.userId));
  for (const s of others) if (s.id !== auth.sessionId) await db.delete(sessions).where(eq(sessions.id, s.id));
}

/* -------------------------------------------------------------------- groups */

/** Only owner accounts create groups; the creator becomes the group's owner. */
export async function createGroup(auth: Auth, name: string) {
  if (!auth.isOwner) throw forbidden("Hanya owner yang dapat membuat group");
  const n = name.trim();
  if (!n) throw unprocessable("INVALID_NAME", "Nama group wajib diisi");
  const groupId = await db.transaction(async (tx) => {
    const [g] = await tx.insert(groups).values({ name: n, createdBy: auth.userId }).returning();
    await tx.insert(groupMembers).values({ groupId: g!.id, userId: auth.userId, role: "owner", createdBy: auth.userId });
    return g!.id;
  });
  return selectGroup(auth, groupId);
}

export async function renameGroup(auth: Auth, name: string) {
  const a = requireRole(auth, "manage");
  if (a.role !== "owner") throw forbidden("Hanya owner group yang dapat mengganti nama group");
  const n = name.trim();
  if (!n) throw unprocessable("INVALID_NAME", "Nama group wajib diisi");
  await db.update(groups).set({ name: n, updatedAt: new Date(), updatedBy: a.userId }).where(eq(groups.id, a.groupId));
  return me(a);
}

/* ------------------------------------------------------------------- members */

const ASSIGNABLE: Role[] = ["admin", "user", "guest"];

export async function listMembers(auth: Auth) {
  const a = requireRole(auth, "manage");
  return db
    .select({
      userId: users.id,
      username: users.username,
      role: groupMembers.role,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      joinedAt: groupMembers.createdAt,
    })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(eq(groupMembers.groupId, a.groupId))
    .orderBy(asc(users.username));
}

async function getMember(groupId: number, userId: number) {
  const [m] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  if (!m) throw notFound("Anggota");
  return m;
}

/**
 * Adds a member to the active group. A new account is created when the username does not
 * exist yet (password required); an existing account is simply added to the group.
 */
export async function addMember(auth: Auth, input: { username: string; password?: string; role: Role }) {
  const a = requireRole(auth, "manage");
  if (!ASSIGNABLE.includes(input.role)) throw unprocessable("INVALID_ROLE", "Role harus admin, user, atau guest");
  let user = await findUserByUsername(input.username);
  let created = false;
  if (!user) {
    if (!input.password) throw unprocessable("PASSWORD_REQUIRED", "Password wajib diisi untuk user baru");
    user = await createUser({ username: input.username, password: input.password });
    created = true;
  } else {
    const [existing] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, a.groupId), eq(groupMembers.userId, user.id)));
    if (existing) throw conflict("ALREADY_MEMBER", `${user.username} sudah menjadi anggota group ini`);
  }
  await db.insert(groupMembers).values({ groupId: a.groupId, userId: user.id, role: input.role, createdBy: a.userId });
  return { userId: user.id, username: user.username, role: input.role, created };
}

/** Existing accounts that can be added to the active group (not yet members). */
export async function memberCandidates(auth: Auth, q?: string) {
  const a = requireRole(auth, "manage");
  const memberIds = (await db.select({ id: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, a.groupId))).map((m) => m.id);
  return db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(and(eq(users.isActive, true), memberIds.length ? notInArray(users.id, memberIds) : undefined, q ? ilike(users.username, `%${q}%`) : undefined))
    .orderBy(asc(users.username))
    .limit(50);
}

function assertManageable(a: Auth, target: { userId: number; role: Role }) {
  if (target.userId === a.userId) throw forbidden("Tidak dapat mengubah akun sendiri dari menu User");
  if (target.role === "owner") throw forbidden("Owner group tidak dapat diubah");
}

export async function updateMemberRole(auth: Auth, userId: number, role: Role) {
  const a = requireRole(auth, "manage");
  if (!ASSIGNABLE.includes(role)) throw unprocessable("INVALID_ROLE", "Role harus admin, user, atau guest");
  assertManageable(a, await getMember(a.groupId, userId));
  await db.update(groupMembers).set({ role }).where(and(eq(groupMembers.groupId, a.groupId), eq(groupMembers.userId, userId)));
  return { userId, role };
}

export async function removeMember(auth: Auth, userId: number) {
  const a = requireRole(auth, "manage");
  assertManageable(a, await getMember(a.groupId, userId));
  await db.delete(groupMembers).where(and(eq(groupMembers.groupId, a.groupId), eq(groupMembers.userId, userId)));
}

/** Passwords are account-wide, so only accounts that belong to this group alone can be reset here. */
export async function resetMemberPassword(auth: Auth, userId: number, newPassword: string) {
  const a = requireRole(auth, "manage");
  assertManageable(a, await getMember(a.groupId, userId));
  const [target] = await db.select().from(users).where(eq(users.id, userId));
  const memberships = await db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId));
  if (target?.isOwner || memberships.some((m) => m.groupId !== a.groupId)) {
    throw forbidden("Password user ini tidak dapat direset dari group ini karena akunnya juga dipakai di group lain");
  }
  await db.update(users).set({ passwordHash: await hashPassword(newPassword), updatedAt: new Date() }).where(eq(users.id, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
}
