import { useQuery } from "@tanstack/react-query";
import { contentApi } from "../api/content";

export function useContentDetail(id: string | null) {
  return useQuery({
    queryKey: ["content", id],
    queryFn: () => contentApi.getById(id!),
    enabled: Boolean(id),
  });
}
