import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { api } from "../api/client";
import { useApplySession, useSessionQuery } from "../auth/hooks";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { applyFieldErrors } from "../lib/apiErrors";
import { loginSchema } from "../lib/authSchemas";
import type { LoginFormValues } from "../lib/authSchemas";
import { safeInternalRedirect } from "../lib/redirect";
import styles from "./AuthPages.module.css";

export function LoginPage() {
  useDocumentTitle(`Sign in · ${siteConfig.name}`);
  useNoIndex();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const applySession = useApplySession();
  const [generalError, setGeneralError] = useState<string | null>(null);
  const session = useSessionQuery();
  const nextParam = searchParams.get("next");
  const next = safeInternalRedirect(nextParam, "/");
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "" },
  });

  useEffect(() => {
    if (session.data?.user) {
      navigate(next, { replace: true });
    }
  }, [session.data?.user, navigate, next]);

  const mutation = useMutation({
    mutationFn: api.login,
    onMutate: () => setGeneralError(null),
    onSuccess: (payload) => {
      applySession(payload);
      navigate(next, { replace: true });
    },
    onError: (error) => {
      setGeneralError(applyFieldErrors(error, setError, ["username", "password"]));
    },
  });

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Sign in</h1>
      <p className={styles.lede}>
        Sign in to upload projects, edit drafts and manage your account. Reading the archive never
        requires an account.
      </p>
      <form
        className={styles.form}
        onSubmit={handleSubmit((values) => mutation.mutate(values))}
        noValidate
      >
        {generalError ? (
          <div className={styles.alert} role="alert">
            {generalError}
          </div>
        ) : null}
        <div className={styles.field}>
          <label className={styles.label} htmlFor="login-username">
            Handle
          </label>
          <input
            id="login-username"
            className={styles.input}
            type="text"
            autoComplete="username"
            aria-invalid={Boolean(errors.username)}
            aria-describedby={errors.username ? "login-username-error" : undefined}
            {...register("username")}
          />
          {errors.username ? (
            <span className={styles.error} id="login-username-error">
              {errors.username.message}
            </span>
          ) : null}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="login-password">
            Password
          </label>
          <input
            id="login-password"
            className={styles.input}
            type="password"
            autoComplete="current-password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            {...register("password")}
          />
          {errors.password ? (
            <span className={styles.error} id="login-password-error">
              {errors.password.message}
            </span>
          ) : null}
        </div>
        <button className={styles.submit} type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className={styles.switchLink}>
        New here?{" "}
        <Link to={`/register${nextParam ? `?next=${encodeURIComponent(nextParam)}` : ""}`}>
          Create an account
        </Link>
      </p>
      <div className={styles.note}>
        There is no public password reset by email. If you lose access, an operator can recover the
        account only after manual identity verification; without proof, recovery is unavailable.
      </div>
    </div>
  );
}
