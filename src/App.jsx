import React, { useState, useEffect, useCallback, useRef } from 'react';

import HomeScreen from './screens/HomeScreen';
import CreateRoomScreen from './screens/CreateRoomScreen';
import JoinRoomScreen from './screens/JoinRoomScreen';
import LobbyScreen from './screens/LobbyScreen';
import AnimeSelectionScreen from './screens/AnimeSelectionScreen';
import RoleRevealScreen from './screens/RoleRevealScreen';
import ClueOrderScreen from './screens/ClueOrderScreen';
import VoteScreen from './screens/VoteScreen';
import EliminationScreen from './screens/EliminationScreen';
import GameOverScreen from './screens/GameOverScreen';
import RuleLobbyScreen from './screens/RuleLobbyScreen';
import RuleSetupScreen from './screens/RuleSetupScreen';
import RulePlayScreen from './screens/RulePlayScreen';
import RuleGameOverScreen from './screens/RuleGameOverScreen';
import TeamLobbyScreen from './screens/TeamLobbyScreen';
import TeamAnimeSelectScreen from './screens/TeamAnimeSelectScreen';
import TeamPlayScreen from './screens/TeamPlayScreen';
import TeamGameOverScreen from './screens/TeamGameOverScreen';
import DrawLobbyScreen from './screens/DrawLobbyScreen';
import DrawRevealScreen from './screens/DrawRevealScreen';
import DrawPlayScreen from './screens/DrawPlayScreen';
import DrawVoteScreen from './screens/DrawVoteScreen';
import DrawResultScreen from './screens/DrawResultScreen';
import DrawGameOverScreen from './screens/DrawGameOverScreen';
import WaitingScreen from './screens/WaitingScreen';
import AdSlot from './components/AdSlot';
import OuShell from './components/OuShell';
import { getChapter } from './data/chapters';
import { Analytics } from '@vercel/analytics/react';

import { ANIME_LIST } from './data/animeDatabase';
import { CHARACTER_DATABASE } from './data/characterDatabase';
import { firebaseReady } from './firebase';
import {
  getPlayerId,
  getSavedName,
  createRoom,
  joinRoom,
  subscribeRoom,
  leaveRoom,
  admitSelf,
  setRoomPublic,
  publishLobby,
  unpublishLobby,
  subscribeConnected,
  setSelectedAnime,
  setSelectedTypes,
  setSelectedDifficulties,
  setSettings,
  startGame,
  markReady,
  startCluePhase,
  submitClue,
  forceSkipClueTurn,
  proceedToVote,
  castVote,
  finalizeVote,
  submitMrWhiteGuess,
  continueAfterElimination,
  replayRoom,
  backToLobby,
  startRuleGame,
  setRuleSettings,
  submitRule,
  startRulePlay,
  skipTurn,
  proposeCharacter,
  answerProposal,
  startGuess,
  startRevengeGuess,
  answerGuess,
  endRuleGame,
  replayRuleGame,
  backToRuleLobby,
  startTeamGame,
  setTeamSettings,
  drawCharacter,
  setStartingBid,
  raiseBid,
  passAuction,
  stealDecision,
  endTeamGame,
  castTeamVote,
  replayTeamGame,
  backToTeamLobby,
  startDrawGame,
  startDrawing,
  addSlateStroke,
  undoSlateStroke,
  addFresqueStroke,
  skipFresqueTurn,
  peekDrawSlate,
  endDrawing,
  finalizeDrawVote,
  continueDrawGame,
  drawMrWhiteGuess,
  setDrawSettings,
  replayDrawGame,
  backToDrawLobby,
} from './utils/room';

