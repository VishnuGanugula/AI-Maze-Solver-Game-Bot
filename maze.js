// ── Constants ──────────────────────────────────────────────
const CELL = 30;       // px per maze cell
const COLS = 18;
const ROWS = 18;
const W    = CELL * COLS;   // 540
const H    = CELL * ROWS;   // 540
const WALL = 1, PATH = 0;
const DIRS = [{dx:0,dy:-1},{dx:1,dy:0},{dx:0,dy:1},{dx:-1,dy:0}]; // N E S W

// ── Canvas setup ──────────────────────────────────────────
const mazeCtx  = document.getElementById('mazeCanvas').getContext('2d');
const trailCtx = document.getElementById('trailCanvas').getContext('2d');
const botCtx   = document.getElementById('botCanvas').getContext('2d');

// ── Maze Generation ────────────────────────────────────────
// All presets use DFS random generation — layout, start & goal
// are freshly picked every game.
const MAZES = {
  simple: () => generateRandomMaze('simple'),
  spiral: () => generateRandomMaze('spiral'),
  random: () => generateRandomMaze('random'),
};

/**
 * DFS-based perfect maze generator.
 * 'simple'  → wider corridors (removes extra walls for openness)
 * 'spiral'  → biases vertical carving to create long winding paths
 * 'random'  → pure random DFS
 */
function generateRandomMaze(style='random') {
  const grid = Array.from({length:ROWS}, () => Array(COLS).fill(WALL));
  const visited = Array.from({length:ROWS}, () => Array(COLS).fill(false));

  function carve(r, c) {
    visited[r][c] = true;
    grid[r][c] = PATH;
    // Direction order biased by style
    let dirs = [{dr:-2,dc:0},{dr:2,dc:0},{dr:0,dc:-2},{dr:0,dc:2}];
    if (style === 'spiral') {
      // Bias toward vertical (N/S) first for winding feel
      dirs = [{dr:-2,dc:0},{dr:2,dc:0},{dr:0,dc:-2},{dr:0,dc:2}];
      dirs.sort(() => (Math.random() < 0.65 ? -1 : 1));
    } else {
      dirs.sort(() => Math.random() - 0.5);
    }
    for (const {dr,dc} of dirs) {
      const nr = r+dr, nc = c+dc;
      if (nr>0 && nr<ROWS-1 && nc>0 && nc<COLS-1 && !visited[nr][nc]) {
        grid[r+dr/2][c+dc/2] = PATH;
        carve(nr, nc);
      }
    }
  }

  // Start carving from a random odd cell
  const startR = 1 + 2*Math.floor(Math.random()*Math.floor((ROWS-2)/2));
  const startC = 1 + 2*Math.floor(Math.random()*Math.floor((COLS-2)/2));
  carve(startR, startC);

  // Hard border walls
  for (let c=0;c<COLS;c++) { grid[0][c]=WALL; grid[ROWS-1][c]=WALL; }
  for (let r=0;r<ROWS;r++) { grid[r][0]=WALL; grid[r][COLS-1]=WALL; }

  // 'simple' style: punch extra openings for wider corridors
  if (style === 'simple') {
    for (let r=1;r<ROWS-1;r++) {
      for (let c=1;c<COLS-1;c++) {
        if (grid[r][c]===WALL && Math.random()<0.18) grid[r][c]=PATH;
      }
    }
  }

  return grid;
}

/**
 * Collect all PATH cells, then use BFS to find the two cells
 * that are farthest apart — those become start and goal.
 * Returns { startC, startR, goalC, goalR }
 */
function pickStartAndGoal(grid) {
  // Gather all open cells
  const open = [];
  for (let r=1;r<ROWS-1;r++)
    for (let c=1;c<COLS-1;c++)
      if (grid[r][c]===PATH) open.push([c,r]);

  if (open.length < 2) return { startC:1, startR:1, goalC:COLS-2, goalR:ROWS-2 };

  // BFS from a random seed cell to find the farthest cell
  function bfsFarthest(seedC, seedR) {
    const dist = {};
    const q = [[seedC, seedR]];
    dist[`${seedC},${seedR}`] = 0;
    let farthest = [seedC, seedR], maxD = 0;
    while (q.length) {
      const [cc,cr] = q.shift();
      const d = dist[`${cc},${cr}`];
      if (d > maxD) { maxD=d; farthest=[cc,cr]; }
      for (const {dx,dy} of DIRS) {
        const nc=cc+dx, nr=cr+dy, nk=`${nc},${nr}`;
        if (nr>=0&&nr<ROWS&&nc>=0&&nc<COLS && grid[nr][nc]===PATH && !(nk in dist)) {
          dist[nk]=d+1; q.push([nc,nr]);
        }
      }
    }
    return farthest;
  }

  // Double BFS trick: farthest from random → farthest from that = diameter endpoints
  const seed = open[Math.floor(Math.random()*open.length)];
  const [aC,aR] = bfsFarthest(seed[0], seed[1]);
  const [bC,bR] = bfsFarthest(aC, aR);
  return { startC:aC, startR:aR, goalC:bC, goalR:bR };
}

