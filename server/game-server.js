import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import { createHash } from "node:crypto";
import { WebSocketServer } from 'ws';
import {
  sleep,
  move,
  changeDir,
  collectCollectible,
  collisionDetect,
  verifColor,
  countCollectible,
} from '../src/game.js';

const ADMIN_HASH = "f7af395455c61c3fa6fd0a2f0c5d2b08bc80b8c416637fd2aec9cba78353c334";
const isAdminPassword = (pw) =>
  createHash("sha256").update(String(pw)).digest("hex") === ADMIN_HASH;

const NB_LEVEL = 15;
const DEFAULT_DELTA = 420;
const MIN_DELTA = 25;
const MAX_DELTA = 1500;
const MAX_STACK_DEPTH = 500;

const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCK_MS = 60 * 1000;

const WIN = 0;
const FUNCTION_OVER = 1;
const OUT_OF_MAP = 2;
const CANCELLED = -2;

const NO_INST = { x: -1, y: -1 };

function send(player, payload) {
  if (player.ws.readyState === 1)
    player.ws.send(JSON.stringify(payload));
}

function setProgress(player, level) {
  player.level = level;
  send(player, { type: 'progress', level });
}

function parseLevel(value) {
  const level = Math.trunc(Number(value));
  return level >= 1 && level <= NB_LEVEL ? level : 1;
}

function ok(message) {
  return { ok: true, message };
}

function fail(message) {
  return { ok: false, message };
}

async function readLevel(mapsDir, level) {
  const file = path.join(mapsDir, `level_${level}.json`);
  const value = JSON.parse(await fs.readFile(file, 'utf8'));

  const instructions = (value.functions ?? []).map((size) =>
    Array.from({ length: size }, () => ({ movement: null, color: null }))
  );
  const data = {
    map: value.map,
    x: value.starting_pos.x,
    y: value.starting_pos.y,
    dir: value.starting_pos.dir,
    nbCollectible: countCollectible(value.map),
  };
  return { instructions, data };
}

class Lobby {
  constructor(players, mapsDir, requeue, notifySpectators) {
    this.notifySpectators = notifySpectators;
    this.players = players;
    this.mapsDir = mapsDir;
    this.requeue = requeue;

    this.level = 1;
    this.instructions = [];
    this.startData = null;
    this.data = { map: [], x: 0, y: 0, dir: 'left', nbCollectible: 0 };

    this.play = false;
    this.paused = false;
    this.waiters = [];
    this.deltaTime = DEFAULT_DELTA;
    this.stack = [];
    this.currentInst = { ...NO_INST };
    this.popUp = null;

    this.runId = 0;
    this.closed = false;
    this.busy = true;
  }

  get isTeam() {
    return this.players.length > 1;
  }

  get mode() {
    return this.isTeam ? 'duo' : 'solo';
  }

  snapshot() {
    return {
      type: 'state',
      players: this.players.map((p) => p.name),
      isTeam: this.isTeam,
      level: this.level,
      instructions: this.instructions,
      data: this.data,
      play: this.play,
      paused: this.paused,
      deltaTime: this.deltaTime,
      stack: this.stack,
      currentInst: this.currentInst,
      popUp: this.popUp,
    };
  }

  broadcast() {
    if (this.closed) return;
    for (const p of this.players) {
      if (p.ws.readyState === 1) {
        const playerIndex = this.players.indexOf(p) + 1;
        p.ws.send(JSON.stringify({ ...this.snapshot(), playerIndex }));
      }
    }
    this.notifySpectators(this.players, this.snapshot());
  }

  async loadLevel(level) {
    const { instructions, data } = await readLevel(this.mapsDir, level);
    this.level = level;
    this.instructions = instructions;
    this.startData = data;
    this.data = structuredClone(data);
    this.stack = [];
    this.currentInst = { ...NO_INST };
    for (const p of this.players)
      setProgress(p, level);
  }

  resetData() {
    this.data = structuredClone(this.startData);
  }

  dissolve() {
    if (this.closed) return;
    this.closed = true;
    this.runId++;
    this.play = false;
    this.paused = false;
    this.wake();
    for (const p of this.players)
      p.lobby = null;
    // La partie n'existe plus : les spectateurs repassent en attente.
    this.notifySpectators(this.players, null);
  }

  close(leaver) {
    if (this.closed) return;
    this.dissolve();
    for (const p of this.players) {
      if (p !== leaver)
        send(p, { type: 'left', name: leaver.name });
    }
  }

