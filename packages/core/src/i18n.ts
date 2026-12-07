import type { Landmark, Step } from './route';
import type { TurnType } from './turns';

export type Lang = 'en' | 'ta' | 'hi';
export type Level = 'early' | 'main' | 'final';

type L3 = Record<Lang, string>;

const ACTION: Record<Exclude<TurnType, 'depart' | 'roundabout' | 'arrive'>, L3> = {
  continue: { en: 'continue straight', ta: 'நேராகச் செல்லுங்கள்', hi: 'सीधे चलते रहें' },
  slight_left: { en: 'bear slightly left', ta: 'சற்று இடதுபுறம் செல்லுங்கள்', hi: 'थोड़ा बाएं जाएं' },
  left: { en: 'turn left', ta: 'இடதுபுறம் திரும்புங்கள்', hi: 'बाएं मुड़ें' },
  sharp_left: { en: 'make a sharp left', ta: 'கூர்மையாக இடதுபுறம் திரும்புங்கள்', hi: 'तेज़ बाएं मुड़ें' },
  slight_right: { en: 'bear slightly right', ta: 'சற்று வலதுபுறம் செல்லுங்கள்', hi: 'थोड़ा दाएं जाएं' },
  right: { en: 'turn right', ta: 'வலதுபுறம் திரும்புங்கள்', hi: 'दाएं मुड़ें' },
  sharp_right: { en: 'make a sharp right', ta: 'கூர்மையாக வலதுபுறம் திரும்புங்கள்', hi: 'तेज़ दाएं मुड़ें' },
  uturn: { en: 'make a U-turn', ta: 'யூ-டர்ன் எடுங்கள்', hi: 'यू-टर्न लें' },
  keep_left: { en: 'keep left at the fork', ta: 'பிரிவில் இடதுபுறமாகச் செல்லுங்கள்', hi: 'कांटे पर बाएं रहें' },
  keep_right: { en: 'keep right at the fork', ta: 'பிரிவில் வலதுபுறமாகச் செல்லுங்கள்', hi: 'कांटे पर दाएं रहें' },
  merge: { en: 'merge', ta: 'இணையுங்கள்', hi: 'मर्ज करें' },
  exit_left: { en: 'take the exit on the left', ta: 'இடதுபுற வெளிவழியில் செல்லுங்கள்', hi: 'बाईं ओर के निकास से निकलें' },
  exit_right: { en: 'take the exit on the right', ta: 'வலதுபுற வெளிவழியில் செல்லுங்கள்', hi: 'दाईं ओर के निकास से निकलें' },
};

const EN_ORD = ['', '1st', '2nd', '3rd'];
const HI_ORD = ['', 'पहला', 'दूसरा', 'तीसरा'];

function enOrd(n: number): string {
  if (n <= 3) return EN_ORD[n];
  return `${n}th`;
}

function roundaboutAction(n: number | undefined, lang: Lang): string {
  if (!n) return { en: 'enter the roundabout', ta: 'ரவுண்டானாவில் நுழையுங்கள்', hi: 'राउंडअबाउट में प्रवेश करें' }[lang];
  if (lang === 'en') return `at the roundabout, take the ${enOrd(n)} exit`;
  if (lang === 'ta') return `ரவுண்டானாவில் ${n}-வது வெளியேற்றத்தை எடுங்கள்`;
  return `राउंडअबाउट पर ${n}वां निकास लें`;
}

function ordinalAction(n: number, side: 'left' | 'right', lang: Lang): string {
  if (lang === 'en') return `take the ${enOrd(n)} ${side}`;
  if (lang === 'ta') return `${n}-வது ${side === 'left' ? 'இடதுபுறம்' : 'வலதுபுறம்'} திரும்புங்கள்`;
  return `${HI_ORD[n] ?? n + 'वां'} ${side === 'left' ? 'बायां' : 'दायां'} मोड़ लें`;
}

