import type { Metadata } from "next";
import { OrderListPage } from "@/components/orders/order-list-page";
import type { SearchParams } from "@/lib/page";

export const metadata: Metadata = { title: "Reservations" };

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  return <OrderListPage kind="RESERVE" searchParams={searchParams} />;
}
