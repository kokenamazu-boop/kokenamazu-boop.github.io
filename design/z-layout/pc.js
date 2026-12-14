const B='#0D4F8C',C='#d3e2ee',CD='#FFFFFF',A='#38B39B',INK='#102438';
const rect=(x,y,w,h,f,r=20)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}"/>`;
const text=(x,y,s,z,f,a='start')=>`<text x="${x}" y="${y}" font-size="${z}" font-weight="500" text-anchor="${a}" fill="${f}">${s}</text>`;
const path=(p,y,e,rs,f)=>{const q=p.map(v=>[v[0],v[1]+y+(v[1]>=470?e:0)]);const d=q.map((c,i)=>{const a=q[(i+q.length-1)%q.length],b=q[(i+1)%q.length];const cut=t=>{const L=Math.hypot(t[0]-c[0],t[1]-c[1]),k=Math.min(rs[i]||0,L*.5)/L;return[c[0]+(t[0]-c[0])*k,c[1]+(t[1]-c[1])*k]};return `${i?'L':'M'}${cut(a)}Q${c} ${cut(b)}`}).join('');return `<path d="${d}Z" fill="${f}"/>`};
const mimi=(x,y,r,w=5)=>`<g stroke="${INK}" stroke-width="${w}"><ellipse cx="${x-r*.42}" cy="${y-r}" rx="${r*.26}" ry="${r*.7}" fill="${B}"/><ellipse cx="${x+r*.42}" cy="${y-r}" rx="${r*.26}" ry="${r*.7}" fill="${B}"/><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*.85}" fill="${CD}"/></g><circle cx="${x-r*.3}" cy="${y}" r="${r*.09}" fill="${INK}"/><circle cx="${x+r*.3}" cy="${y}" r="${r*.09}" fill="${INK}"/>`;
const TL=[[-90,0],[620,50],[620,118],[352,540],[1090,592],[1090,690],[10,690],[10,511],[290,215],[-90,215]];
const TR=[[-90,0],[930,55],[930,108],[622,540],[1090,580],[1090,690],[350,690],[350,511],[650,215],[-90,215]];
const RR=[0,34,34,0,0,0,120,120,0,0];
const L_={y:[[-90,215],[390,215],[150,540],[-90,540]],w:[[480,215],[1090,215],[1090,592],[352,540],[192,540]],wr:[34,0,0,0,34]};
const R_={y:[[760,215],[1090,215],[1090,590],[480,540]],w:[[-90,215],[690,215],[458,540],[-90,470]],wr:[0,34,34,0]};
const ears=(x,y)=>[[x,-12],[x+75,14]].map(([px,r])=>`<ellipse cx="${px}" cy="${y-60}" rx="30" ry="85" transform="rotate(${r} ${px} ${y})" fill="${B}"/>`).join('');
function page(list,extra,id){
const E=list.map(t=>t==='w'?170:0);let y=720;const Y=E.map(e=>{const v=y;y+=760+e;return v});const H=y+130;
let s=rect(0,0,1000,H,INK,0)+rect(0,0,1000,684,CD,0)+mimi(110,520,120)+mimi(890,500,120)+[250,420,590].map(x=>rect(x,200,160,200,C,16)+rect(x+10,340,110,14,INK,6)).join('');
s+=`<filter id="${id}s" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="40" stdDeviation="50" flood-color="#000" flood-opacity=".25"/></filter>`;
s+=`<linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="0" y1="684" x2="0" y2="${H-130}"><stop offset="0" stop-color="${INK}"/><stop offset="1" stop-color="${B}"/></linearGradient>`+rect(-10,684,1020,H-814,`url(#${id}g)`,0);
Y.forEach((y,k)=>{const g=k%2?R_:L_,e=E[k];s+=path(g.y,y,e,[],A)+`<g filter="url(#${id}s)">`+path(k%2?TR:TL,y,e,RR,B)+(k===0?ears(430,y+44):'')+'</g>'+path(g.w,y,e,g.wr,CD)});
const card=(x,y,w,h)=>rect(x,y,w,h,C,12)+rect(x,y+h+12,w*.85,16,INK,6)+rect(x,y+h+36,w*.5,10,'#9fb3c8',5);
const title=(y,L,a,b)=>L?text(30,y+285,a,40,INK)+(b?text(30,y+330,b,40,INK):''):text(970,y+300,a,40,INK,'end')+(b?text(970,y+345,b,40,INK,'end'):'');
list.forEach((t,k)=>{const q=Y[k],L=k%2===0,x0=L?470:30;
if(t==='t'){s+=title(q,L,'今日の','1件')+rect(x0+40,q+255,270,185,C,16)+rect(x0+40,q+455,200,46,INK,23)+text(x0+140,q+486,'もう1回引く',22,'#fff','middle')}
if(t==='p'){s+=title(q,L,'新着記事')+[0,1,2].map(i=>card(x0+i*165,q+260,150,130)).join('')+text(x0,q+490,'もっと見る ›',22,B)}
if(t==='m'){s+=title(q,L,'みみっち')+mimi(L?700:300,q+400,90)}
if(t==='w'){s+=title(q,L,'つくった','もの')+['音MAD','技術共有','Scrapbox'].map((n,i)=>{const x=x0+i*165;let c=text(x,q+262,n,24,INK)+rect(x,q+278,150,110,C,12)+rect(x,q+400,120,14,INK,6);for(let r=0;r<2;r++)c+=rect(x,q+440+r*70,54,54,C,8)+rect(x+62,q+456+r*70,84,10,INK,5)+rect(x+62,q+476+r*70,56,8,'#9fb3c8',4);c+=text(x,q+620,'もっと見る ›',20,B);if(extra&&i===2)c+=rect(x,q+645,150,44,INK,22)+text(x+75,q+674,'ランダムで1件',18,'#fff','middle');return c}).join('')}
});
s+=rect(0,H-130,1000,130,B,0)+text(500,H-55,'X　Scrapbox　GitHub',30,'#fff','middle')+rect(0,0,1000,90,B,0)+mimi(500,58,26);
s+=rect(930,Y[0]+340,90,list.length*105+40,INK,30)+mimi(968,Y[0]+415,26)+list.slice(1).map((_,i)=>`<circle cx="968" cy="${Y[0]+515+i*105}" r="13" fill="#fff"/>`).join('');
return `<svg viewBox="0 0 1000 ${H}" style="width:100%;display:block;border-radius:8px;border:0.5px solid var(--border)" role="img" aria-label="ページ全体の略図">${s}</svg>`;
}
document.getElementById('v').innerHTML=page(['p','m','w'],false,'pc');
