import type { PullRequestChangeBreakdown } from "@codepit/contracts/pullRequest";
import { summarizeChangedFiles } from "@codepit/shared/changedFileKind";
import type { ProviderFileStats } from "@codepit/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
