import { cn } from "@/lib/utils";
import { getStatusLabel, type InquiryStatus } from "@/lib/inquiry-core";

const STATUS_CLASS: Record<InquiryStatus, string> = {
  pending: "border-status-pending/25 bg-status-pending/10 text-status-pending",
  in_progress: "border-status-progress/25 bg-status-progress/10 text-status-progress",
  resolved: "border-status-resolved/25 bg-status-resolved/10 text-status-resolved",
};

export function StatusPill({ status, className }: { status: InquiryStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold", STATUS_CLASS[status], className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {getStatusLabel(status)}
    </span>
  );
}