export function action(step: Step, lang: Lang): string {
  if (step.type === 'arrive') {
    return { en: 'you have arrived at your destination', ta: 'நீங்கள் உங்கள் இலக்கை அடைந்துவிட்டீர்கள்', hi: 'आप अपने गंतव्य पर पहुंच गए हैं' }[lang];
  }
  if (step.type === 'depart') return { en: 'start driving', ta: 'புறப்படுங்கள்', hi: 'चलना शुरू करें' }[lang];
  if (step.type === 'roundabout') return roundaboutAction(step.exitNumber, lang);
  if (step.ordinal) return ordinalAction(step.ordinal.n, step.ordinal.side, lang);
  return ACTION[step.type][lang];
}

export function formatDistance(m: number, lang: Lang): string {
  if (m >= 950) {
    const km = Math.round(m / 100) / 10;
    const s = Number.isInteger(km) ? `${km}` : km.toFixed(1);
    if (lang === 'en') return `${s} ${km === 1 ? 'kilometre' : 'kilometres'}`;
    if (lang === 'ta') return `${s} கிலோமீட்டர்`;
    return `${s} किलोमीटर`;
  }
  const r = m >= 150 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10);
  if (lang === 'en') return `${r} metres`;
  if (lang === 'ta') return `${r} மீட்டர்`;
  return `${r} मीटर`;
}

function landmarkPhrase(l: Landmark, lang: Lang): string {
  const name = l.name ?? '';
  const t: Record<Landmark['kind'], L3> = {
    traffic_signals: { en: 'at the traffic signal', ta: 'சிக்னலில்', hi: 'ट्रैफिक सिग्नल पर' },
    fuel: { en: 'at the petrol bunk', ta: 'பெட்ரோல் பங்கில்', hi: 'पेट्रोल पंप पर' },
    bridge: { en: 'just before the bridge', ta: 'பாலத்திற்கு சற்று முன்', hi: 'पुल से ठीक पहले' },
    named: { en: `at ${name} junction`, ta: `${name} சந்திப்பில்`, hi: `${name} चौराहे पर` },
  };
  return t[l.kind][lang];
}

function onto(step: Step, lang: Lang): string {
  if (step.type === 'arrive') return '';
  if (step.street) {
    return { en: ` onto ${step.street}`, ta: ` ${step.street} சாலைக்கு`, hi: ` ${step.street} पर` }[lang];
  }
  if (step.toward) return { en: ` towards ${step.toward}`, ta: ` ${step.toward} நோக்கி`, hi: ` ${step.toward} की ओर` }[lang];
  return '';
}

const NOW: L3 = { en: 'Now', ta: 'இப்போது', hi: 'अब' };
const THEN: L3 = { en: 'then immediately', ta: 'உடனே', hi: 'फिर तुरंत' };
const IGNORE: L3 = {
  en: 'Ignore the side roads',
  ta: 'பக்கச் சாலைகளைத் தவிர்க்கவும்',
  hi: 'साइड रोड छोड़ दें',
};
const IN: Record<Lang, (d: string) => string> = {
  en: (d) => `In ${d}`,
  ta: (d) => `${d} தொலைவில்`,
  hi: (d) => `${d} आगे`,
};

/** One-line instruction for the step list ("Turn left onto X"), localised and geometry-checked. */
export function stepSentence(step: Step, lang: Lang): string {
  const s = action(step, lang) + onto(step, lang);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Build the spoken / displayed sentence for one prompt. */
export function compose(step: Step, level: Level, remaining: number, lang: Lang): string {
  let body = action(step, lang) + onto(step, lang);
  if (step.landmark && level !== 'final') body += ' ' + landmarkPhrase(step.landmark, lang);
  if (step.then && level !== 'final' && step.type !== 'arrive') {
    body += `, ${THEN[lang]} ${action(step.then, lang)}${onto(step.then, lang)}`;
  }
  let out: string;
  if (step.type === 'arrive' && level !== 'final') {
    const d = formatDistance(remaining, lang);
    out = { en: `Your destination is ${d} ahead`, ta: `உங்கள் இலக்கு ${d} தொலைவில் உள்ளது`, hi: `आपका गंतव्य ${d} आगे है` }[lang];
  } else if (step.type === 'arrive') out = body;
  else if (level === 'final') out = `${NOW[lang]}, ${body}`;
  else out = `${IN[lang](formatDistance(remaining, lang))}, ${body}`;
  if (level === 'early' && step.ignoreSideRoads && step.ordinal === undefined) out += `. ${IGNORE[lang]}`;
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out;
}
