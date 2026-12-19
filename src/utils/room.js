import { ref, set, update, get, push, remove, onValue, off, onDisconnect, serverTimestamp, query, orderByValue, limitToFirst } from 'firebase/database';
import { db, getCurrentUid } from '../firebase';
import { assignRoles, shuffle, checkWinCondition } from './gameLogic';
import { buildDrawGame, tallyVotes, voteOutcome, afterVote, fresqueTurn } from './drawGame';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans caractères ambigus (0/O, 1/I...)
const PLAYER_NAME_KEY = 'otaku_undercover_player_name';

// Identifiant du joueur = son identité anonyme Firebase (voir firebase.js) :
// c'est elle que vérifient les règles de sécurité de la base.
export function getPlayerId() {
  return getCurrentUid();
}

export function getSavedName() {
  return window.localStorage.getItem(PLAYER_NAME_KEY) || '';
}

export function saveName(name) {
  window.localStorage.setItem(PLAYER_NAME_KEY, name);
}

function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function getInviteLink(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('salon', code);
  return url.toString();
}

// ---------- Création / connexion au salon ----------

// isPublic : le salon apparaît dans la liste des salons publics (écran Rejoindre).
export async function createRoom(hostName, gameType = 'undercover', isPublic = false) {
  const playerId = getPlayerId();
  saveName(hostName);

  let code = generateRoomCode();
  // évite (rarement) une collision de code sur un salon encore actif.
  // Seule la phase d'un salon est lisible sans en être membre.
  for (let attempt = 0; attempt < 5; attempt++) {
    const snap = await get(ref(db, `rooms/${code}/phase`));
    if (!snap.exists()) break;
    code = generateRoomCode();
  }

  const base = {
    hostId: playerId,
    phase: 'lobby',
    gameType,
    public: Boolean(isPublic),
    createdAt: serverTimestamp(),
    players: {
      [playerId]: { name: hostName.trim(), joinedAt: serverTimestamp() },
    },
  };

  if (gameType === 'rule') {
    await set(ref(db, `rooms/${code}`), { ...base, settings: { actionSeconds: 30 } });
  } else if (gameType === 'drawing') {
    await set(ref(db, `rooms/${code}`), {
      ...base,
      selectedAnimeIds: {},
      selectedTypes: {},
      selectedDifficulties: {},
      settings: { mode: 'duel', numUndercover: 1, numMrWhite: 0, drawSeconds: 45, turnSeconds: 20, laps: 2 },
    });
  } else if (gameType === 'team') {
    await set(ref(db, `rooms/${code}`), {
      ...base,
      selectedAnimeIds: {},
      settings: { blindMode: false },
    });
  } else {
    await set(ref(db, `rooms/${code}`), {
      ...base,
      selectedAnimeIds: {},
      selectedTypes: {},
      selectedDifficulties: {},
      settings: { numUndercover: 1, numMrWhite: 0, clueSeconds: 30 },
    });
  }

  // Âge du salon, pour le ménage automatique des salons abandonnés.
  await set(ref(db, `roomAges/${code}`), serverTimestamp());

  return { code, playerId };
}

export async function joinRoom(code, name) {
  const normalized = code.trim().toUpperCase();
  // Avant d'être membre, on ne peut lire que la phase du salon.
  const snap = await get(ref(db, `rooms/${normalized}/phase`));
  if (!snap.exists()) {
    throw new Error("Ce salon n'existe pas. Vérifie le code.");
  }

  const playerId = getPlayerId();
  saveName(name);
  const entry = { name: name.trim(), joinedAt: serverTimestamp() };

  // Partie en cours : on passe en salle d'attente, et on entrera dans la
  // prochaine manche. Idem si l'hôte lance la partie pendant qu'on rejoint
  // (les règles refusent alors l'écriture dans players).
  if (snap.val() === 'lobby') {
    try {
      await update(ref(db, `rooms/${normalized}/players/${playerId}`), entry);
      return { code: normalized, playerId };
    } catch (e) {
      // la partie vient de commencer
    }
  }
  await set(ref(db, `rooms/${normalized}/waiting/${playerId}`), entry);
  return { code: normalized, playerId };
}

// Joueurs en salle d'attente (arrivés pendant une partie) : ils entrent dans
// la prochaine manche. Renvoie le salon avec ces joueurs ajoutés, et les
// écritures à joindre à la mise à jour de l'hôte qui lance la manche.
function admitWaiting(room) {
  const players = { ...(room.players || {}) };
  const updates = {};
  Object.entries(room.waiting || {}).forEach(([id, p]) => {
    players[id] = { name: p.name, joinedAt: p.joinedAt };
    updates[`players/${id}`] = players[id];
    updates[`waiting/${id}`] = null;
  });
  return { room: { ...room, players, waiting: null }, updates };
}

// Un joueur en salle d'attente entre lui-même dans le salon dès qu'il
// repasse en lobby.
export async function admitSelf(code, playerId, entry) {
  await update(ref(db, `rooms/${code}`), {
    [`players/${playerId}`]: { name: entry.name, joinedAt: entry.joinedAt },
    [`waiting/${playerId}`]: null,
  });
}

// ---------- Salons publics ----------
// Annuaire lisible par tous : juste le mode, le pseudo de l'hôte, le nombre
// de joueurs et l'état (lobby / partie en cours). Tenu à jour par l'hôte, et
// retiré automatiquement s'il perd la connexion.

export async function setRoomPublic(code, isPublic) {
  await set(ref(db, `rooms/${code}/public`), Boolean(isPublic));
}

