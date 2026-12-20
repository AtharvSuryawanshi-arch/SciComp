import { z } from "zod";

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your handle.").max(30, "That handle is too long."),
  password: z.string().min(1, "Enter your password.").max(128, "That password is too long."),
});
export type LoginFormValues = z.infer<typeof loginSchema>;

export const registerSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{3,30}$/, "Use 3–30 lowercase letters, digits or underscores.")
      .refine((value) => value.length >= 3 && value.length <= 30, {
        message: "Use 3–30 lowercase letters, digits or underscores.",
      }),
    password: z
      .string()
      .min(12, "Password must be at least 12 characters.")
      .max(128, "Password must be at most 128 characters."),
    passwordConfirm: z.string(),
  })
  .refine((values) => values.password === values.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "Passwords do not match.",
  });
export type RegisterFormValues = z.infer<typeof registerSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(128),
    newPassword: z
      .string()
      .min(12, "Password must be at least 12 characters.")
      .max(128, "Password must be at most 128 characters."),
    newPasswordConfirm: z.string(),
  })
  .refine((values) => values.newPassword === values.newPasswordConfirm, {
    path: ["newPasswordConfirm"],
    message: "Passwords do not match.",
  });
export type PasswordChangeFormValues = z.infer<typeof passwordChangeSchema>;
