import type { Diagnostic, Settings } from './types';

function addDiag(diagnostics: Diagnostic[], code: string, message: string, filename: string) {
  diagnostics.push({ severity: 'error', code, message, path: filename });
}

export function validateReservedFields(
  data: Record<string, any>,
  diagnostics: Diagnostic[],
  filename: string,
): Settings {
  const settings: Settings = {
    profile: null,
    theme: '',
    layout: '',
    locale: '',
    title: '',
    date: '',
    template: '',
  };

  // profile: string or null
  if (data.profile !== undefined) {
    if (typeof data.profile !== 'string' && data.profile !== null) {
      addDiag(diagnostics, 'invalid-profile', 'profile must be a string or null', filename);
    } else {
      settings.profile = data.profile;
    }
  }

  // theme: string
  if (data.theme !== undefined) {
    if (typeof data.theme !== 'string') {
      addDiag(diagnostics, 'invalid-theme', 'theme must be a string', filename);
    } else {
      settings.theme = data.theme;
    }
  }

  // layout: string
  if (data.layout !== undefined) {
    if (typeof data.layout !== 'string') {
      addDiag(diagnostics, 'invalid-layout', 'layout must be a string', filename);
    } else {
      settings.layout = data.layout;
    }
  }

  // locale: BCP 47 string, validated with Intl.getCanonicalLocales
  if (data.locale !== undefined) {
    if (typeof data.locale !== 'string') {
      addDiag(diagnostics, 'invalid-locale-type', 'locale must be a string', filename);
    } else {
      try {
        Intl.getCanonicalLocales([data.locale]); // validates via Intl as specified
        if (data.locale.trim() === '') {
          addDiag(diagnostics, 'invalid-locale', `locale "${data.locale}" is not a valid BCP 47 tag`, filename);
        } else {
          settings.locale = data.locale;
        }
      } catch (e) {
        addDiag(diagnostics, 'invalid-locale', `locale "${data.locale}" is not a valid BCP 47 tag`, filename);
      }
    }
  }

  // title: string
  if (data.title !== undefined) {
    if (typeof data.title !== 'string') {
      addDiag(diagnostics, 'invalid-title', 'title must be a string', filename);
    } else {
      settings.title = data.title;
    }
  }

  // date: ISO date YYYY-MM-DD
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (data.date !== undefined) {
    if (typeof data.date !== 'string' || !dateRegex.test(data.date)) {
      addDiag(diagnostics, 'invalid-date', `date "${data.date}" must be a valid ISO date (YYYY-MM-DD)`, filename);
    } else {
      const [y, m, d] = data.date.split('-').map((p) => parseInt(p, 10));
      const isValid =
        y >= 0 && m >= 1 && m <= 12 && d >= 1 && d <= 31
          ? (new Date(Date.UTC(y, m - 1, d)) as Date).getUTCFullYear() === y
            && (new Date(Date.UTC(y, m - 1, d)) as Date).getUTCMonth() === m - 1
            && (new Date(Date.UTC(y, m - 1, d)) as Date).getUTCDate() === d
          : false;
      if (!isValid) {
        addDiag(diagnostics, 'invalid-date', `date "${data.date}" is not a valid calendar date`, filename);
      } else {
        settings.date = data.date;
      }
    }
  }

  // template: string
  if (data.template !== undefined) {
    if (typeof data.template !== 'string') {
      addDiag(diagnostics, 'invalid-template', 'template must be a string', filename);
    } else {
      settings.template = data.template;
    }
  }

  return settings;
}