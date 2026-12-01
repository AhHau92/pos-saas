import type { Metadata } from "next";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listRoles } from "@/modules/users";
import { RoleManager } from "./role-manager";

export const metadata: Metadata = { title: "Roles" };

export default async function RolesPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "users.manage")) return <NoAccess />;
  const roles = await listRoles(ctx.db);
  return (
    <div>
      <PageHeader
        title="Roles"
        description="What each group of staff may do. Give a person a role in Settings → Users. Owner can do everything; users, roles, outlets and shop settings stay with owners."
      />
      <RoleManager roles={roles} />
    </div>
  );
}
