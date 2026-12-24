import type { LanguageCode } from '../types/domain';

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fullDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return dateTimeFormatter.format(date);
}

export function formatFullTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return fullDateTimeFormatter.format(date);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function scriptClassForLanguage(language: LanguageCode): string {
  if (language === 'hi') {
    return 'script-hi';
  }
  if (language === 'te') {
    return 'script-te';
  }
  if (language === 'mixed') {
    return 'script-mixed';
  }
  return '';
}

export function htmlLangForLanguage(language: LanguageCode): string | undefined {
  if (language === 'hi') {
    return 'hi';
  }
  if (language === 'te') {
    return 'te';
  }
  return undefined;
}
