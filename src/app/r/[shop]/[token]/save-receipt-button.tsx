"use client";

import { Button } from "@/components/ui/button";

/** Prints the 80 mm receipt (the A4 copy is "Download PDF") */
export function SaveReceiptButton() {
  return (
    <Button size="sm" variant="secondary" onClick={() => window.print()}>
      Print
    </Button>
  );
}
