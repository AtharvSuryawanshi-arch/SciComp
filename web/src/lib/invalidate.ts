import type { QueryClient } from "@tanstack/react-query";

export function invalidateArchiveQueries(queryClient: QueryClient): void {
  for (const key of [
    ["projects"],
    ["tags"],
    ["project"],
    ["my-projects"],
    ["admin-users"],
    ["admin-projects"],
    ["admin-activity"],
  ]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