export async function publishLobby(code, entry) {
  const lobbyRef = ref(db, `lobbies/${code}`);
  await onDisconnect(lobbyRef).remove();
  await set(lobbyRef, { ...entry, updatedAt: serverTimestamp() });
}

export async function unpublishLobby(code) {
  const lobbyRef = ref(db, `lobbies/${code}`);
  await onDisconnect(lobbyRef).cancel();
  await remove(lobbyRef);
}

export function subscribeLobbies(callback) {
  const lobbiesRef = ref(db, 'lobbies');
  const handler = (snap) => {
    const limit = Date.now() - ROOM_MAX_AGE_MS;
    const list = Object.entries(snap.val() || {})
      .map(([code, lobby]) => ({ code, ...lobby }))
      .filter((lobby) => lobby.updatedAt > limit);
    callback(list);
  };
  onValue(lobbiesRef, handler, () => callback([]));
  return () => off(lobbiesRef, 'value', handler);
}

export function subscribeConnected(callback) {
  const connectedRef = ref(db, '.info/connected');
  const handler = (snap) => callback(snap.val() === true);
  onValue(connectedRef, handler);
  return () => off(connectedRef, 'value', handler);
}

export function subscribeRoom(code, callback) {
  const roomRef = ref(db, `rooms/${code}`);
  const handler = (snap) => callback(snap.exists() ? snap.val() : null);
  // Salon supprimé (ou plus membre) : la lecture est refusée, on traite ça
  // comme un salon fermé.
  onValue(roomRef, handler, () => callback(null));
  return () => off(roomRef, 'value', handler);
}

// Le dernier joueur à partir supprime le salon (autorisé par les règles
// quand il n'y a plus aucun joueur dedans). On regarde s'il reste quelqu'un
// AVANT de partir : une fois sorti, on ne peut plus lire le salon.
export async function leaveRoom(code, playerId) {
  let alone = false;
  let waiting = false;
  let host = false;
  try {
    const snap = await get(ref(db, `rooms/${code}`));
    const room = snap.val() || {};
    waiting = Boolean((room.waiting || {})[playerId]) && !(room.players || {})[playerId];
    alone = !waiting && Object.keys(room.players || {}).every((id) => id === playerId);
    host = room.hostId === playerId;
  } catch (e) {
    // plus membre ou salon déjà supprimé
  }
  // L'hôte qui part retire son salon de la liste publique.
  if (host) await unpublishLobby(code).catch(() => {});
  await set(ref(db, `rooms/${code}/${waiting ? 'waiting' : 'players'}/${playerId}`), null);
  if (!alone) return;
  try {
    await remove(ref(db, `rooms/${code}`));
    await remove(ref(db, `roomAges/${code}`));
    await remove(ref(db, `lobbies/${code}`));
  } catch (e) {
    // quelqu'un vient d'entrer : le salon reste
  }
}

// Salons abandonnés (tout le monde a fermé l'onglet) : supprimés au bout de
// 12 h par le prochain visiteur. On lit les 50 plus vieux âges de l'index
// roomAges (il ne contient que code + date), et les règles vérifient l'âge
// avant chaque suppression. Marge d'une heure pour une horloge locale en avance.
const ROOM_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const CLOCK_MARGIN_MS = 60 * 60 * 1000;

export async function cleanupOldRooms() {
  const snap = await get(query(ref(db, 'roomAges'), orderByValue(), limitToFirst(50)));
  const limit = Date.now() - ROOM_MAX_AGE_MS - CLOCK_MARGIN_MS;
  const old = Object.entries(snap.val() || {}).filter(([, createdAt]) => createdAt <= limit);
  await Promise.all(old.map(async ([code]) => {
    try {
      await remove(ref(db, `rooms/${code}`));
      await remove(ref(db, `roomAges/${code}`));
      await remove(ref(db, `lobbies/${code}`));
    } catch (e) {
      // déjà supprimé, ou pas encore assez vieux côté serveur
    }
  }));
  return old.length;
}

// ---------- Configuration du salon (hôte) ----------

export async function setSelectedAnime(code, idsArray) {
  const map = {};
  idsArray.forEach((id) => {
    map[id] = true;
  });
  await set(ref(db, `rooms/${code}/selectedAnimeIds`), map);
}

export async function setSelectedTypes(code, typesArray) {
  const map = {};
  typesArray.forEach((t) => {
    map[t] = true;
  });
  await set(ref(db, `rooms/${code}/selectedTypes`), map);
}

export async function setSelectedDifficulties(code, diffArray) {
  const map = {};
  diffArray.forEach((d) => {
    map[d] = true;
  });
  await set(ref(db, `rooms/${code}/selectedDifficulties`), map);
}

export async function setSettings(code, settings) {
  await update(ref(db, `rooms/${code}/settings`), settings);
}

// ---------- Déroulé de partie ----------

export async function startGame(code, currentRoom, animeList) {
  const { room, updates: admitted } = admitWaiting(currentRoom);
  const playerIds = Object.keys(room.players || {});
  const selectedAnimeIds = Object.keys(room.selectedAnimeIds || {});
  const selectedTypes = Object.keys(room.selectedTypes || {});
  const selectedDifficulties = Object.keys(room.selectedDifficulties || {});
  const { numUndercover, numMrWhite } = room.settings;

  const newGame = assignRoles({
    animeList,
    selectedAnimeIds,
    selectedTypes,
    selectedDifficulties,
    playerIds,
    numUndercover,
    numMrWhite,
  });

  const alive = {};
  const ready = {};
  playerIds.forEach((id) => {
    alive[id] = true;
    ready[id] = false;
  });

  await update(ref(db, `rooms/${code}`), {
    ...admitted,
    phase: 'reveal',
    game: { ...newGame, alive, ready, clues: {}, clueIndex: 0, clueDeadline: null, votes: {}, eliminatedId: null, winner: null },
  });
}