// ── State ──────────────────────────────────────────────────
let maze=[], botX=0, botY=0, botDir=1; // dir: 0=N,1=E,2=S,3=W
let goalX=0, goalY=0;
let running=false, paused=false;
let steps=0, turns=0, startTime=0;
let animId=null, stepTimer=null;
let penEnabled=true;
let currentAlgo='wall';
let visitedCells=new Set();
let bfsPath=[];

// ── DOM refs ───────────────────────────────────────────────
const statusBadge   = document.getElementById('statusBadge');
const btnStart      = document.getElementById('btnStart');
const btnPause      = document.getElementById('btnPause');
const btnReset      = document.getElementById('btnReset');
const speedSlider   = document.getElementById('speedSlider');
const speedDisplay  = document.getElementById('speedDisplay');
const penCheck      = document.getElementById('penEnabled');
const logBox        = document.getElementById('logBox');
const statSteps     = document.getElementById('statSteps');
const statTime      = document.getElementById('statTime');
const statTurns     = document.getElementById('statTurns');
const statCells     = document.getElementById('statCells');
const winModal      = document.getElementById('winModal');
const modalAlgo     = document.getElementById('modalAlgo');
const mSteps        = document.getElementById('mSteps');
const mTime         = document.getElementById('mTime');
const mTurns        = document.getElementById('mTurns');

// ── Helpers ────────────────────────────────────────────────
function getDelay() {
  const v = +speedSlider.value; // 1..10
  return Math.round(200 - v * 18); // 182ms..18ms
}

function isWall(col, row) {
  if(row<0||row>=ROWS||col<0||col>=COLS) return true;
  return maze[row][col]===WALL;
}

function cellKey(c,r){ return `${c},${r}`; }

function log(msg, cls='log-info'){
  const el=document.createElement('p');
  el.className=`log-entry ${cls}`;
  el.textContent=msg;
  logBox.prepend(el);
  if(logBox.children.length>60) logBox.lastChild.remove();
}

// ── Drawing ────────────────────────────────────────────────
function drawMaze(){
  mazeCtx.clearRect(0,0,W,H);
  for(let r=0;r<ROWS;r++){
    for(let c=0;c<COLS;c++){
      if(maze[r][c]===WALL){
        // Dark wall with subtle gradient
        const g = mazeCtx.createLinearGradient(c*CELL,r*CELL,(c+1)*CELL,(r+1)*CELL);
        g.addColorStop(0,'#1a1d2e'); g.addColorStop(1,'#111420');
        mazeCtx.fillStyle=g;
      } else {
        mazeCtx.fillStyle='#0d0f1a';
      }
      mazeCtx.fillRect(c*CELL, r*CELL, CELL, CELL);
    }
  }
  // Wall edges for depth
  for(let r=0;r<ROWS;r++){
    for(let c=0;c<COLS;c++){
      if(maze[r][c]===WALL){
        mazeCtx.strokeStyle='rgba(99,102,241,0.08)';
        mazeCtx.lineWidth=0.5;
        mazeCtx.strokeRect(c*CELL+0.5, r*CELL+0.5, CELL-1, CELL-1);
      }
    }
  }
  drawGoal();
}

function drawGoal(){
  const px = goalX*CELL + CELL/2;
  const py = goalY*CELL + CELL/2;
  // Glowing green circle
  const glow = mazeCtx.createRadialGradient(px,py,2,px,py,CELL*0.6);
  glow.addColorStop(0,'rgba(34,197,94,0.6)');
  glow.addColorStop(1,'rgba(34,197,94,0)');
  mazeCtx.fillStyle=glow;
  mazeCtx.beginPath();
  mazeCtx.arc(px,py,CELL*0.6,0,Math.PI*2);
  mazeCtx.fill();
  // Flag emoji
  mazeCtx.font=`${CELL*0.8}px serif`;
  mazeCtx.textAlign='center'; mazeCtx.textBaseline='middle';
  mazeCtx.fillText('🏁',px,py+1);
}

