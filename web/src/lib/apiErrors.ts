import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { ApiError } from "../api/client";

export function applyFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  allowed: string[],
): string | null {
  if (!(error instanceof ApiError)) {
    return "Something went wrong. Please try again.";
  }
  let handledField = false;
  for (const [field, messages] of Object.entries(error.fields)) {
    if (allowed.includes(field)) {
      setError(field as Path<T>, {
        type: "server",
        message: messages.join(" "),
      });
      handledField = true;
    }
  }
  if (handledField) {
    return null;
  }
  return error.message;
}