export async function markReady(code, playerId) {
  await set(ref(db, `rooms/${code}/game/ready/${playerId}`), true);
}

// Démarre (ou redémarre) un tour d'écriture d'indices : remet l'index du
// tour à zéro, vide les indices déjà écrits, incrémente le compteur de
// tour, et relance le minuteur du premier joueur.
export async function startCluePhase(code, room) {
  const clueSeconds = (room.settings && room.settings.clueSeconds) || 30;
  const nextClueRound = ((room.game && room.game.clueRound) || 0) + 1;
  await update(ref(db, `rooms/${code}`), {
    phase: 'clues',
    'game/clueIndex': 0,
    'game/clues': {},
    'game/clueRound': nextClueRound,
    'game/clueDeadline': Date.now() + clueSeconds * 1000,
  });
}

// Enregistre l'indice écrit par le joueur dont c'est le tour, puis passe au
// joueur suivant. Une fois le dernier joueur passé, le tour s'arrête (plus
// de minuteur) et attend le choix de l'hôte : nouveau tour ou vote.
// Ignoré silencieusement si ce n'est pas le tour de ce joueur.
export async function submitClue(code, room, playerId, text) {
  const order = room.game.order || [];
  const idx = room.game.clueIndex || 0;
  if (order[idx] !== playerId) return;
  await advanceClueTurn(code, room, text);
}

// Réservé à l'hôte : force le passage au tour suivant si un joueur est
// bloqué (déconnecté, ne répond plus), sans attendre la fin du minuteur.
export async function forceSkipClueTurn(code, room) {
  await advanceClueTurn(code, room, '');
}

async function advanceClueTurn(code, room, text) {
  const order = room.game.order || [];
  const idx = room.game.clueIndex || 0;
  const playerId = order[idx];
  const nextIndex = idx + 1;
  const clueSeconds = (room.settings && room.settings.clueSeconds) || 30;

  if (nextIndex >= order.length) {
    // Tour terminé : on arrête le minuteur et on attend le choix de l'hôte.
    await update(ref(db, `rooms/${code}`), {
      [`game/clues/${playerId}`]: text,
      'game/clueIndex': nextIndex,
      'game/clueDeadline': null,
    });
    return;
  }

  await update(ref(db, `rooms/${code}`), {
    [`game/clues/${playerId}`]: text,
    'game/clueIndex': nextIndex,
    'game/clueDeadline': Date.now() + clueSeconds * 1000,
  });
}

// Réservé à l'hôte, une fois le tour d'indices terminé : lance la manche de
// vote.
export async function proceedToVote(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'vote', 'game/clueDeadline': null });
}

export async function castVote(code, playerId, targetId) {
  await set(ref(db, `rooms/${code}/game/votes/${playerId}`), targetId);
}

// Dépouille les votes, élimine le joueur le plus voté (égalité -> tirage
// au sort parmi les premiers) et passe à l'écran d'élimination.
export async function finalizeVote(code, room) {
  const votes = room.game.votes || {};
  const tally = {};
  Object.values(votes).forEach((targetId) => {
    tally[targetId] = (tally[targetId] || 0) + 1;
  });
  let best = [];
  let bestCount = 0;
  Object.entries(tally).forEach(([id, count]) => {
    if (count > bestCount) {
      best = [id];
      bestCount = count;
    } else if (count === bestCount) {
      best.push(id);
    }
  });
  const eliminatedId = best.length > 0 ? shuffle(best)[0] : null;

  await update(ref(db, `rooms/${code}`), {
    phase: 'elimination',
    'game/eliminatedId': eliminatedId,
  });
}

export async function submitMrWhiteGuess(code, room, correct) {
  if (correct) {
    await update(ref(db, `rooms/${code}`), {
      phase: 'gameover',
      'game/winner': 'mrwhite',
    });
    return;
  }
  await continueAfterElimination(code, room);
}

// À appeler par l'hôte après l'écran d'élimination (ou directement si ce
// n'était pas Mr. White / que sa tentative a échoué).
export async function continueAfterElimination(code, room) {
  const eliminatedId = room.game.eliminatedId;
  const nextAlive = { ...room.game.alive, [eliminatedId]: false };
  const result = checkWinCondition(room.game.roles, nextAlive);
  const aliveIds = Object.keys(nextAlive).filter((id) => nextAlive[id]);

  if (result) {
    await update(ref(db, `rooms/${code}`), {
      phase: 'gameover',
      'game/alive': nextAlive,
      'game/winner': result,
    });
    return;
  }

  const clueSeconds = (room.settings && room.settings.clueSeconds) || 30;
  await update(ref(db, `rooms/${code}`), {
    phase: 'clues',
    'game/alive': nextAlive,
    'game/round': room.game.round + 1,
    'game/order': shuffle(aliveIds),
    'game/votes': {},
    'game/eliminatedId': null,
    'game/clueIndex': 0,
    'game/clues': {},
    'game/clueRound': 1,
    'game/clueDeadline': Date.now() + clueSeconds * 1000,
  });
}

// Relance une manche avec les mêmes joueurs et les mêmes réglages.
export async function replayRoom(code, room, animeList) {
  await startGame(code, room, animeList);
}

// Retour au salon pour reconfigurer (mêmes joueurs, on garde les réglages).
export async function backToLobby(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'lobby', game: null });
}

// ==========================================================================
// Chapitre 02 — « Devine la règle »
// ==========================================================================

