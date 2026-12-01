import { Badge, type BadgeTone } from "@/components/ui/primitives";
import { REPAIR_STATUS_LABELS, type RepairStatusValue } from "@/modules/sales/client";

const TONES: Record<RepairStatusValue, BadgeTone> = {
  RECEIVED: "gray",
  QUOTED: "purple",
  IN_PROGRESS: "blue",
  WAITING_PARTS: "amber",
  SENT_OUT: "indigo",
  READY: "green",
  COLLECTED: "gray",
  CANCELLED: "red",
};

export function RepairStatusBadge({ status }: { status: RepairStatusValue }) {
  return <Badge tone={TONES[status]}>{REPAIR_STATUS_LABELS[status]}</Badge>;
}
