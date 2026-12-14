export function isAdminRoutePath(pathname: string): boolean {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  return normalizedPath === '/admin-panel' || normalizedPath === '/admin';
}
