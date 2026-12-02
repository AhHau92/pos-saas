"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CompanyCustomerDialog } from "@/components/invoices/company-customer-dialog";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import type { CompanyCustomer } from "@/modules/sales/client";

/** "New company" / "Edit" button with the company dialog. */
export function CompanyCustomerButton({ customer, label }: { customer: CompanyCustomer | null; label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={customer ? "secondary" : "primary"} onClick={() => setOpen(true)}>
        {customer ? null : <Icon name="plus" className="h-4 w-4" />} {label ?? (customer ? "Edit company" : "New company")}
      </Button>
      {open ? (
        <CompanyCustomerDialog
          open
          customer={customer}
          onClose={() => setOpen(false)}
          onSaved={(id) => {
            setOpen(false);
            if (customer) router.refresh();
            else router.push(`/invoices/customers/${id}`);
          }}
        />
      ) : null}
    </>
  );
}
