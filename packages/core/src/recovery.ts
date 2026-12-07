import { formatDistance, type Lang } from './i18n';

export interface RecoveryOption {
  kind: 'uturn' | 'next_left' | 'next_right' | 'next_junction_reroute';
  distanceM: number; // how far ahead the manoeuvre is
  timeLostS: number; // extra travel time versus the original plan
  legal: boolean; // false if it needs an illegal turn / wrong-way entry
  street?: string;
}

/** Least time lost among legal options. Ties go to the nearer one. */
export function chooseRecovery(options: RecoveryOption[]): RecoveryOption | undefined {
  return options
    .filter((o) => o.legal)
    .sort((a, b) => a.timeLostS - b.timeLostS || a.distanceM - b.distanceM)[0];
}

const T = {
  missed: { en: 'You missed the turn.', ta: 'நீங்கள் திருப்பத்தைத் தவறவிட்டீர்கள்.', hi: 'आपका मोड़ छूट गया।' },
  next: { en: 'Next option:', ta: 'அடுத்த வழி:', hi: 'अगला विकल्प:' },
};

export function recoveryText(o: RecoveryOption, lang: Lang): string {
  const d = formatDistance(o.distanceM, lang);
  const via = o.street ? { en: ` onto ${o.street}`, ta: ` ${o.street} சாலைக்கு`, hi: ` ${o.street} पर` }[lang] : '';
  const what: Record<RecoveryOption['kind'], Record<Lang, string>> = {
    uturn: { en: `take the next U-turn in ${d}`, ta: `${d} தொலைவில் அடுத்த யூ-டர்ன் எடுங்கள்`, hi: `${d} आगे अगला यू-टर्न लें` },
    next_left: { en: `turn left in ${d}${via}`, ta: `${d} தொலைவில் இடதுபுறம் திரும்புங்கள்${via}`, hi: `${d} आगे बाएं मुड़ें${via}` },
    next_right: { en: `turn right in ${d}${via}`, ta: `${d} தொலைவில் வலதுபுறம் திரும்புங்கள்${via}`, hi: `${d} आगे दाएं मुड़ें${via}` },
    next_junction_reroute: { en: `re-routing via the next junction in ${d}`, ta: `${d} தொலைவில் அடுத்த சந்திப்பு வழியாக மாற்றுப்பாதை`, hi: `${d} आगे अगले चौराहे से नया रास्ता` },
  };
  return `${T.missed[lang]} ${T.next[lang]} ${what[o.kind][lang]}.`;
}

/** The driver passed a step without being on the route afterwards. */
export function isMissed(stepDistAlong: number, alongNow: number, offRoute: boolean): boolean {
  return offRoute && alongNow >= stepDistAlong - 10;
}
