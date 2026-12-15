// An original layered landscape, generated once and embedded as an offline SVG.
export function landscape() {
  let s=9727
  const rand=()=>((s=(s*16807)%2147483647)/2147483647)
  const mountains=(points,color,shade)=>{
    const line=points.map(([x,y])=>x+','+y).join(' ')
    const facets=points.map(([x,y],i)=>{
      if(!i||i===points.length-1||y>=points[i-1][1]) return ''
      const [x0,y0]=points[i-1]
      return `<polygon fill="${shade}" opacity=".72" points="${x0},${y0} ${x},${y} ${x-13},${y+35} ${x+2},${y+52} ${x-74},${y+136} ${x0-23},${y0+45}"/>`
    }).join('')
    return `<polygon fill="${color}" points="0,650 ${line} 1440,650"/>${facets}`
  }
  const pines=(from,to,n,base,min,max,color)=>Array.from({length:n},(_,i)=>{
    let x=from+(to-from)*i/n,y=base(x),h=min+rand()*(max-min)
    return `<use href="#p" xlink:href="#p" fill="${color}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(h/100).toFixed(2)})"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="700" viewBox="0 0 1440 700"><defs>
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#687cc4"/><stop offset=".31" stop-color="#b6a7d4"/><stop offset=".55" stop-color="#ffb38a"/><stop offset=".65" stop-color="#ffde9a"/><stop offset="1" stop-color="#feaab1"/></linearGradient>
    <radialGradient id="halo"><stop stop-color="#ffedac" stop-opacity=".85"/><stop offset="1" stop-color="#ffd4a2" stop-opacity="0"/></radialGradient>
    <linearGradient id="water" x2=".28" y2="1"><stop stop-color="#725ea9"/><stop offset=".42" stop-color="#b399d2"/><stop offset=".73" stop-color="#8393d9"/><stop offset="1" stop-color="#30457f"/></linearGradient>
    <linearGradient id="shine"><stop stop-color="#f8a288" stop-opacity="0"/><stop offset=".55" stop-color="#ffcd9b"/><stop offset="1" stop-color="#eea694" stop-opacity="0"/></linearGradient>
    <path id="p" d="M0 -100l6 27 -3 -1 8 20 -4 -1 8 18 -6 -2 9 19 -6 -2 9 17 -18 -3 0 11 -6 0 0 -11 -17 3 9 -17 -7 2 9 -19 -5 2 8 -18 -5 1 8 -20 -3 1Z"/>
  </defs><rect width="1440" height="700" fill="url(#sky)"/>
  <circle cx="912" cy="298" r="318" fill="url(#halo)"/><circle cx="912" cy="298" r="74" fill="#ffefbc"/>
  <g fill="#ffe2c8" opacity=".52"><path d="M60 171l480 -28 -185 17 330 5 -440 14Z"/><path d="M780 232l410 -25 250 4 -502 16Z"/><path d="M500 274l348 -16 -114 12Z"/></g>
  ${mountains([[0,318],[320,245],[540,309],[613,283],[674,299],[741,271],[856,339],[967,320],[1080,250],[1153,279],[1280,212],[1440,142]],'#9a77ac','#ffb391')}
  ${mountains([[0,179],[60,208],[201,88],[252,141],[267,131],[354,219],[421,197],[510,273],[549,252],[649,341],[721,364],[813,407],[902,373],[971,381],[1104,299],[1134,311],[1288,188],[1388,253],[1440,200]],'#595896','#ce88ae')}
  <path fill="#f3a5a2" d="M137 149L201 88l51 53 15-10 53 57 -62-35 -13 13 -15-31 -6 19 -21-42 -19 44 2-23Z M1210 250l78-62 51 35 -40 -11 -6 28 -21-18 -26 18 7 -17Z"/>
  <path fill="#3c487e" d="M0 205L115 230 289 332 385 312 476 344 598 404 815 449 929 417 993 404 1131 330 1200 331 1382 241 1440 236V530H0Z"/>
  <rect x="0" y="431" width="1440" height="269" fill="url(#water)"/><path fill="url(#shine)" d="M745 431H1074L1320 700H361Z"/>
  ${Array.from({length:103},()=>{const y=431+rand()*224;return `<rect x="${Math.round(580+rand()*560)}" y="${Math.round(y)}" width="${Math.round(6+rand()*76)}" height="${(rand()*1.8+.4).toFixed(1)}" fill="#ffe6b4" opacity=".55"/>`}).join('')}
  <path fill="#253666" d="M0 301L189 362 328 373 485 413 534 417 651 468 441 485 368 500 0 521ZM1440 323L1272 354 1126 424 991 456 1257 475 1440 527Z"/>
  ${pines(0,632,100,x=>312+x*.259,12,42,'#253666')}${pines(1019,1441,76,x=>456-(x-1019)*.26,13,44,'#253666')}
  <path fill="#17254d" d="M0 388Q150 421 386 554L532 561 471 586 262 614 0 687ZM1440 415L1256 489 1123 543 1250 561 1163 598 1440 637Z"/>
  ${pines(0,405,63,x=>403+x*.39,32,115,'#17254d')}${pines(1176,1440,48,x=>546-(x-1176)*.46,25,97,'#17254d')}
  <path fill="#0c1937" d="M0 480 Q222 620 526 630 L772 700H0ZM1440 534L968 685 819 700H1440Z"/>
  ${pines(-20,290,24,x=>564+x*.21,80,224,'#0c1937')}${pines(1285,1460,16,x=>618-(x-1285)*.24,78,190,'#0c1937')}
  <g stroke="#4b4560" fill="none" stroke-width="4" stroke-linecap="round"><path d="M620 159q12-1 19 9 1-13 17-17M706 122q8 0 13 6 2-10 12-11M580 121q6 0 10 5 1-7 10-10"/></g>
  </svg>`
}
