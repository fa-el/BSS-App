/**
 * Creates an owner account (owners may create groups), optionally with a first group.
 *
 *   bun run user:create-owner <username> <password> [--group "<name>"] [--claim-orphans]
 *
 * --claim-orphans moves transactions/participants that have no group yet (data from before
 * login existed) into the new group.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, sqlClient } from "./client";
import { groupMembers, groups, participants, transactions, users } from "./schema";
import { createUser, findUserByUsername } from "../services/auth";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : (args[i + 1] ?? "");
};
const [username, password] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--group"));
if (!username || !password) {
  console.error('Pemakaian: bun run user:create-owner <username> <password> [--group "<nama>"] [--claim-orphans]');
  process.exit(1);
}

let user = await findUserByUsername(username);
if (user) {
  if (!user.isOwner) await db.update(users).set({ isOwner: true }).where(eq(users.id, user.id));
  console.log(`User "${user.username}" sudah ada — ditandai sebagai owner (password tidak diubah).`);
} else {
  user = await createUser({ username, password, isOwner: true });
  console.log(`Owner "${user.username}" dibuat.`);
}

const groupName = flag("--group");
if (groupName) {
  let [group] = await db.select().from(groups).where(and(eq(groups.name, groupName), isNull(groups.deletedAt)));
  if (!group) {
    [group] = await db.insert(groups).values({ name: groupName, createdBy: user.id }).returning();
    console.log(`Group "${groupName}" dibuat.`);
  }
  const [member] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, group!.id), eq(groupMembers.userId, user.id)));
  if (!member) await db.insert(groupMembers).values({ groupId: group!.id, userId: user.id, role: "owner", createdBy: user.id });
  await db.update(users).set({ lastGroupId: group!.id }).where(eq(users.id, user.id));

  if (args.includes("--claim-orphans")) {
    const t = await db.update(transactions).set({ groupId: group!.id }).where(isNull(transactions.groupId)).returning({ id: transactions.id });
    const p = await db.update(participants).set({ groupId: group!.id }).where(isNull(participants.groupId)).returning({ id: participants.id });
    console.log(`Data lama dipindah ke "${groupName}": ${t.length} transaksi, ${p.length} peserta.`);
  }
}
await sqlClient.end();
