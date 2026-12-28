import { useEffect, useRef, useState } from 'preact/hooks'
import Router from 'preact-router';
import { Level } from './components/Level'
import { Controls } from './components/Controls'
import { Canva } from './components/Canva'
import { Composition } from './components/Composition'
import { Toolbar } from './components/Toolbar'
import { CallStack } from './components/CallStack'
import { PopUp } from './components/PopUp'
import { Menu } from './components/Menu'
import { Admin } from './components/Admin'
import { Spectator } from './components/Spectator'
import { SPACE_BG } from './components/Sprites'
import { messages } from './messages'

export const THEME = false;

function getSavedLevel() {
  const level = Number(localStorage.getItem("level"));
  return Number.isInteger(level) && level >= 1 ? level : 1;
}

function getSavedPseudo() {
  try {
    return localStorage.getItem("pseudo") || "";
  } catch {
    return "";
  }
}

function getUrlPseudo() {
  return (new URLSearchParams(location.search).get("name") || "").trim();
}

function getSocketUrl() {
  // Priorité : ?name= dans l'URL, puis le pseudo enregistré.
  const forced = getUrlPseudo() || getSavedPseudo();

  const url = import.meta.env.VITE_WS_URL
    ? new URL(import.meta.env.VITE_WS_URL)
    : new URL(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${import.meta.env.BASE_URL}ws`
      );

  if (forced)
    url.searchParams.set("name", forced);

  return url.toString();
}

function getPopUpContent(popUp) {
  const lang = THEME ? "theme" : "en";
  const entry = messages[popUp.type];
  let text = entry.label[lang];

  if (popUp.type === "win_level" && THEME) {
    if (popUp.level == 1)
      text = "Bravo, niveau 1/3 réussi ! Tu peux passer au grand bain !";
    else if (popUp.level == 2)
      text = "Bravo, niveau 2/3 réussi ! Bientôt champion !";
  }
  return { text, button: entry.button[lang] };
}

export function App() {
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState("");
  const [pseudo, setPseudoState] = useState(getSavedPseudo());
  const [socketKey, setSocketKey] = useState(0);
  const [queued, setQueued] = useState(false);
  const [queueLevel, setQueueLevel] = useState(1);
  const [notice, setNotice] = useState("");
  const [modes, setModes] = useState({ solo: true, duo: true });

  const [admin, setAdmin] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminState, setAdminState] = useState(null);
  const [adminError, setAdminError] = useState("");
  const [adminNotice, setAdminNotice] = useState(null);

  const [game, setGame] = useState(null);
  // Mode spectateur (admin) : { target, game }, ou null.
  const [spectate, setSpectate] = useState(null);
  const watchingRef = useRef(null);

  const [selected, setSelected] = useState("");

  const wsRef = useRef(null);
  const wasConnected = useRef(false);
  const lastSpeedEdit = useRef(0);

  // Un pseudo est obligatoire pour jouer (pseudo enregistré ou ?name= dans l'URL).
  const hasPseudo = !!(pseudo || getUrlPseudo());

  function send(msg) {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1)
      ws.send(JSON.stringify(msg));
  }

  const watch = (player) => {
    watchingRef.current = player;
    // On garde la partie affichée en attendant la réponse du serveur.
    setSpectate((s) => ({ target: player, game: s ? s.game : null }));
    send({ type: "adminSpectate", player });
  };

  const stopWatching = () => {
    if (!watchingRef.current)
      return;
    watchingRef.current = null;
    setSpectate(null);
    send({ type: "adminStopSpectate" });
  };

  useEffect(() => {
    let ws = null;
    let retry = null;
    let disposed = false;

    function onMessage(msg) {
      switch (msg.type) {
        case "welcome":
          wasConnected.current = true;
          setName(msg.name);
          if (msg.modes)
            setModes(msg.modes);
          setConnected(true);
          break;
        case "modes":
          setModes(msg.modes);
          break;
        case "progress":
          localStorage.setItem("level", String(msg.level));
          break;
        case "queued":
          setGame(null);
          setQueued(true);
          setQueueLevel(msg.level);
          setNotice("");
          break;
        case "idle":
          setQueued(false);
          setGame(null);
          break;
        case "state":
          // Ma propre partie démarre : on quitte le mode spectateur.
          stopWatching();
          setQueued(false);
          setNotice("");
          setGame((prev) => {
            const keepLocalSpeed = prev && Date.now() - lastSpeedEdit.current < 400;
            return { ...msg, deltaTime: keepLocalSpeed ? prev.deltaTime : msg.deltaTime };
          });
          break;
        case "spectate":
          // Ignore les messages arrivés après un arrêt ou un changement de joueur.
          if (msg.target === watchingRef.current)
            setSpectate({ target: msg.target, game: msg.game });
          break;
        case "left":
          setQueued(false);
          setGame(null);
          setNotice(`${msg.name} left the game.`);
          break;
        case "kicked":
          localStorage.removeItem("pseudo");
          setPseudoState("");
          setNotice(msg.message);
          break;
        case "error":
          setQueued(false);
          setGame(null);
          setNotice(msg.message);
          break;
        case "adminLogin":
          if (msg.ok) {
            setAdmin(true);
            setShowAdmin(true);
            setAdminError("");
          } else {
            setAdminError(msg.message || "Wrong password");
          }
          break;
        case "adminState":
          setAdminState(msg);
          if (msg.modes)
            setModes(msg.modes);
          break;
        case "adminNotice":
          setAdminNotice({ ok: msg.ok !== false, message: msg.message });
          break;
      }
    }

    function connect() {
      ws = new WebSocket(getSocketUrl());
      wsRef.current = ws;
      ws.onmessage = (event) => {
        try {
          onMessage(JSON.parse(event.data));
        } catch (error) {
          console.error(error);
        }
      };
      ws.onclose = () => {
        // Ancienne connexion remplacée (changement de pseudo) : on ignore.
        if (wsRef.current !== ws) return;
        setConnected(false);
        setQueued(false);
        setGame(null);
        // La session admin est liée à la connexion : elle est perdue.
        setAdmin(false);
        setShowAdmin(false);
        setAdminState(null);
        watchingRef.current = null;
        setSpectate(null);
        if (wasConnected.current)
          setNotice("Connection to the server lost.");
        wasConnected.current = false;
        if (!disposed)
          retry = setTimeout(connect, 2000);
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      if (ws) ws.close();
    };
  }, [socketKey]);

  useEffect(() => {
    setSelected("");
  }, [game ? game.level : null]);

  const setPlay = (value) => send({ type: "setPlay", value });
  const resetRun = () => send({ type: "reset" });

  const setDeltaTime = (value) => {
    lastSpeedEdit.current = Date.now();
    setGame((g) => (g ? { ...g, deltaTime: value } : g));
    send({ type: "speed", value });
  };

  const editTile = (func, index) => {
    if (!game || game.play || !selected)
      return;
    send({ type: "edit", func, index, tool: selected });
  };

  const setLevel = (level) => send({ type: "setLevel", level });
  const resetProgress = () => {
    localStorage.setItem("level", "1");
    setNotice("Progression réinitialisée au niveau 1.");
  };

  const changePseudo = (value) => {
    const clean = String(value || "").trim().slice(0, 32);
    try {
      if (clean)
        localStorage.setItem("pseudo", clean);
      else
        localStorage.removeItem("pseudo");
    } catch {}
    setPseudoState(clean);
    setNotice("");
    wasConnected.current = false;
    setConnected(false);
    setSocketKey((k) => k + 1); // reconnexion avec le nouveau pseudo
  };

  const play = (type) => {
    if (!hasPseudo) {
      setNotice("Choose a pseudo to play.");
      return;
    }
    send({ type, level: getSavedLevel() });
  };

  const closePopUp = () => send({ type: "popup" });
  const leaveGame = () => send({ type: "leave" });

  // --- Admin ---
  const adminLogin = (password) => {
    setAdminError("");
    send({ type: "adminLogin", password });
  };
  const adminLogout = () => {
    stopWatching();
    send({ type: "adminLogout" });
    setAdmin(false);
    setShowAdmin(false);
    setAdminState(null);
    setAdminNotice(null);
  };
  const adminRefresh = () => send({ type: "adminRefresh" });
  const adminSetLevel = (player, level) => send({ type: "adminSetLevel", player, level });
  const adminToggleMode = (mode, enabled) => send({ type: "adminSetMode", mode, enabled });
  const adminMatch = (a, b) => send({ type: "adminMatch", players: [a, b] });
  const adminDelete = (player) => send({ type: "adminDeletePlayer", player });

  const popUpContent = game && game.popUp ? getPopUpContent(game.popUp) : { text: "", button: "" };

  return (
    <>
      <Router>
        <div path="/42LeHavreRoboZZle/">
          {game ? (
            <>
              <PopUp active={!!game.popUp} setActive={() => {}} button={popUpContent.button} actionButton={closePopUp} game={null}>{popUpContent.text}</PopUp>
              <div className="relative w-screen flex flex-row justify-center items-center h-screen px-2 gap-4 text-gray-800" style={SPACE_BG}>
                <div className="absolute top-2 left-3 right-3 flex justify-between items-center text-sm text-indigo-200 z-10">
                  <span>{game.players.join(" & ")}</span>
                  <button onClick={leaveGame} className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 ring-1 ring-white/10 text-white transition-all">Quit</button>
                </div>
                <div className="flex flex-col justify-center items-center h-full w-full max-w-[500px]">
                  <Level level={game.level} setLevel={setLevel}></Level>
                  <Canva data={game.data}></Canva>
                  <Composition
                    play={game.play}
                    instance={game}
                    onEdit={editTile}
                    currentInst={game.currentInst}
                    isTeam={game.isTeam}
                    playerIndex={game.playerIndex}
                  />
                  <Controls game={game} play={game.play} paused={game.paused} setPlay={setPlay} onReset={resetRun} data={game.data} setDeltaTime={setDeltaTime} deltaTime={game.deltaTime}></Controls>
                  <Toolbar functions={game.instructions} selected={selected} setSelected={setSelected}></Toolbar>
                </div>
                <CallStack stack={game.stack} instance={game}></CallStack>
              </div>
            </>
          ) : spectate && admin ? (
            <Spectator
              target={spectate.target}
              game={spectate.game}
              popUpText={spectate.game?.popUp ? getPopUpContent(spectate.game.popUp).text : ""}
              onFollow={watch}
              onClose={stopWatching}
            />
          ) : (
            <>
              <Menu
                name={name}
                pseudo={pseudo}
                hasPseudo={hasPseudo}
                connected={connected}
                queued={queued}
                queueLevel={queueLevel}
                notice={notice}
                modes={modes}
                isAdmin={admin}
                adminError={adminError}
                onPlay={() => play("join")}
                onSolo={() => play("solo")}
                onCancel={() => send({ type: "cancel" })}
                onResetProgress={resetProgress}
                onPseudo={changePseudo}
                onAdminLogin={adminLogin}
                onOpenAdmin={() => setShowAdmin(true)}
              />
              {admin && showAdmin ? (
                <Admin
                  state={adminState}
                  notice={adminNotice}
                  onClose={() => setShowAdmin(false)}
                  onLogout={adminLogout}
                  onRefresh={adminRefresh}
                  onSetLevel={adminSetLevel}
                  onToggleMode={adminToggleMode}
                  onMatch={adminMatch}
                  onDelete={adminDelete}
                  onSpectate={watch}
                />
              ) : null}
            </>
          )}
        </div>
        <div default className="w-screen h-screen flex justify-center items-center text-xl font-semibold text-white bg-[#0b1020]">
          <h1>404 : Not found</h1>
        </div>
      </Router>
    </>
  )
}