export default function App() {
  const [view, setView] = useState('home'); // home | create | join
  const [pendingGameType, setPendingGameType] = useState('undercover');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const [code, setCode] = useState(null);
  const [room, setRoom] = useState(null);
  const [showAnimeSelect, setShowAnimeSelect] = useState(false);
  const [draftAnimeIds, setDraftAnimeIds] = useState([]);
  const [draftTypes, setDraftTypes] = useState([]);
  const [draftDifficulties, setDraftDifficulties] = useState([]);
  const [showTeamAnimeSelect, setShowTeamAnimeSelect] = useState(false);
  const [draftTeamAnimeIds, setDraftTeamAnimeIds] = useState([]);

  const playerId = getPlayerId();
  const unsubRef = useRef(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const salon = params.get('salon');
    if (salon) {
      // Lien d'invitation : le mode de jeu est celui du salon, pas un chapitre choisi ici.
      setPendingGameType(null);
      setView('join');
    }
  }, []);

  const connectToRoom = useCallback((roomCode) => {
    if (unsubRef.current) unsubRef.current();
    unsubRef.current = subscribeRoom(roomCode, (data) => {
      setRoom(data);
      if (!data) {
        // Le salon a été fermé / n'existe plus.
        setCode(null);
        setView('home');
      }
    });
    setCode(roomCode);
  }, []);

  useEffect(() => {
    return () => {
      if (unsubRef.current) unsubRef.current();
    };
  }, []);

  async function handleCreate(name, isPublic) {
    setBusy(true);
    setError(null);
    try {
      const { code: newCode } = await createRoom(name, pendingGameType, isPublic);
      connectToRoom(newCode);
    } catch (e) {
      setError(e.message || 'Impossible de créer le salon.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(joinCode, name) {
    setBusy(true);
    setError(null);
    try {
      const { code: joinedCode } = await joinRoom(joinCode, name);
      connectToRoom(joinedCode);
    } catch (e) {
      setError(e.message || 'Impossible de rejoindre ce salon.');
    } finally {
      setBusy(false);
    }
  }

  function handleLeave() {
    if (unsubRef.current) unsubRef.current();
    if (code) leaveRoom(code, playerId);
    setCode(null);
    setRoom(null);
    setShowAnimeSelect(false);
    setShowTeamAnimeSelect(false);
    setView('home');
  }

  const ALL_TYPE_IDS = ['personnage', 'titre', 'lieu', 'groupe', 'evenement', 'objet', 'pouvoir'];
  const ALL_DIFFICULTY_IDS = ['facile', 'moyen', 'difficile'];

  function openAnimeSelect() {
    setDraftAnimeIds(Object.keys(room.selectedAnimeIds || {}));
    const existingTypes = Object.keys(room.selectedTypes || {});
    const existingDifficulties = Object.keys(room.selectedDifficulties || {});
    setDraftTypes(existingTypes.length > 0 ? existingTypes : ALL_TYPE_IDS);
    setDraftDifficulties(existingDifficulties.length > 0 ? existingDifficulties : ALL_DIFFICULTY_IDS);
    setShowAnimeSelect(true);
  }

  async function confirmAnimeSelect() {
    await Promise.all([
      setSelectedAnime(code, draftAnimeIds),
      setSelectedTypes(code, draftTypes),
      setSelectedDifficulties(code, draftDifficulties),
    ]);
    setShowAnimeSelect(false);
  }

  function openTeamAnimeSelect() {
    setDraftTeamAnimeIds(Object.keys(room.selectedAnimeIds || {}));
    setShowTeamAnimeSelect(true);
  }

  async function confirmTeamAnimeSelect() {
    await setSelectedAnime(code, draftTeamAnimeIds);
    setShowTeamAnimeSelect(false);
  }

  if (!firebaseReady) {
    return (
      <OuShell active="home">
        <div className="game-panel ou-game">
          <div className="screen">
            <h2 className="screen-title">Configuration requise</h2>
            <p style={{ color: 'var(--color-muted)', lineHeight: 1.6 }}>
              Le mode en ligne a besoin d'un projet Firebase gratuit pour synchroniser les
              salons en temps réel. Copie <code>.env.example</code> en <code>.env</code>,
              renseigne tes clés de projet Firebase, puis relance le site. Voir le README,
              section « Mode en ligne ».
            </p>
          </div>
        </div>
      </OuShell>
    );
  }

  // Connexion anonyme à Firebase impossible (désactivée dans la console, ou
  // pas de réseau) : sans identité, la base refuse toute lecture et écriture.
  if (!playerId) {
    return (
      <OuShell active="home">
        <div className="game-panel ou-game">
          <div className="screen">
            <h2 className="screen-title">Connexion impossible</h2>
            <p style={{ color: 'var(--color-muted)', lineHeight: 1.6 }}>
              Impossible de se connecter au serveur de jeu pour le moment. Vérifie ta connexion
              internet puis recharge la page.
            </p>
          </div>
        </div>
      </OuShell>
    );
  }

  const isHost = room && room.hostId === playerId;
  const roomChapter = room ? getChapter(room.gameType || 'undercover') : null;
  // Arrivé pendant une partie : en salle d'attente jusqu'à la prochaine manche.
  const waitingEntry = room && !(room.players || {})[playerId] ? (room.waiting || {})[playerId] : null;
  const waitingCount = room ? Object.keys(room.waiting || {}).length : 0;

  // Dans un salon, « Accueil » dans la sidebar fait quitter la partie : on demande confirmation.
  function confirmLeave() {
    if (window.confirm("Quitter le salon et revenir à l'accueil ?")) handleLeave();
  }

  // Une fois tous les joueurs prêts sur l'écran de révélation, l'hôte fait
  // automatiquement passer le salon à l'étape des indices.
  useEffect(() => {
    if (!room || !isHost || room.phase !== 'reveal' || !room.game) return;
    const ids = Object.keys(room.players || {});
    const ready = room.game.ready || {};
    const allReady = ids.length > 0 && ids.every((id) => ready[id]);
    if (allReady) {
      startCluePhase(code, room);
    }
  }, [room, isHost, code]);

  // Chapitre 02 : une fois tous les joueurs prêts (règle écrite), l'hôte
  // lance automatiquement le premier tour.
  useEffect(() => {
    if (!room || !isHost || room.phase !== 'ruleSetup' || !room.rule) return;
    const ids = Object.keys(room.players || {});
    const ready = room.rule.ready || {};
    const allReady = ids.length > 0 && ids.every((id) => ready[id]);
    if (allReady) {
      startRulePlay(code, room);
    }
  }, [room, isHost, code]);

  // Chapitre 04 : quand tous les joueurs encore en jeu ont vu leur mot,
  // l'hôte lance la phase de dessin.
  useEffect(() => {
    if (!room || !isHost || room.phase !== 'drawReveal' || !room.game) return;
    const alive = room.game.alive || {};
    const ready = room.game.ready || {};
    const aliveIds = Object.keys(alive).filter((id) => alive[id]);
    if (aliveIds.length > 0 && aliveIds.every((id) => ready[id])) {
      startDrawing(code, room);
    }
  }, [room, isHost, code]);

  // Chapitre 04 : fin du chrono. Duel → on passe au vote ; Fresque → le
  // joueur qui n'a pas tracé passe son tour.
  useEffect(() => {
    if (!room || !isHost || room.phase !== 'drawing' || !room.game || !room.game.deadline) return;
    const delay = Math.max(0, room.game.deadline - Date.now()) + 300;
    const timer = setTimeout(() => {
      if (room.settings.mode === 'fresque') skipFresqueTurn(code, room);
      else endDrawing(code);
    }, delay);
    return () => clearTimeout(timer);
  }, [room, isHost, code]);

  // Le salon repasse en attente : le joueur en salle d'attente y entre.
  useEffect(() => {
    if (!room || room.phase !== 'lobby' || !waitingEntry) return;
    admitSelf(code, playerId, waitingEntry).catch(() => {});
  }, [room, waitingEntry, code, playerId]);

  // Hôte d'un salon public : tient à jour sa fiche dans la liste des salons
  // publics (réécrite à chaque reconnexion, car Firebase l'efface quand
  // l'hôte perd la connexion).
  const [online, setOnline] = useState(true);
  useEffect(() => (firebaseReady ? subscribeConnected(setOnline) : undefined), []);
  const hostName = room && room.players && room.players[room.hostId] ? room.players[room.hostId].name : '';
  const listing = isHost && room && room.public && hostName
    ? JSON.stringify({
      gameType: room.gameType || 'undercover',
      host: hostName,
      players: Object.keys(room.players || {}).length + waitingCount,
      phase: room.phase === 'lobby' ? 'lobby' : 'playing',
    })
    : null;
  useEffect(() => {
    if (!code || !isHost || !online) return;
    if (listing) publishLobby(code, JSON.parse(listing)).catch(() => {});
    else unpublishLobby(code).catch(() => {});
  }, [code, isHost, listing, online]);

  return (
    <div className="page-shell page-shell--home">
      <div className="page-row">
        <div className="main-col main-col--hub">
        {!code && view === 'home' && (
          <HomeScreen
            onCreate={(gameType) => { setPendingGameType(gameType); setView('create'); }}
            onJoin={(gameType) => { setPendingGameType(gameType); setView('join'); }}
          />
        )}

        {!code && view === 'create' && (
          <OuShell active="home" onHome={() => setView('home')}>
            <CreateRoomScreen
              chapter={getChapter(pendingGameType)}
              defaultName={getSavedName()}
              onBack={() => setView('home')}
              onCreate={handleCreate}
              creating={busy}
              error={error}
            />
          </OuShell>
        )}

        {!code && view === 'join' && (
          <OuShell active="home" onHome={() => setView('home')}>
            <JoinRoomScreen
              chapter={getChapter(pendingGameType)}
              defaultName={getSavedName()}
              defaultCode={new URLSearchParams(window.location.search).get('salon') || ''}
              onBack={() => setView('home')}
              onJoin={handleJoin}
              joining={busy}
              error={error}
            />
          </OuShell>
        )}

        {code && (
          <OuShell active="home" onHome={confirmLeave}>
            <div className="ou-game-row">
              <div className={`game-panel ou-game ou-accent--${roomChapter ? roomChapter.accent : 'red'}`}>
                <header className="ou-game-head">
                  <span className="ou-dossier-ref">
                    Dossier {roomChapter ? `N° ${roomChapter.number}` : 'privé'} · <b>Confidentiel</b>
                  </span>
                  {roomChapter && <span className="ou-game-mission">{roomChapter.title}</span>}
                  {waitingCount > 0 && !waitingEntry && (
                    <span className="ou-game-waiting">+{waitingCount} pour la prochaine partie</span>
                  )}
                  {isHost && (
                    <button
                      type="button"
                      className={`ou-game-visibility${room.public ? ' ou-game-visibility--public' : ''}`}
                      title={room.public ? 'Visible dans la liste des salons publics' : 'Accessible seulement avec le code'}
                      onClick={() => setRoomPublic(code, !room.public)}
                    >
                      {room.public ? 'Public' : 'Privé'}
                    </button>
                  )}
                  <span className="ou-dossier-kanji" aria-hidden="true">機密</span>
                </header>
            {!room && (
              <div className="screen screen-centered">
                <p style={{ textAlign: 'center', color: 'var(--color-muted)' }}>Connexion au salon...</p>
              </div>
            )}
            {room && waitingEntry && (
              <WaitingScreen code={code} room={room} playerId={playerId} onLeave={handleLeave} />
            )}
            {room && !waitingEntry && (room.gameType === 'rule' ? (
              <>
                {room.phase === 'lobby' && (
                  <RuleLobbyScreen
                    code={code}
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onChangeSettings={(next) => setRuleSettings(code, next)}
                    onStart={() => startRuleGame(code, room)}
                    onLeave={handleLeave}
                  />
                )}

                {room.phase === 'ruleSetup' && room.rule && (
                  <RuleSetupScreen room={room} playerId={playerId} onSubmit={(text) => submitRule(code, playerId, text)} />
                )}

                {room.phase === 'rulePlay' && room.rule && (
                  <RulePlayScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onProposeCharacter={(character, animeId) => proposeCharacter(code, room, playerId, character, animeId)}
                    onAnswerProposal={(matches) => answerProposal(code, room, playerId, matches)}
                    onStartGuess={(targetId, text) => startGuess(code, room, playerId, targetId, text)}
                    onStartRevengeGuess={(text) => startRevengeGuess(code, room, playerId, text)}
                    onAnswerGuess={(correct) => answerGuess(code, room, playerId, correct)}
                    onSkipTurn={() => skipTurn(code, room)}
                    onEndGame={() => endRuleGame(code)}
                  />
                )}

                {room.phase === 'ruleGameOver' && room.rule && (
                  <RuleGameOverScreen
                    room={room}
                    isHost={isHost}
                    onReplay={() => replayRuleGame(code, room)}
                    onBackToLobby={() => backToRuleLobby(code)}
                  />
                )}
              </>
            ) : room.gameType === 'drawing' ? (
              <>
                {room.phase === 'lobby' && showAnimeSelect && (
                  <AnimeSelectionScreen
                    selectedIds={draftAnimeIds}
                    setSelectedIds={setDraftAnimeIds}
                    selectedTypes={draftTypes}
                    setSelectedTypes={setDraftTypes}
                    selectedDifficulties={draftDifficulties}
                    setSelectedDifficulties={setDraftDifficulties}
                    onBack={() => setShowAnimeSelect(false)}
                    onNext={confirmAnimeSelect}
                  />
                )}

                {room.phase === 'lobby' && !showAnimeSelect && (
                  <DrawLobbyScreen
                    code={code}
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onOpenAnimeSelect={openAnimeSelect}
                    onChangeSettings={(next) => setDrawSettings(code, next)}
                    onStart={() => startDrawGame(code, room, ANIME_LIST)}
                    onLeave={handleLeave}
                  />
                )}

                {room.phase === 'drawReveal' && room.game && (
                  <DrawRevealScreen room={room} playerId={playerId} onReady={() => markReady(code, playerId)} />
                )}

                {room.phase === 'drawing' && room.game && (
                  <DrawPlayScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onSlateStroke={(stroke) => addSlateStroke(code, playerId, stroke)}
                    onUndo={() => undoSlateStroke(code, room, playerId)}
                    onFresqueStroke={(stroke) => addFresqueStroke(code, room, playerId, stroke)}
                    onSkipTurn={() => skipFresqueTurn(code, room)}
                    onPeek={(targetId) => peekDrawSlate(code, room, playerId, targetId)}
                    onEndDrawing={() => endDrawing(code)}
                  />
                )}

                {room.phase === 'drawVote' && room.game && (
                  <DrawVoteScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onCastVote={(targetId) => castVote(code, playerId, targetId)}
                    onFinalize={() => finalizeDrawVote(code, room)}
                  />
                )}

                {room.phase === 'drawResult' && room.game && (
                  <DrawResultScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onMrWhiteGuess={(correct) => drawMrWhiteGuess(code, room, correct, ANIME_LIST)}
                    onContinue={() => continueDrawGame(code, room, ANIME_LIST)}
                  />
                )}

                {room.phase === 'drawOver' && room.game && (
                  <DrawGameOverScreen
                    room={room}
                    isHost={isHost}
                    onReplay={() => replayDrawGame(code, room, ANIME_LIST)}
                    onBackToLobby={() => backToDrawLobby(code)}
                  />
                )}
              </>
            ) : room.gameType === 'team' ? (
              <>
                {room.phase === 'lobby' && showTeamAnimeSelect && (
                  <TeamAnimeSelectScreen
                    selectedIds={draftTeamAnimeIds}
                    setSelectedIds={setDraftTeamAnimeIds}
                    onBack={() => setShowTeamAnimeSelect(false)}
                    onNext={confirmTeamAnimeSelect}
                  />
                )}

                {room.phase === 'lobby' && !showTeamAnimeSelect && (
                  <TeamLobbyScreen
                    code={code}
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onOpenAnimeSelect={openTeamAnimeSelect}
                    onChangeSettings={(next) => setTeamSettings(code, next)}
                    onStart={() => startTeamGame(code, room, CHARACTER_DATABASE)}
                    onLeave={handleLeave}
                  />
                )}

                {room.phase === 'teamPlay' && room.team && (
                  <TeamPlayScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onDraw={() => drawCharacter(code, room, playerId)}
                    onSetStartingBid={(amount) => setStartingBid(code, room, playerId, amount)}
                    onRaiseBid={(amount) => raiseBid(code, room, playerId, amount)}
                    onPass={() => passAuction(code, room, playerId)}
                    onStealDecision={(want) => stealDecision(code, room, playerId, want)}
                    onEndGame={() => endTeamGame(code, room)}
                  />
                )}

                {room.phase === 'teamGameOver' && room.team && (
                  <TeamGameOverScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onVote={(choice) => castTeamVote(code, room, playerId, choice)}
                    onReplay={() => replayTeamGame(code, room, CHARACTER_DATABASE)}
                    onBackToLobby={() => backToTeamLobby(code)}
                  />
                )}
              </>
            ) : (
              <>
                {room.phase === 'lobby' && showAnimeSelect && (
                  <AnimeSelectionScreen
                    selectedIds={draftAnimeIds}
                    setSelectedIds={setDraftAnimeIds}
                    selectedTypes={draftTypes}
                    setSelectedTypes={setDraftTypes}
                    selectedDifficulties={draftDifficulties}
                    setSelectedDifficulties={setDraftDifficulties}
                    onBack={() => setShowAnimeSelect(false)}
                    onNext={confirmAnimeSelect}
                  />
                )}

                {room.phase === 'lobby' && !showAnimeSelect && (
                  <LobbyScreen
                    code={code}
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onOpenAnimeSelect={openAnimeSelect}
                    onChangeSettings={(next) => setSettings(code, next)}
                    onStart={() => startGame(code, room, ANIME_LIST)}
                    onLeave={handleLeave}
                  />
                )}

                {room.phase === 'reveal' && room.game && (
                  <RoleRevealScreen room={room} playerId={playerId} onReady={() => markReady(code, playerId)} />
                )}

                {room.phase === 'clues' && room.game && (
                  <ClueOrderScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onSubmitClue={(text) => submitClue(code, room, playerId, text)}
                    onForceSkip={() => forceSkipClueTurn(code, room)}
                    onNewRound={() => startCluePhase(code, room)}
                    onProceedVote={() => proceedToVote(code)}
                  />
                )}

                {room.phase === 'vote' && room.game && (
                  <VoteScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onCastVote={(targetId) => castVote(code, playerId, targetId)}
                    onFinalize={() => finalizeVote(code, room)}
                  />
                )}

                {room.phase === 'elimination' && room.game && (
                  <EliminationScreen
                    room={room}
                    playerId={playerId}
                    isHost={isHost}
                    onMrWhiteGuess={(correct) => submitMrWhiteGuess(code, room, correct)}
                    onContinue={() => continueAfterElimination(code, room)}
                  />
                )}

                {room.phase === 'gameover' && room.game && (
                  <GameOverScreen
                    room={room}
                    isHost={isHost}
                    onReplay={() => replayRoom(code, room, ANIME_LIST)}
                    onBackToLobby={() => backToLobby(code)}
                  />
                )}
              </>
            ))}
              </div>
              <div className="ad-rail">
                <AdSlot variant="rail" />
              </div>
            </div>
            <div className="mobile-ad-banner">
              <AdSlot variant="banner" />
            </div>
          </OuShell>
        )}
      </div>
      </div>

      <footer className="site-footer">
        <p>OTAKUGVME — crée un salon et joue en ligne avec tes amis.</p>
        <nav className="footer-links">
          <a href="/regles.html">Règles du jeu</a>
          <a href="/a-propos.html">À propos</a>
          <a href="/confidentialite.html">Confidentialité</a>
          <a href="/mentions-legales.html">Mentions légales</a>
          <a className="footer-support" href="https://ko-fi.com/otakuundercover" target="_blank" rel="noopener">☕ Supporte-nous</a>
        </nav>
      </footer>
      <Analytics />
    </div>
  );
}
