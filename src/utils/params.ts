export function isTruthy(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(s);
}
