import React from 'react';
import { useEffect, useState } from 'preact/hooks';
import { Rocket, SPACE_BG } from './Sprites';

export function Menu({
  name, pseudo, hasPseudo, connected, queued, queueLevel, notice, modes,
  isAdmin, adminError,
  onPlay, onSolo, onCancel, onResetProgress, onPseudo,
  onAdminLogin, onOpenAdmin,
}) {
  const [draft, setDraft] = useState(pseudo || "");
  const [showLogin, setShowLogin] = useState(false);
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (isAdmin) {
      setShowLogin(false);
      setPassword("");
    }
  }, [isAdmin]);

  const submitPseudo = (event) => {
    event.preventDefault();
    onPseudo(draft);
  };

  const submitAdmin = (event) => {
    event.preventDefault();
    if (password)
      onAdminLogin(password);
  };

  const duoDisabled = !connected || !hasPseudo || !modes.duo;
  const soloDisabled = !connected || !hasPseudo || !modes.solo;

  return (
    <div className="relative w-screen h-screen flex flex-col justify-center items-center gap-6 px-4 text-white" style={SPACE_BG}>
      <button
        onClick={() => (isAdmin ? onOpenAdmin() : setShowLogin(true))}
        title={isAdmin ? "Admin panel" : "Admin login"}
        className="absolute top-3 right-3 w-10 h-10 rounded-xl bg-white/10 ring-1 ring-white/15 hover:bg-white/20 transition-all flex items-center justify-center"
      >
        <i className={`fa-solid ${isAdmin ? "fa-user-shield text-amber-300" : "fa-lock"}`}></i>
      </button>

      {showLogin && !isAdmin ? (
        <div className="absolute inset-0 z-40 bg-black/70 backdrop-blur-sm flex justify-center items-center p-4">
          <form
            onSubmit={submitAdmin}
            className="px-8 py-7 flex flex-col items-center gap-4 bg-gradient-to-b from-indigo-900/90 to-slate-900/95 ring-1 ring-white/15 rounded-2xl shadow-2xl"
          >
            <p className="text-xl font-semibold">Admin login</p>
            <input
              type="password"
              autoFocus
              value={password}
              placeholder="Password"
              onInput={(e) => setPassword(e.target.value)}
              className="px-4 py-2 w-64 text-sm rounded-xl bg-white/10 ring-1 ring-white/20 placeholder-slate-400 text-white outline-none focus:ring-amber-300"
            />
            {adminError ? <p className="text-sm text-rose-300">{adminError}</p> : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setShowLogin(false); setPassword(""); }}
                className="px-5 py-2 text-sm font-semibold rounded-xl bg-white/10 ring-1 ring-white/20 hover:bg-white/20 transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!connected}
                className="px-6 py-2 text-sm font-bold rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 text-slate-900 hover:brightness-110 transition-all disabled:opacity-40"
              >
                Log in
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <Rocket angle={-45} className="w-28 h-28" />

      <h1 className="text-4xl font-extrabold text-center tracking-tight bg-gradient-to-r from-amber-200 via-white to-sky-200 bg-clip-text text-transparent">
        42 Le Havre RoboZZle
      </h1>

      <p className="px-4 py-1 rounded-full bg-white/10 ring-1 ring-white/10 text-sm text-slate-300 text-center">
        {!connected
          ? "Connecting to the server..."
          : hasPseudo ? `Connected as ${name}` : "Choose a pseudo to play"}
      </p>

      {notice ? <p className="text-amber-300 text-center">{notice}</p> : null}

      {queued ? (
        <>
          <i className="fa-solid fa-spinner fa-spin text-3xl text-amber-300"></i>
          <p className="text-lg text-center">Looking for a teammate for level {queueLevel}...</p>
          <p className="max-w-sm px-4 py-2 rounded-2xl bg-white/10 ring-1 ring-white/10 text-sm text-slate-200 text-center">
            <i className="fa-solid fa-handshake-angle text-amber-300 mr-2"></i>
            While you wait, feel free to give a hand to the other players!
          </p>
          <button
            onClick={onCancel}
            className="px-10 py-3 shadow-lg font-semibold rounded-2xl bg-white/10 ring-1 ring-white/20 hover:bg-white/20 transition-all"
          >
            Cancel
          </button>
        </>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <form onSubmit={submitPseudo} className="flex items-center gap-2">
            <input
              type="text"
              value={draft}
              maxLength={32}
              placeholder="Pseudo (required to play)"
              onInput={(e) => setDraft(e.target.value)}
              className={`px-4 py-2 w-64 text-sm rounded-xl bg-white/10 ring-1 placeholder-slate-400 text-white outline-none focus:ring-amber-300 ${hasPseudo ? "ring-white/20" : "ring-amber-300/60"}`}
            />
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold rounded-xl bg-white/10 ring-1 ring-white/20 hover:bg-white/20 transition-all"
            >
              OK
            </button>
          </form>
          <button
            onClick={onPlay}
            disabled={duoDisabled}
            title={!modes.duo ? "Duo mode disabled by an admin" : (!hasPseudo ? "Choose a pseudo first" : undefined)}
            className="px-14 py-4 text-xl font-bold rounded-2xl shadow-lg bg-gradient-to-r from-amber-300 to-orange-400 text-slate-900 hover:brightness-110 hover:-translate-y-0.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:brightness-100"
          >
            Duo
          </button>
          <button
            onClick={onSolo}
            disabled={soloDisabled}
            title={!modes.solo ? "Solo mode disabled by an admin" : (!hasPseudo ? "Choose a pseudo first" : undefined)}
            className="px-14 py-3 text-lg font-semibold rounded-2xl shadow-lg bg-white/10 ring-1 ring-white/20 hover:bg-white/20 hover:-translate-y-0.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:translate-y-0"
          >
            Solo
          </button>
          {!modes.solo || !modes.duo ? (
            <p className="text-xs text-slate-400">
              {!modes.solo && !modes.duo
                ? "All game modes are currently disabled."
                : `${!modes.solo ? "Solo" : "Duo"} mode is currently disabled.`}
            </p>
          ) : null}
          <button
            onClick={onResetProgress}
            className="px-8 py-2 text-sm font-semibold rounded-xl bg-rose-500/20 ring-1 ring-rose-300/30 hover:bg-rose-500/30 transition-all"
          >
            Réinitialiser ma progression
          </button>
        </div>
      )}
    </div>
  );
}
