interface HTMLPolicy<Arguments extends unknown[]> {
  createHTML(input: string, ...args: Arguments): string;
}

/** DOM's TypeScript declarations still type these sinks as strings. At runtime,
 * the native policy's TrustedHTML object reaches the sink unchanged. */
export function createHTMLPolicy<Arguments extends unknown[]>(
  name: string,
  createHTML: (input: string, ...args: Arguments) => string,
): HTMLPolicy<Arguments> {
  const factory = (globalThis as {
    trustedTypes?: { createPolicy(name: string, rules: { createHTML: typeof createHTML }): HTMLPolicy<Arguments> };
  }).trustedTypes;
  return factory?.createPolicy(name, { createHTML }) ?? { createHTML };
}
