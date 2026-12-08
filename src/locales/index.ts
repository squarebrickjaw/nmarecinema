import type { HostOption } from '../types';
import { en } from './en';

type DeepString<T> = T extends readonly string[]
  ? readonly string[]
  : T extends object
  ? { [K in keyof T]: DeepString<T[K]> }
  : string;

export type SiteStrings = DeepString<typeof en>;

/**
 * Register additional language files here when translating the site, e.g.:
 *   import { es } from './es';
 *   export const LOCALES = { en, es } as const;
 */
export const LOCALES = {
  en,
} as const satisfies Record<string, SiteStrings>;

export type LocaleCode = keyof typeof LOCALES;

export const DEFAULT_LOCALE: LocaleCode = 'en';

export function getSiteStrings(locale: LocaleCode = DEFAULT_LOCALE): SiteStrings {
  return LOCALES[locale] ?? LOCALES[DEFAULT_LOCALE];
}

/** Convenience reference to the active copy dictionary. */
export const strings: SiteStrings = getSiteStrings(DEFAULT_LOCALE);

/**
 * Replaces `{placeholder}` tokens inside a template string.
 * Example: formatCopy(strings.calendar.pageIndicator, { page: 1, total: 3 })
 */
export function formatCopy(
  template: string,
  vars: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    key in vars ? String(vars[key]) : match
  );
}

export function getHostDisplayLabel(
  host: HostOption,
  copy: SiteStrings = strings
): string {
  return copy.hostLabels[host] ?? host;
}

export function formatHostLabel(
  host: HostOption,
  template: string,
  copy: SiteStrings = strings
): string | null {
  if (!host || host === 'Blank') return null;
  return formatCopy(template, { host: getHostDisplayLabel(host, copy) });
}

export function formatYearRuntime(
  year: number | null | undefined,
  runtimeMinutes: number | null | undefined,
  runtimeTemplate: string
): string {
  const parts: string[] = [];
  if (year) parts.push(String(year));
  if (runtimeMinutes) parts.push(formatCopy(runtimeTemplate, { minutes: runtimeMinutes }));
  return parts.join(' · ');
}
