import type { Lang } from './i18n';

export type LaneDir =
  | 'left' | 'slight_left' | 'sharp_left' | 'through' | 'right' | 'slight_right' | 'sharp_right' | 'reverse' | 'merge_to_left' | 'merge_to_right';

export interface Lane {
  dirs: LaneDir[];
}

/** Parse an OSM `turn:lanes` value: "left|through|through;right|right" (leftmost lane first). */
export function parseTurnLanes(value: string): Lane[] {
  return value.split('|').map((part) => {
    const dirs = part
      .split(';')
      .map((d) => d.trim())
      .map((d) => (d === '' || d === 'none' ? 'through' : d)) as LaneDir[];
    return { dirs };
  });
}

export type Want = 'left' | 'right' | 'through' | 'slight_left' | 'slight_right' | 'sharp_left' | 'sharp_right' | 'reverse';

export interface LaneAdvice {
  total: number;
  indices: number[]; // 0 = leftmost lane
  text: Record<Lang, string>;
}

/** Which lanes can make the wanted movement. Returns null when nothing matches (no usable data). */
export function laneAdvice(lanes: Lane[], want: Want): LaneAdvice | null {
  const total = lanes.length;
  const accepts = (l: Lane) =>
    l.dirs.includes(want as LaneDir) ||
    (want === 'through' && l.dirs.includes('through')) ||
    (want === 'slight_left' && l.dirs.includes('left')) ||
    (want === 'slight_right' && l.dirs.includes('right'));
  const indices = lanes.map((l, i) => (accepts(l) ? i : -1)).filter((i) => i >= 0);
  if (indices.length === 0 || indices.length === total) return indices.length === 0 ? null : { total, indices, text: { en: '', ta: '', hi: '' } };
  const n = indices.length;
  const fromLeft = indices[0] === 0;
  const toRight = indices[n - 1] === total - 1;
  const place = fromLeft ? 'left' : toRight ? 'right' : 'middle';
  const en =
    place === 'middle'
      ? `Use lane ${indices.map((i) => i + 1).join(' or ')} from the left`
      : n === 1
        ? `Use the ${place} lane`
        : `Use the ${n === 2 ? 'two' : n} ${place} lanes`;
  const ta =
    place === 'middle'
      ? `இடதுபுறத்திலிருந்து ${indices.map((i) => i + 1).join(' அல்லது ')}-வது வரிசையைப் பயன்படுத்துங்கள்`
      : `${place === 'left' ? 'இடதுபுற' : 'வலதுபுற'} ${n === 1 ? 'வரிசையைப்' : `${n} வரிசைகளைப்`} பயன்படுத்துங்கள்`;
  const hi =
    place === 'middle'
      ? `बाएं से लेन ${indices.map((i) => i + 1).join(' या ')} लें`
      : `${place === 'left' ? 'बाईं' : 'दाईं'} ${n === 1 ? 'लेन' : `${n} लेन`} लें`;
  return { total, indices, text: { en, ta, hi } };
}
