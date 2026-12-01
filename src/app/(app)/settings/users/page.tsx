import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listOutlets } from "@/modules/outlets";
import { listRoles, listUsers } from "@/modules/users";
import { UserManager } from "./user-manager";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "users.manage")) return <NoAccess />;
  const [users, roles, outlets] = await Promise.all([listUsers(ctx.db), listRoles(ctx.db), listOutlets(ctx.db)]);
  return (
    <div>
      <PageHeader
        title="Users"
        description={
          <>
            Staff sign in with shop code <b>{ctx.tenant.slug}</b>, their login ID (or email) and password. What they may do comes from
            their role (
            <Link href="/settings/roles" className="text-indigo-600 hover:underline">
              Settings → Roles
            </Link>
            ); where, from the outlets ticked here. Changes apply on their next page.
            {ctx.tenant.plan ? ` Plan limit: ${ctx.tenant.plan.maxUsers} active users.` : ""}
          </>
        }
      />
      <UserManager
        users={users}
        roles={roles.map((r) => ({ id: r.id, name: r.name, description: r.description, isOwner: r.isOwner }))}
        outlets={outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }))}
        currentUserId={ctx.userId}
      />
    </div>
  );
}
