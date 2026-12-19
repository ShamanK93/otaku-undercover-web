import React from 'react';
import PlayerAvatar from '../components/PlayerAvatar';

// Salle d'attente : on a rejoint un salon dont la partie est déjà lancée.
// On entre automatiquement dans la prochaine manche (au retour au salon, ou
// quand l'hôte relance une partie).
export default function WaitingScreen({ code, room, playerId, onLeave }) {
  const players = Object.entries(room.players || {}).map(([id, p]) => ({ id, ...p }));
  const waiting = Object.entries(room.waiting || {}).map(([id, p]) => ({ id, ...p }));

  return (
    <div className="screen lobby-screen">
      <div className="lobby-col lobby-col--info">
        <button type="button" className="back-link" onClick={onLeave}>← Quitter le salon</button>

        <p className="filter-eyebrow">Salon {code}</p>
        <h2 className="screen-title">Partie en cours</h2>
        <p className="screen-subtitle">
          Tu es dans la salle d'attente. Tu entreras automatiquement dans la prochaine partie,
          dès que l'hôte la lancera.
        </p>

        <div className="players-count-display">
          <span className="players-count-number">{players.length}</span>
          <span className="players-count-label">joueur{players.length > 1 ? 's' : ''} en pleine partie</span>
        </div>

        <div className="lobby-players">
          {players.map((p) => (
            <div key={p.id} className="lobby-player-row">
              <PlayerAvatar name={p.name} size={36} />
              <span>{p.name}</span>
              {p.id === room.hostId && <span className="host-tag">Hôte</span>}
            </div>
          ))}
        </div>
      </div>

      <div className="lobby-col lobby-col--settings">
        <p className="filter-eyebrow">En attente de la prochaine partie</p>
        <div className="lobby-players">
          {waiting.map((p) => (
            <div key={p.id} className="lobby-player-row">
              <PlayerAvatar name={p.name} size={36} />
              <span>{p.name}</span>
              {p.id === playerId && <span className="you-tag">Toi</span>}
            </div>
          ))}
        </div>
        <p className="lobby-waiting">Patiente quelques instants, la manche en cours va se terminer...</p>
      </div>
    </div>
  );
}
