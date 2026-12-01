import type { Metadata } from "next";
import { OrderDetailPage } from "@/components/orders/order-detail-page";
import type { SearchParams } from "@/lib/page";

export const metadata: Metadata = { title: "Reservation" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  return <OrderDetailPage kind="RESERVE" params={params} searchParams={searchParams} />;
}
