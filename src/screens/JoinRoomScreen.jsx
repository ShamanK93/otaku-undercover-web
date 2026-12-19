import React, { useEffect, useState } from 'react';
import RoomFormCard, { AgentCard, CodenameField, RoomCodeField } from '../components/RoomFormCard';
import { IconKey } from '../components/OuShell';
import { getChapter } from '../data/chapters';
import { subscribeLobbies } from '../utils/room';

// Deux façons de rejoindre : avec le code partagé par l'hôte, ou en
// choisissant un salon dans la liste des salons publics (pratique pour jouer
// sans connaître personne). Un salon en pleine partie peut aussi être
// rejoint : on y attend la prochaine manche.
export default function JoinRoomScreen({ chapter, defaultName, defaultCode, onBack, onJoin, joining, error }) {
  const [name, setName] = useState(defaultName || '');
  const [code, setCode] = useState((defaultCode || '').toUpperCase());
  const [tab, setTab] = useState(defaultCode ? 'code' : 'list');
  const [lobbies, setLobbies] = useState(null);

  useEffect(() => subscribeLobbies(setLobbies), []);

  const hasName = name.trim().length > 0;
  const valid = hasName && code.trim().length >= 4;

  function submit(e) {
    e.preventDefault();
    if (valid && !joining) onJoin(code.trim(), name.trim());
  }

  // Salons du mode choisi en premier, puis ceux qui attendent des joueurs,
  // puis les plus remplis.
  const sorted = (lobbies || []).slice().sort((a, b) => (
    (chapter ? Number(b.gameType === chapter.id) - Number(a.gameType === chapter.id) : 0)
    || Number(b.phase === 'lobby') - Number(a.phase === 'lobby')
    || b.players - a.players
  ));

  return (
    <RoomFormCard
      chapter={chapter}
      kicker={<>Ton équipe t'attend. Trouve <em>l'intrus.</em></>}
      title="Rejoindre"
      subtitle="Entre le code que ton hôte t'a partagé, ou choisis un salon public pour jouer avec d'autres otakus."
      onBack={onBack}
    >
      <div className="ou-join-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'list'} className={`ou-join-tab${tab === 'list' ? ' ou-join-tab--active' : ''}`} onClick={() => setTab('list')}>
          Salons publics{lobbies && lobbies.length > 0 ? ` (${lobbies.length})` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'code'} className={`ou-join-tab${tab === 'code' ? ' ou-join-tab--active' : ''}`} onClick={() => setTab('code')}>
          Avec un code
        </button>
      </div>

      {tab === 'code' ? (
        <form className="ou-form" onSubmit={submit}>
          <RoomCodeField value={code} onChange={setCode} autoFocus={!defaultCode} />
          <CodenameField value={name} onChange={setName} autoFocus={!!defaultCode} />
          <AgentCard name={name} role="Agent" extra={code.length === 5 ? `Salon ${code}` : 'Salon : en attente du code'} />

          {error && <p className="ou-form-error">{error}</p>}

          <button type="submit" className="ou-btn ou-btn--create ou-btn--wide" disabled={!valid || joining}>
            <IconKey /> {joining ? 'Connexion...' : 'Rejoindre le salon'}
          </button>
        </form>
      ) : (
        <div className="ou-form">
          <CodenameField value={name} onChange={setName} />

          {error && <p className="ou-form-error">{error}</p>}
          {!hasName && sorted.length > 0 && <p className="ou-lobby-hint">Choisis d'abord ton nom de code, puis ton salon.</p>}

          {lobbies === null ? (
            <p className="ou-lobby-hint">Recherche des salons...</p>
          ) : sorted.length === 0 ? (
            <p className="ou-lobby-empty">
              Aucun salon public pour l'instant. Crée le tien : il apparaîtra ici et d'autres joueurs pourront te rejoindre.
            </p>
          ) : (
            <ul className="ou-lobbies">
              {sorted.map((lobby) => {
                const mode = getChapter(lobby.gameType);
                const open = lobby.phase === 'lobby';
                return (
                  <li key={lobby.code} className="ou-lobby">
                    <div className="ou-lobby-info">
                      <span className="ou-lobby-mode">{mode ? `${mode.number} · ${mode.title}` : lobby.gameType}</span>
                      <span className="ou-lobby-host">Salon de {lobby.host}</span>
                      <span className="ou-lobby-meta">
                        {lobby.players} joueur{lobby.players > 1 ? 's' : ''}
                        <span className={`ou-lobby-status${open ? ' ou-lobby-status--open' : ''}`}>
                          {open ? 'En attente de joueurs' : 'Partie en cours · rejoins la suivante'}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="ou-btn ou-btn--join ou-lobby-join"
                      disabled={!hasName || joining}
                      onClick={() => onJoin(lobby.code, name.trim())}
                    >
                      {joining ? '...' : 'Rejoindre'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </RoomFormCard>
  );
}