  // Changement de niveau forcé par un admin (fonctionne aussi en duo : les deux joueurs changent).
  // Renvoie false si le lobby est occupé (chargement en cours), lève une erreur si le niveau est illisible.
  async adminSetLevel(level) {
    if (this.closed || this.busy) return false;
    this.busy = true;
    try {
      this.stop();
      this.popUp = null;
      await this.loadLevel(level);
    } finally {
      this.busy = false;
      this.broadcast();
    }
    return true;
  }

  async handle(player, msg) {
    if (this.closed || this.busy) return;

    switch (msg.type) {
      case 'setPlay': {
        if (this.popUp) return;
        if (msg.value === true) {
          if (!this.play) {
            this.run().catch((err) => console.error('[robozzle] run error:', err));
          } else if (this.paused) {
            this.paused = false;
            this.wake();
            this.broadcast();
          }
        } else if (msg.value === false && this.play && !this.paused) {
          this.paused = true;
          this.broadcast();
        }
        break;
      }

      case 'reset': {
        if (!this.play) return;
        this.stop();
        this.broadcast();
        break;
      }

      case 'speed': {
        const value = Number(msg.value);
        if (!Number.isFinite(value)) return;
        this.deltaTime = Math.min(MAX_DELTA, Math.max(MIN_DELTA, Math.round(value)));
        this.broadcast();
        break;
      }

      case 'edit': {
        if (this.play || this.popUp) return;
        const { func, index, tool } = msg;
        if (!Number.isInteger(func) || !Number.isInteger(index) || typeof tool !== 'string')
          return;
        const inst = this.instructions[func]?.[index];
        if (!inst) return;

        // En duo, les positions sont numérotées à partir de 1 :
        // joueur 1 = positions impaires, joueur 2 = positions paires.
        if (this.isTeam) {
          const playerIndex = this.players.indexOf(player) + 1;
          if (playerIndex === 1 && (index + 1) % 2 === 0) return;
          if (playerIndex === 2 && (index + 1) % 2 !== 0) return;
        }

        if (!this.applyTool(inst, tool)) return;
        this.broadcast();
        break;
      }

      case 'popup': {
        if (!this.popUp) return;
        if (this.popUp.type === 'win_level' && this.isTeam) {
          this.requeue(this, this.popUp.level + 1);
          return;
        }
        this.popUp = null;
        this.resetData();
        this.broadcast();
        break;
      }

      case 'setLevel': {
        if (this.isTeam || this.play || this.popUp) return;
        const level = Math.trunc(Number(msg.level));
        if (!(level >= 1 && level <= NB_LEVEL)) return;
        this.busy = true;
        try {
          await this.loadLevel(level);
        } catch (err) {
          console.error(`[robozzle] cannot load level ${level}:`, err.message);
        } finally {
          this.busy = false;
        }
        this.broadcast();
        break;
      }
    }
  }

  applyTool(inst, tool) {
    if (tool === 'blue' || tool === 'red' || tool === 'green')
      inst.color = tool;
    else if (tool === 'gray')
      inst.color = null;
    else if (tool === 'forward' || tool === 'left' || tool === 'right')
      inst.movement = tool;
    else if (tool === 'cancel') {
      inst.movement = null;
      inst.color = null;
    } else if (/^F\d+$/.test(tool)) {
      const target = Number(tool.slice(1)) - 1;
      if (target < 0 || target >= this.instructions.length) return false;
      inst.movement = target;
    } else
      return false;
    return true;
  }

  stop() {
    this.runId++;
    this.play = false;
    this.paused = false;
    this.wake();
    this.stack = [];
    this.currentInst = { ...NO_INST };
    this.resetData();
  }

  wake() {
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
  }

  async pace(id, ms) {
    await sleep(ms);
    while (this.paused && !this.closed && this.runId === id)
      await new Promise((resolve) => this.waiters.push(resolve));
  }

  async run() {
    const id = ++this.runId;
    this.resetData();
    this.stack = [];
    this.currentInst = { ...NO_INST };
    this.popUp = null;
    this.paused = false;
    this.play = true;
    this.broadcast();

    const code = await this.exec(id, 0);
    if (code === CANCELLED || this.closed || this.runId !== id) return;

    this.play = false;
    this.paused = false;
    this.stack = [];
    this.currentInst = { ...NO_INST };
    await this.finish(code);
  }