function actionDeadline(room) {
  const seconds = (room.settings && room.settings.actionSeconds) || 30;
  return Date.now() + seconds * 1000;
}

// Réservé à l'hôte : lance la partie, chaque joueur va devoir écrire sa
// règle secrète.
export async function startRuleGame(code, currentRoom) {
  const { room, updates: admitted } = admitWaiting(currentRoom);
  const playerIds = Object.keys(room.players || {});
  await update(ref(db, `rooms/${code}`), {
    ...admitted,
    phase: 'ruleSetup',
    settings: { actionSeconds: (room.settings && room.settings.actionSeconds) || 30 },
    rule: {
      rules: {},
      ready: {},
      turnOrder: shuffle(playerIds),
      turnIndex: 0,
      log: {},
      logOrder: [],
      pendingPropose: null,
      pendingGuess: null,
      revengePending: null,
      revealed: {},
      outcome: null,
      deadline: null,
    },
  });
}

export async function setRuleSettings(code, settings) {
  await update(ref(db, `rooms/${code}/settings`), settings);
}

// Enregistre la règle secrète d'un joueur.
export async function submitRule(code, playerId, ruleText) {
  await update(ref(db, `rooms/${code}`), {
    [`rule/rules/${playerId}`]: ruleText.trim(),
    [`rule/ready/${playerId}`]: true,
  });
}

// Réservé à l'hôte : une fois tout le monde prêt, démarre le premier tour.
export async function startRulePlay(code, room) {
  await update(ref(db, `rooms/${code}`), {
    phase: 'rulePlay',
    'rule/deadline': actionDeadline(room),
  });
}

// Prochain joueur dans l'ordre des tours, en sautant ceux dont la règle a
// déjà été devinée (ils sont hors-jeu). extraRevealed : joueur démasqué à
// l'instant, pas encore enregistré dans room.rule.revealed.
function nextTurnIndex(room, extraRevealed = null) {
  const order = room.rule.turnOrder;
  const total = order.length;
  const revealed = { ...(room.rule.revealed || {}) };
  if (extraRevealed) revealed[extraRevealed] = true;
  let idx = room.rule.turnIndex;
  for (let i = 0; i < total; i++) {
    idx = (idx + 1) % total;
    if (!revealed[order[idx]]) return idx;
  }
  return room.rule.turnIndex;
}

function aliveIds(room) {
  const revealed = room.rule.revealed || {};
  return Object.keys(room.players || {}).filter((id) => !revealed[id]);
}

