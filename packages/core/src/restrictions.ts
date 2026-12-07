export type RestrictionType =
  | 'no_left_turn' | 'no_right_turn' | 'no_u_turn' | 'no_straight_on' | 'no_entry' | 'no_exit'
  | 'only_left_turn' | 'only_right_turn' | 'only_straight_on' | 'only_u_turn';

/** OSM type=restriction relation: from way -> via node -> to way. */
export interface Restriction {
  type: RestrictionType;
  from: number;
  via: number; // node id
  to: number;
  except?: string[]; // e.g. ['motorcycle']
}

/** One link of a path: arriving on `way`, then the next move happens at `viaNode`. */
export interface PathEdge {
  way: number;
  oneway?: 'forward' | 'backward' | 'no';
  /** Direction the path travels along the way's node order. */
  travel: 'forward' | 'backward';
  /** Node id at which the path leaves this way for the next one. */
  viaNode?: number;
}

export function isTurnAllowed(from: number, via: number, to: number, rs: Restriction[], vehicle = 'motorcar'): boolean {
  const here = rs.filter((r) => r.from === from && r.via === via && !r.except?.includes(vehicle));
  for (const r of here) {
    if (r.type.startsWith('no_') && r.to === to) return false;
    if (r.type.startsWith('only_') && r.to !== to) return false;
  }
  return true;
}

export interface Violation {
  index: number;
  kind: 'restriction' | 'oneway';
  detail: string;
}

/** Audit a path (e.g. the way/node sequence of a computed route). Used by tests and the route verifier. */
export function auditPath(path: PathEdge[], rs: Restriction[], vehicle = 'motorcar'): Violation[] {
  const out: Violation[] = [];
  path.forEach((e, i) => {
    if (e.oneway && e.oneway !== 'no' && e.oneway !== e.travel)
      out.push({ index: i, kind: 'oneway', detail: `way ${e.way} is one-way ${e.oneway}, travelled ${e.travel}` });
    const next = path[i + 1];
    if (next && e.viaNode !== undefined && !isTurnAllowed(e.way, e.viaNode, next.way, rs, vehicle))
      out.push({ index: i, kind: 'restriction', detail: `turn ${e.way} -> ${next.way} via node ${e.viaNode} is restricted` });
  });
  return out;
}
