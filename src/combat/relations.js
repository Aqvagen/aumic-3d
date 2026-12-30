// Fictional combat relationship; neutral civilians occupy cells but are not foes.
export const isCivilian=u=>u?.kind==='civilian'||u?.side==='neutral';
export const isFoe=(a,b)=>!!a&&!!b&&!isCivilian(a)&&!isCivilian(b)&&!a.escaped&&!b.escaped&&a.side!==b.side;