function newLogId() {
  return 'l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Réservé à l'hôte : si un joueur laisse filer son tour (minuteur écoulé),
// passe simplement au suivant.
export async function skipTurn(code, room) {
  await update(ref(db, `rooms/${code}`), {
    'rule/turnIndex': nextTurnIndex(room),
    'rule/deadline': actionDeadline(room),
  });
}

// Le joueur dont c'est le tour propose un personnage : tous les autres
// joueurs devront ensuite dire, chacun selon sa propre règle secrète, si ce
// personnage correspond ou non. animeId : animé du personnage s'il vient de
// la base (pour afficher son image), sinon null (nom saisi librement).
export async function proposeCharacter(code, room, playerId, character, animeId = null) {
  const current = room.rule.turnOrder[room.rule.turnIndex];
  if (current !== playerId) return;
  await update(ref(db, `rooms/${code}`), {
    'rule/pendingPropose': { by: playerId, character: character.trim(), animeId, answers: {} },
    'rule/deadline': actionDeadline(room),
  });
}

// Un joueur (autre que le proposeur) répond, selon SA propre règle secrète,
// si le personnage proposé correspond ou non. Les joueurs démasqués sont
// spectateurs : ils ne répondent plus.
export async function answerProposal(code, room, playerId, matches) {
  const pending = room.rule.pendingPropose;
  if (!pending || playerId === pending.by) return;
  if ((room.rule.revealed || {})[playerId]) return;

  await set(ref(db, `rooms/${code}/rule/pendingPropose/answers/${playerId}`), matches);

  const expected = aliveIds(room).filter((id) => id !== pending.by);
  const already = Object.keys(pending.answers || {});
  const willHaveAll = expected.every((id) => id === playerId || already.includes(id));

  if (willHaveAll) {
    const finalAnswers = { ...pending.answers, [playerId]: matches };
    const logId = newLogId();
    await update(ref(db, `rooms/${code}`), {
      [`rule/log/${logId}`]: { type: 'propose', by: pending.by, character: pending.character, animeId: pending.animeId || null, answers: finalAnswers },
      'rule/logOrder': [...(room.rule.logOrder || []), logId],
      'rule/pendingPropose': null,
      'rule/turnIndex': nextTurnIndex(room),
      'rule/deadline': actionDeadline(room),
    });
  }
}

// Le joueur dont c'est le tour tente de deviner la règle d'un adversaire.
export async function startGuess(code, room, playerId, targetId, guessText) {
  const current = room.rule.turnOrder[room.rule.turnIndex];
  if (current !== playerId || playerId === targetId) return;
  await update(ref(db, `rooms/${code}`), {
    'rule/pendingGuess': { by: playerId, target: targetId, guessText: guessText.trim() },
    'rule/deadline': actionDeadline(room),
  });
}

// À 2 joueurs seulement : juste après s'être fait deviner sa règle, le
// joueur visé a une unique chance immédiate de deviner en retour la règle
// de son adversaire, pour faire égalité.
export async function startRevengeGuess(code, room, defenderId, guessText) {
  const revenge = room.rule.revengePending;
  if (!revenge || revenge.defenderId !== defenderId) return;
  await update(ref(db, `rooms/${code}`), {
    'rule/pendingGuess': { by: defenderId, target: revenge.attackerId, guessText: guessText.trim(), isRevenge: true },
    'rule/deadline': actionDeadline(room),
  });
}

// Le joueur ciblé répond honnêtement si la règle devinée correspond à la
// sienne. Gère aussi les conditions de victoire (2 joueurs avec revanche,
// 3+ joueurs avec dernier survivant).
export async function answerGuess(code, room, playerId, correct) {
  const pending = room.rule.pendingGuess;
  if (!pending || playerId !== pending.target) return;

  const totalPlayers = Object.keys(room.players || {}).length;
  const logId = newLogId();
  const logEntry = { type: 'guess', by: pending.by, target: pending.target, guessText: pending.guessText, correct };

  // Réponse à une revanche (2 joueurs) : la partie se termine ici, quoi
  // qu'il arrive.
  if (pending.isRevenge) {
    const updates = {
      [`rule/log/${logId}`]: logEntry,
      'rule/logOrder': [...(room.rule.logOrder || []), logId],
      'rule/pendingGuess': null,
      'rule/revengePending': null,
      'rule/deadline': null,
      phase: 'ruleGameOver',
    };
    if (correct) {
      updates[`rule/revealed/${pending.target}`] = true; // l'attaquant aussi démasqué
      updates['rule/outcome'] = { type: 'tie' };
    } else {
      updates['rule/outcome'] = { type: 'winner', winnerId: pending.target }; // l'attaquant l'emporte
    }
    await update(ref(db, `rooms/${code}`), updates);
    return;
  }

  // Deviné à tort : la partie continue normalement.
  if (!correct) {
    await update(ref(db, `rooms/${code}`), {
      [`rule/log/${logId}`]: logEntry,
      'rule/logOrder': [...(room.rule.logOrder || []), logId],
      'rule/pendingGuess': null,
      'rule/turnIndex': nextTurnIndex(room),
      'rule/deadline': actionDeadline(room),
    });
    return;
  }

  // Deviné juste.
  if (totalPlayers === 2) {
    // Le joueur démasqué a une chance immédiate de faire égalité.
    await update(ref(db, `rooms/${code}`), {
      [`rule/log/${logId}`]: logEntry,
      'rule/logOrder': [...(room.rule.logOrder || []), logId],
      'rule/pendingGuess': null,
      [`rule/revealed/${pending.target}`]: true,
      'rule/revengePending': { attackerId: pending.by, defenderId: pending.target },
      'rule/deadline': actionDeadline(room),
    });
    return;
  }

  // 3 joueurs ou plus : le joueur démasqué sort du jeu ; s'il ne reste
  // qu'un seul joueur avec sa règle intacte, il gagne.
  const stillAlive = aliveIds(room).filter((id) => id !== pending.target);
  const updates = {
    [`rule/log/${logId}`]: logEntry,
    'rule/logOrder': [...(room.rule.logOrder || []), logId],
    'rule/pendingGuess': null,
    [`rule/revealed/${pending.target}`]: true,
  };
  if (stillAlive.length <= 1) {
    updates.phase = 'ruleGameOver';
    updates['rule/deadline'] = null;
    updates['rule/outcome'] = stillAlive.length === 1
      ? { type: 'winner', winnerId: stillAlive[0] }
      : { type: 'tie' };
  } else {
    updates['rule/turnIndex'] = nextTurnIndex(room, pending.target);
    updates['rule/deadline'] = actionDeadline(room);
  }
  await update(ref(db, `rooms/${code}`), updates);
}

// Réservé à l'hôte : termine la partie manuellement et révèle toutes les
// règles (sans vainqueur désigné).
export async function endRuleGame(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'ruleGameOver', 'rule/deadline': null });
}

// Relance une nouvelle manche avec les mêmes joueurs (nouvelles règles).
export async function replayRuleGame(code, room) {
  await startRuleGame(code, room);
}

// Retour au salon (Chapitre 02).
export async function backToRuleLobby(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'lobby', rule: null });
}

// ==========================================================================
// Chapitre 03 — « Construis ta team »
// ==========================================================================

const STARTING_BUDGET = 20;
const TEAM_SIZE = 5;

function buildTeamPool(characterDb, selectedAnimeIds) {
  const pool = [];
  characterDb.forEach((anime) => {
    if (!selectedAnimeIds.includes(anime.id)) return;
    anime.characters.forEach((name) => {
      pool.push({ name, anime: anime.title });
    });
  });
  return shuffle(pool);
}

// Réservé à l'hôte : lance la partie (2 joueurs ou plus).
export async function startTeamGame(code, currentRoom, characterDb) {
  const { room, updates: admitted } = admitWaiting(currentRoom);
  const playerIds = Object.keys(room.players || {});
  const selectedAnimeIds = Object.keys(room.selectedAnimeIds || {});
  const pool = buildTeamPool(characterDb, selectedAnimeIds);

  const budgets = {};
  const teams = {};
  playerIds.forEach((id) => {
    budgets[id] = STARTING_BUDGET;
    teams[id] = [];
  });

  await update(ref(db, `rooms/${code}`), {
    ...admitted,
    phase: 'teamPlay',
    team: {
      budgets,
      teams,
      pool,
      turnOrder: shuffle(playerIds),
      turnIndex: 0,
      blindMode: Boolean(room.settings && room.settings.blindMode),
      currentDraw: null,
      log: {},
      logOrder: [],
      votes: null,
      outcome: null,
    },
  });
}

export async function setTeamSettings(code, settings) {
  await update(ref(db, `rooms/${code}/settings`), settings);
}

