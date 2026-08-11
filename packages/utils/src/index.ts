export function isNil(value: unknown): boolean {
  return value === null || value === undefined;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
