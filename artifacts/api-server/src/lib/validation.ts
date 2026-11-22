interface IssueLike {
  path: PropertyKey[];
  message: string;
}

/** Zod hatasını `limit: Too small…` gibi kısa, okunur bir metne çevirir. */
export function validationMessage(error: { issues: IssueLike[] }): string {
  return error.issues
    .map((issue) => {
      const field = issue.path.map(String).join(".");
      return field ? `${field}: ${issue.message}` : issue.message;
    })
    .join("; ");
}
