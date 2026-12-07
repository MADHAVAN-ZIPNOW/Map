/** Top-down vehicle / person figures for the live navigation marker. The top of each drawing is "forward". */
const DEFS = `<defs><filter id="vs" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#000" flood-opacity=".4"/></filter></defs>`;
const wrap = (inner: string) => `<svg viewBox="0 0 48 80" width="44" height="73" xmlns="http://www.w3.org/2000/svg">${DEFS}<g filter="url(#vs)">${inner}</g></svg>`;

const CAR = wrap(`
<rect x="6" y="3" width="36" height="74" rx="15" fill="#1a73e8" stroke="#0b3d91" stroke-width="1.6"/>
<rect x="3" y="24" width="5" height="9" rx="2.5" fill="#0b3d91"/><rect x="40" y="24" width="5" height="9" rx="2.5" fill="#0b3d91"/>
<path d="M12 21 Q24 15 36 21 L35 33 H13Z" fill="#d6ecff" stroke="#0b3d91" stroke-width="1"/>
<rect x="12" y="35" width="24" height="17" rx="5" fill="#2f86f1" stroke="#0b3d91" stroke-width="1"/>
<path d="M13 54 H35 L34 63 Q24 67 14 63Z" fill="#d6ecff" stroke="#0b3d91" stroke-width="1"/>
<circle cx="13" cy="8" r="3.4" fill="#fff6a8"/><circle cx="35" cy="8" r="3.4" fill="#fff6a8"/>
<rect x="11" y="71" width="8" height="3" rx="1.5" fill="#ff3b30"/><rect x="29" y="71" width="8" height="3" rx="1.5" fill="#ff3b30"/>`);

const MOTO = wrap(`
<rect x="20.5" y="3" width="7" height="24" rx="3.5" fill="#222"/><rect x="19.5" y="54" width="9" height="24" rx="4" fill="#222"/>
<rect x="21" y="20" width="6" height="46" rx="3" fill="#555"/>
<ellipse cx="24" cy="34" rx="8" ry="15" fill="#ff6d00" stroke="#a54300" stroke-width="1.4"/>
<rect x="7" y="21" width="34" height="4.5" rx="2.2" fill="#222"/><circle cx="9" cy="23" r="2.6" fill="#555"/><circle cx="39" cy="23" r="2.6" fill="#555"/>
<ellipse cx="24" cy="47" rx="11" ry="6.5" fill="#2b2f36"/>
<circle cx="24" cy="47" r="6.5" fill="#ffb300" stroke="#8a5f00" stroke-width="1.2"/><path d="M19.5 45.5 Q24 41.8 28.5 45.5" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/>
<circle cx="24" cy="7.5" r="3" fill="#fff6a8"/><rect x="21" y="74" width="6" height="2.6" rx="1.3" fill="#ff3b30"/>`);

const BIKE = wrap(`
<ellipse cx="24" cy="15" rx="3.2" ry="13" fill="none" stroke="#222" stroke-width="3"/><ellipse cx="24" cy="64" rx="3.2" ry="13" fill="none" stroke="#222" stroke-width="3"/>
<rect x="23" y="14" width="2" height="50" rx="1" fill="#0f9d58"/>
<rect x="9" y="24" width="30" height="3.4" rx="1.7" fill="#222"/><circle cx="9.5" cy="25.7" r="2.4" fill="#0f9d58"/><circle cx="38.5" cy="25.7" r="2.4" fill="#0f9d58"/>
<ellipse cx="24" cy="44" rx="11.5" ry="6" fill="#0f9d58" stroke="#0a6b3b" stroke-width="1.2"/>
<circle cx="24" cy="46" r="6.2" fill="#fff" stroke="#0a6b3b" stroke-width="1.5"/><path d="M20 44.4 Q24 41 28 44.4" stroke="#0f9d58" stroke-width="1.6" fill="none" stroke-linecap="round"/>
<circle cx="24" cy="5" r="2.4" fill="#fff6a8"/>`);

const WALK = wrap(`
<path d="M14 24 L24 6 L34 24 L24 19Z" fill="#7e57c2" opacity=".9"/>
<ellipse cx="17" cy="62" rx="4.6" ry="8" fill="#4a3a78"/><ellipse cx="31" cy="54" rx="4.6" ry="8" fill="#4a3a78"/>
<ellipse cx="24" cy="42" rx="15" ry="8.5" fill="#7e57c2" stroke="#4527a0" stroke-width="1.4"/>
<ellipse cx="8.5" cy="46" rx="3.2" ry="6.5" fill="#f1c9a5"/><ellipse cx="39.5" cy="46" rx="3.2" ry="6.5" fill="#f1c9a5"/>
<circle cx="24" cy="41" r="7.4" fill="#2b2118"/><ellipse cx="24" cy="43" rx="5.2" ry="5.6" fill="#f1c9a5"/>`);

const BY_MODE: Record<string, string> = { auto: CAR, motorcycle: MOTO, bicycle: BIKE, pedestrian: WALK, multimodal: CAR };
export const vehicleSvg = (mode: string) => BY_MODE[mode] ?? CAR;
export const vehicleLabel = (mode: string) => ({ auto: 'Car', motorcycle: 'Motorbike', bicycle: 'Bicycle', pedestrian: 'On foot', multimodal: 'Car' } as Record<string, string>)[mode] ?? 'Car';