function teamNewLogId() {
  return 'l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Firebase n'enregistre pas les tableaux / objets vides : team.teams, team.log,
// team.logOrder (et team.pool une fois vidé) peuvent donc être absents.
function isBankrupt(room, playerId) {
  const budget = room.team.budgets[playerId];
  const teamSize = ((room.team.teams || {})[playerId] || []).length;
  return budget <= 0 && teamSize < TEAM_SIZE;
}

// La partie doit-elle s'arrêter (équipes complètes, pioche vide, ou plus
// personne ne peut acquérir de personnage) ?
function teamGameShouldEnd(room) {
  const playerIds = Object.keys(room.players || {});
  const allFull = playerIds.every((id) => ((room.team.teams || {})[id] || []).length >= TEAM_SIZE);
  const poolEmpty = (room.team.pool || []).length === 0;
  const allStuck = playerIds.every((id) => isBankrupt(room, id));
  return allFull || poolEmpty || allStuck;
}

function nextTeamTurnIndex(room) {
  return (room.team.turnIndex + 1) % room.team.turnOrder.length;
}

// Prochain joueur (dans l'ordre du salon) encore en lice pour cette
// enchère : ni celui qui a la meilleure offre, ni ceux qui ont déjà passé.
function nextChallenger(playerIds, passedBy, highestBidder, afterId) {
  const total = playerIds.length;
  const startIdx = playerIds.indexOf(afterId);
  for (let i = 1; i <= total; i++) {
    const candidate = playerIds[(startIdx + i) % total];
    if (candidate !== highestBidder && !passedBy[candidate]) return candidate;
  }
  return null; // plus aucun challenger : l'enchère est déjà terminée
}

// Le joueur dont c'est le tour pioche un personnage dans le pool restant.
// Si LUI-MÊME est en faillite, le personnage part directement en mode vol
// (il ne peut plus fixer de mise de départ).
export async function drawCharacter(code, room, playerId) {
  const current = room.team.turnOrder[room.team.turnIndex];
  if (current !== playerId || room.team.currentDraw || (room.team.pool || []).length === 0) return;

  const pool = [...(room.team.pool || [])];
  const idx = Math.floor(Math.random() * pool.length);
  const character = pool[idx];
  pool.splice(idx, 1);

  const playerIds = Object.keys(room.players || {});
  const drawerBankrupt = isBankrupt(room, playerId);

  if (drawerBankrupt) {
    const eligible = playerIds.filter((id) => id !== playerId && room.team.budgets[id] >= 1);
    if (eligible.length === 0) {
      // Personne ne peut se le permettre : le personnage est perdu, on
      // enchaîne directement sur le joueur suivant.
      const logId = teamNewLogId();
      const projected = { ...room, team: { ...room.team, pool } };
      const updates = {
        [`team/log/${logId}`]: { type: 'discard', character },
        'team/logOrder': [...(room.team.logOrder || []), logId],
        'team/pool': pool,
      };
      if (teamGameShouldEnd(projected)) {
        updates.phase = 'teamGameOver';
        updates['team/votes'] = {};
      } else {
        updates['team/turnIndex'] = nextTeamTurnIndex(room);
      }
      await update(ref(db, `rooms/${code}`), updates);
      return;
    }
    await update(ref(db, `rooms/${code}`), {
      'team/pool': pool,
      'team/currentDraw': { character, drawnBy: playerId, mode: 'steal', eligibleIds: eligible, passedBy: {} },
    });
    return;
  }

  await update(ref(db, `rooms/${code}`), {
    'team/pool': pool,
    'team/currentDraw': {
      character, drawnBy: playerId, mode: 'bid',
      highestBid: 0, highestBidder: null, passedBy: {}, turnToAct: null,
      blind: Boolean(room.team.blindMode),
    },
  });
}

// Le joueur qui a pioché fixe sa mise de départ.
export async function setStartingBid(code, room, playerId, amount) {
  const draw = room.team.currentDraw;
  if (!draw || draw.mode !== 'bid' || draw.drawnBy !== playerId || draw.highestBid !== 0) return;
  const budget = room.team.budgets[playerId];
  const bid = Math.max(1, Math.min(Math.floor(amount), budget));

  const playerIds = room.team.turnOrder;
  const nextId = nextChallenger(playerIds, {}, playerId, playerId);

  const updates = {
    'team/currentDraw/highestBid': bid,
    'team/currentDraw/highestBidder': playerId,
  };
  if (nextId) {
    updates['team/currentDraw/turnToAct'] = nextId;
    await update(ref(db, `rooms/${code}`), updates);
  } else {
    // Personne d'autre ne peut enchérir (seul joueur, ou tous ruinés) :
    // le tireur remporte directement au prix de sa mise de départ.
    await resolveAuctionWin(code, room, playerId, bid, draw.character);
  }
}

async function resolveAuctionWin(code, room, winnerId, price, character) {
  const nextBudgets = { ...room.team.budgets, [winnerId]: room.team.budgets[winnerId] - price };
  const nextTeams = { ...room.team.teams, [winnerId]: [...((room.team.teams || {})[winnerId] || []), character] };
  const logId = teamNewLogId();
  const projected = { ...room, team: { ...room.team, budgets: nextBudgets, teams: nextTeams } };

  const updates = {
    [`team/log/${logId}`]: { type: 'win', playerId: winnerId, character, price },
    'team/logOrder': [...(room.team.logOrder || []), logId],
    'team/budgets': nextBudgets,
    'team/teams': nextTeams,
    'team/currentDraw': null,
  };
  if (teamGameShouldEnd(projected)) {
    updates.phase = 'teamGameOver';
    updates['team/votes'] = {};
  } else {
    updates['team/turnIndex'] = nextTeamTurnIndex(room);
  }
  await update(ref(db, `rooms/${code}`), updates);
}

// Le joueur dont c'est le tour de répondre surenchérit.
export async function raiseBid(code, room, playerId, amount) {
  const draw = room.team.currentDraw;
  if (!draw || draw.mode !== 'bid' || draw.turnToAct !== playerId) return;
  const budget = room.team.budgets[playerId];
  const bid = Math.floor(amount);
  if (bid <= draw.highestBid || bid > budget) return;

  const nextId = nextChallenger(room.team.turnOrder, draw.passedBy || {}, playerId, playerId);

  if (nextId) {
    await update(ref(db, `rooms/${code}`), {
      'team/currentDraw/highestBid': bid,
      'team/currentDraw/highestBidder': playerId,
      'team/currentDraw/turnToAct': nextId,
    });
  } else {
    await resolveAuctionWin(code, room, playerId, bid, draw.character);
  }
}

// Le joueur dont c'est le tour de répondre laisse l'enchère aux autres.
export async function passAuction(code, room, playerId) {
  const draw = room.team.currentDraw;
  if (!draw || draw.mode !== 'bid' || draw.turnToAct !== playerId) return;

  const nextPassedBy = { ...(draw.passedBy || {}), [playerId]: true };
  const nextId = nextChallenger(room.team.turnOrder, nextPassedBy, draw.highestBidder, playerId);

  if (nextId) {
    await update(ref(db, `rooms/${code}`), {
      'team/currentDraw/passedBy': nextPassedBy,
      'team/currentDraw/turnToAct': nextId,
    });
  } else {
    await resolveAuctionWin(code, room, draw.highestBidder, draw.highestBid, draw.character);
  }
}

// Mode faillite : un des autres joueurs décide de voler le personnage
// pioché pour 1€, ou de le laisser passer.
export async function stealDecision(code, room, playerId, wantSteal) {
  const draw = room.team.currentDraw;
  if (!draw || draw.mode !== 'steal' || !draw.eligibleIds.includes(playerId)) return;

  if (wantSteal) {
    const nextBudgets = { ...room.team.budgets, [playerId]: Math.max(0, room.team.budgets[playerId] - 1) };
    const nextTeams = { ...room.team.teams, [playerId]: [...((room.team.teams || {})[playerId] || []), draw.character] };
    const logId = teamNewLogId();
    const projected = { ...room, team: { ...room.team, budgets: nextBudgets, teams: nextTeams } };

    const updates = {
      [`team/log/${logId}`]: { type: 'steal', playerId, character: draw.character },
      'team/logOrder': [...(room.team.logOrder || []), logId],
      'team/budgets': nextBudgets,
      'team/teams': nextTeams,
      'team/currentDraw': null,
    };
    if (teamGameShouldEnd(projected)) {
      updates.phase = 'teamGameOver';
      updates['team/votes'] = {};
    } else {
      updates['team/turnIndex'] = nextTeamTurnIndex(room);
    }
    await update(ref(db, `rooms/${code}`), updates);
    return;
  }

  const nextPassedBy = { ...(draw.passedBy || {}), [playerId]: true };
  const allPassed = draw.eligibleIds.every((id) => nextPassedBy[id]);

  if (!allPassed) {
    await update(ref(db, `rooms/${code}`), { 'team/currentDraw/passedBy': nextPassedBy });
    return;
  }

  const logId = teamNewLogId();
  const updates = {
    [`team/log/${logId}`]: { type: 'discard', character: draw.character },
    'team/logOrder': [...(room.team.logOrder || []), logId],
    'team/currentDraw': null,
  };
  if (teamGameShouldEnd(room)) {
    updates.phase = 'teamGameOver';
    updates['team/votes'] = {};
  } else {
    updates['team/turnIndex'] = nextTeamTurnIndex(room);
  }
  await update(ref(db, `rooms/${code}`), updates);
}

// Réservé à l'hôte : termine la partie manuellement (passe directement au
// vote, quel que soit l'état des équipes).
export async function endTeamGame(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'teamGameOver', 'team/votes': {} });
}

