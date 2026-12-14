const B='#0D4F8C',C='#d3e2ee',CD='#FFFFFF',A='#38B39B',INK='#102438';
const rect=(x,y,w,h,f,r=10)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}"/>`;
const text=(x,y,s,z,f,a='start')=>`<text x="${x}" y="${y}" font-size="${z}" font-weight="500" text-anchor="${a}" fill="${f}">${s}</text>`;
const path=(p,y,rs,f)=>{const q=p.map(v=>[v[0],v[1]+y]);const d=q.map((c,i)=>{const a=q[(i+q.length-1)%q.length],b=q[(i+1)%q.length];const cut=t=>{const L=Math.hypot(t[0]-c[0],t[1]-c[1]),k=Math.min(rs[i]||0,L*.5)/L;return[c[0]+(t[0]-c[0])*k,c[1]+(t[1]-c[1])*k]};return `${i?'L':'M'}${cut(a)}Q${c} ${cut(b)}`}).join('');return `<path d="${d}Z" fill="${f}"/>`};
const mimi=(x,y,r,w=2)=>`<g stroke="${INK}" stroke-width="${w}"><ellipse cx="${x-r*.42}" cy="${y-r}" rx="${r*.26}" ry="${r*.7}" fill="${B}"/><ellipse cx="${x+r*.42}" cy="${y-r}" rx="${r*.26}" ry="${r*.7}" fill="${B}"/><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*.85}" fill="${CD}"/></g><circle cx="${x-r*.3}" cy="${y}" r="${r*.09}" fill="${INK}"/><circle cx="${x+r*.3}" cy="${y}" r="${r*.09}" fill="${INK}"/>`;
const ears=(x,y)=>[[x,-12],[x+28,14]].map(([px,r])=>`<ellipse cx="${px}" cy="${y-22}" rx="11" ry="32" transform="rotate(${r} ${px} ${y})" fill="${B}"/>`).join('');
const NAMES=['新着記事','みみっち','つくったもの'];
const PH=[230,230,930];
function content(k,y){
if(k===0)return [0,1,2].map(i=>rect(32,y+16+i*62,86,52,C,8)+rect(132,y+26+i*62,190,12,INK,5)+rect(132,y+48+i*62,110,8,'#9fb3c8',4)).join('')+text(32,y+214,'もっと見る ›',14,B);
if(k===1)return mimi(195,y+130,62,3)+text(195,y+214,'ドラッグで まわる',12,INK,'middle');
return ['音MAD','技術共有','Scrapbox'].map((n,i)=>{const t=y+i*310;return text(32,t+30,n,17,INK)+rect(32,t+42,326,130,C,8)+rect(32,t+180,200,10,INK,4)+[0,1].map(r=>rect(32,t+200+r*44,56,38,C,6)+rect(100,t+214+r*44,190,9,INK,4)).join('')+text(32,t+300,'もっと見る ›',14,B)}).join('');
}
function headA(k,y){
const L=k%2===0;
const Z=L?[[-40,0],[330,14],[330,40],[200,170],[430,184],[430,232],[50,232],[50,180],[170,66],[-40,66]]:[[-40,0],[360,16],[360,40],[240,170],[430,182],[430,232],[110,232],[110,180],[210,66],[-40,66]];
const under=L?[[-40,66],[200,66],[120,180],[-40,180]]:[[300,66],[430,66],[430,186],[220,172]];
const over=L?[[236,66],[430,66],[430,184],[200,170],[136,170]]:[[-40,66],[250,66],[156,170],[-40,152]];
let s=path(under,y,[],A)+'<g filter="url(#sh)">'+path(Z,y,[0,14,14,0,0,0,40,40,0,0],B)+(k===0?ears(232,y+16):'')+'</g>'+path(over,y,L?[12,0,0,0,12]:[0,12,12,0],CD);
s+=L?text(14,y+94,NAMES[k],19,INK):text(378,y+160,NAMES[k],k===2?17:19,INK,'end');
return s;
}
function headB(k,y){
const L=k%2===0;
const acc=L?[[-40,56],[260,48],[180,128],[-40,128]]:[[230,46],[430,40],[430,128],[150,128]];
let s=path(acc,y,[],A)+'<g filter="url(#sh)">'+path([[-40,0],[410,26],[410,48],[-40,70]],y,[],B)+(k===0?ears(232,y+16):'')+'</g>';
s+=L?text(16,y+104,NAMES[k],21,INK):text(374,y+104,NAMES[k],21,INK,'end');
return s;
}
function page(kind){
const HEAD=kind?150:250;let y=360,body='';
NAMES.forEach((n,k)=>{body+=(kind?headB:headA)(k,y)+rect(16,y+HEAD,358,PH[k],CD,14)+content(k,y+HEAD);y+=HEAD+PH[k]+36});
const H=y+80;
let s=rect(0,0,390,H,INK,0)+rect(0,0,390,348,CD,0);
s+=`<filter id="sh" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000" flood-opacity=".25"/></filter>`;
s+=`<linearGradient id="gr${kind}" gradientUnits="userSpaceOnUse" x1="0" y1="348" x2="0" y2="${H-90}"><stop offset="0" stop-color="${INK}"/><stop offset="1" stop-color="${B}"/></linearGradient>`+rect(0,348,390,H-438,`url(#gr${kind})`,0);
s+=rect(70,92,250,170,C)+rect(70,262,250,46,B,0)+text(84,292,'大きな記事のカード',14,'#fff')+mimi(38,322,30)+mimi(352,322,30);
s+=body+rect(0,H-90,390,90,B,0)+text(195,H-40,'X　Scrapbox　GitHub',13,'#fff','middle')+rect(0,0,390,56,B,0)+mimi(195,36,15);
s+=rect(122,790,146,40,INK,20)+mimi(148,813,11,1.5)+[1,2].map(i=>`<circle cx="${148+i*46}" cy="810" r="5" fill="#fff"/>`).join('');
return `<svg viewBox="0 0 390 ${H}" style="width:100%;display:block;border-radius:8px;border:0.5px solid var(--border)" role="img" aria-label="スマホの略図">${s}</svg>`;
}
document.getElementById('v').innerHTML=page(0);