  async exec(id, funcIndex) {
    const active = () => !this.closed && this.runId === id;

    const insts = this.instructions[funcIndex];
    if (!insts || this.stack.length >= MAX_STACK_DEPTH)
      return FUNCTION_OVER;

    const frame = { func: funcIndex, index: 0 };
    this.stack.push(frame);
    this.broadcast();

    try {
      for (let i = 0; i < insts.length; i++) {
        if (!active()) return CANCELLED;

        const curr = insts[i];
        frame.index = i;
        this.currentInst = { x: funcIndex, y: i };
        this.broadcast();

        if (verifColor(curr.color, this.data.map, this.data) === true) {
          if (curr.movement === 'forward') {
            move(this.data);
            this.broadcast();
            await this.pace(id, this.deltaTime);
          } else if (curr.movement === 'left' || curr.movement === 'right') {
            changeDir(curr.movement, this.data);
            this.broadcast();
            await this.pace(id, this.deltaTime);
          } else if (typeof curr.movement === 'number') {
            await this.pace(id, this.deltaTime / 4);
            if (!active()) return CANCELLED;
            const code = await this.exec(id, curr.movement);
            if (code !== FUNCTION_OVER)
              return code;
          } else
            await this.pace(id, this.deltaTime);
        } else
          await this.pace(id, this.deltaTime);

        if (!active()) return CANCELLED;
        if (collisionDetect(this.data) === 1)
          return OUT_OF_MAP;

        collectCollectible(this.data);
        this.broadcast();
        if (this.data.nbCollectible === 0)
          return WIN;
      }

      return this.data.nbCollectible === 0 ? WIN : FUNCTION_OVER;
    } finally {
      if (active()) {
        this.stack.pop();
        this.broadcast();
      }
    }
  }

  async finish(code) {
    this.busy = true;
    try {
      if (code === WIN) {
        const done = this.level;
        if (done >= NB_LEVEL)
          this.popUp = { type: 'win_game', level: done };
        else if (this.isTeam) {
          for (const p of this.players)
            setProgress(p, done + 1);
          this.popUp = { type: 'win_level', level: done };
        } else {
          this.popUp = { type: 'win_level', level: done };
          try {
            await this.loadLevel(done + 1);
          } catch (err) {
            console.error(`[robozzle] cannot load level ${done + 1}:`, err.message);
            this.popUp = { type: 'win_game', level: done };
          }
        }
      } else if (code === FUNCTION_OVER)
        this.popUp = { type: 'function_over', level: this.level };
      else if (code === OUT_OF_MAP)
        this.popUp = { type: 'out_of_map', level: this.level };
    } finally {
      this.busy = false;
    }
    this.broadcast();
  }
}

function shortName(hostname) {
  return String(hostname).split('.')[0];
}

function localAddresses() {
  return new Set(
    Object.values(os.networkInterfaces())
      .flat()
      .filter(Boolean)
      .map((iface) => iface.address)
  );
}

function cleanIp(ip) {
  return String(ip || '').trim().replace(/^::ffff:/, '');
}

function isLocalIp(ip) {
  return ip === '::1' || ip === '127.0.0.1' || localAddresses().has(ip);
}

function getForwardedIp(req) {
  const header = req.headers['x-forwarded-for'];
  const value = Array.isArray(header) ? header[0] : header;
  return value ? cleanIp(value.split(',')[0]) : '';
}

async function reverseName(ip) {
  if (!ip) return '';
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
    ]);
    if (names && names[0])
      return shortName(names[0]);
  } catch {}
  return '';
}

// Ordre de priorité :
// 1. ?name=... dans l'URL (pseudo choisi par le joueur) -> named = true
// 2. hostname de la machine cliente (reverse DNS de son IP, y compris derrière un proxy)
// 3. hostname du serveur si le client est sur la même machine
// 4. l'IP brute en dernier recours
// Seuls les joueurs "named" ont le droit de jouer.
async function resolveName(req, url) {
  const forced = url.searchParams.get('name');
  if (forced) {
    const clean = forced.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 32);
    if (clean) return { name: clean, named: true };
  }

  const ip = getForwardedIp(req) || cleanIp(req.socket.remoteAddress);

  if (ip && isLocalIp(ip))
    return { name: shortName(os.hostname()), named: false };

  const host = await reverseName(ip);
  if (host)
    return { name: host, named: false };

  return { name: ip || 'player', named: false };
}