// Un joueur vote pour l'équipe qu'il juge la meilleure (ou 'tie' pour
// signaler une égalité à ses yeux). Une fois tout le monde voté, le
// résultat est calculé.
export async function castTeamVote(code, room, playerId, choice) {
  const playerIds = Object.keys(room.players || {});
  const nextVotes = { ...(room.team.votes || {}), [playerId]: choice };

  const updates = { [`team/votes/${playerId}`]: choice };

  const allVoted = playerIds.every((id) => nextVotes[id] !== undefined);
  if (allVoted) {
    const counts = {};
    playerIds.forEach((id) => { counts[id] = 0; });
    Object.values(nextVotes).forEach((c) => {
      if (counts[c] !== undefined) counts[c] += 1;
    });
    const maxCount = Math.max(...playerIds.map((id) => counts[id]));
    const topIds = playerIds.filter((id) => counts[id] === maxCount);
    updates['team/outcome'] =
      maxCount > 0 && topIds.length === 1
        ? { type: 'winner', winnerId: topIds[0], counts }
        : { type: 'tie', counts };
  }

  await update(ref(db, `rooms/${code}`), updates);
}

// Relance une nouvelle manche avec les mêmes joueurs.
export async function replayTeamGame(code, room, characterDb) {
  await startTeamGame(code, room, characterDb);
}

// Retour au salon (Chapitre 03).
export async function backToTeamLobby(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'lobby', team: null });
}