function drawBot(){
  botCtx.clearRect(0,0,W,H);
  const px = botX*CELL + CELL/2;
  const py = botY*CELL + CELL/2;

  // Outer glow
  const glow = botCtx.createRadialGradient(px,py,1,px,py,CELL*0.8);
  glow.addColorStop(0,'rgba(99,102,241,0.5)');
  glow.addColorStop(1,'rgba(99,102,241,0)');
  botCtx.fillStyle=glow;
  botCtx.beginPath();
  botCtx.arc(px,py,CELL*0.8,0,Math.PI*2);
  botCtx.fill();

  // Bot body
  botCtx.save();
  botCtx.translate(px,py);
  const angle=[Math.PI*1.5,0,Math.PI*0.5,Math.PI][botDir];
  botCtx.rotate(angle);

  // Body circle
  const grad = botCtx.createRadialGradient(-2,-2,1,0,0,CELL*0.38);
  grad.addColorStop(0,'#818cf8'); grad.addColorStop(1,'#4f46e5');
  botCtx.fillStyle=grad;
  botCtx.beginPath();
  botCtx.arc(0,0,CELL*0.36,0,Math.PI*2);
  botCtx.fill();

  // Direction nose
  botCtx.fillStyle='#e0e7ff';
  botCtx.beginPath();
  botCtx.moveTo(0,-CELL*0.36);
  botCtx.lineTo(4,CELL*0.1);
  botCtx.lineTo(-4,CELL*0.1);
  botCtx.closePath();
  botCtx.fill();

  botCtx.restore();
}

function dotTrail(col,row){
  if(!penEnabled) return;
  const px=col*CELL+CELL/2, py=row*CELL+CELL/2;
  trailCtx.fillStyle='rgba(99,102,241,0.22)';
  trailCtx.beginPath();
  trailCtx.arc(px,py,3,0,Math.PI*2);
  trailCtx.fill();
}

function drawBFSPath(path){
  if(!penEnabled||!path.length) return;
  trailCtx.clearRect(0,0,W,H);
  trailCtx.strokeStyle='rgba(34,197,94,0.6)';
  trailCtx.lineWidth=3;
  trailCtx.lineCap='round'; trailCtx.lineJoin='round';
  trailCtx.beginPath();
  path.forEach(([c,r],i)=>{
    const px=c*CELL+CELL/2, py=r*CELL+CELL/2;
    i===0?trailCtx.moveTo(px,py):trailCtx.lineTo(px,py);
  });
  trailCtx.stroke();
}

// ── Initialise ─────────────────────────────────────────────
function init(mazeType='simple'){
  clearInterval(stepTimer); cancelAnimationFrame(animId);
  running=false; paused=false;
  steps=0; turns=0; startTime=0;
  visitedCells=new Set(); randomVisited=new Set(); bfsPath=[];

  // Generate a fresh random maze every game
  maze = MAZES[mazeType]();

  // Pick maximally-distant random start & goal on path cells
  const {startC, startR, goalC, goalR} = pickStartAndGoal(maze);
  botX=startC; botY=startR;
  goalX=goalC; goalY=goalR;
  botDir=1; // face east initially

  trailCtx.clearRect(0,0,W,H);
  drawMaze();
  drawBot();
  updateStats();
  updateStatus('IDLE','');
  btnStart.disabled=false;
  btnPause.disabled=true;
  log(`🗺️ New maze — Start(${botX},${botY}) → Goal(${goalX},${goalY})`,'log-info');
}

// ── Status helpers ─────────────────────────────────────────
function updateStatus(text, cls){
  statusBadge.textContent=text;
  statusBadge.className='badge-live '+(cls||'');
}
function updateStats(){
  statSteps.textContent=steps;
  statTurns.textContent=turns;
  statCells.textContent=visitedCells.size;
  const elapsed = startTime? ((Date.now()-startTime)/1000).toFixed(1)+'s':'0.0s';
  statTime.textContent=elapsed;
}