function canPair(a, b) {
  return a.level === b.level && a.lastMate !== b && b.lastMate !== a;
}

export function attachGameServer(httpServer, { mapsDir }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const queue = [];
  const usedNames = new Set();

  // Joueurs actuellement connectés (nom -> joueur).
  const online = new Map();
  // Joueurs enregistrés (nom -> { name, level, pendingLevel }). Gardé en mémoire :
  // vidé au redémarrage du serveur.
  const registry = new Map();
  // Modes de jeu autorisés.
  const modes = { solo: true, duo: true };
  // Anti brute-force sur le mot de passe admin (ip -> { count, lockedUntil }).
  const loginAttempts = new Map();
  // Admins en mode spectateur. Chacun suit un joueur (admin.watching = nom),
  // ce qui permet de rester avec lui quand il change de partie.
  const spectators = new Set();

  // Si deux joueurs ont le même nom, on ajoute un suffixe : nom, nom-2, nom-3...
  function reserveName(base) {
    let name = base;
    let n = 2;
    while (usedNames.has(name))
      name = `${base}-${n++}`;
    usedNames.add(name);
    return name;
  }

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.endsWith('/ws')) return;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, url));
  });

  function enqueue(player) {
    player.queued = true;
    queue.push(player);
    send(player, { type: 'queued', level: player.level });
  }

  function leaveQueue(player) {
    const i = queue.indexOf(player);
    if (i !== -1) queue.splice(i, 1);
    player.queued = false;
  }

  function requeue(lobby, level) {
    const players = lobby.players;
    lobby.dissolve();
    for (const p of players) {
      setProgress(p, level);
      enqueue(p);
    }
    matchmake();
  }

  // ----------------------------------------------------------- Spectateurs

  function notifySpectators(players, game) {
    for (const admin of spectators) {
      if (players.some((p) => p.name === admin.watching))
        send(admin, { type: 'spectate', target: admin.watching, game });
    }
  }

  function startSpectating(admin, name) {
    admin.watching = name;
    spectators.add(admin);
    const lobby = online.get(name)?.lobby;
    // Partie en cours de chargement : l'état arrivera avec le prochain broadcast.
    const game = lobby && !lobby.closed && lobby.startData ? lobby.snapshot() : null;
    send(admin, { type: 'spectate', target: name, game });
  }

  function stopSpectating(admin) {
    admin.watching = null;
    spectators.delete(admin);
  }

  async function createLobby(players) {
    const lobby = new Lobby(players, mapsDir, requeue, notifySpectators);
    for (const p of players)
      p.lobby = lobby;

    if (players.length === 2) {
      players[0].lastMate = players[1];
      players[1].lastMate = players[0];
    } else
      players[0].lastMate = null;

    try {
      await lobby.loadLevel(players[0].level);
    } catch (err) {
      console.error(`[robozzle] cannot load level ${players[0].level}:`, err.message);
      if (!lobby.closed) {
        lobby.closed = true;
        for (const p of players) {
          p.lobby = null;
          send(p, { type: 'error', message: `Unable to load level ${p.level} (${err.message})` });
        }
      }
      return;
    }

    lobby.busy = false;
    lobby.broadcast();
  }

  function matchmake() {
    let matched = true;
    while (matched) {
      matched = false;
      for (let i = 0; i < queue.length && !matched; i++) {
        for (let j = i + 1; j < queue.length; j++) {
          if (!canPair(queue[i], queue[j])) continue;
          const a = queue[i];
          const b = queue[j];
          queue.splice(j, 1);
          queue.splice(i, 1);
          a.queued = false;
          b.queued = false;
          createLobby([a, b]);
          matched = true;
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- Admin

  function activeLobbies() {
    const set = new Set();
    for (const p of online.values()) {
      if (p.lobby && !p.lobby.closed)
        set.add(p.lobby);
    }
    return [...set];
  }

  function buildAdminState() {
    const playing = activeLobbies().map((lobby) => ({
      players: lobby.players.map((p) => p.name),
      mode: lobby.mode,
      level: lobby.level,
    }));

    const waiting = queue.map((p) => ({ name: p.name, level: p.level, mode: 'duo' }));

    const players = [...registry.values()]
      .map((entry) => {
        const p = online.get(entry.name);
        const live = p && p.entry === entry ? p : null;
        const status = !live ? 'offline' : live.lobby ? 'playing' : live.queued ? 'queued' : 'idle';
        return { name: entry.name, level: live ? live.level : entry.level, status };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return { type: 'adminState', modes: { ...modes }, playing, queue: waiting, players };
  }

  function adminSetMode(mode, enabled) {
    if (mode !== 'solo' && mode !== 'duo')
      return fail('Unknown game mode.');
    if (modes[mode] === enabled)
      return ok(`${mode} mode already ${enabled ? 'enabled' : 'disabled'}.`);

    modes[mode] = enabled;
    for (const p of online.values())
      send(p, { type: 'modes', modes: { ...modes } });

    if (enabled)
      return ok(`${mode} mode enabled.`);

    const label = mode === 'solo' ? 'Solo' : 'Duo';
    const message = `${label} mode was disabled by an admin.`;

    if (mode === 'duo') {
      for (const p of [...queue]) {
        leaveQueue(p);
        send(p, { type: 'error', message });
      }
    }

    for (const lobby of activeLobbies()) {
      if ((mode === 'duo') !== lobby.isTeam) continue;
      const players = lobby.players;
      lobby.dissolve();
      for (const p of players)
        send(p, { type: 'error', message });
    }

    return ok(`${label} mode disabled, players sent back to the menu.`);
  }

  async function adminSetLevel(name, rawLevel) {
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < 1 || level > NB_LEVEL)
      return fail(`Level must be an integer between 1 and ${NB_LEVEL}.`);

    const p = online.get(name);
    if (p) {
      if (p.lobby) {
        try {
          const done = await p.lobby.adminSetLevel(level);
          if (!done)
            return fail(`${name}'s game is busy, try again in a moment.`);
        } catch (err) {
          return fail(`Unable to load level ${level} (${err.message})`);
        }
        return ok(p.lobby.isTeam
          ? `Level ${level} set for ${name} and their teammate.`
          : `Level ${level} set for ${name}.`);
      }
      if (p.queued) {
        leaveQueue(p);
        setProgress(p, level);
        enqueue(p);
        matchmake();
        return ok(`Level ${level} set for ${name} (back in the queue).`);
      }
      setProgress(p, level);
      return ok(`Level ${level} set for ${name}.`);
    }

    const entry = registry.get(name);
    if (entry) {
      entry.level = level;
      entry.pendingLevel = level;
      return ok(`Level ${level} will be applied when ${name} reconnects.`);
    }

    return fail(`Unknown player "${name}".`);
  }

  function adminMatch(nameA, nameB) {
    if (!modes.duo)
      return fail('Duo mode is disabled.');
    if (nameA === nameB)
      return fail('Pick two different players.');

    const a = online.get(nameA);
    const b = online.get(nameB);
    if (!a || !b)
      return fail('Both players must be online.');

    // Les deux joueurs jouent au niveau le plus bas des deux.
    const level = Math.min(a.level, b.level);

    for (const p of [a, b]) {
      leaveQueue(p);
      if (p.lobby) {
        const lobby = p.lobby;
        const others = lobby.players.filter((q) => q !== a && q !== b);
        lobby.dissolve();
        for (const q of others)
          send(q, { type: 'error', message: `An admin moved ${p.name} to another game.` });
      }
    }

    setProgress(a, level);
    setProgress(b, level);
    createLobby([a, b]).catch((err) => console.error('[robozzle] match error:', err));
    return ok(`${a.name} & ${b.name} matched on level ${level}.`);
  }

  function adminDeletePlayer(name) {
    const entry = registry.get(name);
    if (!entry)
      return fail(`Unknown player "${name}".`);

    registry.delete(name);

    const p = online.get(name);
    if (p) {
      leaveQueue(p);
      if (p.lobby) p.lobby.close(p);
      send(p, { type: 'kicked', message: 'You were removed by an admin.' });
      p.ws.close();
    }
    return ok(`Player "${name}" deleted.`);
  }

  async function handleAdmin(player, msg) {
    let result = null;

    switch (msg.type) {
      case 'adminLogout':
        player.isAdmin = false;
        stopSpectating(player);
        return;
      case 'adminSpectate':
        startSpectating(player, String(msg.player));
        return;
      case 'adminStopSpectate':
        stopSpectating(player);
        return;
      case 'adminRefresh':
        break;
      case 'adminSetLevel':
        result = await adminSetLevel(String(msg.player), msg.level);
        break;
      case 'adminSetMode':
        result = adminSetMode(msg.mode, msg.enabled === true);
        break;
      case 'adminMatch':
        result = Array.isArray(msg.players) && msg.players.length === 2
          ? adminMatch(String(msg.players[0]), String(msg.players[1]))
          : fail('Pick two players.');
        break;
      case 'adminDeletePlayer':
        result = adminDeletePlayer(String(msg.player));
        break;
      default:
        return;
    }

    if (result)
      send(player, { type: 'adminNotice', ok: result.ok, message: result.message });
    send(player, buildAdminState());
  }

  function handleAdminLogin(player, msg) {
    const now = Date.now();
    const attempt = loginAttempts.get(player.ip) ?? { count: 0, lockedUntil: 0 };

    if (attempt.lockedUntil > now) {
      send(player, { type: 'adminLogin', ok: false, message: 'Too many attempts, try again later.' });
      return;
    }

    if (isAdminPassword(msg.password)) {
      loginAttempts.delete(player.ip);
      player.isAdmin = true;
      send(player, { type: 'adminLogin', ok: true });
      send(player, buildAdminState());
      return;
    }

    attempt.count++;
    if (attempt.count >= MAX_LOGIN_FAILURES) {
      attempt.count = 0;
      attempt.lockedUntil = now + LOGIN_LOCK_MS;
    }
    loginAttempts.set(player.ip, attempt);
    send(player, { type: 'adminLogin', ok: false, message: 'Wrong password' });
  }

  // ----------------------------------------------------------- Connexions

  wss.on('connection', (ws, req, url) => {
    const player = {
      ws,
      name: 'player',
      named: false,
      entry: null,
      isAdmin: false,
      watching: null,
      ip: getForwardedIp(req) || cleanIp(req.socket.remoteAddress),
      lobby: null,
      queued: false,
      level: 1,
      lastMate: null,
    };
    ws.on('error', () => {});

    let closed = false;
    let reserved = false;

    const ready = resolveName(req, url).then(({ name, named }) => {
      if (closed) return;
      player.name = reserveName(name);
      player.named = named;
      reserved = true;
      online.set(player.name, player);

      if (named) {
        let entry = registry.get(player.name);
        if (!entry) {
          entry = { name: player.name, level: 1, pendingLevel: null };
          registry.set(player.name, entry);
        }
        player.entry = entry;
        player.level = entry.level;
      }

      send(player, { type: 'welcome', name: player.name, named, modes: { ...modes } });

      if (player.entry && player.entry.pendingLevel) {
        setProgress(player, player.entry.pendingLevel);
        player.entry.pendingLevel = null;
      }
    });

    ws.on('close', () => {
      closed = true;
      stopSpectating(player);
      if (reserved) {
        usedNames.delete(player.name);
        online.delete(player.name);
      }
      if (player.entry && registry.get(player.name) === player.entry)
        player.entry.level = player.level;
      leaveQueue(player);
      if (player.lobby) player.lobby.close(player);
    });

    ws.on('message', async (raw) => {
      try {
        await ready;
        const msg = JSON.parse(raw.toString());
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'adminLogin') {
          handleAdminLogin(player, msg);
          return;
        }
        if (msg.type.startsWith('admin')) {
          if (!player.isAdmin) {
            send(player, { type: 'adminNotice', ok: false, message: 'Not authorized.' });
            return;
          }
          await handleAdmin(player, msg);
          return;
        }

        switch (msg.type) {
          case 'join':
          case 'solo': {
            if (player.lobby || player.queued) return;

            if (!player.named) {
              send(player, { type: 'error', message: 'Choose a pseudo to play.' });
              return;
            }

            const mode = msg.type === 'join' ? 'duo' : 'solo';
            if (!modes[mode]) {
              send(player, {
                type: 'error',
                message: `${mode === 'duo' ? 'Duo' : 'Solo'} mode is disabled by an admin.`,
              });
              return;
            }

            player.level = parseLevel(msg.level);
            if (mode === 'duo') {
              enqueue(player);
              matchmake();
            } else
              createLobby([player]);
            break;
          }

          case 'cancel':
            leaveQueue(player);
            send(player, { type: 'idle' });
            break;

          case 'leave':
            if (player.lobby) player.lobby.close(player);
            send(player, { type: 'idle' });
            break;

          default:
            if (player.lobby) await player.lobby.handle(player, msg);
        }
      } catch (err) {
        if (!(err instanceof SyntaxError))
          console.error('[robozzle] message error:', err);
      }
    });
  });

  return wss;
}
