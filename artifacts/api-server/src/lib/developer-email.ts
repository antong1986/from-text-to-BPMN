const DEFAULT_ADMIN_EMAIL = "angolov1986@gmail.com";

export function isDeveloperEmail(
  email: string,
  configuredEmails = process.env.MY_DEVELOPER_EMAIL,
): boolean {
  const allowlist = (configuredEmails?.trim() || DEFAULT_ADMIN_EMAIL)
    .split(",")
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);

  return allowlist.includes(email.trim().toLowerCase());
}
