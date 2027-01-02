// Walks every map from cell centre to cell centre, straight moves only, through Foundry's walls (doors open).
// Every room must be reachable that way: a door between two grid rows would let tokens through only diagonally.
import { g, design, build, buildAll, SIZES } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const o=(p,q,r)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])),X=(a,b,c,d)=>o(a,b,c)*o(a,b,d)<=0&&o(c,d,a)*o(c,d,b)<=0;
// Kulku ruudun keskeltä toiseen Foundryn seinillä; 3 pikselin vara molemmin puolin
// own = a part with stairs of its own counts as reachable (the merchant's cellar next to the tavern's)
export function stuck(m,opt,own=false){const C=m.cols,comp=parts(m,opt);
 const per=m.rooms.filter(r=>r.cells?.length>2).map(r=>{const n={};for(const[x,y]of r.cells){const c=comp[y*C+x];n[c]=(n[c]??0)+1;}return [r,+Object.entries(n).sort((a,b)=>b[1]-a[1])[0][0]];});
 const tally={};for(const[,c]of per)tally[c]=(tally[c]??0)+1;const main=+(Object.entries(tally).sort((a,b)=>b[1]-a[1])[0]?.[0]??-1);
 const up=new Set(own?m.stairs.map(s=>comp[s.y*C+s.x]):[]);
 return per.filter(([,c])=>c!==main&&!up.has(c)).map(([r])=>r);}
// Which cells belong together when walked: a number per cell, -1 for rock and walls
// shut = cells the token must not use
export function parts(m,opt,shut=new Set()){const C=m.cols,R=m.rows,H=new Map();
 for(const w of g.foundryGeometry(m,opt,100)){if(w.type==='door'||w.type==='secret'||w.type==='grate'||w.type==='bush')continue;const c=w.c;for(let y=Math.floor(Math.min(c[1],c[3])/100)-1;y<=Math.max(c[1],c[3])/100;y++)for(let x=Math.floor(Math.min(c[0],c[2])/100)-1;x<=Math.max(c[0],c[2])/100;x++){const k=y*C+x;if(!H.has(k))H.set(k,[]);H.get(k).push(c);}}
 const ok=(k,dx,dy)=>{const x=k%C,y=(k/C)|0;for(const e of[-3,3]){const a=[x*100+50+e*Math.abs(dy),y*100+50+e*Math.abs(dx)],b=[a[0]+dx*100,a[1]+dy*100];if([...(H.get(k)??[]),...(H.get(k+dx+dy*C)??[])].some(c=>X(a,b,[c[0],c[1]],[c[2],c[3]])))return false;}return true;};
 const comp=new Int32Array(C*R).fill(-1);let id=0;const cnt=[];
 for(let s=0;s<C*R;s++){if(comp[s]>=0||shut.has(s)||m.grid[s]===0||m.grid[s]===4)continue;const q=[s];comp[s]=id;for(const k of q)for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){const x=k%C+dx,y=((k/C)|0)+dy,n=y*C+x;if(x<0||y<0||x>=C||y>=R||comp[n]>=0||shut.has(n)||m.grid[n]===0||!ok(k,dx,dy))continue;comp[n]=id;q.push(n);}cnt.push(0);id++;}
 return comp;}

// Stacks: stairs from other floors change the rooms, so floors are checked together too
export const stackTests = list => { for (const [name, floors, o = {}] of list) test(`${name}: every room on every floor`, () => {
  for (const size of SIZES) for (let k = 1; k <= (size === 'l' ? 1 : 4); k++) buildAll(design(floors.map((f, i) => ({ density: 5, seed: k * 10 + i, ...f })), { size, stairSeed: k, ...o }))
    .forEach(({ m, opt }, i) => { const bad = stuck(m, opt, true); assert.equal(bad.length, 0, `${size}/${k}/floor ${i}: cut-off rooms at ${bad.map(r => `${r.x},${r.y} (${r.cells.length} cells)`).join('; ')}`); });
}); };
export const walkTests = list => { for (const a of list) test(`${a}: a token can walk straight into every room`, () => {
  const [type, part] = a.split('/');
  for (const size of SIZES) for (let seed = 1; seed <= (size === 'l' ? 2 : 6); seed++) {
    const f = { type, seed, density: 5 }; if (part) f[type === 'ship' ? 'deck' : 'part'] = part;
    const { m, opt } = build(design([f], { size })), bad = stuck(m, opt);
    assert.equal(bad.length, 0, `${size}/${seed}: cut-off rooms at ${bad.map(r => `${r.x},${r.y} (${r.cells.length} cells)`).join('; ')}`);
  }
}); };
