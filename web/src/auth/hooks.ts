import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type { SessionPayload } from "../api/types";

export function useSessionQuery() {
  return useQuery({
    queryKey: ["session"],
    queryFn: api.session,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

export function useApplySession() {
  const queryClient = useQueryClient();
  return useCallback(
    (payload: SessionPayload) => {
      queryClient.clear();
      queryClient.setQueryData(["session"], payload);
    },
    [queryClient],
  );
}

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const applySession = useApplySession();
  return useMutation({
    mutationFn: api.logout,
    onSuccess: async () => {
      try {
        const session = await api.session();
        applySession(session);
      } catch {
        queryClient.clear();
        queryClient.setQueryData(["session"], { user: null, csrfToken: "" });
      }
      navigate("/", { replace: true });
    },
  });
}

