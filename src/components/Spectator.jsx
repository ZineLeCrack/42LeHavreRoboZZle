import React from 'react';
import { Canva } from './Canva';
import { Composition } from './Composition';
import { CallStack } from './CallStack';
import { SPACE_BG } from './Sprites';

const BTN = "px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 ring-1 ring-white/10 text-white transition-all";

function status(game) {
  if (!game.play) return "Editing";
  return game.paused ? "Paused" : "Running";
}

export function Spectator({ target, game, popUpText, onFollow, onClose }) {
  return (
    <div className="relative w-screen h-screen flex flex-row justify-center items-center px-2 pt-12 gap-4 text-white" style={SPACE_BG}>
      <div className="absolute top-2 left-3 right-3 flex justify-between items-center gap-2 text-sm text-indigo-200 z-10">
        <span className="flex items-center gap-2 flex-wrap">
          <i className="fa-solid fa-eye text-amber-300"></i>
          {game ? game.players.map((name, i) => (
            <button
              key={name}
              onClick={() => onFollow(name)}
              title={`Follow ${name}`}
              className={`${BTN} ${name === target ? "ring-amber-300" : ""}`}
            >
              {game.isTeam ? `P${i + 1} · ` : ""}{name}
            </button>
          )) : <span>{target}</span>}
        </span>
        <button onClick={onClose} className={BTN}>Stop watching</button>
      </div>

      {game ? (
        <>
          <div className="flex flex-col items-center h-full w-full max-w-[500px]">
            <p className="text-sm font-bold uppercase tracking-widest">
              Level <span className="text-amber-300">{game.level}</span> · {status(game)}
            </p>
            {popUpText ? <p className="mt-1 text-amber-300 font-semibold text-center">{popUpText}</p> : null}
            <Canva data={game.data}></Canva>
            {game.isTeam ? (
              <p className="text-xs text-slate-400">P1: odd slots · P2: even slots</p>
            ) : null}
            <Composition
              instance={game}
              currentInst={game.currentInst}
              isTeam={false}
              onEdit={() => {}}
              readOnly
            />
          </div>
          <CallStack stack={game.stack} instance={game}></CallStack>
        </>
      ) : (
        <p className="text-slate-300 text-center">
          <i className="fa-solid fa-spinner fa-spin text-amber-300 mr-2"></i>
          Waiting for {target} to be in a game...
        </p>
      )}
    </div>
  );
}
