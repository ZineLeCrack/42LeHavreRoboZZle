import React from 'react';
import { useEffect, useState } from 'preact/hooks';
import { SPACE_BG } from './Sprites';

const STATUS_STYLES = {
  playing: "bg-emerald-500/20 text-emerald-200 ring-emerald-300/30",
  queued: "bg-amber-500/20 text-amber-200 ring-amber-300/30",
  idle: "bg-sky-500/20 text-sky-200 ring-sky-300/30",
  offline: "bg-white/5 text-slate-400 ring-white/10",
};

const BTN = "px-3 py-1 text-sm font-semibold rounded-lg bg-white/10 ring-1 ring-white/20 hover:bg-white/20 transition-all disabled:opacity-40 disabled:cursor-not-allowed";

function Section({ title, count, children }) {
  return (
    <section className="bg-white/5 ring-1 ring-white/10 rounded-2xl p-4 shadow-xl">
      <h2 className="text-sm font-semibold uppercase tracking-widest text-indigo-200 mb-3">
        {title}{count !== undefined ? <span className="ml-2 text-amber-300">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

function Empty({ children }) {
  return <p className="text-sm text-slate-400">{children}</p>;
}

function LevelEditor({ level, onSave }) {
  const [value, setValue] = useState(String(level));

  useEffect(() => {
    setValue(String(level));
  }, [level]);

  const submit = (event) => {
    event.preventDefault();
    const n = Number(value);
    if (Number.isInteger(n) && n >= 1)
      onSave(n);
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-1">
      <input
        type="number"
        min="1"
        value={value}
        onInput={(e) => setValue(e.target.value)}
        className="w-16 px-2 py-1 text-sm rounded-lg bg-white/10 ring-1 ring-white/20 text-white outline-none focus:ring-amber-300"
      />
      <button type="submit" className={BTN}>Set</button>
    </form>
  );
}

export function Admin({ state, notice, onClose, onLogout, onRefresh, onSetLevel, onToggleMode, onMatch, onDelete, onSpectate }) {
  const [selected, setSelected] = useState([]);

  useEffect(() => {
    onRefresh();
    const timer = setInterval(onRefresh, 2000);
    return () => clearInterval(timer);
  }, []);

  const playing = state?.playing ?? [];
  const queue = state?.queue ?? [];
  const players = state?.players ?? [];
  const modes = state?.modes ?? { solo: true, duo: true };

  const toggleSelect = (name) => {
    setSelected((sel) => {
      if (sel.includes(name))
        return sel.filter((n) => n !== name);
      return [...sel.slice(-1), name]; // 2 joueurs max
    });
  };

  const match = () => {
    if (selected.length !== 2)
      return;
    onMatch(selected[0], selected[1]);
    setSelected([]);
  };

  const remove = (name) => {
    if (confirm(`Delete player "${name}" from the registered players?`)) {
      setSelected((sel) => sel.filter((n) => n !== name));
      onDelete(name);
    }
  };

  const checkbox = (name, disabled = false) => (
    <input
      type="checkbox"
      checked={selected.includes(name)}
      disabled={disabled}
      onChange={() => toggleSelect(name)}
      className="accent-amber-300 w-4 h-4"
    />
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto text-white" style={SPACE_BG}>
      <div className="max-w-3xl mx-auto px-4 py-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-extrabold tracking-tight">
            <i className="fa-solid fa-user-shield text-amber-300 mr-2"></i>Admin panel
          </h1>
          <div className="flex gap-2">
            <button onClick={onLogout} className={BTN}>Log out</button>
            <button onClick={onClose} className={BTN}>Close</button>
          </div>
        </div>

        {notice ? (
          <p className={`px-4 py-2 rounded-xl text-sm ring-1 ${notice.ok === false ? "bg-rose-500/20 ring-rose-300/30 text-rose-200" : "bg-emerald-500/20 ring-emerald-300/30 text-emerald-200"}`}>
            {notice.message}
          </p>
        ) : null}

        <Section title="Game modes">
          <div className="flex gap-3 flex-wrap">
            {["solo", "duo"].map((mode) => (
              <button
                key={mode}
                onClick={() => onToggleMode(mode, !modes[mode])}
                className={`px-5 py-2 rounded-xl font-semibold ring-1 transition-all ${modes[mode] ? "bg-emerald-500/20 ring-emerald-300/40 hover:bg-emerald-500/30" : "bg-rose-500/20 ring-rose-300/40 hover:bg-rose-500/30"}`}
              >
                <i className={`fa-solid ${modes[mode] ? "fa-circle-check" : "fa-ban"} mr-2`}></i>
                {mode === "solo" ? "Solo" : "Duo"} : {modes[mode] ? "enabled" : "disabled"}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-2">
            Disabling a mode sends everyone playing (or waiting) in that mode back to the menu.
          </p>
        </Section>

        <Section title="Games in progress" count={playing.length}>
          {playing.length === 0 ? <Empty>Nobody is playing.</Empty> : (
            <div className="flex flex-col gap-2">
              {playing.map((game, i) => (
                <div key={i} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2">
                  <span className="font-semibold">{game.players.join(" & ")}</span>
                  <span className="flex items-center gap-2 text-sm">
                    <span className="px-2 py-0.5 rounded-full bg-white/10 ring-1 ring-white/10 uppercase text-xs">{game.mode}</span>
                    <span className="text-slate-300">Level <span className="text-amber-300 font-bold">{game.level}</span></span>
                    <button onClick={() => onSpectate(game.players[0])} className={BTN}>
                      <i className="fa-solid fa-eye mr-1"></i>Watch
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Matchmaking queue" count={queue.length}>
          {queue.length === 0 ? <Empty>Nobody is waiting.</Empty> : (
            <div className="flex flex-col gap-2">
              {queue.map((entry) => (
                <label key={entry.name} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2 cursor-pointer">
                  <span className="flex items-center gap-3">
                    {checkbox(entry.name)}
                    <span className="font-semibold">{entry.name}</span>
                  </span>
                  <span className="text-sm text-slate-300">
                    {entry.mode ? <span className="uppercase text-xs mr-2">{entry.mode}</span> : null}
                    Level <span className="text-amber-300 font-bold">{entry.level}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </Section>

        <Section title="Registered players" count={players.length}>
          <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
            <p className="text-xs text-slate-400">
              Tick 2 players then press “Match” to put them in the same game.
              {selected.length ? ` Selected: ${selected.join(", ")}` : ""}
            </p>
            <button onClick={match} disabled={selected.length !== 2} className={BTN}>
              <i className="fa-solid fa-link mr-1"></i>Match
            </button>
          </div>
          {players.length === 0 ? <Empty>No registered player.</Empty> : (
            <div className="flex flex-col gap-2">
              {players.map((p) => (
                <div key={p.name} className="flex items-center justify-between gap-3 flex-wrap rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2">
                  <span className="flex items-center gap-3">
                    {checkbox(p.name, p.status === "offline")}
                    <span className="font-semibold">{p.name}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs ring-1 ${STATUS_STYLES[p.status] ?? STATUS_STYLES.offline}`}>
                      {p.status}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <LevelEditor level={p.level} onSave={(level) => onSetLevel(p.name, level)} />
                    <button
                      onClick={() => remove(p.name)}
                      title="Delete player"
                      className="px-3 py-1 text-sm rounded-lg bg-rose-500/20 ring-1 ring-rose-300/30 hover:bg-rose-500/30 transition-all"
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
