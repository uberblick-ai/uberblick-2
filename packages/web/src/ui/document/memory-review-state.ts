import type { MemoryReviewState } from "@uberblick/schema";

export const MEMORY_REVIEW_LABELS: Record<MemoryReviewState, string> = {
  new: "New",
  reviewed: "Reviewed",
  "changed-since-review": "Changed since review",
  due: "Due",
};
