import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { brainApi } from "../api/brain";

export function useShareStatus() {
  return useQuery({
    queryKey: ["brain-share"],
    queryFn: brainApi.getShareStatus,
  });
}

export function useShareBrain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (share: boolean) => brainApi.share(share),
    onSuccess: (res, share) => {
      queryClient.setQueryData(["brain-share"], {
        shared: share,
        hash: share && "hash" in res ? res.hash : null,
      });
    },
  });
}
