import { z } from "zod";

export const INQUIRY_CATEGORIES = [
  "Product feedback",
  "Billing",
  "Account access",
  "Technical issue",
  "Partnership",
  "Other",
] as const;

export const INQUIRY_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
] as const;

export type InquiryStatus = (typeof INQUIRY_STATUSES)[number]["value"];

export const inquiryStatusSchema = z.enum(["pending", "in_progress", "resolved"]);

export const inquiryFormSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100, "Name is too long"),
  email: z.string().trim().email("Enter a valid email address").max(254, "Email is too long"),
  category: z.enum(INQUIRY_CATEGORIES),
  subject: z.string().trim().min(1, "Add a subject").max(140, "Subject is too long"),
  message: z.string().trim().min(10, "Add a little more detail").max(5000, "Message is too long"),
  website: z.string().max(200).default(""),
});

export type InquiryFormValues = z.input<typeof inquiryFormSchema>;

export const inquiryTrackingSchema = z.object({
  requestCode: z.string().trim().regex(/^IHQ-[0-9]{4}-[A-F0-9]{8}$/, "Check the request ID"),
  trackingKey: z.string().trim().regex(/^[A-F0-9]{64}$/, "Check the tracking key"),
});

export const inquiryListSchema = z.object({
  status: z.union([inquiryStatusSchema, z.literal("all")]),
  search: z.string().trim().max(120),
});

export const inquiryUpdateSchema = z.object({
  id: z.string().uuid(),
  status: inquiryStatusSchema,
  publicResponse: z.string().trim().max(5000),
  internalNotes: z.string().trim().max(5000),
});

export const adminProfileUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  avatarUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => value === "" || /^https:\/\//i.test(value), "Use a secure image link"),
  preferences: z.object({
    compactInbox: z.boolean(),
    showResolved: z.boolean(),
  }),
});

export const DEFAULT_ADMIN_PREFERENCES = {
  compactInbox: false,
  showResolved: true,
} as const;

export function getStatusLabel(status: InquiryStatus): string {
  return INQUIRY_STATUSES.find((item) => item.value === status)?.label ?? "Pending";
}