// ── Wall-Follower step ─────────────────────────────────────
function stepWallFollower(){
  // Try to turn right and move; if wall, turn left
  const right=(botDir+1)%4;
  const ahead=botDir;
  const left=(botDir+3)%4;
  const back=(botDir+2)%4;

  for(const tryDir of [right, ahead, left, back]){
    const {dx,dy}=DIRS[tryDir];
    const nx=botX+dx, ny=botY+dy;
    if(!isWall(nx,ny)){
      if(tryDir!==botDir){
        turns++;
        log(`↩ Turned to ${['N','E','S','W'][tryDir]}`,'log-turn');
      }
      botDir=tryDir;
      dotTrail(botX,botY);
      botX=nx; botY=ny;
      steps++;
      visitedCells.add(cellKey(botX,botY));
      log(`→ Move (${botX},${botY})`,'log-move');
      return;
    }
  }
  // Completely boxed — rotate
  botDir=(botDir+1)%4; turns++;
}

// ── Random Bot — per-run visited set ───────────────────────
// Declared at module scope so init() can reset it each game.
let randomVisited = new Set();

function stepRandom(){
  const all = DIRS.map(({dx,dy},i) => ({dx,dy,i}))
                  .filter(({dx,dy}) => !isWall(botX+dx, botY+dy));
  if(!all.length) return;

  // Prefer neighbours not yet visited — only fall back if all seen
  const fresh = all.filter(({dx,dy}) => !randomVisited.has(cellKey(botX+dx, botY+dy)));
  const pool  = fresh.length ? fresh : all;

  const pick = pool[Math.floor(Math.random() * pool.length)];
  const nx = botX+pick.dx, ny = botY+pick.dy;

  if(pick.i !== botDir){
    turns++;
    log(`🎲 Random turn → ${['N','E','S','W'][pick.i]}`, 'log-turn');
  }
  botDir = pick.i;
  dotTrail(botX, botY);
  randomVisited.add(cellKey(botX, botY)); // mark current before moving
  botX = nx; botY = ny;
  steps++;
  visitedCells.add(cellKey(botX, botY));
  const tag = fresh.length ? '' : ' ↩ (revisit)';
  log(`→ Move (${botX},${botY})${tag}`, 'log-move');
}

// ── BFS solver ─────────────────────────────────────────────
function solveBFS(){
  const queue=[[botX,botY,null]];
  const seen=new Map(); seen.set(cellKey(botX,botY),null);
  while(queue.length){
    const [cx,cy,_]=queue.shift();
    if(cx===goalX&&cy===goalY){
      // Reconstruct
      const path=[];
      let k=cellKey(cx,cy);
      while(k!==null){ const pos=k.split(',').map(Number); path.unshift(pos); k=seen.get(k); }
      return path;
    }
    for(const {dx,dy} of DIRS){
      const nx=cx+dx, ny=cy+dy, nk=cellKey(nx,ny);
      if(!isWall(nx,ny)&&!seen.has(nk)){
        seen.set(nk, cellKey(cx,cy));
        queue.push([nx,ny,null]);
      }
    }
  }
  return [];
}

let bfsIndex=0;
function stepBFS(){
  if(bfsIndex>=bfsPath.length) return;
  const [nc,nr]=bfsPath[bfsIndex++];
  const dx=nc-botX, dy=nr-botY;
  const newDir=DIRS.findIndex(d=>d.dx===dx&&d.dy===dy);
  if(newDir!==-1&&newDir!==botDir){ turns++; log(`→ BFS turn ${['N','E','S','W'][newDir]}`,'log-turn'); }
  if(newDir!==-1) botDir=newDir;
  dotTrail(botX,botY);
  botX=nc; botY=nr;
  steps++;
  visitedCells.add(cellKey(botX,botY));
  log(`→ BFS (${botX},${botY})`,'log-move');
}

// ── Main loop ──────────────────────────────────────────────
function tick(){
  if(!running||paused) return;

  if(currentAlgo==='wall') stepWallFollower();
  else if(currentAlgo==='random') stepRandom();
  else stepBFS();

  drawBot();
  updateStats();

  if(botX===goalX&&botY===goalY){ onWin(); return; }
  // Safety: BFS finished but no win?
  if(currentAlgo==='bfs'&&bfsIndex>=bfsPath.length&&!(botX===goalX&&botY===goalY)){
    log('BFS: No path found!','log-wall'); stopAll(); return;
  }
  stepTimer=setTimeout(tick, getDelay());
}

