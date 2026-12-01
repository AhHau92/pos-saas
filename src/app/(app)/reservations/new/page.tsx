import type { Metadata } from "next";
import { NewOrderPage } from "@/components/orders/new-order-page";

export const metadata: Metadata = { title: "New reservation" };

export default async function Page() {
  return <NewOrderPage kind="RESERVE" />;
}
