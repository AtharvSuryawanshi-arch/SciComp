import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { api } from "../api/client";
import { useApplySession } from "../auth/hooks";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { applyFieldErrors } from "../lib/apiErrors";
import { registerSchema } from "../lib/authSchemas";
import type { RegisterFormValues } from "../lib/authSchemas";
import { safeInternalRedirect } from "../lib/redirect";
import styles from "./AuthPages.module.css";

export function RegisterPage() {
  useDocumentTitle(`Create an account · ${siteConfig.name}`);
  useNoIndex();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const applySession = useApplySession();
  const [generalError, setGeneralError] = useState<string | null>(null);
  const nextParam = searchParams.get("next");
  const next = safeInternalRedirect(nextParam, "/");
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { username: "", password: "", passwordConfirm: "" },
  });

  const mutation = useMutation({
    mutationFn: api.register,
    onMutate: () => setGeneralError(null),
    onSuccess: (payload) => {
      applySession(payload);
      navigate(next, { replace: true });
    },
    onError: (error) => {
      setGeneralError(
        applyFieldErrors(error, setError, ["username", "password", "passwordConfirm"]),
      );
    },
  });

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Create an account</h1>
      <p className={styles.lede}>
        Accounts are for authors. You need a handle and a strong password; no email address is
        collected or verified.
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
          <label className={styles.label} htmlFor="register-username">
            Handle
          </label>
          <input
            id="register-username"
            className={styles.input}
            type="text"
            autoComplete="username"
            aria-invalid={Boolean(errors.username)}
            aria-describedby="register-username-hint register-username-error"
            {...register("username")}
          />
          <span className={styles.hint} id="register-username-hint">
            3–30 lowercase letters, digits or underscores. Handles are permanent.
          </span>
          {errors.username ? (
            <span className={styles.error} id="register-username-error">
              {errors.username.message}
            </span>
          ) : null}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-password">
            Password
          </label>
          <input
            id="register-password"
            className={styles.input}
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby="register-password-hint register-password-error"
            {...register("password")}
          />
          <span className={styles.hint} id="register-password-hint">
            12–128 characters. Common or entirely numeric passwords are rejected.
          </span>
          {errors.password ? (
            <span className={styles.error} id="register-password-error">
              {errors.password.message}
            </span>
          ) : null}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-password-confirm">
            Confirm password
          </label>
          <input
            id="register-password-confirm"
            className={styles.input}
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.passwordConfirm)}
            aria-describedby={
              errors.passwordConfirm ? "register-password-confirm-error" : undefined
            }
            {...register("passwordConfirm")}
          />
          {errors.passwordConfirm ? (
            <span className={styles.error} id="register-password-confirm-error">
              {errors.passwordConfirm.message}
            </span>
          ) : null}
        </div>
        <button className={styles.submit} type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p className={styles.switchLink}>
        Already have an account?{" "}
        <Link to={`/login${nextParam ? `?next=${encodeURIComponent(nextParam)}` : ""}`}>
          Sign in
        </Link>
      </p>
      <div className={styles.note}>
        Keep your password safe: the archive cannot reset it by email because no email address is
        verified.
      </div>
    </div>
  );
}
