/** Reading `prisma db push` failures (pure — unit tested). */

/**
 * The warnings in a failed `prisma db push` that asks for --accept-data-loss — or null when it failed for another reason.
 * Prisma lists them as "• A unique constraint covering the columns `[username]` on the table `User` will be added. …".
 */
export function dataLossWarnings(message: string): string[] | null {
  if (!message.includes("--accept-data-loss")) return null;
  return message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[•*-]\s/.test(line))
    .map((line) => line.replace(/^[•*-]\s+/, ""));
}

/** Adding a unique constraint never deletes anything (with duplicate values it simply fails), so it needs no confirmation. */
export function onlyHarmlessWarnings(warnings: string[] | null): boolean {
  return Boolean(warnings && warnings.length > 0 && warnings.every((w) => /^A unique constraint covering the columns .+ will be added\./.test(w)));
}
