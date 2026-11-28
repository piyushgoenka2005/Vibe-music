import { cache } from "react";
import { resolvePermissionsForRole } from "@/lib/server/rolePermissionsService";
import * as pg from "@/lib/server/prisma/usersRepository";
import type { AdminProfile, AdminRole, AdminSession } from "@/types/admin";

export async function getAdminProfile(uid: string): Promise<AdminProfile | null> {
  return pg.getAdminProfile(uid);
}

export async function getAdminRecord(uid: string): Promise<AdminProfile | null> {
  return pg.getAdminRecord(uid);
}

export async function countActiveSuperAdmins(): Promise<number> {
  return pg.countActiveSuperAdmins();
}

/** Per-request dedupe across requireAdmin / layout / multiple admin APIs. */
export const getAdminSession = cache(async function getAdminSession(
  uid: string,
): Promise<AdminSession | null> {
  const profile = await getAdminProfile(uid);
  if (!profile) return null;

  return {
    uid: profile.uid,
    email: profile.email,
    displayName: profile.displayName,
    role: profile.role,
    permissions: await resolvePermissionsForRole(profile.role),
  };
});

export async function updateAdminLastLogin(uid: string): Promise<void> {
  await pg.updateAdminLastLoginRecord(uid);
}

export async function createAdminProfile(
  uid: string,
  data: Pick<AdminProfile, "email" | "displayName" | "role">,
): Promise<AdminProfile> {
  const now = new Date().toISOString();
  const profile: AdminProfile = {
    uid,
    email: data.email,
    displayName: data.displayName,
    role: data.role,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  return pg.createAdminProfileRecord(profile);
}

export async function listAdmins(): Promise<AdminProfile[]> {
  return pg.listAdmins();
}

export async function updateAdminProfile(
  uid: string,
  patch: Partial<Pick<AdminProfile, "displayName" | "role" | "isActive">>,
): Promise<AdminProfile> {
  return pg.updateAdminProfileRecord(uid, patch);
}

/**
 * Permanently deletes an admin record, revoking their admin access.
 * The underlying user account is preserved — they remain a regular customer.
 * Guards: cannot delete yourself, cannot delete the last active Super Admin.
 */
export async function deleteAdminProfile(
  uid: string,
  actor: { uid: string; role: string },
): Promise<void> {
  if (actor.uid === uid) {
    throw new Error("You cannot delete your own admin account");
  }

  const target = await pg.getAdminRecord(uid);
  if (!target) {
    throw new Error("Admin not found");
  }

  if (target.role === "super_admin") {
    if (actor.role !== "super_admin") {
      throw new Error("Only a Super Admin can delete another Super Admin");
    }
    const superCount = await pg.countActiveSuperAdmins();
    if (superCount <= 1) {
      throw new Error("Cannot delete the last active Super Admin");
    }
  }

  await pg.deleteAdminRecord(uid);
}

export type { AdminRole };