// ==========================================================================
// Chapitre 04 — « L'Imposteur au Pinceau »
// Phases : drawReveal (distribution) → drawing → drawVote → drawResult
//          → drawReveal (prolongations) … → drawOver
// Un trait = { c: couleur, w: épaisseur, p: [x, y, x, y, …] } en coordonnées 0–1000.
// ==========================================================================

function drawFilters(room) {
  return {
    selectedAnimeIds: Object.keys(room.selectedAnimeIds || {}),
    selectedTypes: Object.keys(room.selectedTypes || {}),
    selectedDifficulties: Object.keys(room.selectedDifficulties || {}),
  };
}

// Réservé à l'hôte : distribution des rôles et des mots.
export async function startDrawGame(code, currentRoom, animeList) {
  const { room, updates: admitted } = admitWaiting(currentRoom);
  const { numUndercover, numMrWhite } = room.settings;
  const game = buildDrawGame({
    animeList,
    ...drawFilters(room),
    playerIds: Object.keys(room.players || {}),
    numUndercover,
    numMrWhite,
  });
  await update(ref(db, `rooms/${code}`), { ...admitted, phase: 'drawReveal', game });
}

// Lancé automatiquement par l'hôte quand tout le monde a vu son mot.
export async function startDrawing(code, room) {
  const s = room.settings || {};
  const seconds = s.mode === 'fresque' ? s.turnSeconds || 20 : s.drawSeconds || 45;
  await update(ref(db, `rooms/${code}`), {
    phase: 'drawing',
    'game/slates': null,
    'game/fresque': null,
    'game/peeks': null,
    'game/turn': 0,
    'game/deadline': Date.now() + seconds * 1000,
  });
}

// Duel d'ardoises : chacun ajoute ses traits sur sa propre ardoise.
export async function addSlateStroke(code, playerId, stroke) {
  await set(push(ref(db, `rooms/${code}/game/slates/${playerId}`)), stroke);
}

export async function undoSlateStroke(code, room, playerId) {
  const mine = (room.game.slates || {})[playerId] || {};
  const keys = Object.keys(mine);
  if (keys.length === 0) return;
  await set(ref(db, `rooms/${code}/game/slates/${playerId}/${keys[keys.length - 1]}`), null);
}

// Fresque commune : UN seul trait continu, puis la main passe au suivant.
export async function addFresqueStroke(code, room, playerId, stroke) {
  const laps = room.settings.laps || 2;
  const turn = fresqueTurn(room.game, laps);
  if (turn.currentId !== playerId) return;
  const key = push(ref(db, `rooms/${code}/game/fresque`)).key;
  await update(ref(db, `rooms/${code}`), {
    [`game/fresque/${key}`]: stroke,
    ...nextFresqueTurn(room, turn),
  });
}

// Réservé à l'hôte : joueur absent ou chrono écoulé, on passe son tour.
export async function skipFresqueTurn(code, room) {
  const turn = fresqueTurn(room.game, room.settings.laps || 2);
  if (turn.done) return;
  await update(ref(db, `rooms/${code}`), nextFresqueTurn(room, turn));
}

function nextFresqueTurn(room, turn) {
  if (turn.isLast) {
    return { phase: 'drawVote', 'game/turn': (room.game.turn || 0) + 1, 'game/deadline': null, 'game/votes': {} };
  }
  return {
    'game/turn': (room.game.turn || 0) + 1,
    'game/deadline': Date.now() + (room.settings.turnSeconds || 20) * 1000,
  };
}

// Pass'Œil de Mr. White : 3 secondes sur l'ardoise d'un voisin, une fois par manche.
export async function peekDrawSlate(code, room, playerId, targetId) {
  if (room.game.peeks && room.game.peeks[playerId]) return;
  await set(ref(db, `rooms/${code}/game/peeks/${playerId}`), { target: targetId, until: Date.now() + 3000 });
}

// Fin du dessin (chrono écoulé ou hôte) : on dévoile tout et on vote.
export async function endDrawing(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'drawVote', 'game/deadline': null, 'game/votes': {} });
}

export async function finalizeDrawVote(code, room) {
  const { eliminatedId } = tallyVotes(room.game.votes);
  await update(ref(db, `rooms/${code}`), {
    phase: 'drawResult',
    'game/eliminatedId': eliminatedId,
    'game/voteOutcome': voteOutcome(room.game, eliminatedId),
  });
}

// Après le résultat du vote : fin de partie, ou prolongations avec un nouveau mot.
export async function continueDrawGame(code, room, animeList) {
  const res = afterVote(room.game, animeList, drawFilters(room));
  if (res.finished) {
    await update(ref(db, `rooms/${code}`), { phase: 'drawOver', 'game/alive': res.alive, 'game/winner': res.winner });
    return;
  }
  await update(ref(db, `rooms/${code}`), {
    phase: 'drawReveal',
    game: { ...room.game, ...res.next, slates: null, fresque: null, peeks: null, turn: 0, deadline: null },
  });
}

export async function drawMrWhiteGuess(code, room, correct, animeList) {
  if (correct) {
    await update(ref(db, `rooms/${code}`), { phase: 'drawOver', 'game/winner': 'mrwhite' });
    return;
  }
  await continueDrawGame(code, room, animeList);
}

export async function setDrawSettings(code, settings) {
  await update(ref(db, `rooms/${code}/settings`), settings);
}

export async function replayDrawGame(code, room, animeList) {
  await startDrawGame(code, room, animeList);
}

export async function backToDrawLobby(code) {
  await update(ref(db, `rooms/${code}`), { phase: 'lobby', game: null });
}