function startSolving(){
  if(running&&!paused) return;
  if(paused){ paused=false; updateStatus('RUNNING','running'); btnPause.textContent='⏸ Pause'; tick(); return; }

  running=true; paused=false;
  startTime=Date.now();
  btnStart.disabled=true; btnPause.disabled=false;
  updateStatus('RUNNING','running');
  log(`🚀 Started — Algorithm: ${currentAlgo}`,'log-info');

  if(currentAlgo==='bfs'){
    log('🔍 Running BFS...','log-info');
    bfsPath=solveBFS();
    if(!bfsPath.length){ log('❌ BFS: No solution!','log-wall'); stopAll(); return; }
    bfsIndex=0;
    log(`✅ BFS found path: ${bfsPath.length} steps`,'log-win');
    drawBFSPath(bfsPath);
    // Reset bot to start
    botX=1; botY=1;
  }
  tick();
}

function stopAll(){
  running=false; paused=false;
  clearTimeout(stepTimer);
  btnStart.disabled=false; btnPause.disabled=true;
  updateStatus('IDLE','');
}

function onWin(){
  running=false; clearTimeout(stepTimer);
  updateStatus('SOLVED','done');
  log(`🏆 Maze solved in ${steps} steps!`,'log-win');
  const t=((Date.now()-startTime)/1000).toFixed(1);
  const names={'wall':'Wall Follower','bfs':'BFS Pathfinder','random':'Random Bot'};
  modalAlgo.textContent=`Algorithm: ${names[currentAlgo]}`;
  mSteps.textContent=steps;
  mTime.textContent=t+'s';
  mTurns.textContent=turns;
  winModal.classList.add('show');
}

// ── Events ─────────────────────────────────────────────────
btnStart.addEventListener('click', startSolving);

btnPause.addEventListener('click',()=>{
  if(!running) return;
  if(paused){ paused=false; updateStatus('RUNNING','running'); btnPause.textContent='⏸ Pause'; tick(); }
  else{ paused=true; updateStatus('PAUSED','paused'); btnPause.textContent='▶ Resume'; }
});

btnReset.addEventListener('click',()=>{
  clearTimeout(stepTimer);
  const active=document.querySelector('.preset-btn.active');
  const mtype=active?active.dataset.maze:'simple';
  init(mtype==='random'?'random':mtype);
});

speedSlider.addEventListener('input',()=>{
  const d=getDelay();
  speedDisplay.textContent=d+'ms';
  // Update gradient fill
  const pct=((+speedSlider.value-1)/9*100).toFixed(0);
  speedSlider.style.background=`linear-gradient(to right,var(--accent) ${pct}%,var(--surface2) ${pct}%)`;
});

penCheck.addEventListener('change',()=>{ penEnabled=penCheck.checked; });

// Algo radio buttons
document.querySelectorAll('input[name="algo"]').forEach(radio=>{
  radio.addEventListener('change',()=>{
    currentAlgo=radio.value;
    document.querySelectorAll('.algo-card').forEach(c=>c.classList.remove('active'));
    radio.closest('.algo-card').classList.add('active');
    // How-it-works highlight
    document.querySelectorAll('.step-item').forEach(s=>s.classList.remove('active'));
    const map={'wall':'howWall','bfs':'howBFS','random':'howRandom'};
    document.getElementById(map[currentAlgo])?.classList.add('active');
    // Reset if not running
    if(!running){
      const active=document.querySelector('.preset-btn.active');
      const mtype=active?active.dataset.maze:'simple';
      init(mtype==='random'?'random':mtype);
    }
  });
});

// Preset buttons
document.querySelectorAll('.preset-btn').forEach(btn=>{
  btn.addEventListener('click',()=>{
    if(running) return;
    document.querySelectorAll('.preset-btn').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    init(btn.dataset.maze);
  });
});

// Modal close
document.getElementById('modalClose').addEventListener('click',()=>{
  winModal.classList.remove('show');
  const active=document.querySelector('.preset-btn.active');
  const mtype=active?active.dataset.maze:'simple';
  init(mtype==='random'?'random':mtype);
});

// ── Init on load ───────────────────────────────────────────
window.addEventListener('load',()=>{
  // Fix canvas size
  [document.getElementById('mazeCanvas'),
   document.getElementById('trailCanvas'),
   document.getElementById('botCanvas')].forEach(c=>{
    c.width=W; c.height=H;
    c.style.width=W+'px'; c.style.height=H+'px';
  });
  document.querySelector('.canvas-frame').style.width=W+'px';
  document.querySelector('.canvas-frame').style.height=H+'px';
  init('simple');
  speedSlider.dispatchEvent(new Event('input'));
});
