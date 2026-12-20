import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { api } from "../api/client";
import { useApplySession, useLogout, useSessionQuery } from "../auth/hooks";
import { siteConfig } from "../config";
import { useDocumentTitle, useNoIndex } from "../hooks/useDocument";
import { applyFieldErrors } from "../lib/apiErrors";
import { passwordChangeSchema } from "../lib/authSchemas";
import type { PasswordChangeFormValues } from "../lib/authSchemas";
import styles from "./AuthPages.module.css";

export function AccountPage() {
  useDocumentTitle(`Account · ${siteConfig.name}`);
  useNoIndex();
  const session = useSessionQuery();
  const applySession = useApplySession();
  const logout = useLogout();
  const [changed, setChanged] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<PasswordChangeFormValues>({
    resolver: zodResolver(passwordChangeSchema),
    defaultValues: { currentPassword: "", newPassword: "", newPasswordConfirm: "" },
  });

  const mutation = useMutation({
    mutationFn: api.changePassword,
    onMutate: () => {
      setGeneralError(null);
      setChanged(false);
    },
    onSuccess: (payload) => {
      applySession(payload);
      reset();
      setChanged(true);
    },
    onError: (error) => {
      setGeneralError(
        applyFieldErrors(error, setError, [
          "currentPassword",
          "newPassword",
          "newPasswordConfirm",
        ]),
      );
    },
  });

  const user = session.data?.user;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Account</h1>
      <p className={styles.lede}>Your handle is permanent and appears on every project you publish.</p>
      <div className={styles.accountMeta}>
        <span>Handle</span>
        <strong>{user?.username}</strong>
        <span>Role</span>
        <span>{user?.role === "admin" ? "Administrator" : "Member"}</span>
      </div>

      <h2 className={styles.sectionTitle}>Change password</h2>
      <form
        className={styles.form}
        onSubmit={handleSubmit((values) => mutation.mutate(values))}
        noValidate
      >
        {changed ? (
          <div className={styles.success} role="status">
            Password changed. Your other sessions have been signed out.
          </div>
        ) : null}
        {generalError ? (
          <div className={styles.alert} role="alert">
            {generalError}
          </div>
        ) : null}
        <div className={styles.field}>
          <label className={styles.label} htmlFor="current-password">
            Current password
          </label>
          <input
            id="current-password"
            className={styles.input}
            type="password"
            autoComplete="current-password"
            aria-invalid={Boolean(errors.currentPassword)}
            aria-describedby={errors.currentPassword ? "current-password-error" : undefined}
            {...register("currentPassword")}
          />
          {errors.currentPassword ? (
            <span className={styles.error} id="current-password-error">
              {errors.currentPassword.message}
            </span>
          ) : null}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="new-password">
            New password
          </label>
          <input
            id="new-password"
            className={styles.input}
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.newPassword)}
            aria-describedby="new-password-hint new-password-error"
            {...register("newPassword")}
          />
          <span className={styles.hint} id="new-password-hint">
            12–128 characters. Other sessions are signed out when this succeeds.
          </span>
          {errors.newPassword ? (
            <span className={styles.error} id="new-password-error">
              {errors.newPassword.message}
            </span>
          ) : null}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="confirm-new-password">
            Confirm new password
          </label>
          <input
            id="confirm-new-password"
            className={styles.input}
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.newPasswordConfirm)}
            aria-describedby={
              errors.newPasswordConfirm ? "confirm-new-password-error" : undefined
            }
            {...register("newPasswordConfirm")}
          />
          {errors.newPasswordConfirm ? (
            <span className={styles.error} id="confirm-new-password-error">
              {errors.newPasswordConfirm.message}
            </span>
          ) : null}
        </div>
        <button className={styles.submit} type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Changing password…" : "Change password"}
        </button>
      </form>

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
        >
          {logout.isPending ? "Signing out…" : "Logout"}
        </button>
      </div>
      <div className={styles.note}>
        There is no public password reset by email. An operator can recover an account only after
        manual identity verification with manage.py changepassword. Without proof, recovery is
        unavailable.
      </div>
    </div>
  );
}
